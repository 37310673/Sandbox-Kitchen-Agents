"""Budget Qwen's reasoning separately from its final JSON plan. Keep only the final model answer."""
from hashlib import sha256
import json
from pathlib import Path
from time import perf_counter

from brain import check_freeze, decode, messages
from deepseek_client import dump
from experiment import HERE, SK, audit, cases, dest, read, run, save_run
from local_brain import checkpoint

ACTOR = "qwen35-thinking"
FOLDER = HERE / "runs" / ACTOR
THOUGHT_LIMIT = 768
ANSWER_LIMIT = 300


def digest(value):
    return sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def predictor():
    from transformers import AutoTokenizer
    from vllm import LLM, SamplingParams
    spec, path, identity = checkpoint("qwen4_35b_ms")
    tok = AutoTokenizer.from_pretrained(path, local_files_only=True)
    close = tok.encode("</think>", add_special_tokens=False)
    if len(close) != 1 or close[0] == tok.unk_token_id:
        raise ValueError("Tokenizer lacks a dedicated thinking terminator")
    runtime = dict(spec["vllm_kwargs"], kv_cache_memory_bytes=536870912, max_model_len=3072,
                   max_num_seqs=1, max_num_batched_tokens=1024, limit_mm_per_prompt={"image":0, "video":0})
    model = LLM(model=str(path), tokenizer=str(path), tensor_parallel_size=1, **runtime)
    reasoning = SamplingParams(temperature=0, max_tokens=THOUGHT_LIMIT, stop_token_ids=close)
    answer = SamplingParams(temperature=0, max_tokens=ANSWER_LIMIT)
    single = lambda prefix, params: model.generate([{"prompt_token_ids":prefix}], params, use_tqdm=False)[0].outputs[0]

    def predict(msgs):
        t = perf_counter()
        tokenized = tok.apply_chat_template(msgs, tokenize=True, add_generation_prompt=True, enable_thinking=True)
        ids = list(tokenized["input_ids"] if hasattr(tokenized,"keys") else tokenized)
        if "<think>" not in tok.decode(ids[-20:], skip_special_tokens=False) or "</think>" in tok.decode(ids[-10:], skip_special_tokens=False):
            raise ValueError("Model template did not open reasoning")
        thought = single(ids, reasoning)
        tokens = list(thought.token_ids)
        original_tokens = len(tokens)
        ended = thought.stop_reason == close[0] or bool(tokens and tokens[-1] == close[0])
        if tokens and tokens[-1] in (close[0],tok.eos_token_id):
            tokens.pop()
        prefix = ids + tokens + close + tok.encode("\n\n", add_special_tokens=False)
        if len(prefix)+ANSWER_LIMIT > runtime["max_model_len"]:
            raise ValueError("Input plus answer exceeds the registered context")
        result = single(prefix, answer)
        return {"text":result.text, "model":identity, "seconds":round(perf_counter()-t,6),
                "messages_sha256":digest(msgs), "reasoning_closed_by_model":ended,
                "reasoning_finish_reason":thought.finish_reason,
                "reasoning_token_sha256":digest(tokens), "usage":{"input_tokens":len(ids),
                "reasoning_tokens":original_tokens,"answer_tokens":len(result.token_ids)}}
    return predict


def register(name, value):
    existing = FOLDER / name
    if existing.exists():
        if read(existing) != value:
            raise ValueError("Different registered version: " + name)
        return
    dump(existing, value)


def evaluate():
    check_freeze()
    FOLDER.mkdir(parents=True, exist_ok=True)
    files = [Path(__file__), HERE/"planner_prompt.txt", HERE/"local_brain.py", HERE/"brain.py",
             HERE/"skill_dsl.py", HERE/"scripted_cerebellum.py", HERE/"experiment.py", SK/"protocol.json", HERE/"hard_protocol.json"]
    register("design.json", {"condition":"Original model, frozen skill messages, greedy decoding and native script.",
        "intervention":"Enable the checkpoint thinking template; allow up to 768 reasoning tokens, append the thinking terminator if needed and allow 300 tokens for the final plan.",
        "max_plans_per_episode":4, "max_engine_passes_per_plan":2, "context_limit":3072,
        "selection":"Match the original 6/6 native validation before scoring previously used 16 base and 24 hard cases in both orders.",
        "scope":"Exploratory retest. No private recipe labels or future revisions enter the model.",
        "sha256":{p.name:sha256(p.read_bytes()).hexdigest() for p in files}})
    predict = predictor()
    for split in ("validation","test","hard"):
        scores = {}
        for order in (("native",) if split=="validation" else ("native","shuffled")):
            for case in cases(split):
                file = dest(ACTOR, split, order, case)
                if not file.exists():
                    receipts = []
                    def think(req,s,sites,reason,i,ordering):
                        receipt = predict(messages(req,s,sites,reason,ordering))
                        receipts.append(receipt)
                        return decode(receipt["text"])
                    record = run(case, ACTOR, think, order)
                    for call,receipt in zip(record["calls"],receipts,strict=True):
                        call.update(receipt=receipt,seconds=receipt["seconds"])
                    save_run(case, ACTOR, split, order, record)
                scores[order+"/"+case["id"]] = audit(case, read(file))["passed"]
                print(split,order,case["id"],scores[order+"/"+case["id"]],flush=True)
        register(split+"_scores.json",scores)
        if split=="validation":
            if not all(scores.values()):
                print("Validation gate not met",flush=True)
                return
            register("freeze.json", {"validation":scores,
                     "design_sha256":sha256((FOLDER/"design.json").read_bytes()).hexdigest()})


if __name__ == "__main__":
    evaluate()
