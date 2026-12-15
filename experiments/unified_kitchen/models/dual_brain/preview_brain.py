"""Review a Qwen skill plan against its simulated public kitchen outcome before execution."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path

from brain import check_freeze, decode, messages
from deepseek_client import dump
from experiment import HERE, SK, action, audit, cases, dest, public_state, read, run, save_run, start
from local_brain import make_local
from skill_dsl import LIMIT, done, plan, precondition

ACTOR = "qwen35-preview"
FOLDER = HERE / "runs" / ACTOR
REVIEW = """
You may now review a proposed skill plan before it is executed. The simulator projects the
physical outcome if the current customer request stays in force. It cannot judge what the customer meant.
Compare the projected dish, ingredient counts and the preparation of each ingredient with the entire
customer request. For soup the receipt lists how each ingredient enters the pot. The sequence of
chopping and heating matters when specified. Discarded ingredients will not be served.
If the draft satisfies the request, return {"keep": true}. Otherwise return {"skills": [...]} with
the complete corrected plan from the current state. For each desired ingredient, fetch it, apply its
requested transformations, then put it on the working plate or into the pot before fetching another.
Choose the actual named dispenser. Use only the eight existing skill forms. Return one JSON object.
""".strip()


def walk(game, choice):
    for move in game.plan(choice):
        if game.done:
            break
        game.step(move)


def forecast(game, proposal):
    game = deepcopy(game)
    out = {"discarded": [], "processed": []}
    try:
        steps = plan(proposal, game.sites)
    except (ValueError, TypeError, KeyError) as exc:
        return {"invalid": str(exc)}
    for skill in steps:
        initial = game.snapshot()
        err = precondition(skill, initial)
        if err:
            return {**out, "stopped_at": str(skill), "reason": err}
        held = initial["chef"]["hand"]
        if skill.name == "fetch" and held:
            out["discarded"].append(held)
        for _ in range(LIMIT[skill.name]):
            state = game.snapshot()
            if done(skill, initial, state) or game.done:
                break
            walk(game, action(skill, state, initial))
        final = game.snapshot()
        if not done(skill, initial, final):
            return {**out, "stopped_at": str(skill), "reason": "time or physical limit"}
        if skill.name in ("chop_held", "fry_held") and held:
            out["processed"].append([held["kind"], str(skill)])
        if skill.name == "fry_held" and skill.arg == "fire":
            return {**out, "outcome": "fire started; execution stops"}
        if game.done:
            break
    return {**out, "deliveries": game.snapshot()["deliveries"],
            "outcome": "delivered" if game.deliveries else "no dish served"}


def review_messages(draft_input, proposal, outcome):
    user = json.loads(draft_input[1]["content"])
    user.update(draft=proposal, projected=outcome)
    return [{"role": "system", "content": draft_input[0]["content"] + "\n\n" + REVIEW},
            {"role": "user", "content": json.dumps(user, separators=(",", ":"))}]


def usable(proposal, sites):
    try:
        plan(proposal, sites)
    except (KeyError, TypeError, ValueError):
        return False
    return True


class Preflight:
    def __init__(self, model, level, opening, order):
        self.model = model
        public_setup = {"id": level["id"], "level": level, "expected": {}, "opening": opening}
        self.game, _ = start(public_setup, ACTOR, order)
        self.log = []
        self.available = 4

    def observe(self, skill, state, initial, menu, value):
        if self.game.snapshot() != state:
            raise ValueError("Preview kitchen differs before a real action")
        walk(self.game, value)

    def sample(self, stage, msgs, trace):
        self.available -= 1
        reply = self.model(msgs)
        trace.append({"stage": stage, "messages": msgs, "reply": reply})
        return decode(reply["text"])

    def __call__(self, req, state, sites, reason, index, order):
        if public_state(self.game.snapshot()) != state:
            raise ValueError("Preview kitchen differs at a planner decision")
        trace = []
        tick = {"inferences": trace}
        self.log.append(tick)
        if not self.available:
            tick["selection"] = "inference_limit"
            return {}
        msgs = messages(req, state, sites, reason, order)
        draft = self.sample("draft", msgs, trace)
        if not self.available:
            tick["selection"] = "last_draft"
            return draft
        outcome = forecast(self.game, draft)
        tick["forecast"] = outcome
        review = self.sample("review", review_messages(msgs, draft, outcome), trace)
        if review == {"keep": True} or not usable(review, sites):
            tick["selection"] = "draft"
            return draft
        tick["selection"] = "review"
        return review


def register(name, value):
    path = FOLDER / name
    if path.exists() and read(path) != value:
        raise ValueError("Registration differs: " + name)
    if not path.exists():
        dump(path, value)


def evaluate():
    check_freeze()
    FOLDER.mkdir(parents=True, exist_ok=True)
    files = [Path(__file__), HERE/"experiment.py", HERE/"planner_prompt.txt", HERE/"skill_dsl.py",
             HERE/"scripted_cerebellum.py", HERE/"local_brain.py", HERE/"hard_protocol.json", SK/"protocol.json"]
    register("design.json", {"condition": "Same 35B, station controller, prompt for drafts and menu orders.",
        "intervention": "Simulate draft from the public state. Model may accept or replace it before execution.",
        "budget": "At most four model generations per episode, including drafts and reviews. No cloud API.",
        "gate": "Match the original 6/6 native validation score before evaluating the two existing exams.",
        "status": "Exploratory retest of previously evaluated formal orders; no new holdout claimed.",
        "sha256": {p.name: sha256(p.read_bytes()).hexdigest() for p in files}})
    model = make_local("qwen35")
    for split in ("validation", "test", "hard"):
        scores = {}
        for order in (("native",) if split == "validation" else ("native","shuffled")):
            for c in cases(split):
                file = dest(ACTOR, split, order, c)
                if not file.exists():
                    planner = Preflight(model, c["level"], c.get("opening"), order)
                    record = run(c, ACTOR, planner, order, observe=planner.observe)
                    for call, log in zip(record["calls"], planner.log, strict=True):
                        call["preflight"] = log
                    save_run(c, ACTOR, split, order, record)
                scores[order+"/"+c["id"]] = audit(c, read(file))["passed"]
                print(split, order, c["id"], scores[order+"/"+c["id"]], flush=True)
        register(split+"_scores.json", scores)
        if split == "validation":
            # A diagnostic with the actually observed bread-discarding draft, independent of the gate.
            c = cases(split)[1]
            flawed = read(dest("qwen35-grammar", split, "native", c))["calls"][0]["output"]
            planner = Preflight(model, c["level"], c.get("opening"), "native")
            state = public_state(planner.game.snapshot())
            msgs = messages(c["level"]["request"], state, list(planner.game.sites), "opening", "native")
            outcome = forecast(planner.game, flawed)
            question = review_messages(msgs, flawed, outcome)
            output = FOLDER / "omission_check.json"
            if not output.exists():
                reply = model(question)
                edited = decode(reply["text"])
                proposed = edited if usable(edited, planner.game.sites) else flawed
                probe = run(c, "script-counterfactual", lambda req, s, sites, reason, i, order: proposed if i == 0 else {})
                from experiment import save
                save(FOLDER/"omission_replay.json.gz", probe)
                dump(output, {"request": question, "reply": reply, "draft": flawed, "forecast": outcome,
                              "accepted_plan": proposed, "passed": audit(c, probe)["passed"]})
            if not all(scores.values()):
                print("Validation gate not met; formal retest skipped", flush=True)
                return
            register("freeze.json", {"validation": scores, "design_sha256": sha256((FOLDER/"design.json").read_bytes()).hexdigest()})
if __name__ == "__main__":
    evaluate()
