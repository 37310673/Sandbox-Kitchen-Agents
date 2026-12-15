"""Verify the data read by the model, its image hashes and disjoint fixed kitchen geometries."""
from collections import Counter
import gzip
import hashlib
import json
from skill_data import DATA,HERE,geometry
from experiment import cases,read
from skill_dsl import LIMIT

def digest(p):
    result=hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):
            result.update(chunk)
    return result.hexdigest()

def verify():
    probe=cases("test")+cases("validation")+cases("hard")
    seen_maps={geometry(c["level"]) for c in probe}
    seen_orders={c["level"]["request"] for c in probe}
    report={"reference_files":{},"splits":{}}
    from skill_dsl import SK
    for p in (SK/"protocol.json",HERE/"hard_protocol.json"):
        report["reference_files"][p.name]=digest(p)
    for split in ("train","validation"):
        file=DATA/(split+".jsonl.gz")
        shifts_file=DATA/(split+"_shifts.json")
        episodes=read(shifts_file)
        layouts={geometry(c["level"]) for c in episodes}
        requests={c["level"]["request"] for c in episodes}
        if layouts & seen_maps or requests & seen_orders:raise ValueError("Layouts or orders overlap")
        seen_maps.update(layouts)
        seen_orders.update(requests)
        scans=Counter()
        skills=Counter()
        images=set()
        n=0
        for raw in [shifts_file.read_bytes()]:
            if any(k in raw.lower() for k in (b"spinach",b"chicken",b"fish")):raise ValueError("Shift leakage")
        with gzip.open(file,"rb") as f:
            for raw in f:
                for name in ("spinach","chicken","fish"):
                    scans[name]+=raw.lower().count(name.encode())
                row=json.loads(raw)
                if row["target"] not in row["menu"] or "request" in row["text"] or "customer" in row["text"].lower():
                    raise ValueError("Malformed observation")
                images.add(row["png_sha256"])
                skills[row["skill"].split("(")[0]]+=1
                n+=1
        if any(scans.values()) or skills.keys()!=LIMIT.keys():raise ValueError((scans,skills))
        for h in images:
            if digest(DATA/"images"/(h+".png"))!=h:raise ValueError("Image hash mismatch")
        segments=sum(len(read(DATA/"replays"/split/(c["id"]+".json.gz"))["segments"]) for c in episodes)
        report["splits"][split]=dict(shifts=len(episodes),segments=segments,steps=n,unique_images=len(images),
            dataset_sha256=digest(file),shifts_sha256=digest(shifts_file),forbidden_occurrences=scans,
            by_skill=skills,layout_sha256=sorted(layouts),overlapping_layouts=0,overlapping_orders=0)
    from deepseek_client import dump
    dump(HERE/"training_leakage_audit.json",report)
    print(json.dumps(report["splits"]),flush=True)
    return report

def compare_order_targets():
    from deepseek_client import dump
    from sandbox_recipes import same_receipt
    from skill_dsl import SK
    train=read(DATA/"train_shifts.json")

    def same_target(left,right):
        if "event" in left or "event" in right:
            return left==right
        return same_receipt(left,right)

    splits={}
    for split,episodes in (("test",cases("test")),("hard",cases("hard")),
                           ("planner_validation",cases("validation")),("skill_validation",read(DATA/"validation_shifts.json"))):
        outcomes=[]
        for case in episodes:
            matching=[c["id"] for c in train if same_target(c["expected"],case["expected"])]
            outcomes.append(dict(id=case["id"],expected=case["expected"],matching_train_shifts=matching))
        splits[split]=dict(cases=len(outcomes),seen_final_target=sum(bool(c["matching_train_shifts"]) for c in outcomes),
                           outcomes=outcomes)
    report=dict(training_shifts_sha256=digest(DATA/"train_shifts.json"),base_protocol_sha256=digest(SK/"protocol.json"),
                hard_protocol_sha256=digest(HERE/"hard_protocol.json"),splits=splits)
    dump(HERE/"order_overlap_audit.json",report)
    return report

if __name__=="__main__":
    import argparse
    args=argparse.ArgumentParser()
    args.add_argument("--orders",action="store_true")
    if args.parse_args().orders:
        report=compare_order_targets()
        print({k:(v["seen_final_target"],v["cases"]) for k,v in report["splits"].items()})
    else:verify()
