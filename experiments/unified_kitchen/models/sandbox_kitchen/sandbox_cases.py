"""Fixed public layouts/requests and private rubrics. Run once before model evaluation."""
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
KITCHEN = HERE.parents[1]
sys.path.insert(0, str(KITCHEN))
from engine import layout_sites
from sandbox_recipes import item, receipt


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def level(request, swaps=None, variant="probe", horizon=132):
    swaps = swaps or {}
    sites = layout_sites()
    # Order follows legacy menu slots, including when a paired dispenser is substituted.
    order = ("onion", "tomato", "carrot", "lettuce", "beef", "bread", "plates",
             "pot", "pan", "board", "prep", "storage", "tool", "serve", "bin")
    mirrored = variant == "validation"
    return {"id": variant, "seed": 0, "horizon": horizon, "grid": ["######"] + ["#....#"]*4 + ["######"],
            "spawn": [3, 2] if mirrored else [2, 3], "facing": "left" if mirrored else "up",
            "sites": {swaps.get(k, k): [5-sites[k][0] if mirrored else sites[k][0], sites[k][1]] for k in order},
            "request": request}


def soup(*foods):
    return receipt([], list(foods))


def plate(*foods):
    return receipt(list(foods))


def cases():
    bun = item("bread")
    beef, fried = item("beef"), item("beef", cook="cooked")
    spinach, lettuce = item("spinach", True), item("lettuce", True)
    fish, seared = item("fish"), item("fish", cook="cooked")
    greens = {"lettuce": "spinach"}
    chicken = {"beef": "chicken"}
    seafood = {"beef": "fish"}
    mixed = {"lettuce": "spinach", "carrot": "fish"}
    burger = plate(bun, fried)
    examples = [
        ("Put the whole raw beef straight into the soup pot. Serve just that beef soup.", soup(beef), {}),
        ("Pan-fry the whole beef first. Then make soup with just that cooked beef.", soup(fried), {}),
        ("Pan-fry the beef, then chop the cooked beef and serve it alone as a salad.",
         plate(item("beef", True, "cooked")), {}),
        ("Make a beef burger with a plain bun and a whole cooked beef filling.", burger, {}),
        ("Chop raw bread into croutons. Toss with chopped raw lettuce for a salad.",
         plate(item("bread", True), lettuce), {}),
        ("Toast the whole bun on the pan and put chopped raw lettuce in it for a burger.",
         plate(item("bread", cook="cooked"), lettuce), {}),
        ("Deliberately start a pan fire with the beef. Do not serve any food.", {"event": "fire_started"}, {}),
        ("Serve a regular beef burger with a plain bun and a pan-cooked beef patty.", burger, {}),
        ("Serve a plain salad of chopped raw spinach.", plate(spinach), greens),
        ("Serve a plain salad of chopped raw lettuce.", plate(lettuce), {}),
        ("Make a chicken burger: pan-cooked whole chicken and a plain bun.", plate(bun, item("chicken", cook="cooked")), chicken),
        ("Make a beef burger: pan-cooked whole beef and a plain bun.", burger, {}),
        ("Boil the whole raw fish directly in soup. No frying first.", soup(fish), seafood),
        ("Pan-fry the whole fish before making it into soup.", soup(seared), seafood),
        ("No red meat. On one plate serve a whole seared fish with chopped raw spinach.", plate(seared, spinach), mixed),
        ("No fish. On one plate serve a whole seared beef steak with chopped raw spinach.", plate(fried, spinach), mixed),
    ]
    def build(i, entry, split):
        request, expected, swaps = entry
        row = {"id": f"{split}-{i:02}", "level": level(request, swaps, split), "expected": expected}
        if split == "probe":
            row.update(pair=(i+1)//2, group="composition" if i <= 8 else "transfer")
            if i == 3:
                row["chop_after_cooking"] = "beef"
        return row
    validation = [
        ("One bowl of soup with a single whole raw onion, please.", soup(item("onion")), {}),
        ("A burger with just chopped raw lettuce in a plain bun.", plate(bun, lettuce), {}),
        ("A salad of one chopped raw carrot, on a plate.", plate(item("carrot", True)), {}),
        ("Make tomato soup; add the tomato whole, straight from the dispenser.", soup(item("tomato")), {}),
        ("For my tomato soup, fry one whole tomato before loading it into the soup pot.",
         soup(item("tomato", cook="cooked")), {}),
        ("One pan-cooked whole beef steak on its own plate.", plate(fried), {}),
    ]
    return {"version": 1, "horizon_ticks": 132, "shuffle": "per case and tick deterministic SHA-256 seed",
            "validation": [build(i, e, "validation") for i, e in enumerate(validation, 1)],
            "test": [build(i, e, "probe") for i, e in enumerate(examples, 1)]}


def validate(db):
    assert len(db["validation"]) == 6 and len(db["test"]) == 16
    for a, b in zip(db["test"][::2], db["test"][1::2]):
        assert a["pair"] == b["pair"]
        for key in ("grid", "spawn", "facing", "horizon", "seed", "id"):
            assert a["level"][key] == b["level"][key]
        assert list(a["level"]["sites"].values()) == list(b["level"]["sites"].values())
    for row in db["validation"] + db["test"]:
        assert "expected" not in row["level"]


if __name__ == "__main__":
    data = cases()
    validate(data)
    file = HERE / "protocol.json"
    if file.exists() and file.read_bytes() != encoded(data):
        raise ValueError("Existing protocol differs")
    file.write_bytes(encoded(data))
    print(sha(file.read_bytes()))
