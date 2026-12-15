"""Station-by-station cloud control on the frozen base probe, matching its physical clock."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from time import perf_counter
from brain import check_freeze,decode
from deepseek_client import ask
from experiment import audit,cases,dest,read,save_run,start,revision_due
from sandbox_replay import advance,choices,finish
from sandbox_models import make_prompt,PROMPT

def one(case,split,order):
    actor="deepseek-direct"
    p=dest(actor,split,order,case)
    if p.exists():return audit(case,read(p))
    started=perf_counter()
    game,r=start(case,actor,order)
    req=case["level"]["request"]
    changed=False
    count=0
    while not game.done:
        s=game.snapshot()
        if not changed and revision_due(case,s):
            changed=True
            req=case["revision"]["request"]
        s["request"]=req
        options=choices(game,case["id"],order)
        vals=[v["value"] for v in options]
        messages=[{"role":"system","content":PROMPT["system"]+' Return JSON of the form {"action":"station:verb"}.'},
                  {"role":"user","content":make_prompt(s,options,r["decisions"])}]
        receipts=[]
        choice=None
        for attempt in range(2):
            ident=f"direct-{order}-{case['id']}-{count}-{attempt}"
            res=ask(ident,messages,40)
            out=decode(res["text"])
            choice=out.get("action") if isinstance(out,dict) else None
            receipts.append(dict(id=res.get("ledger_id",ident),seconds=res["seconds"],cost_cny=res["cost_cny"]))
            if choice in vals: break
            messages[-1]["content"]+=PROMPT["retry_suffix"]
        advance(game,r,choice if choice in vals else "wait",dict(receipts=receipts,request=req,fallback=choice not in vals),
                1000*sum(x["seconds"] for x in receipts))
        count+=1
    finish(game,r)
    r.update(revised=changed,stop="delivered" if game.deliveries else "deadline",
             episode_wall_seconds=round(perf_counter()-started,6))
    result=save_run(case,actor,split,order,r)
    print(case["id"],order,result,flush=True)
    return result

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--split",default="test",choices=["test","hard"])
    p.add_argument("--order",default="native",choices=["native","shuffled"])
    a=p.parse_args()
    check_freeze()
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda c:one(c,a.split,a.order),cases(a.split)))
