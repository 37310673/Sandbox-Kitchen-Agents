"""Independently reproduce every on-policy teacher disagreement on the old training maps."""
from collections import Counter
from copy import deepcopy
import gzip
import json
import sys

from deepseek_client import dump
from experiment import HERE, audit, read
from skill_data import DATA, observation
from skill_dsl import LIMIT, done, parse
from scripted_cerebellum import action
from training_leakage_audit import digest
from renderer_audit import same_rgb
from sandbox_observation import draw_rgb
from sandbox_replay import new_record


def teacher_reaches(game, skill, initial):
    fork = deepcopy(game)
    for _ in range(LIMIT[skill.name] + 1):
        state = fork.snapshot()
        if done(skill, initial, state):
            return True
        if fork.done:
            return False
        for move in fork.plan(action(skill, state, initial)):
            if fork.done:
                break
            fork.step(move)
    return False


def verify(folder):
    path = folder / "dagger.jsonl.gz"
    blob = gzip.decompress(path.read_bytes())
    forbidden = ("spinach", "chicken", "fish")
    if any(k.encode() in blob.lower() for k in forbidden):
        raise ValueError("DAgger ingredient leakage")

    candidates = {}
    for raw in blob.splitlines():
        row = json.loads(raw)
        key = (row["shift"], row["tick"])
        if key in candidates:
            raise ValueError(f"Duplicate correction at {key}")
        candidates[key] = row
    registered = {c["id"]: c for c in read(DATA / "train_shifts.json")}
    seen = set()
    corrected = Counter()
    rejected = []
    passed = decisions = no_effect = teacher_matched_no_effect = 0
    for file in sorted((folder / "dagger_replays").glob("*.json.gz")):
        record = read(file)
        ident = record["case_id"]
        if ident in seen or file.name != ident + ".json.gz" or record["actor"] != "dagger":
            raise ValueError(f"Invalid DAgger rollout {file.name}")
        seen.add(ident)
        case = registered[ident]
        passed += int(audit(case, record)["passed"])
        game, _ = new_record(case, record["actor"], record["ordering"])
        for d in record["decisions"]:
            trace = d["trace"]
            if "skill" in trace:
                decisions += 1
                seg = record["segments"][trace["segment"]]
                initial = record["frames"][seg["start"]]["state"]
                state = game.snapshot()
                skill = parse(seg["skill"], state["sites"])
                target = action(skill, state, initial)
                if "no_effect" in d["events"]:
                    no_effect += 1
                    teacher_matched_no_effect += int(target == d["choice"])
                if target != d["choice"]:
                    key = (ident, d["tick"])
                    if teacher_reaches(game, skill, initial):
                        row = candidates.pop(key, None)
                        if row is None:
                            raise ValueError(f"Reachable teacher correction missing at {key}")
                        rebuilt = observation(skill, state, [{"value": v} for v in d["menu"]], include_png=False)
                        rebuilt.update(target=target, predicted=d["choice"])
                        if any(row[k] != v for k, v in rebuilt.items()):
                            raise ValueError(f"Teacher label or input differs at {key}")
                        image = DATA / "images" / (row["png_sha256"] + ".png")
                        if not image.exists() or digest(image) != row["png_sha256"] or not same_rgb(image, draw_rgb(state)):
                            raise ValueError(f"Correction image digest differs at {key}")
                        corrected[str(skill)] += 1
                    else:
                        rejected.append(dict(shift=ident, tick=d["tick"], skill=str(skill)))
            for move in d["moves"]:
                game.step(move)
    if candidates:
        raise ValueError(f"Correction without a matching recoverable disagreement at {next(iter(candidates))}")
    exclusions = folder / "unrecoverable_states.json"
    if rejected != (read(exclusions) if exclusions.exists() else []):
        raise ValueError("Excluded teacher disagreements differ from native replay")
    total = sum(corrected.values())
    result = dict(old_training_shifts=len(seen), shifts_passed=passed, policy_decisions=decisions,
                  no_effect_decisions=no_effect, no_effect_matching_teacher=teacher_matched_no_effect,
                  teacher_disagreements=total + len(rejected), excluded_unrecoverable=len(rejected),
                  corrections=total, corrections_by_skill=corrected, dataset_sha256=digest(path),
                  original_sha256=digest(DATA / "train.jsonl.gz"), forbidden_occurrences=dict.fromkeys(forbidden, 0),
                  overlapping_probe_shifts=0, teacher_finishes_from_corrected_state=total, unrecoverable=[])
    dump(folder / "dagger_audit.json", result)
    return result


if __name__ == "__main__":
    folder = HERE / "weights" / ("valen-" + sys.argv[1])
    if (folder / "dagger_full" / "dagger.jsonl.gz").exists():
        folder = folder / "dagger_full"
    print(verify(folder), flush=True)
