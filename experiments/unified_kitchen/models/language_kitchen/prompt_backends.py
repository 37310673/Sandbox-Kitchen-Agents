"""Batched inference over a registered local checkpoint, with exact continuation scores."""
from io import BytesIO
import json
from pathlib import Path

from protocol import HERE, KITCHEN, digest


def checkpoint(name):
    if not name.isidentifier():
        raise ValueError("Use a registered checkpoint directory name")
    return read_registration(HERE/"checkpoints"/name)


def read_registration(folder):
    spec = json.loads((folder / "backend.json").read_bytes())
    path = (KITCHEN.parents[1] / spec["local_path"]).resolve()
    cfg = json.loads((path / "config.json").read_bytes())
    if not spec["revision"] or spec["revision"] in ("main", "latest"):
        raise ValueError("Register an immutable checkpoint revision")
    if spec["modality"] == "image+text" and not cfg.get("vision_config"):
        raise ValueError("Registered multimodal checkpoint has no vision configuration")
    quant = cfg.get("quantization_config") or cfg.get("text_config", {}).get("quantization_config")
    if spec.get("bits"):
        if spec["bits"] not in (4, 8) or not quant:
            raise ValueError("Expected a registered 4- or 8-bit checkpoint")
        bits = {quant.get("bits")}
        for group in quant.get("config_groups", {}).values():
            bits.add((group.get("weights") or {}).get("num_bits"))
        if spec["bits"] not in bits:
            raise ValueError("Registered weight precision differs from checkpoint config")
    elif quant:
        raise ValueError("Expected unquantized supplemental checkpoint")
    if (path / "origin_files.json").is_file():
        origin = json.loads((path / "origin_files.json").read_bytes())
        weights = [row for row in origin if row["Name"].endswith(".safetensors")]
        if spec.get("revision_kind")=="weight_file_revision" and (
                not weights or any(row["Revision"] != spec["revision"] for row in weights)):
            raise ValueError("Origin weights differ from registered revision")
    identity = {k: spec[k] for k in ("checkpoint", "revision", "quantization", "modality")}
    identity["config_sha256"] = digest((path / "config.json").read_bytes())
    if (path/"origin_files.json").is_file():
        identity["origin_manifest_sha256"]=digest((path/"origin_files.json").read_bytes())
    if spec.get("source"): identity["source"]=spec["source"]
    if (path/"chat_template.jinja").is_file():
        identity["chat_template_sha256"]=digest((path/"chat_template.jinja").read_bytes())
    if "files_sha256" in spec:
        manifest=(folder/"files.json").read_bytes()
        if digest(manifest)!=spec["files_sha256"]: raise ValueError("Changed registration manifest")
        for filename,meta in json.loads(manifest).items():
            if (path/filename).stat().st_size!=meta["bytes"]: raise ValueError("Changed checkpoint file length")
        identity["files_sha256"]=spec["files_sha256"]
    index = path / "model.safetensors.index.json"
    if index.exists():
        weight_map = json.loads(index.read_bytes())["weight_map"]
        missing = [s for s in set(weight_map.values()) if not (path / s).is_file()]
        if missing:
            raise FileNotFoundError(missing)
        if spec["modality"] == "image+text" and not any("visual" in k or "vision" in k for k in weight_map):
            raise ValueError("Vision tower absent from the weight index")
        identity["weight_index_sha256"] = digest(index.read_bytes())
    return spec, path, identity


def image_for(png):
    from PIL import Image
    return Image.open(BytesIO(png)).convert("RGB")


class ChatFormat:
    def setup(self, name):
        from transformers import AutoProcessor, AutoTokenizer
        self.spec, self.path, self.identity = checkpoint(name)
        self.multimodal = self.spec["modality"] == "image+text"
        factory=AutoProcessor if self.multimodal else AutoTokenizer
        self.processor = factory.from_pretrained(
            self.path, local_files_only=True, trust_remote_code=self.spec.get("trust_local_code", False))
        self.tokenizer = getattr(self.processor, "tokenizer", self.processor)
        self.tokenizer.padding_side = "left"
        self.identity["backend_sha256"]=digest(Path(__file__).read_bytes())
        self.identity["tokenizer_eos_token_id"]=self.tokenizer.eos_token_id

    def transcript(self, call):
        user = call["user"]
        if self.multimodal:
            user = [{"type": "image"}, {"type": "text", "text": user}]
        messages = [{"role": "system", "content": call["system"]}, {"role": "user", "content": user}]
        return self.processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True,
                                                  enable_thinking=call["thinking"])

    def suffix(self, text):
        ids = self.tokenizer.encode(text, add_special_tokens=False)
        if not ids or self.tokenizer.decode(ids, clean_up_tokenization_spaces=False) != text:
            raise ValueError("Cannot represent the entire candidate text as a continuation")
        return ids

    def answer_text(self, ids):
        # Preserve reasoning delimiters for the action parser, while removing
        # trailing template/EOS tokens only. The trace keeps the raw token IDs.
        text=self.tokenizer.decode(ids,skip_special_tokens=False)
        for token in sorted(self.tokenizer.all_special_tokens,key=len,reverse=True):
            if token!="</think>" and token and text.endswith(token):
                text=text[:-len(token)]
        return text


class TransformersBatch(ChatFormat):
    def __init__(self, name):
        import torch
        import transformers
        self.setup(name)
        cls = transformers.AutoModelForImageTextToText if self.multimodal else transformers.AutoModelForCausalLM
        self.model = cls.from_pretrained(
            self.path, local_files_only=True, torch_dtype=self.spec.get("dtype","auto"),
            device_map=self.spec.get("device_map","auto"),
            trust_remote_code=self.spec.get("trust_local_code",False)).eval().requires_grad_(False)
        self.device = self.model.get_input_embeddings().weight.device
        self.identity.update(engine="transformers", engine_version=transformers.__version__,
                             device=torch.cuda.get_device_name(),generation_stop_ids=self.stop_ids())

    def stop_ids(self):
        configured=self.model.generation_config.eos_token_id
        ids=[configured] if isinstance(configured,int) else list(configured or [])
        if self.tokenizer.eos_token_id is not None:
            ids.append(self.tokenizer.eos_token_id)
        return list(dict.fromkeys(ids))

    def encode(self, calls):
        texts = [self.transcript(c) for c in calls]
        args = dict(text=texts, return_tensors="pt", padding=True, add_special_tokens=False)
        if self.multimodal:
            args["images"] = [image_for(c["png"]) for c in calls]
        return self.processor(**args).to(self.device)

    def generate(self, calls, budget):
        import torch
        inp = self.encode(calls)
        width = inp["input_ids"].shape[1]
        stops=self.stop_ids()
        pad=self.tokenizer.pad_token_id
        with torch.inference_mode():
            out = self.model.generate(**inp, max_new_tokens=budget, do_sample=False, use_cache=True,
                                      eos_token_id=stops or None,pad_token_id=pad)
        results = []
        for i, row in enumerate(out[:,width:].tolist()):
            end = next((j+1 for j, token in enumerate(row) if token in stops), len(row))
            ids = row[:end]
            results.append(dict(raw=self.tokenizer.decode(ids, skip_special_tokens=False),
                                text=self.answer_text(ids),
                                input_tokens=int(inp["attention_mask"][i].sum()),output_tokens=len(ids),
                                token_ids=ids))
        return results

    def score(self, calls):
        import torch
        # Expand each candidate into a full continuation. Left-padding keeps
        # the last suffix tokens aligned with the language model's last logits.
        results = [{ "raw":[], "input_tokens":0, "output_tokens":0 } for _ in calls]
        jobs = [(i,c,text) for i,c in enumerate(calls) for text in c["candidates"]]
        chunk = self.spec.get("score_batch", 4)
        for offset in range(0, len(jobs), chunk):
            group = jobs[offset:offset+chunk]
            inp = self.encode([c for _,c,_ in group])
            suffixes = [self.suffix(t) for _,_,t in group]
            mask = inp["attention_mask"].bool()
            lengths = mask.sum(1).tolist()
            total = max(n+len(s) for n,s in zip(lengths,suffixes))
            # Image feature tensors retain the original processor row order.
            for key in ("input_ids","attention_mask","mm_token_type_ids","token_type_ids"):
                if key not in inp: continue
                src = inp[key]
                fill = (self.tokenizer.pad_token_id or 0) if key=="input_ids" else 0
                dest = src.new_full((len(group),total),fill)
                for i,s in enumerate(suffixes):
                    prefix = src[i,mask[i]]
                    tail = s if key=="input_ids" else [int(key=="attention_mask")]*len(s)
                    dest[i,-len(prefix)-len(s):] = torch.cat((prefix,src.new_tensor(tail)))
                inp[key] = dest
            keep = max(map(len,suffixes))+1
            with torch.inference_mode():
                logits = self.model(**inp, use_cache=False, logits_to_keep=keep).logits
            for i,((owner,_,text),ids) in enumerate(zip(group,suffixes)):
                rows = logits[i,-len(ids)-1:-1].float().log_softmax(-1)
                per_token = rows.gather(1,torch.tensor(ids,device=rows.device)[:,None]).flatten().tolist()
                results[owner]["raw"].append(dict(text=text, ids=ids, token_logprobs=per_token,
                                                  logprob=sum(per_token)))
                results[owner]["input_tokens"] += lengths[i]+len(ids)
        return results


class VLLMBatch(ChatFormat):
    def __init__(self, name):
        import torch
        import vllm
        self.setup(name)
        self.llm = vllm.LLM(model=str(self.path), tokenizer=str(self.path), tensor_parallel_size=1,
                             trust_remote_code=self.spec.get("trust_local_code",False),
                             **self.spec.get("vllm_kwargs",{}))
        self.identity.update(engine="vllm", engine_version=vllm.__version__,device=torch.cuda.get_device_name())

    def tokens_prompt(self, call, continuation=()):
        ids = self.tokenizer.encode(self.transcript(call),add_special_tokens=False)
        req = {"prompt_token_ids":ids+list(continuation)}
        if self.multimodal: req["multi_modal_data"]={"image":image_for(call["png"])}
        return req

    def generate(self, calls, budget):
        from vllm import SamplingParams
        prompts = [self.tokens_prompt(c) for c in calls]
        extra_stops=[] if self.tokenizer.eos_token_id is None else [self.tokenizer.eos_token_id]
        result = self.llm.generate(prompts,SamplingParams(temperature=0,max_tokens=budget,
                                                         stop_token_ids=extra_stops,skip_special_tokens=False),use_tqdm=False)
        output = []
        for r in result:
            item = r.outputs[0]
            ids = list(item.token_ids)
            output.append(dict(raw=item.text,text=self.answer_text(ids),
                               input_tokens=len(r.prompt_token_ids), output_tokens=len(ids),token_ids=ids))
        return output

    def score(self, calls):
        from vllm import SamplingParams
        outputs = [dict(raw=[],input_tokens=0,output_tokens=0,engine_control_tokens=0) for _ in calls]
        prefixes=[self.tokens_prompt(c) for c in calls]
        jobs = [(i,t,self.suffix(t)) for i,c in enumerate(calls) for t in c["candidates"]]
        # vLLM requires one generated token to request prefill logprobs.
        # Discard it and account for it separately; decisions use only prefill.
        eos=self.tokenizer.eos_token_id
        if eos is None: raise ValueError("Direct vLLM scoring requires an EOS control token")
        params=[]
        for prefix in prefixes:
            kwargs=dict(temperature=0,max_tokens=1,prompt_logprobs=0,allowed_token_ids=[eos],detokenize=False)
            if hasattr(SamplingParams,"prompt_logprob_start"):
                # The unexpanded prefix length is a conservative lower bound
                # for a multimodal prefix. Every candidate row is still scored.
                kwargs["prompt_logprob_start"]=len(prefix["prompt_token_ids"])-1
                if hasattr(SamplingParams,"skip_reading_prefix_cache"):
                    kwargs["skip_reading_prefix_cache"]=False
            params.append(SamplingParams(**kwargs))
        for off in range(0,len(jobs),self.spec.get("score_batch",16)):
            batch = jobs[off:off+self.spec.get("score_batch",16)]
            inputs=[{**prefixes[i],"prompt_token_ids":prefixes[i]["prompt_token_ids"]+ids} for i,_,ids in batch]
            result = self.llm.generate(inputs,[params[i] for i,_,_ in batch],use_tqdm=False)
            for (owner,t,ids),r in zip(batch,result,strict=True):
                if list(r.prompt_token_ids[-len(ids):])!=ids: raise ValueError("Candidate suffix changed")
                if list(r.outputs[0].token_ids) not in ([],[eos]): raise ValueError("Unexpected generated content during direct scoring")
                probs=[float(row[tok].logprob) for row,tok in zip(r.prompt_logprobs[-len(ids):],ids,strict=True)]
                dest=outputs[owner]
                dest["raw"].append(dict(text=t,ids=ids,token_logprobs=probs,logprob=sum(probs)))
                dest["input_tokens"]+=len(r.prompt_token_ids)
                dest["output_tokens"]+=len(r.outputs[0].token_ids)
                dest["engine_control_tokens"]+=len(r.outputs[0].token_ids)
        return outputs
