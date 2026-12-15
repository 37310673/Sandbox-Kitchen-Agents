"""Shared text-only planner messages. Every policy sees the same public state and skill grammar."""
import argparse
import hashlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from random import Random
from experiment import HERE, SK, audit, cases, dest, read, run, save_run
from deepseek_client import ask, dump

PROMPT=HERE/"planner_prompt.txt"
FREEZE=HERE/"planner_freeze.json"

def messages(req,state,sites,reason,order):
    sites=list(sites)
    if order=="shuffled":
        Random(str(state["tick"])+req).shuffle(sites)
    info=dict(customer=req,available_stations=sites,state=state,reason=reason)
    return [{"role":"system","content":PROMPT.read_text(encoding="utf8")},
            {"role":"user","content":json.dumps(info,separators=(",",":"))}]

def freeze():
    actor="deepseek"
    evidence={}
    for c in cases("validation"):
        p=dest(actor,"validation","native",c)
        r=read(p)
        evidence[c["id"]]=dict(passed=audit(c,r)["passed"],sha256=hashlib.sha256(p.read_bytes()).hexdigest())
    obj=dict(prompt_sha256=hashlib.sha256(PROMPT.read_bytes()).hexdigest(),validation=evidence,
             base_protocol_sha256=hashlib.sha256((SK/"protocol.json").read_bytes()).hexdigest(),
             hard_protocol_sha256=hashlib.sha256((HERE/"hard_protocol.json").read_bytes()).hexdigest())
    if FREEZE.exists() and read(FREEZE)!=obj:raise ValueError("Frozen prompt registration differs")
    dump(FREEZE,obj)

def check_freeze():
    obj=read(FREEZE)
    for p,key in ((PROMPT,"prompt_sha256"),(SK/"protocol.json","base_protocol_sha256"),(HERE/"hard_protocol.json","hard_protocol_sha256")):
        if hashlib.sha256(p.read_bytes()).hexdigest()!=obj[key]:raise ValueError("Frozen file differs: "+p.name)

def decode(text):
    s=text.strip()
    if s.startswith("```"): s=s.split("\n",1)[-1].rsplit("```",1)[0].strip()
    try:return json.loads(s)
    except ValueError:return s

def run_set(actor,split,order,local=None):
    if split!="validation": check_freeze()
    def one(c):
        path=dest(actor,split,order,c)
        if path.exists():return audit(c,read(path))["passed"]
        receipts=[]
        def think(req,s,sites,reason,index,ordering):
            msgs=messages(req,s,sites,reason,ordering)
            ident=f"{actor}-{order}-{c['id']}-{index}"
            res=ask(ident,msgs,300) if local is None else local(msgs)
            receipts.append({k:res[k] for k in ("id","seconds","usage","cost_cny","model") if k in res})
            return decode(res["text"])
        r=run(c,actor,think,order)
        for call,receipt in zip(r["calls"],receipts,strict=True):
            call["receipt"]=receipt
            call["seconds"]=receipt["seconds"]
        p=save_run(c,actor,split,order,r)["passed"]
        print(actor,c["id"],order,p,flush=True)
        return p
    if local is not None:
        for c in cases(split):one(c)
    else:
        with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(one,cases(split)))

if __name__=="__main__":
    run_set("deepseek","validation","native")
    freeze()
    for sp in ("test","hard"):
        for order in ("native","shuffled"):
            run_set("deepseek",sp,order)
