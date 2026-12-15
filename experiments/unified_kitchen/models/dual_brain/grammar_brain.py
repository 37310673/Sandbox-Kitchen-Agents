"""Prospectively register a constrained-decoding rerun on the existing frozen evaluation."""
import json
from hashlib import sha256
from pathlib import Path

from brain import check_freeze, decode, messages
from deepseek_client import dump
from experiment import HERE, SK, audit, cases, dest, read, run, save_run
from local_brain import make_local
from skill_dsl import FOODS, LIMIT, parse

ACTOR = "qwen35-grammar"
FOLDER = HERE / "runs" / ACTOR


def schema_for_messages(msgs):
    sites = json.loads(msgs[1]["content"])["available_stations"]
    allowed = [f"fetch({food})" for food in sites if food in FOODS]
    allowed.extend(["fry_held(cooked)", "fry_held(fire)"])
    allowed.extend(f"{name}()" for name in LIMIT if name not in {"fetch", "fry_held"})
    for skill in allowed:
        parse(skill, sites)
    return {"type": "object", "properties": {"skills": {"type": "array", "minItems": 1,
            "maxItems": 40, "items": {"type": "string", "enum": sorted(allowed)}}},
            "required": ["skills"], "additionalProperties": False}


def register(name, data):
    path = FOLDER / name
    if path.exists():
        if read(path) != data:
            raise ValueError(f"Registration changed: {path}")
    else:
        dump(path, data)


def evaluate():
    check_freeze()
    FOLDER.mkdir(parents=True, exist_ok=True)
    paths = [Path(__file__), HERE / "planner_prompt.txt", HERE / "local_brain.py",
             HERE / "skill_dsl.py", HERE / "experiment.py", HERE / "scripted_cerebellum.py",
             SK / "protocol.json", HERE / "hard_protocol.json"]
    register("design.json", {"comparison": "Only Qwen35 decoder is constrained to the public skill grammar.",
             "status": "Follow-up designed after the baseline scores were known.",
             "evaluation": "Six native validation cases, followed by both menu orders on 16 base and 24 hard cases.",
             "sha256": {p.name: sha256(p.read_bytes()).hexdigest() for p in paths}})
    predict = make_local("qwen35", schema_for_messages)
    for split in ("validation", "test", "hard"):
        scores = {}
        for order in (("native",) if split == "validation" else ("native", "shuffled")):
            for case in cases(split):
                file = dest(ACTOR, split, order, case)
                if not file.exists():
                    receipts = []
                    def think(req, state, sites, reason, index, ordering):
                        msgs = messages(req, state, sites, reason, ordering)
                        reply = predict(msgs)
                        receipts.append({**reply, "messages_sha256": sha256(json.dumps(msgs,
                            separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()})
                        return decode(reply["text"])
                    record = run(case, ACTOR, think, order)
                    for call, receipt in zip(record["calls"], receipts, strict=True):
                        call.update(receipt=receipt, seconds=receipt["seconds"])
                    save_run(case, ACTOR, split, order, record)
                scores[order + "/" + case["id"]] = audit(case, read(file))["passed"]
                print(split, order, case["id"], scores[order + "/" + case["id"]], flush=True)
        register(split + "_scores.json", scores)


if __name__ == "__main__":
    evaluate()
