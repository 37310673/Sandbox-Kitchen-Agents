"""Rebuild actual game states from the public action logs. Python 3.10+ and Pillow."""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import json
from pathlib import Path
from statistics import mean
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DUAL = ROOT / "experiments/unified_kitchen/models/dual_brain"
RESULTS = ROOT / "results"
sys.path.insert(0, str(DUAL))
from experiment import audit, cases, read
from sandbox_replay import new_record, advance, finish, save
from skill_data import DATA, geometry, observation
from brain import check_freeze


def check(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encoded(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def table(path):
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def replay(row, entry, case):
    label = "/".join(row[k] for k in ("actor", "split", "menu", "case"))
    # Early direct-control records predate the "-direct" suffix.
    actor = "qwen35" if (row["actor"], row["split"]) == ("qwen35-direct", "test") else row["actor"]
    check(entry["actor"] == actor, label + " actor")
    check(entry["case_id"] == row["case"] and entry["ordering"] == row["menu"], label)
    game, record = new_record(case, entry["actor"], entry["ordering"])
    for value, trace in entry["actions"]:
        advance(game, record, value, trace)
    finish(game, record)
    check(sha(encoded(record["frames"])) == entry["frame_sha256"], label + " frame hash")
    for field in ("segments", "calls", "decision_tick", "revised"):
        if field in entry:
            record[field] = entry[field]
    result = audit(case, record)
    for key in ("ticks", "decisions", "passed"):
        check(str(result[key]) == row[key], label + " " + key)
    check(str(bool(record["final"]["deliveries"])) == row["delivered"], label + " delivery")
    return record, result


def verify_main(quick=False, export=None, target=None):
    check_freeze()
    tasks = {(sp, c["id"]): c for sp in ("test", "hard") for c in cases(sp)}
    metrics = read(RESULTS / "metrics.json")
    food = read(DUAL / "food_transfer_audit.json")["cases"]
    fetch = read(RESULTS / "fetch-audit.json")
    fetched = {v["sha256"]: v for v in fetch["rows"]}
    acquisition = defaultdict(list)
    rows = table(RESULTS / "episodes.csv")
    check(len(tasks) == 40 and len(rows) == 1560, "question or trajectory count")
    seen, groups, phases = set(), defaultdict(list), Counter()
    extracts = 0
    with gzip.open(RESULTS / "actions.jsonl.gz", "rt", encoding="utf-8") as stream:
        for i, (row, raw) in enumerate(zip(rows, stream, strict=True)):
            e = json.loads(raw)
            suite = "/".join(row[k] for k in ("actor", "split", "menu"))
            uid = suite + "/" + row["case"]
            check(uid not in seen and suite in metrics["suites"], uid)
            seen.add(uid)
            groups[suite].append(row)
            phases[row["phase"]] += 1
            need = set(food[row["split"]][row["case"]]["unavailable"])
            check(str(bool(need)) == row["new"], uid + " ingredient subset")
            if target and uid != target:
                continue
            if quick and len(groups[suite]) > 1:
                continue
            rec, judged = replay(row, e, tasks[row["split"], row["case"]])
            extracts += 1
            evidence = fetched.get(row["source_sha256"])
            if evidence is not None:
                events = []
                for step in rec["decisions"]:
                    name = step["choice"].partition(":")[0]
                    if name not in need or "dispensed" not in step["events"]:
                        continue
                    state = rec["frames"][step["tick"] + len(step["moves"])]["state"]
                    hand = state["chef"]["hand"]
                    check(hand["kind"] == name and hand["cook"] == "raw" and not hand["chopped"], uid)
                    events.append(dict(tick=state["tick"], food=name))
                ok = need <= {v["food"] for v in events}
                check(evidence["observed"] == events and evidence["needs"] == sorted(need), uid)
                check(ok == evidence["all_fetched"] and judged["passed"] == evidence["passed"], uid)
                check(evidence["actor"] == row["actor"] and evidence["case"] == row["case"], uid)
                lower = next(name for name in ("cnn", "valen-4b", "valen-9b")
                             if row["actor"].endswith("-" + name))
                upper = row["actor"].removesuffix("-" + lower)
                acquisition[f"{upper}/{lower}/{row['split']}"].append((ok, judged["passed"]))
            if export:
                check(not export.exists(), "Refusing to overwrite an existing output file")
                save(export, rec)
                print("Exported", uid, "audited pass =", judged["passed"], "to", export)
            if not quick and extracts % 300 == 0:
                print("Replayed", extracts, flush=True)
    check(phases == {"frozen": 1080, "post": 480}, str(phases))
    check(len(groups) == 78 and groups.keys() == metrics["suites"].keys(), "suites")
    summaries = table(RESULTS / "summary.csv")
    check(len(summaries) == len(groups), "summary length")
    checked = set()
    for row in summaries:
        key = "/".join(row[k] for k in ("actor", "split", "menu"))
        check(key not in checked, key)
        checked.add(key)
        g = groups[key]
        check({r["case"] for r in g} == {c["id"] for c in cases(row["split"])}, key)
        new = [r for r in g if r["new"] == "True"]
        values = dict(w=sum(r["passed"] == "True" for r in g), n=len(g),
                      new_w=sum(r["passed"] == "True" for r in new), new_n=len(new),
                      delivered=sum(r["delivered"] == "True" for r in g),
                      seconds=mean(float(r["seconds"]) for r in g),
                      calls=mean(int(r["calls"]) for r in g))
        for k, v in values.items():
            check(abs(float(row[k]) - v) < 1e-7 and
                  abs(metrics["suites"][key][k] - v) < 1e-7, key + " " + k)
    check(extracts == (1 if target else 78 if quick else 1560), "selected trajectories")
    if not quick and not target:
        recomputed = {k: dict(n=len(v), acquired=sum(x for x, _ in v), passed=sum(y for _, y in v))
                      for k, v in acquisition.items()}
        check(recomputed == fetch["groups"], "ingredient acquisition counts")
        print("OK:", sum(x["n"] for x in recomputed.values()), "ingredient acquisition checks")
    print("OK:", extracts, "native replays,", len(groups), "summaries,", dict(phases))


def data_check(unpack=False):
    """Validate compressed assets without extracting them unless explicitly requested."""
    baseline = read(DUAL / "training_leakage_audit.json")
    tasks = cases("validation") + cases("test") + cases("hard")
    layouts = {geometry(c["level"]) for c in tasks}
    orders = {c["level"]["request"] for c in tasks}
    needed = set()
    for split in ("train", "validation"):
        expected = baseline["splits"][split]
        shifts = DATA / (split + "_shifts.json")
        samplefile = DATA / (split + ".jsonl.gz")
        check(sha(shifts.read_bytes()) == expected["shifts_sha256"], str(shifts))
        check(sha(samplefile.read_bytes()) == expected["dataset_sha256"], str(samplefile))
        caseset = read(shifts)
        items = defaultdict(list)
        newlayouts = {geometry(c["level"]) for c in caseset}
        neworders = {c["level"]["request"] for c in caseset}
        check(not (newlayouts & layouts or neworders & orders), split + " split overlap")
        layouts.update(newlayouts)
        orders.update(neworders)
        forbidden = (b"chicken", b"spinach", b"fish")
        check(not any(w in shifts.read_bytes().lower() for w in forbidden), split)
        ids = set()
        with gzip.open(samplefile) as rows:
            for raw in rows:
                check(not any(w in raw.lower() for w in forbidden), "unseen ingredient leakage")
                r = json.loads(raw)
                check(r["target"] in r["menu"] and "request" not in r["text"]
                      and "customer" not in r["text"].lower(), "observation")
                ids.add(r["png_sha256"])
                items[r["shift"]].append(r)
        needed.update("images/" + h + ".png" for h in ids)
        check(len(ids) == expected["unique_images"], split + " images")
        check(len(caseset) == len(items) == expected["shifts"], split + " shifts")
        check(sum(map(len, items.values())) == expected["steps"], split + " samples")
        segments = 0
        with ZipFile(ROOT / "data/teacher-replays.zip") as archive:
            for c in caseset:
                name = f"replays/{split}/{c['id']}.json.gz"
                needed.add(name)
                record = json.loads(gzip.decompress(archive.read(name)))
                check(audit(c, record)["passed"], name)
                segments += len(record["segments"])
                decisions = [a for a in record["decisions"] if "skill" in a["trace"]]
                for d, r in zip(decisions, items[c["id"]], strict=True):
                    check((d["tick"], d["choice"], d["trace"]["skill"], d["menu"]) ==
                          (r["tick"], r["target"], r["skill"], r["menu"]), name)
                    obs = observation(r["skill"], record["frames"][r["tick"]]["state"],
                                      [{"value": v} for v in d["menu"]], include_png=False)
                    check(obs["text"] == r["text"], name + " text")
        check(segments == expected["segments"], split + " segments")
        print("OK:", split, len(caseset), "episodes,", segments, "segments,",
              expected["steps"], "step labels,", len(ids), "images")
    for path in sorted((ROOT / "data").glob("*.zip")):
        with ZipFile(path) as archive:
            for name in archive.namelist():
                check(name in needed and ".." not in name and "\\" not in name, name)
                needed.remove(name)
                data = archive.read(name)
                if name.endswith(".png"):
                    check(sha(data) == Path(name).stem, name)
                if unpack:
                    out = DATA / name
                    if out.exists():
                        check(out.read_bytes() == data, "Would overwrite " + str(out))
                    else:
                        out.parent.mkdir(parents=True, exist_ok=True)
                        out.write_bytes(data)
    check(not needed, "missing files")
    print("OK: teacher replays, RGB checksums and split constraints")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--quick", action="store_true", help="one trajectory in each suite")
    group.add_argument("--case", help="actor/split/menu/case_id")
    group.add_argument("--data-only", action="store_true", help="check training artifacts only")
    parser.add_argument("--out", type=Path, help="write a chosen full replay JSON for the web app")
    parser.add_argument("--unpack", action="store_true", help="also extract image and teacher archives")
    args = parser.parse_args()
    if args.out and not args.case:
        parser.error("--out needs --case")
    if not args.data_only:
        verify_main(args.quick, args.out, args.case)
    if args.unpack or (not args.quick and not args.case):
        data_check(args.unpack)


if __name__ == "__main__":
    main()
