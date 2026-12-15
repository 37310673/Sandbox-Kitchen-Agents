"""BF16 native Valen LoRA and decision-head SFT, validation early stopping and one DAgger round."""
import argparse
from collections import Counter
from contextlib import nullcontext
import gzip
import json
from pathlib import Path
import random
import resource
from time import perf_counter
from unittest.mock import patch
import torch
from torch.nn import functional as F
from safetensors.torch import load_file,save_file
from transformers import AutoModel
from skill_data import DATA,HERE,OLD,observation,shifts
from experiment import oracle,run,read
from scripted_cerebellum import action as teacher
from deepseek_client import dump
from training_leakage_audit import digest
from sandbox_observation import draw_rgb
from hashlib import sha256

ROOT=HERE.parents[3]
MODEL4="9b0cacc976d7fb72f252ee1adb1564f5f15e462c"
BATCH=2
ACCUM=4
SEED=9245

def load_rows(split):
    file=DATA/(split+".jsonl.gz")
    audit=read(HERE/"training_leakage_audit.json")["splits"][split]
    if digest(file)!=audit["dataset_sha256"]:raise ValueError("Dataset digest changed")
    with gzip.open(file,"rb") as f:return [json.loads(line) for line in f]

class Valen:
    def __init__(self,size):
        from valen.modeling.factory import build_compiler,build_model
        folder=ROOT/"cache/model"/(MODEL4 if size=="4b" else "valen-decision-1.5-9b")
        if size=="9b":
            import hashlib
            registration=read(HERE/"valen_9b_provenance.json")
            for file in registration["files"]:
                path=folder/file["name"]
                if path.stat().st_size!=file["bytes"]:raise ValueError("9B snapshot size mismatch")
                # The SSH staging pass hashes complete LFS shards before atomic installation.
                if file["algorithm"]=="git-blob-sha1":
                    h=hashlib.sha1(b"blob "+str(file["bytes"]).encode()+b"\0"+path.read_bytes())
                    if h.hexdigest()!=file["digest"]:raise ValueError("9B source digest mismatch")
        cfg=dict(architecture="qwen",model_path=str(folder),stage="joint",dtype="bf16",device="cuda",
                 attn_implementation="sdpa",finetuning_type="lora",lora_rank=8,lora_alpha=16,
                 gradient_checkpointing=True,qwen_execution="shared_state",max_length=4096)
        torch.manual_seed(SEED)
        self.out=HERE/"weights"/("valen-"+size)
        self.out.mkdir(parents=True,exist_ok=True)
        self.compiler=build_compiler(cfg,DATA/"images")
        factory=AutoModel.from_pretrained
        def stream(*args,**kwargs):
            return factory(*args,**dict(kwargs,device_map={"":"cuda:0"},low_cpu_mem_usage=True))
        with patch.object(AutoModel,"from_pretrained",side_effect=stream):
            self.model=build_model(cfg)
        for name,param in self.model.named_parameters():
            param.requires_grad_(name.startswith("head.") or ".lora_" in name)
        self.trainable={n:p for n,p in self.model.named_parameters() if p.requires_grad}
        if not any("lora_" in name for name in self.trainable) or not any(n.startswith("head.") for n in self.trainable):
            raise ValueError("Native head or LoRA missing")
        trainable_counts=Counter()
        for name,p in self.trainable.items():
            group="native_head" if name.startswith("head.") else "lora"
            trainable_counts[group]+=p.numel()
        dump(self.out/"model_identity.json",dict(size=size,revision=MODEL4 if size=="4b" else registration["revision"],
            config_sha256=digest(folder/"config.json"),device=torch.cuda.get_device_name(),
            backbone_dtypes=sorted({str(p.dtype) for p in self.model.backbone.parameters()}),
            trainable_parameters=trainable_counts,gradient_checkpointing=cfg["gradient_checkpointing"],
            lora_rank=cfg["lora_rank"],lora_alpha=cfg["lora_alpha"],low_cpu_mem_usage=True))
        self.image_dir=DATA/"images"
        self.eval_dir=self.out/"inference_images"
        self.eval_dir.mkdir(exist_ok=True)
        self.eval_compiler=build_compiler(cfg,self.eval_dir)
        self.eval_cache=None
        self.last_measurement=None

    def enable_eval_cache(self,stage="final"):
        # Separate GPU passes revisit identical states while waiting for planner replies.
        # Only the finished checkpoint can serve cached actions.
        signature=digest(self.out/(stage+".safetensors"))+"-"+digest(Path(__file__))[:12]
        self.eval_cache=self.out/"evaluation_cache"/signature
        self.eval_cache.mkdir(parents=True,exist_ok=True)

    def compile(self,row,compiler=None):
        menu=row["menu"]
        req=dict(state={"messages":[{"role":"user","content":[{"type":"text","text":row["text"]},
                   {"type":"image_url","image_url":{"url":row["png_sha256"]+".png"}}]}]},
                 questions={"station":{"type":"choice","instructions":"Choose the next station action for the current skill.",
                   "criteria":{v:v.replace(":take"," pick up or place").replace(":use"," use") for v in menu}}})
        item=(compiler or self.compiler).compile({"request":req})
        if list(item.questions[0].keys)!=menu:raise ValueError("Menu order differs")
        return item

    def loss(self,rows):
        logits=self.model.forward_state_batch([self.compile(r) for r in rows],max_tokens=4096)
        return torch.stack([-z[0].float().log_softmax(-1)[r["menu"].index(r["target"])] for r,z in zip(rows,logits,strict=True)]).mean()

    @torch.no_grad()
    def validation(self,rows):
        self.model.eval()
        return sum(self.loss(rows[i:i+BATCH]).item()*len(rows[i:i+BATCH]) for i in range(0,len(rows),BATCH))/len(rows)

    def checkpoint(self,name):
        file=self.out/(name+".safetensors")
        tmp=file.with_suffix(".tmp")
        save_file({k:p.detach().cpu().contiguous() for k,p in self.trainable.items()},str(tmp))
        tmp.replace(file)

    def restore(self,name):
        state=load_file(str(self.out/(name+".safetensors")))
        if set(state)!=set(self.trainable):raise ValueError("Checkpoint keyed to another model")
        self.model.load_state_dict(state,strict=False)

    @torch.inference_mode()
    def __call__(self,skill,s,initial,menu):
        tick=perf_counter()
        self.last_measurement=None
        row=observation(skill,s,menu,include_png=False)
        png=draw_rgb(s)
        row["png_sha256"]=sha256(png).hexdigest()
        if self.eval_cache:
            key=sha256(json.dumps(row,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
            receipt=self.eval_cache/(key+".json")
            if receipt.exists():
                cached=read(receipt)
                if cached["choice"] not in row["menu"]:raise ValueError("Invalid cached action")
                self.last_measurement=dict(input_sha256=key,first_compute_ms=cached["first_compute_ms"],cached=True)
                return cached["choice"]
        p=self.eval_dir/(row["png_sha256"]+".png")
        if not p.exists():p.write_bytes(png)
        item=self.compile(row,self.eval_compiler)
        z=self.model.forward_state_batch([item],max_tokens=4096)[0][0]
        selected=row["menu"][int(z.argmax())]
        if self.eval_cache:
            ms=round((perf_counter()-tick)*1000,5)
            dump(receipt,dict(choice=selected,first_compute_ms=ms))
            self.last_measurement=dict(input_sha256=key,first_compute_ms=ms,cached=False)
        return selected

def smoke(net,rows):
    t=perf_counter()
    torch.cuda.reset_peak_memory_stats()
    net.model.train()
    net.loss(rows[:1]).backward()
    groups={key:sum(float(p.grad.float().square().sum().item()) for n,p in net.trainable.items()
                if key in n and p.grad is not None)**.5 for key in ("head.","lora_")}
    if min(groups.values())<=0:raise ValueError("No update path through both parameter groups")
    net.model.zero_grad(set_to_none=True)
    net.model.eval()
    with torch.inference_mode():
        item=net.compile(rows[0])
        torch.cuda.synchronize()
        tick=perf_counter()
        for _ in range(3):net.model.forward_state_batch([item],max_tokens=4096)
        torch.cuda.synchronize()
    meta=dict(peak_vram_bytes=torch.cuda.max_memory_allocated(),peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
              inference_ms=(perf_counter()-tick)*1000/3,seconds=perf_counter()-t,grad_norm=groups,
              device=torch.cuda.get_device_name(),trainable=sum(p.numel() for p in net.trainable.values()))
    dump(net.out/"smoke.json",meta)
    print("smoke",meta,flush=True)

def fit(net,rows,val,stage,epochs,lr):
    meta=net.out/(stage+".json")
    if meta.exists():
        stored=read(meta)
        if digest(net.out/(stage+".safetensors"))!=stored["weights_sha256"]:raise ValueError("Weight digest differs")
        net.restore(stage)
        return
    best=net.validation(val)
    net.checkpoint(stage)
    history=[]
    rng=random.Random(SEED)
    opt=torch.optim.AdamW(net.trainable.values(),lr=lr,weight_decay=.01)
    for ep in range(epochs):
        order=list(range(len(rows)))
        rng.shuffle(order)
        net.model.train()
        for i in range(0,len(rows),BATCH*ACCUM):
            ids=order[i:i+BATCH*ACCUM]
            opt.zero_grad(set_to_none=True)
            for k in range(0,len(ids),BATCH):
                group=[rows[j] for j in ids[k:k+BATCH]]
                (net.loss(group)*len(group)/len(ids)).backward()
            torch.nn.utils.clip_grad_norm_(net.trainable.values(),1.)
            opt.step()
            if i%(BATCH*ACCUM*25)==0: print(stage,ep,i,len(rows),flush=True)
        ce=net.validation(val)
        history.append(dict(epoch=ep+1,ce=ce))
        if ce>=best:break
        best=ce
        net.checkpoint(stage)
    net.restore(stage)
    dump(meta,dict(validation_ce=best,history=history,steps_per_epoch=len(rows),lr=lr,
         weights_sha256=digest(net.out/(stage+".safetensors"))))

def dagger(net):
    from dagger_audit import teacher_reaches,verify
    from experiment import audit
    from sandbox_replay import new_record,save
    from skill_dsl import parse
    folder=net.out/"dagger_full"
    folder.mkdir(exist_ok=True)
    path=folder/"dagger.jsonl.gz"
    if not path.exists():
        rows=[]
        rejected=[]
        net.model.eval()
        for index,c in enumerate(shifts("train")):
            replay=folder/"dagger_replays"/(c["id"]+".json.gz")
            if not replay.exists():
                pilot=net.out/"dagger_replays"/replay.name
                r=read(pilot) if pilot.exists() else run(c,"dagger",oracle(c),controller=net)
                save(replay,r)
            r=read(replay)
            audit(c,r)
            game,_=new_record(c,r["actor"],r["ordering"])
            for d in r["decisions"]:
                trace=d["trace"]
                if "skill" in trace:
                    seg=r["segments"][trace["segment"]]
                    initial=r["frames"][seg["start"]]["state"]
                    skill=parse(seg["skill"],initial["sites"])
                    state=game.snapshot()
                    correct=teacher(skill,state,initial)
                    if correct!=d["choice"]:
                        if teacher_reaches(game,skill,initial):
                            row=observation(skill,state,[{"value":v} for v in d["menu"]])
                            row.update(target=correct,predicted=d["choice"],shift=c["id"],tick=d["tick"])
                            rows.append(row)
                        else:
                            rejected.append(dict(shift=c["id"],tick=d["tick"],skill=str(skill)))
                for move in d["moves"]:game.step(move)
            if index%12==0:print("DAgger shifts",index+1,"corrections",len(rows),flush=True)
        data=b"".join((json.dumps(r)+"\n").encode() for r in rows)
        if any(k.encode() in data.lower() for k in ("spinach","chicken","fish")):raise ValueError("DAgger leakage")
        tmp=path.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(data,mtime=0))
        tmp.replace(path)
        dump(folder/"unrecoverable_states.json",rejected)
    proof=verify(folder)
    if proof["old_training_shifts"]!=len(shifts("train")) or proof["unrecoverable"]:
        raise ValueError("Incomplete or unverified correction set")
    with gzip.open(path,"rb") as f:return [json.loads(line) for line in f]

def finalize(net,train,val):
    manifest=net.out/"evaluated_checkpoint.json"
    if manifest.exists():
        meta=read(manifest)
        if digest(net.out/(meta["stage"]+".safetensors"))!=meta["weights_sha256"]:
            raise ValueError("Evaluated checkpoint digest mismatch")
        net.restore(meta["stage"])
        return meta["stage"]
    net.restore("sft")
    corrections=dagger(net)
    stage="final"
    if (net.out/"final.json").exists() and (net.out/"dagger.jsonl.gz").exists():
        with gzip.open(net.out/"dagger.jsonl.gz","rb") as f:pilot=[json.loads(line) for line in f]
        if pilot!=corrections:stage="final_full"
    fit(net,train+corrections,val,stage,1,7e-6)
    dump(manifest,dict(stage=stage,weights_sha256=digest(net.out/(stage+".safetensors")),
        checked_training_shifts=len(shifts("train")),corrections=len(corrections),
        correction_sha256=digest(net.out/"dagger_full/dagger.jsonl.gz")))
    return stage

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("size",choices=["4b","9b"])
    p.add_argument("--smoke",action="store_true")
    a=p.parse_args()
    train,val=load_rows("train"),load_rows("validation")
    net=Valen(a.size)
    smoke(net,train)
    if not a.smoke:
        fit(net,train,val,"sft",3,2e-5)
        finalize(net,train,val)
