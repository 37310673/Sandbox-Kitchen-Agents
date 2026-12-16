"""Offline checks for the browser archive. Add --native to replay the main experiment."""
import argparse
import base64
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "replays"
RESULTS = ROOT / "results"
FIELDS = "grid sites obstacles seed tick horizon done chef board prep storage tool counter_items pot pan orders deliveries expired score last_event events fire_ticks ruleset level_id request".split()
PACK = re.compile(r'window\.KITCHEN_ARCHIVE\["(\w+)"\]="([A-Za-z0-9+/=]+)";')
SENSITIVE = re.compile(
    rb"(?i)\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{12,}|github_pat_\w+|Bearer\s+\S{8,}|"
    rb"BEGIN [\w ]*PRIVATE KEY|https?://|[a-z]:[\\/]+(?:users|windows|program files)|"
    rb"/(?:home|mnt|scratch|root|tmp)/|[\w.-]+@[\w-]+\.[a-z]{2,6}|<think>|"
    rb"(?:api_key|authorization|password|secret|id_token|reasoning_content|provider_response|"
    rb"server_url|access_token|api_url|endpoint|client_secret)\b)"
)


def check(ok, label):
    if not ok:
        raise ValueError(label)


def table(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def unpack(name):
    # Treat the JS wrapper strictly as data. Do not evaluate code.
    text = (HERE / (name + ".js")).read_text(encoding="ascii").strip()
    prefix = "window.KITCHEN_ARCHIVE={};\n" if name == "catalog" else ""
    m = PACK.fullmatch(text.removeprefix(prefix))
    check(m and m[1] == name, "invalid wrapper " + name)
    raw = gzip.decompress(base64.b64decode(m[2], validate=True))
    check(not SENSITIVE.search(raw), "sensitive pattern in " + name)
    return json.loads(raw)


def expand(data):
    state = {}
    for t, move, diff, *removed in data["f"]:
        state.update(diff, tick=t)
        for key in (removed[0] if removed else []):
            del state[key]
        yield state, move


def digest(frame_stream):
    hasher = hashlib.sha256()
    for state, action in frame_stream:
        raw = json.dumps([state, action], sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        hasher.update(raw.encode() + b"\n")
    return hasher.digest()


def verify_main(rows, frame_hash, decision_count, native):
    key = lambda r: (r["actor"], r["split"], r["menu"], r["case"])
    idx = {(r["a"], r["g"], r["o"], r["c"]): r for r in rows if r["g"] in ("test", "hard")}
    episodes = table(RESULTS / "episodes.csv")
    check(len(idx) == len(episodes) == 1560 and idx.keys() == {key(e) for e in episodes}, "main coverage")
    groups = defaultdict(list)
    for e in episodes:
        r = idx[key(e)]
        for short, long in zip("buwk", ("phase", "new", "passed", "group")):
            check(str(r[short]) == e[long], (r["id"], long))
        check(abs(float(e["seconds"]) - r["sec"]) <= 1e-5, r["id"] + " timing")
        check(int(e["ticks"]) == r.get("x", r["t"]), r["id"] + " final tick")
        check(int(e["decisions"]) == decision_count[r.get("ref", r["id"])], r["id"] + " decisions")
        groups[key(e)[:3]].append(r)
    summary = table(RESULTS / "summary.csv")
    check(len(summary) == len(groups) == 78, "main groups")
    for s in summary:
        group = groups.pop((s["actor"], s["split"], s["menu"]))
        check(len(group) == int(s["n"]) and sum(r["w"] for r in group) == int(s["w"]), s["actor"])
    lookup = {(v["actor"] + "/" + v["case"]): v["all_fetched"]
              for v in json.loads((RESULTS / "fetch-audit.json").read_bytes())["rows"]}
    js = (HERE / "app.js").read_text(encoding="utf-8")
    block = js.split("const acquired=Object.fromEntries(", 1)[1].split(");", 1)[0]
    check(len(lookup) == 243 and dict(json.loads(block)) == lookup, "food transfer")
    print("Matched 1,560 episodes, 78 summary rows and 243 acquisition labels.", flush=True)
    if not native:
        return
    import verify
    verify.check_freeze()
    tasks = {(g, c["id"]): c for g in ("test", "hard") for c in verify.cases(g)}
    with gzip.open(RESULTS / "actions.jsonl.gz", "rt", encoding="utf-8") as stream:
        for i, (e, line) in enumerate(zip(episodes, stream, strict=True), 1):
            r = idx[key(e)]
            rec, _ = verify.replay(e, json.loads(line), tasks[r["g"], r["c"]])
            projection = (({k: f["state"][k] for k in FIELDS if k in f["state"]}, f.get("action"))
                          for f in rec["frames"])
            check(digest(projection) == frame_hash[r.get("ref", r["id"])], r["id"] + " browser frames")
            if i % 400 == 0:
                print("Native check", i, flush=True)
    print("All 1,560 native verdicts and projected state/action streams agree.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native", action="store_true")
    args = parser.parse_args()
    archive = unpack("catalog")
    inventory = table(HERE / "inventory.csv")
    check(len(archive) == len(inventory) == len({r["id"] for r in archive}) == 9418, "inventory length")
    check(len({r["g"] for r in archive}) == 55, "suite count")
    refs = defaultdict(lambda: defaultdict(list))
    for m, row in zip(archive, inventory, strict=True):
        normalized = dict(m, x=m.get("x", m["t"]), ref=m.get("ref", m["id"]))
        columns = ["id", *"gboackwtxnhv", "file", "ref", "q"]
        check([str(normalized[k]) if normalized[k] is not None else "" for k in columns]
              == list(row.values())[:16], m["id"] + " CSV")
        check(row["source_label_sha256"].startswith(m["id"]), m["id"] + " source label")
        refs[m["file"]][normalized["ref"]].append(m)
    check(set(refs) == {f.stem for f in HERE.glob("p*.js")}, "shard list")
    frame_hash, decision_count, seen = {}, {}, set()
    for shard, items in refs.items():
        chunk = unpack(shard)
        check(items.keys() == chunk.keys(), shard + " references")
        for uid, data in chunk.items():
            check(uid not in seen and any(m["id"] == uid for m in items[uid]), uid + " canonical ID")
            seen.add(uid)
            if "journal" in data:
                check(all(m["h"] == "events" and m["n"] == len(data["journal"]) > 0 for m in items[uid]), uid)
                continue
            frames = data["f"]
            check(frames and all(a[0] <= b[0] for a, b in zip(frames, frames[1:])), uid + " order")
            check({"grid", "sites", "chef"} <= frames[0][2].keys(), uid + " initial state")
            frame_hash[uid] = digest(expand(data))
            decision_count[uid] = len(data["d"])
            for m in items[uid]:
                check(frames[0][0] <= m["t"] <= m.get("x", m["t"]) == frames[-1][0], m["id"] + " bounds")
                check(m["n"] == sum("p" not in d for d in data["d"]), m["id"] + " choices")
    check(len(seen) == 7833, "unique payloads")
    print("Archive verified", len(archive), "records,", len(seen), "payloads,", len(refs), "shards")
    print(dict(Counter(m["v"] for m in archive)), flush=True)
    verify_main(archive, frame_hash, decision_count, args.native)


if __name__ == "__main__":
    main()
