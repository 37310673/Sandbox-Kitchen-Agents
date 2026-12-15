"""Compact text and reversible labels for the native station-action menu."""
import json
import sys
from pathlib import Path
HERE = Path(__file__).resolve().parent

KITCHEN = HERE.parents[1]
SK = HERE.parent/"sandbox_kitchen"
LANG = HERE.parent/"language_kitchen"
ORDERS = HERE.parent/"language_orders"
sys.path[:0] = [str(SK),str(ORDERS),str(KITCHEN)]
from sandbox_replay import new_record, advance
from sandbox_observation import describe, menu as sandbox_menu
from interface import menu as classic_menu

RULES = ("Aim to fulfill the order. Station = take/place/plate. Chop 8x on board. "
         "Pan cooks at 30, fire at 70. Load 1-3 into pot, start empty-handed, plate at 20. "
         "Salad: chopped items. Burger: whole bread plus filling.")
SHORT_RULES = "Stations take/place; chop8, pan30/fire70, boil20 empty-handed. Unlisted=empty."
USE = {"board":"chop","pot":"boil","pan":"spray"}
def action_map(game,sandbox=True):
    entries=(sandbox_menu if sandbox else classic_menu)(game)
    result={}
    used_counter=False
    for e in entries:
        a=e["value"]; station,sep,verb=a.partition(":")
        if verb=="use":
            if station in USE:result[USE[station]]=a
        elif verb=="take":
            if station in getattr(game,"counter_positions",{}):
                if used_counter:continue
                used_counter=True
            result[station]=a
        elif a=="wait":result["wait"]=a
    return result

def food(obj):
    if not obj:return "-"
    if isinstance(obj,str):return obj
    if obj.get("kind")=="plate" and not obj.get("contents") and not obj.get("soup"):return "empty plate"
    if "chopped" in obj or "cook" in obj or "soup" in obj:
        return describe(obj).replace(" whole raw","").replace(" whole "," ").replace(" raw "," ")
    return " ".join(str(x) for x in (obj.get("kind"),obj.get("state")) if x) + (" "+str(obj["contents"]) if obj.get("contents") else "")

def public_text(s,request,rules,history=(),short=False):
    pan,pot=s["pan"],s["pot"]
    def vessel(o,contents):
        return "/".join(str(v) for v in (o.get("phase"),o.get("progress") or None,contents) if v and v!="-")
    pan_f=food(pan.get("item") or pan.get("food"))
    pot_f=",".join(food(f) for f in pot.get("ingredients",[]))
    parts=[rules,request,f"{s['tick']}/{s.get('horizon',240)} hand={food(s['chef']['hand'])}"]
    for station,value in (("pan",vessel(pan,pan_f)),("pot",vessel(pot,pot_f))):
        if not short or value not in ("empty","idle",""):
            parts.append(station+"="+value)
    surfaces={k:food(s.get(k)) for k in ("board","prep","storage") if s.get(k)}
    surfaces.update({k:food(v) for k,v in (s.get("counter_items") or {}).items() if v})
    parts.extend(k+"="+v for k,v in surfaces.items())
    if history:
        parts.append("Recent "+"/".join(a+" "+",".join(ev) for a,ev in history[-5:]))
    return " | ".join(parts)

def payload(model,state,actions,instructions="Next action?"):
    return {"state":state,"model":model,"questions":{"act":{"type":"choice","instructions":instructions,
                                        "criteria":dict.fromkeys(actions)}}}

