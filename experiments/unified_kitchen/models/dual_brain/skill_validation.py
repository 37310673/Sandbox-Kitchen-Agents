"""Closed-loop control on independent old-food shifts with identical, correct skill instructions."""
from collections import Counter
from skill_data import DATA,HERE
from experiment import audit,oracle,read,run
from sandbox_replay import save
from deepseek_client import dump

def validate_controller(name,policy):
    folder=HERE/"skill_validation"/name
    folder.mkdir(parents=True,exist_ok=True)
    groups={}
    passed=[]
    for case in read(DATA/"validation_shifts.json"):
        p=folder/(case["id"]+".json.gz")
        if not p.exists():
            save(p,run(case,name,oracle(case),"shuffled",controller=policy))
        record=read(p)
        passed.append(audit(case,record)["passed"])
        for segment in record["segments"]:
            key=segment["skill"].split("(")[0]
            counts=groups.setdefault(key,Counter())
            counts["completed"]+=int(segment["done"])
            counts["attempts"]+=1
    dump(folder/"summary.json",dict(episodes=len(passed),passed=sum(passed),skills=groups))
    print(name,"held-out closed loop",sum(passed),"/",len(passed),flush=True)

if __name__=="__main__":
    from cnn_skill import Policy
    validate_controller("cnn",Policy())
