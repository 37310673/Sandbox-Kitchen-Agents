"""Run/resume native episodes in batches; always verify against the registered case and actual input."""
import argparse
import base64
from io import BytesIO
import json
import platform
from time import perf_counter

from PIL import Image

from sandbox_cases import HERE, KITCHEN, encoded, sha, validate
from sandbox_chef import RuleChef
from sandbox_models import FrozenHead, PROMPT, PROMPT_PATH, Qwen, csv_menu, legacy_caption, make_prompt, parse, score_result
from sandbox_observation import caption, draw_rgb
from sandbox_replay import advance, choices, finish, new_record, read, sandbox_audit_replay, save

REGISTRATION = HERE / "registration.json"
LOCK = HERE / "freeze.json"


def signatures():
    return {"protocol_sha256": sha((HERE/"protocol.json").read_bytes()), "prompt_sha256": sha(PROMPT_PATH.read_bytes()),
            "model_adapter_sha256": sha((HERE/"sandbox_models.py").read_bytes())}


def register():
    current = signatures()
    if REGISTRATION.exists() and read(REGISTRATION) != current:
        raise ValueError("Protocol or inference changed after registration")
    if not REGISTRATION.exists():
        REGISTRATION.write_bytes(encoded(current))
    return current


def runtime_hashes():
    files = [KITCHEN/n for n in ("sandbox_engine.py","sandbox_recipes.py","sandbox_observation.py")]
    files += [HERE/n for n in ("sandbox_replay.py","sandbox_run.py","sandbox_chef.py","sandbox_models.py")]
    return {f.relative_to(KITCHEN).as_posix():sha(f.read_bytes()) for f in files}


def dest(actor, split, order, case):
    return HERE/"runs"/actor/split/order/(case["id"]+".json.gz")


def audit(rec, case, image_cache=None):
    metrics = sandbox_audit_replay(rec, case)
    if rec["registration"] != register():
        raise ValueError("Run identity changed")
    actor = rec["actor"]
    if actor == "rule":
        return metrics
    for i, row in enumerate(rec["decisions"]):
        state = rec["frames"][row["tick"]]["state"]
        trace = row["trace"]
        options = [{"value": v} for v in row["menu"]]
        if image_cache is None:
            rgb_hash = sha(draw_rgb(state))
        else:
            key = (rec["case_id"],row["tick"],sha(encoded(state)))
            if key not in image_cache:
                image_cache[key] = sha(draw_rgb(state))
            rgb_hash = image_cache[key]
        stored = trace.get("png_base64")
        if stored and sha(base64.b64decode(stored, validate=True)) != trace["rgb_sha256"]:
            raise ValueError("Archived image hash mismatch")
        if trace["rgb_sha256"] != rgb_hash:
            if not stored:
                raise ValueError("RGB input mismatch")
            actual = Image.open(BytesIO(base64.b64decode(stored))).convert("RGB")
            rebuilt = Image.open(BytesIO(draw_rgb(state))).convert("RGB")
            if actual.size != rebuilt.size or actual.tobytes() != rebuilt.tobytes():
                raise ValueError("Rebuilt image differs in pixel space")
        if actor == "qwen35":
            if make_prompt(state, options, rec["decisions"][:i]) != trace["input_text"]:
                raise ValueError("Prompt mismatch")
            calls = trace["calls"]
            if not 1 <= len(calls) <= 2 or (len(calls) == 2 and parse(calls[0]["text"],row["menu"])):
                raise ValueError("Bad retry")
            chosen = parse(calls[-1]["text"],row["menu"])
            if ((chosen is None) != trace["fallback"] or (chosen or "wait") != row["choice"]
                    or (len(calls) == 1 and chosen is None)):
                raise ValueError("Generation/choice mismatch")
        else:
            expected = legacy_caption(state) if actor == "cnn_c" else caption(state)
            values = row["menu"]
            if actor == "cnn_c":
                values = [v for v in values if v in rec["action_vocabulary"]]
            if (expected != trace["input_text"] or values != trace["values"]
                    or score_result(values, trace["scores"]) != row["choice"]):
                raise ValueError("Head input, selection or mask mismatch")
    return metrics


def freeze(db):
    evidence = {}
    for actor in ("rule","cnn_c","a2","qwen35"):
        for order in ("native","shuffled"):
            for case in db["validation"]:
                file = dest(actor,"validation",order,case)
                audit(read(file), case)
                evidence[file.relative_to(HERE).as_posix()] = sha(file.read_bytes())
    frozen = {**register(), "runtime_sha256":runtime_hashes(), "validation_replays": evidence}
    if LOCK.exists() and read(LOCK) != frozen:
        raise ValueError("Frozen validation evidence changed")
    LOCK.write_bytes(encoded(frozen))


def run(actor, split, order, batch, verify=False, policy=None):
    db = read(HERE/"protocol.json")
    validate(db)
    reg = register()
    if split == "test":
        lock = read(LOCK)
        if any(lock[k] != v for k,v in reg.items()) or len(lock["validation_replays"]) != 48:
            raise ValueError("All 48 validation episodes must be frozen before testing")
        if lock["runtime_sha256"] != runtime_hashes():
            raise ValueError("Runtime differs from the validated freeze")
        for rel, expected in lock["validation_replays"].items():
            # Evidence may be collected on another machine; the freeze carries each recorded hash.
            if (HERE/rel).exists() and sha((HERE/rel).read_bytes()) != expected:
                raise ValueError("Validation evidence changed")
    pending = []
    for case in db[split]:
        path = dest(actor,split,order,case)
        if path.exists() or verify:
            rec = read(path)
            if (rec["actor"], rec["ordering"]) != (actor, order):
                raise ValueError("Record filed under incorrect actor/ordering")
            audit(rec, case)
        else:
            pending.append(case)
    if not pending:
        print(actor,split,order,"audited",len(db[split]),flush=True)
        return policy
    if actor != "rule" and policy is None:
        policy = Qwen() if actor == "qwen35" else FrozenHead(actor)
    for offset in range(0,len(pending),batch):
        live = []
        for case in pending[offset:offset+batch]:
            game, rec = new_record(case,actor,order)
            rec.update(registration=reg, identity=policy.identity if policy else {"policy":"privileged recipe oracle"},
                       platform=platform.platform())
            if actor == "cnn_c":
                rec["action_vocabulary"] = sorted(policy.actions)
            chef = RuleChef(case["expected"]) if actor == "rule" else None
            partial = dest(actor,split,order,case).with_suffix(".pending.jsonl")
            partial.parent.mkdir(parents=True, exist_ok=True)
            header = {"registration": reg, "case_id": case["id"], "identity": rec["identity"], "ordering": order}
            if partial.exists():
                lines = partial.read_bytes().splitlines()
                if json.loads(lines[0]) != header:
                    raise ValueError("Stale partial episode")
                for line in lines[1:]:
                    saved = json.loads(line)
                    if chef and chef.act(game.snapshot()) != saved["choice"]:
                        raise ValueError("Oracle prefix mismatch")
                    advance(game,rec,saved["choice"],saved["trace"],saved["elapsed_ms"])
                    if rec["decisions"][-1] != saved:
                        raise ValueError("Pending episode mismatch")
            else:
                partial.write_bytes(json.dumps(header).encode()+b"\n")
            if game.done:
                finish(game,rec)
                audit(rec,case)
                save(dest(actor,split,order,case),rec)
                partial.unlink()
            else:
                live.append((case,game,rec,chef))
        while live:
            # Measure genuine isolated startup decisions on validation before switching to throughput batches.
            singles = split == "validation" and len(live[0][2]["decisions"]) < PROMPT["validation_single_steps_per_case"]
            width = 1 if singles else len(live)
            for start in range(0,len(live),width):
                group = live[start:start+width]
                inputs = []
                for case, game, rec, _ in group:
                    state = game.snapshot()
                    inputs.append((state, draw_rgb(state) if policy else None, choices(game,case["id"],order),rec["decisions"]))
                then = perf_counter()
                out = (policy.batch(inputs) if policy else [(chef.act(row[0]), {}) for (_,_,_,chef),row in zip(group,inputs)])
                elapsed = (perf_counter()-then)*1000
                for (case,game,rec,_),(action,trace),row in zip(group,out,inputs, strict=True):
                    if policy:
                        trace["png_base64"] = base64.b64encode(row[1]).decode("ascii")
                    advance(game,rec,action,{**trace, "batch_size": len(group)},elapsed)
                    partial = dest(actor,split,order,case).with_suffix(".pending.jsonl")
                    with partial.open("ab") as log:
                        log.write(json.dumps(rec["decisions"][-1],separators=(",",":")).encode()+b"\n")
                    if game.done:
                        finish(game,rec)
                        file = dest(actor,split,order,case)
                        audit(rec,case)
                        save(file,rec)
                        partial.unlink()
                        print(actor,split,order,case["id"],rec["passed"],game.tick,flush=True)
            live = [entry for entry in live if not entry[1].done]
    return policy


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("actor",choices=["register","freeze","rule","cnn_c","a2","qwen35"])
    cli.add_argument("--split",choices=["validation","test"],default="validation")
    cli.add_argument("--order",choices=["native","shuffled","both"],default="both")
    cli.add_argument("--batch",type=int,default=1)
    cli.add_argument("--verify",action="store_true")
    args = cli.parse_args()
    if args.actor == "register":
        print(register())
    elif args.actor == "freeze":
        freeze(read(HERE/"protocol.json"))
    else:
        if not 1 <= args.batch <= 8:
            cli.error("batch must be 1..8")
        policy = None
        for order in (["native","shuffled"] if args.order == "both" else [args.order]):
            policy = run(args.actor,args.split,order,args.batch,args.verify,policy)
