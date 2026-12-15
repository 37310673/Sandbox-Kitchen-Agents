"""Shared native rollout for all skill planners and controllers, including hard public events."""
from copy import deepcopy
import json
from time import perf_counter
from skill_dsl import HERE, SK, LIMIT, done, hand, parse, plan, precondition
from scripted_cerebellum import action
from sandbox_replay import advance, choices, finish, new_record, read, sandbox_audit_replay, save

def cases(split):
    return read(HERE/"hard_protocol.json")["test"] if split=="hard" else read(SK/"protocol.json")[split]

def public_state(s):
    keys=("tick","horizon","chef","board","prep","storage","tool","pan","pot","counter_items","events","deliveries")
    return {key:s[key] for key in keys}

def start(case,actor,order):
    game,rec = new_record(case,actor,order)
    if case.get("opening")=="pan_fire":
        for value in ("beef:take","pan:take"):
            advance(game,rec,value,{"fixture":"pan_fire"})
        while game.snapshot()["pan"]["phase"]!="fire":
            advance(game,rec,"wait",{"fixture":"pan_fire"})
    return game, rec

def revision_due(case,s):
    rev=case.get("revision")
    return bool(rev and hand(s).get("kind")==rev["held"] and hand(s).get("cook")==rev["cook"])

def oracle_skills(expected, fire=False):
    seq=["extinguish_fire()"] if fire else []
    if expected.get("event"):
        return ["fetch(beef)","fry_held(fire)"]
    soup=expected["dish"]=="soup"
    foods=expected["items_at_load"] if soup else expected["items"]+([expected["bun"]] if "bun" in expected else [])
    for f in foods:
        seq.append(f"fetch({f['kind']})")
        if f["cook"]=="cooked": seq.append("fry_held(cooked)")
        if f["chopped"]: seq.append("chop_held()")
        seq.append("load_pot_held()" if soup else "plate_held()")
    return seq+["boil_and_serve_soup()" if soup else "serve_plate()"]

def oracle(case):
    def decide(req,s,sites,cause,call,order):
        if "revision" in case and req!=case["revision"]["request"]:
            return {"skills":["fetch(beef)","fry_held(cooked)","plate_held()","serve_plate()"]}
        return {"skills":oracle_skills(case["expected"],s["pan"]["phase"]=="fire")}
    return decide

def run(case, actor, planner, order="native", controller=None, observe=None):
    episode_started=perf_counter()
    game,rec=start(case,actor,order)
    req,reason=case["level"]["request"],"opening"
    revised=False
    calls,segments=[],[]
    stop="replan_limit"
    for ci in range(4):
        s=game.snapshot()
        t=perf_counter()
        raw=planner(req,public_state(s),list(game.sites),reason,ci,order)
        calls.append(dict(tick=s["tick"],request=req,reason=reason,output=raw,seconds=round(perf_counter()-t,6)))
        try:
            skills=plan(raw,game.sites)
        except (ValueError,KeyError,TypeError) as ex:
            reason="Invalid skill plan: "+str(ex)
            continue
        reason="Plan exhausted before physical completion"
        for skill in skills:
            initial=game.snapshot()
            seg=dict(skill=str(skill),start=game.tick,call=ci,steps=0)
            segments.append(seg)
            err=precondition(skill,initial)
            ok=False
            if not err:
                for _ in range(LIMIT[skill.name]+1):
                    s=game.snapshot()
                    if done(skill,initial,s):
                        ok=True
                        break
                    if game.done or seg["steps"]==LIMIT[skill.name]:
                        break
                    menu=choices(game,case["id"],order)
                    t=perf_counter()
                    value=controller(skill,s,initial,menu) if controller else action(skill,s,initial)
                    ms=round((perf_counter()-t)*1e3,5)
                    if observe: observe(skill,s,initial,menu,value)
                    trace={"skill":str(skill),"call":ci,"segment":len(segments)-1,"request":req}
                    measured=getattr(controller,"last_measurement",None)
                    if measured:
                        trace["controller_measurement"]=measured
                        ms=measured["first_compute_ms"]
                    advance(game,rec,value,trace,ms)
                    seg["steps"]+=1
                    if not revised and revision_due(case,game.snapshot()):
                        revised=True
                        req=case["revision"]["request"]
                        err="Customer changed the order"
                        break
                    if game.snapshot()["pan"]["phase"]=="fire" and skill.name not in ("extinguish_fire","fry_held"):
                        err="Unexpected pan fire"
                        break
            seg.update(end=game.tick,done=ok,error=err or (None if ok else "Skill timed out or deadline"))
            if not ok:
                reason=seg["error"]+" during "+str(skill)
                break
            if skill.name=="fry_held" and skill.arg=="fire":
                stop="fire_goal"
                break
            if game.done:
                break
        if stop=="fire_goal" or game.done:
            if game.done: stop="delivered" if game.deliveries else "deadline"
            break
    decision_tick=game.tick
    while not game.done:
        advance(game,rec,"wait",{"administrative_idle":True})
    finish(game,rec)
    rec.update(calls=calls,segments=segments,stop=stop,decision_tick=decision_tick,revised=revised,
               episode_wall_seconds=round(perf_counter()-episode_started,6))
    return rec

def audit(case,rec):
    result=sandbox_audit_replay(rec,case)
    if "segments" in rec:
        steps=[[] for _ in rec["segments"]]
        for decision in rec["decisions"]:
            trace=decision["trace"]
            if "segment" in trace:steps[trace["segment"]].append(decision)
        position={}
        for segment,decisions in zip(rec["segments"],steps,strict=True):
            ci=segment["call"]
            call=rec["calls"][ci]
            initial=rec["frames"][segment["start"]]["state"]
            final=rec["frames"][segment["end"]]["state"]
            skills=plan(call["output"],initial["sites"])
            idx=position.get(ci,0)
            skill=skills[idx]
            position[ci]=idx+1
            if str(skill)!=segment["skill"] or segment["steps"]!=len(decisions):
                raise ValueError("Skill trace differs from recorded planner output")
            if segment["done"] and not done(skill,initial,final):
                raise ValueError("Unsatisfied physical skill completion")
            tick=segment["start"]
            for decision in decisions:
                trace=decision["trace"]
                if decision["tick"]!=tick or (trace["skill"],trace["call"],trace["request"])!=(str(skill),ci,call["request"]):
                    raise ValueError("Skill decision boundaries or public request differ")
                s=rec["frames"][tick]["state"]
                if rec["actor"] in ("oracle","skill-teacher","qwen4b","qwen35","deepseek","script-counterfactual"):
                    if action(skill,s,initial)!=decision["choice"]:raise ValueError("Script action differs")
                tick+=len(decision["moves"])
            if tick!=segment["end"]:raise ValueError("Skill segment timing differs")
    if case.get("opening")=="pan_fire":
        fixtures=[d for d in rec["decisions"] if d["trace"].get("fixture")]
        _,opening=start(case,rec["actor"],rec["ordering"])
        if fixtures!=opening["decisions"] or rec["decisions"][:len(fixtures)]!=fixtures:
            raise ValueError("Fire opening differs from registered native setup")
    if case.get("revision"):
        seen=False
        for row in rec["decisions"]:
            trace=row["trace"]
            if trace.get("fixture") or trace.get("administrative_idle"):continue
            state=rec["frames"][row["tick"]]["state"]
            seen |= revision_due(case,state)
            req=case["revision"]["request"] if seen else case["level"]["request"]
            if trace.get("request")!=req:raise ValueError("Policy used an incorrect public order")
        # A revision may arrive at the end of a skill decision before any further decision.
        cutoff=rec.get("decision_tick",rec["final"]["tick"])
        seen |= revision_due(case,rec["frames"][cutoff]["state"])
        if bool(rec["revised"])!=seen:raise ValueError("Incorrect revision trigger")
        result["passed"] &= seen
    if case.get("opening"):
        result["passed"] &= any("fire_out" in d["events"] for d in rec["decisions"]) and rec["final"]["pan"]["phase"]=="empty"
    if case["expected"].get("event"):
        result["passed"] &= any("fire_started" in d["events"] for d in rec["decisions"] if not d["trace"].get("administrative_idle"))
    return result

def dest(actor,split,order,case):
    return HERE/"runs"/actor/split/order/(case["id"]+".json.gz")

def save_run(case,actor,split,order,record):
    path=dest(actor,split,order,case)
    save(path,record)
    return audit(case,read(path))

if __name__=="__main__":
    for split in ("validation","test","hard"):
        tally=[]
        for case in cases(split):
            rec=run(case,"oracle",oracle(case))
            verdict=save_run(case,"oracle",split,"native",rec)
            tally.append(verdict["passed"])
            if not verdict["passed"]: print(case["id"],rec["stop"],rec["segments"][-3:],flush=True)
        print(split,sum(tally),len(tally),flush=True)
