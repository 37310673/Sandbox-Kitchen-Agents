"""Independent old-ingredient shifts; collect public, one-skill observations and native demonstrations."""
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
from random import Random
from experiment import HERE, cases, run, oracle, audit, public_state, start
from hard_cases import OLD, layout
from sandbox_recipes import item, receipt
from sandbox_observation import draw_rgb
from skill_dsl import FOODS
from sandbox_replay import save,read

DATA=HERE/"skill_dataset"
GRIDS=(
    ("########","#......#","#......#","#......#","########"),
    ("#########","#.......#","#....#..#","#.......#","#########"),
    ("#######","#.....#","#..#..#","#.....#","#.....#","#######"),
    ("#########","#.......#","#.......#","#..#....#","#########"),
)
def fingerprint(obj):
    return hashlib.sha256(json.dumps(obj,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def geometry(lvl):
    return fingerprint([lvl[k] for k in ("grid","sites","spawn","facing")])

def shifts(part):
    rng=Random(8401 if part=="train" else 8402)
    count=132 if part=="train" else 18
    rows=[]
    for i in range(count):
        foods=rng.sample(list(OLD),2)
        mode=i%12
        # Short preparations are interleaved with long timed controls and fire recovery.
        f=[item(foods[0],chopped=mode in (1,3,8),cook="cooked" if mode in (2,3,10) else "raw")]
        if mode in (3,5,7,9):f.append(item(foods[1],chopped=mode in (5,9)))
        if mode==11:
            target={"event":"fire_started"}
            req="Controlled pan alarm drill using one beef portion."
        elif mode in (0,2,5,8):
            target=receipt([],f)
            req="Training soup: "+json.dumps(f,sort_keys=True)
        else:
            target=receipt(f)
            req="Training plate: "+json.dumps(f,sort_keys=True)
        label=f"{part}-{i:03}"
        # Separate layout positions for training and validation. Repeated physical targets
        # within training have independent observations and globally unique shift tickets.
        mi=i%3 if part=="train" else 3
        seed=(7100+mi if part=="train" else 8100+i%2)
        lvl=layout(GRIDS[mi],OLD,seed,f"{label}. {req}",f"skill-{part}-map-{seed}",horizon=260)
        case=dict(id=label,level=lvl,expected=target)
        if mode==7:case["opening"]="pan_fire"
        rows.append(case)
    return rows

def observation(skill,s,menu,*,include_png=True):
    physical=public_state(s)
    physical.pop("deliveries")
    # Keep layout and orientation, and remove all ticket fields before serialization.
    physical.update(grid=s["grid"],sites=s["sites"])
    text="Current skill: "+str(skill)+"\n"+json.dumps(physical,separators=(",",":"))
    out=dict(skill=str(skill),text=text,menu=[o["value"] for o in menu])
    if include_png:
        png=draw_rgb(s)
        digest=hashlib.sha256(png).hexdigest()
        p=DATA/"images"/(digest+".png")
        if not p.exists():p.write_bytes(png)
        out["png_sha256"]=digest
    return out

def build(part):
    (DATA/"images").mkdir(parents=True,exist_ok=True)
    rows=shifts(part)
    save(DATA/(part+"_shifts.json"),rows)
    final=DATA/(part+".jsonl.gz")
    temp=final.with_suffix(".partial")
    n=0
    with gzip.GzipFile(filename=str(temp),mode="wb",mtime=0) as writer:
        for case in rows:
            def collect(skill,s,initial,menu,choice):
                nonlocal n
                row=observation(skill,s,menu)
                row.update(shift=case["id"],tick=s["tick"],target=choice)
                writer.write((json.dumps(row,separators=(",",":"))+"\n").encode())
                n+=1
            r=run(case,"skill-teacher",oracle(case),"shuffled",observe=collect)
            path=DATA/"replays"/part/(case["id"]+".json.gz")
            save(path,r)
            if not audit(case,read(path))["passed"]:raise ValueError(case["id"])
    temp.replace(final)
    print(part,len(rows),n,flush=True)

if __name__=="__main__":
    for split in ("train","validation"):build(split)
    from training_leakage_audit import verify
    verify()
