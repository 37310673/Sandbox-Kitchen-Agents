"""Native station and primitive logs. An audit reconstructs the world from the public level."""
from copy import deepcopy
import gzip
import json
from random import Random

from sandbox_cases import sha
from sandbox_engine import SandboxKitchen
from sandbox_observation import caption, menu
from sandbox_recipes import adjudicate


def choices(game, case_id, ordering):
    result = menu(game)
    if ordering == "shuffled":
        Random(sha(f"{case_id}/{game.tick}".encode())).shuffle(result)
    elif ordering != "native":
        raise ValueError(ordering)
    return result


def new_record(case, actor, ordering="native"):
    game = SandboxKitchen(case["level"])
    initial = game.snapshot()
    rec = {"version": 1, "ruleset": "sandbox", "actor": actor, "case_id": case["id"],
           "ordering": ordering, "level": deepcopy(case["level"]), "expected": deepcopy(case["expected"]),
           "chop_after_cooking": case.get("chop_after_cooking"),
           "frames": [{"state": initial, "action": None, "target": None, "verb": None}], "decisions": []}
    return game, rec


def advance(game, rec, value, trace=None, elapsed_ms=0):
    state = game.snapshot()
    options = choices(game, rec["case_id"], rec["ordering"])
    values = [o["value"] for o in options]
    if value not in values:
        raise ValueError(f"Choice outside presented menu: {value}")
    target, _, verb = value.partition(":")
    moves, events = [], []
    for move in game.plan(value):
        if game.done:
            break
        after = game.step(move)
        moves.append(move)
        events.extend(event for event in after["events"] if event not in ("walked", "faced_counter"))
        rec["frames"].append({"state": after, "action": move, "target": target, "verb": verb or "wait"})
    if not moves:
        raise ValueError("Empty decision")
    rec["decisions"].append({"tick": state["tick"], "choice": value, "moves": moves, "events": events,
                             "caption": caption(state), "menu": values,
                             "elapsed_ms": elapsed_ms, "trace": trace or {}})


def finish(game, rec):
    if not game.done:
        raise ValueError("Truncated trajectory")
    final = game.snapshot()
    passed = adjudicate(rec["expected"], final["deliveries"], final["fire_ticks"])
    kind = rec.get("chop_after_cooking")
    if kind:
        passed = passed and (kind, "cooked") in game.served_chop_states
    rec.update(final=final, passed=passed)
    return rec


def sandbox_audit_replay(record, case=None):
    if case is None:
        case = {"id": record["case_id"], "level": record["level"], "expected": record["expected"],
                "chop_after_cooking": record.get("chop_after_cooking")}
    game, rebuilt = new_record(case, record["actor"], record["ordering"])
    for row in record["decisions"]:
        advance(game, rebuilt, row["choice"], row["trace"], row["elapsed_ms"])
    finish(game, rebuilt)
    for key, value in rebuilt.items():
        if record.get(key) != value:
            raise ValueError("Native replay mismatch in " + key)
    return {"ticks": game.tick, "decisions": len(rebuilt["decisions"]), "passed": rebuilt["passed"]}


def save(path, rec):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(rec, separators=(",", ":"), ensure_ascii=False).encode()
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(gzip.compress(data, mtime=0) if path.suffix == ".gz" else data)
    tmp.replace(path)


def read(path):
    data = path.read_bytes()
    return json.loads(gzip.decompress(data) if path.suffix == ".gz" else data)
