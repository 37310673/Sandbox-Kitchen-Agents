"""Run the phase-one acceptance suite and save independently replayable evidence."""
from copy import deepcopy
import json
from sandbox_cases import HERE, encoded, level, plate, soup
from composition_recipes import RECIPES
from sandbox_chef import RuleChef
from sandbox_engine import Plate, SandboxItem, SandboxKitchen
from sandbox_recipes import FOODS, item, legacy_id, legacy_order, same_receipt
from sandbox_replay import advance, finish, new_record, read, sandbox_audit_replay, save


def oracle(case):
    game, rec = new_record(case, "rule")
    chef = RuleChef(case["expected"])
    while not game.done:
        advance(game, rec, chef.act(game.snapshot()))
    finish(game, rec)
    sandbox_audit_replay(rec, case)
    if not rec["passed"]:
        raise AssertionError((case["id"], rec["final"]["deliveries"]))
    return rec


def example(name, request, expected):
    return {"id": name, "level": level(request, variant="demo", horizon=260), "expected": expected}


def command(game, value):
    for key in game.plan(value):
        game.step(key)


def check_sequence_identity():
    case = example("physics-onion-sequence", "Fry and then chop the same onion.",
                   plate(item("onion", True, "cooked")))
    case["chop_after_cooking"] = "onion"
    game, rec = new_record(case, "physical counterexample")
    def press(value):
        advance(game, rec, value)
    def fry():
        press("pan:take")
        while game.pan.cook == "raw":
            press("wait")
    def chop():
        press("board:take")
        for _ in range(8):
            press("board:use")
        press("board:take")
    press("onion:take")
    fry()
    press("pan:take")
    chop()
    press("prep:take")
    press("onion:take")
    chop()
    fry()
    press("plates:take")
    press("pan:take")
    press("serve:take")
    finish(game,rec)
    assert same_receipt(game.deliveries[0]["receipt"],case["expected"])
    assert not sandbox_audit_replay(rec,case)["passed"]


def check_edges():
    for food in FOODS:
        game = SandboxKitchen(level("Mechanics fixture", {"beef": food, food: "beef"} if food != "beef" else {},
                                    "physics", horizon=220))
        command(game, food + ":take")
        command(game, "pan:take")
        for _ in range(28):
            command(game, "wait")
        assert game.pan.cook == "raw" and game.pan.cook_progress == 29
        command(game, "wait")
        assert game.pan.cook == "cooked" and "pan_ready" in game.events
        for _ in range(39):
            command(game, "wait")
        assert not game.fire
        command(game, "wait")
        assert game.fire and "fire_started" in game.events
        command(game, "pan:take")
        assert game.hand is None
        command(game, "tool:take")
        for _ in range(4):
            command(game, "pan:use")
        assert game.fire and game.fire_progress == 4
        command(game, "pan:use")
        assert not game.fire and game.events == ["fire_out"]
        command(game, "tool:take")
        command(game, "pan:take")
        command(game, "board:take")
        for _ in range(7):
            command(game, "board:use")
        assert not game.surfaces["board"].chopped
        command(game, "board:use")
        assert game.surfaces["board"].tags() == item(food, True, "burnt")
        command(game, "plates:take")
        command(game, "board:take")
        assert game.hand.dish() == plate(item(food, True, "burnt"))
    game = SandboxKitchen(level("Capacity", variant="physics"))
    for _ in range(3):
        command(game, "onion:take")
        command(game, "pot:take")
    command(game, "tomato:take")
    command(game, "pot:take")
    assert len(game.pot) == 3 and game.hand.kind == "tomato"
    command(game, "pot:use")
    assert game.pot_elapsed is None
    command(game, "bin:take")
    command(game, "pot:use")
    for _ in range(18):
        command(game, "wait")
    assert game.pot_elapsed == 19
    command(game, "wait")
    assert game.events == ["waited", "soup_ready"]
    command(game, "plates:take")
    command(game, "pot:take")
    assert game.hand.dish() == soup(*[item("onion")]*3) and not game.hand.add(SandboxItem("beef"))
    p = Plate([SandboxItem("bread")])
    assert p.dish()["dish"] == "plate" and not p.add(SandboxItem("bread"))
    for _ in range(3):
        assert p.add(SandboxItem("fish"))
    assert p.dish()["dish"] == "burger" and not p.add(SandboxItem("fish"))
    assert plate(item("fish", cook="cooked"), item("spinach", True))["dish"] == "plate"
    assert plate(item("bread", True), item("lettuce", True))["dish"] == "salad"
    assert not same_receipt(soup(item("fish"), item("fish")), soup(item("fish")))


def main():
    check_edges()
    check_sequence_identity()
    report = []
    for i, recipe in enumerate(RECIPES):
        case = example(f"legacy-{i+1:02}", recipe, legacy_order(recipe))
        rec = oracle(case)
        actual = legacy_id(rec["final"]["deliveries"][0]["receipt"])
        assert actual == recipe
        path = HERE / "runs/compatibility" / (case["id"] + ".json.gz")
        save(path, rec)
        report.append({"recipe": recipe, "recovered": actual, "file": str(path.relative_to(HERE)).replace("\\", "/"),
                       **sandbox_audit_replay(read(path), case)})
    assert len(report) == 89
    (HERE / "compatibility.json").write_bytes(encoded(report))
    pair = [example("demo-beef-before-pan", "Make a soup from one whole beef straight from the dispenser.",
                    soup(item("beef"))),
            example("demo-beef-after-pan", "For my soup, brown the whole beef in the pan before adding it.",
                    soup(item("beef", cook="cooked")))]
    records = [oracle(c) for c in pair]
    for rec, label in zip(records, ("Raw beef directly into soup", "Pan-fried beef into soup")):
        rec.update(label=label, request=rec["level"]["request"])
    assert {k:v for k,v in pair[0]["level"].items() if k != "request"} == {
        k:v for k,v in pair[1]["level"].items() if k != "request"}
    assert all(not same_receipt(r["final"]["deliveries"][0]["receipt"], other["expected"])
               for r, other in zip(records, reversed(pair)))
    sample = HERE / "samples/beef_soup_pair.json"
    save(sample, {"ruleset": "sandbox", "version": 1, "episodes": records})
    for case, rec in zip(pair, read(sample)["episodes"]):
        sandbox_audit_replay(rec, case)
    cut = example("demo-steak-chopped", "Fry a whole steak, then dice and serve it alone.",
                  plate(item("beef", True, "cooked")))
    cut["chop_after_cooking"] = "beef"
    rec = oracle(cut)
    chain = [d["choice"] for d in rec["decisions"] if d["choice"] != "wait"]
    assert chain == ["beef:take", "pan:take", "pan:take", "board:take"] + ["board:use"]*8 + [
        "plates:take", "board:take", "serve:take"]
    save(HERE / "samples/cooked_beef_salad.json.gz", rec)
    bad = deepcopy(records[0])
    bad["frames"][2]["state"]["tick"] += 1
    try:
        sandbox_audit_replay(bad, pair[0])
    except ValueError:
        pass
    else:
        raise AssertionError("Tampered primitive accepted")
    print("Verified thresholds for 9 foods, all 89 native recipe trajectories, beef soup pair, steak-to-board chain.")


if __name__ == "__main__":
    main()
