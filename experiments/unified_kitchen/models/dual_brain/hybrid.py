"""Exact-message planner cache separates large GPU model loads. Missing observations are queued verbatim."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from time import perf_counter
from brain import messages,check_freeze,decode
from deepseek_client import ask,dump
from experiment import HERE,SK,cases,read,run,save_run,dest,audit

class NeedsPlan(Exception):pass

def cache_file(group,brain,key):
    return HERE/"planner_cache"/brain/group/(key+".json")

def verify_receipts(brain,record):
    from experiment import public_state
    verified=0
    for call in record["calls"]:
        state=record["frames"][call["tick"]]["state"]
        msg=messages(call["request"],public_state(state),list(state["sites"]),call["reason"],record["ordering"])
        key=sha256(json.dumps(msg,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
        receipt=call["receipt"]
        if key!=receipt["key"] or call["seconds"]!=receipt["seconds"]:
            raise ValueError("Planner receipt differs from the recorded public observation")
        path=cache_file("replies",brain,key)
        if path.exists():
            raw=read(path)
            if (decode(raw["text"]),raw["seconds"],raw.get("model"),raw.get("cost_cny",0))!=(
                    call["output"],receipt["seconds"],receipt["model"],receipt["cost_cny"]):
                raise ValueError(f"Archived planner response differs at {key}")
            if "messages" in raw and raw["messages"]!=msg:
                raise ValueError(f"Archived API request differs at {key}")
            verified+=1
    return verified

def pending_requests(brain):
    folder=HERE/"planner_cache"/brain/"requests"
    return [file for file in sorted(folder.glob("*.json")) if not cache_file("replies",brain,file.stem).exists()]

def serve(brain,model=None):
    for file in pending_requests(brain):
        key=file.stem
        out=cache_file("replies",brain,key)
        if out.exists():continue
        msg=read(file)
        res=model(msg) if model else ask("hybrid-"+key,msg,300)
        out.parent.mkdir(parents=True,exist_ok=True)
        dump(out,res)

def evaluate(brain,lower,policy,live=False,local=None):
    check_freeze()
    actor=brain+"-"+lower
    passed=0
    waiting=0
    for sp in ("test","hard"):
        for order in ("native","shuffled"):
            for c in cases(sp):
                out=dest(actor,sp,order,c)
                if out.exists():
                    passed+=audit(c,read(out))["passed"]
                    continue
                receipts=[]
                def think(req,s,sites,reason,idx,ordering):
                    msg=messages(req,s,sites,reason,ordering)
                    key=sha256(json.dumps(msg,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
                    inp=cache_file("requests",brain,key)
                    inp.parent.mkdir(parents=True,exist_ok=True)
                    if inp.exists() and read(inp)!=msg: raise ValueError("Planner input collision")
                    if not inp.exists():dump(inp,msg)
                    reply=cache_file("replies",brain,key)
                    if not reply.exists():
                        if not live:raise NeedsPlan()
                        if brain=="deepseek":res=ask("hybrid-"+key,msg,300)
                        elif local is not None:res=local(msg)
                        else:raise ValueError("Qwen local planner missing")
                        reply.parent.mkdir(parents=True,exist_ok=True)
                        dump(reply,res)
                    res=read(reply)
                    receipts.append(dict(key=key,seconds=res["seconds"],model=res.get("model"),cost_cny=res.get("cost_cny",0)))
                    return decode(res["text"])
                try:r=run(c,actor,think,order,controller=policy)
                except NeedsPlan:
                    waiting+=1
                    continue
                for call,receipt in zip(r["calls"],receipts,strict=True):
                    call.update(seconds=receipt["seconds"],receipt=receipt)
                passed+=save_run(c,actor,sp,order,r)["passed"]
    print(actor,"passed",passed,"pending",waiting,flush=True)
    return waiting

def seed(brain):
    """Reuse a planner answer only if its original full public prompt is byte-identical."""
    from experiment import public_state
    for sp in ("test","hard"):
        for order in ("native","shuffled"):
            for c in cases(sp):
                p=dest(brain,sp,order,c)
                if not p.exists():continue
                r=read(p)
                for call in r["calls"]:
                    state=r["frames"][call["tick"]]["state"]
                    msg=messages(call["request"],public_state(state),list(state["sites"]),call["reason"],order)
                    key=sha256(json.dumps(msg,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
                    out=cache_file("replies",brain,key)
                    if out.exists():continue
                    receipt=call["receipt"]
                    if brain=="deepseek":
                        ident=f"deepseek-{order}-{c['id']}-{r['calls'].index(call)}"
                        result=read(HERE/"api_receipts"/(ident+".json"))
                        if result["messages"]!=msg:raise ValueError("Seed prompt differs")
                    else:
                        result=dict(text=json.dumps(call["output"]) if not isinstance(call["output"],str) else call["output"],**receipt)
                    out.parent.mkdir(parents=True,exist_ok=True)
                    dump(out,result)

if __name__=="__main__":
    p=ArgumentParser()
    p.add_argument("brain",choices=["deepseek","qwen35"])
    p.add_argument("action",choices=["seed","serve","eval"])
    p.add_argument("--lower",default="cnn",choices=["cnn","valen-4b","valen-9b"])
    p.add_argument("--live",action="store_true")
    a=p.parse_args()
    if a.action=="seed":seed(a.brain)
    elif a.action=="serve":
        if a.brain=="deepseek":serve(a.brain)
        elif pending_requests(a.brain):
            from local_brain import make_local
            serve(a.brain,make_local(a.brain))
    else:
        if a.lower=="cnn":
            from cnn_skill import Policy
            policy=Policy()
        else:
            from valen_skill import Valen
            from training_leakage_audit import digest
            policy=Valen(a.lower.split("-")[-1])
            manifest=read(policy.out/"evaluated_checkpoint.json")
            stage=manifest["stage"]
            if digest(policy.out/(stage+".safetensors"))!=manifest["weights_sha256"]:
                raise ValueError("Evaluated checkpoint digest mismatch")
            policy.restore(stage)
            policy.model.eval()
            policy.enable_eval_cache(stage)
        local=None
        if a.live and a.brain=="qwen35":
            if a.lower!="cnn":raise ValueError("Two large models require separate GPU passes")
            from local_brain import make_local
            local=make_local(a.brain)
            serve(a.brain,local)
        evaluate(a.brain,a.lower,policy,a.live,local)
