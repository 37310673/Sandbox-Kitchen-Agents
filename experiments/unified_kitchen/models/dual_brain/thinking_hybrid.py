"""Evaluate the frozen thinking planner with the three trained skill controllers."""
import argparse

from brain import check_freeze, decode, messages
from deepseek_client import dump
from experiment import HERE, SK, cases, dest, public_state, read
from hybrid import cache_file, evaluate, pending_requests, serve
from thinking_brain import ACTOR, FOLDER, digest, predictor
from training_leakage_audit import digest as file_digest

LOWERS = ("cnn", "valen-4b", "valen-9b")
STUDY = HERE / "runs" / "thinking_hybrids"


def weights(lower):
    base = HERE/"weights"/lower
    if lower == "cnn":
        return base/"best.pt", read(base/"training.json")["weights_sha256"]
    info = read(base/"evaluated_checkpoint.json")
    return base/(info["stage"]+".safetensors"), info["weights_sha256"]


def initialize():
    check_freeze()
    frozen = read(FOLDER/"freeze.json")
    if len(frozen["validation"]) != 6 or not all(frozen["validation"].values()) or frozen["design_sha256"] != file_digest(FOLDER/"design.json"):
        raise ValueError("Thinking planner validation freeze differs")
    registered = read(FOLDER/"design.json")["sha256"]
    for name, checksum in registered.items():
        if file_digest((SK if name == "protocol.json" else HERE)/name) != checksum:
            raise ValueError("Frozen planner source differs: " + name)
    hashes = {}
    for lower in LOWERS:
        path, checksum = weights(lower)
        if file_digest(path) != checksum:
            raise ValueError("Controller weights differ: " + lower)
        hashes[lower] = checksum
    design = {"planner_design":frozen["design_sha256"], "checkpoints":hashes,
              "source_sha256":{name:file_digest(HERE/name) for name in
                               ("thinking_hybrid.py","hybrid.py","valen_skill.py","cnn_skill.py","skill_data.py")},
              "evaluation":"All 16 base and 24 hard orders, native and shuffled for each controller. Previously evaluated orders.",
              "reuse":"Exact planner messages under the frozen thinking configuration. New model inputs are answered on the course GPU. Controllers receive the current skill only. No training or API calls."}
    STUDY.mkdir(parents=True,exist_ok=True)
    path = STUDY/"design.json"
    if path.exists() and read(path) != design:
        raise ValueError("Hybrid study registration changed")
    dump(path,design)
    for split in ("test","hard"):
        for order in ("native","shuffled"):
            for case in cases(split):
                record = read(dest(ACTOR,split,order,case))
                for call in record["calls"]:
                    state = record["frames"][call["tick"]]["state"]
                    msg = messages(call["request"], public_state(state), list(state["sites"]), call["reason"], order)
                    key = digest(msg)
                    receipt = call["receipt"]
                    if key != receipt["messages_sha256"] or decode(receipt["text"]) != call["output"]:
                        raise ValueError("Seed planner response differs: "+case["id"])
                    target = cache_file("replies",ACTOR,key)
                    if target.exists():
                        continue
                    target.parent.mkdir(parents=True,exist_ok=True)
                    dump(target, receipt)


def remaining(lower):
    return sum(not dest(ACTOR+"-"+lower,sp,order,c).exists() for sp in ("test","hard")
               for order in ("native","shuffled") for c in cases(sp))


def execute(lower):
    if not remaining(lower):
        return
    p, checksum = weights(lower)
    if file_digest(p) != checksum or read(STUDY/"design.json")["checkpoints"][lower] != checksum:
        raise ValueError("Controller checkpoint differs: "+lower)
    if lower == "cnn":
        from cnn_skill import Policy
        policy = Policy()
    else:
        from valen_skill import Valen
        policy = Valen(lower.split("-")[-1])
        policy.restore(p.stem)
        policy.model.eval()
        policy.enable_eval_cache(p.stem)
    evaluate(ACTOR, lower, policy)


def respond():
    waiting = pending_requests(ACTOR)
    if not waiting:
        return
    print("New thinking planner observations", len(waiting), flush=True)
    generate = predictor()
    def predict(msg):
        result = generate(msg)
        if result["messages_sha256"] != digest(msg):
            raise ValueError("Planner input differs")
        return result
    serve(ACTOR, predict)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("initialize", "respond", "remaining", *LOWERS))
    action = parser.parse_args().action
    if action == "initialize":
        initialize()
    elif action == "respond":
        respond()
    elif action == "remaining":
        print(sum(remaining(lower) for lower in LOWERS))
    else:
        execute(action)
