"""Public skill grammar and physical contracts. No ticket text or dish IDs enter these functions."""
from dataclasses import dataclass
from pathlib import Path
import json
import re
import sys

HERE = Path(__file__).resolve().parent
KITCHEN = HERE.parents[1]
SK = HERE.parent / "sandbox_kitchen"
sys.path[:0] = [str(SK), str(KITCHEN)]
from sandbox_recipes import FOODS

LIMIT = {"fetch":16, "chop_held":20, "fry_held":90, "load_pot_held":10,
         "boil_and_serve_soup":38, "plate_held":16, "serve_plate":10, "extinguish_fire":23}

@dataclass(frozen=True)
class Skill:
    name: str
    arg: str = ""

    def __str__(self):
        return f"{self.name}({self.arg})"

def parse(value, sites):
    if not isinstance(value, str):
        raise ValueError("Expected a skill call string")
    match = re.fullmatch(r"([a-z_]+)\(\s*([a-z]*)\s*\)", value.strip())
    if not match or match[1] not in LIMIT:
        raise ValueError("Unknown skill: " + value[:80])
    name, arg = match.groups()
    allowed = set(sites).intersection(FOODS) if name == "fetch" else {"fire","cooked"} if name == "fry_held" else {""}
    if arg not in allowed:
        raise ValueError(f"Invalid argument for {name}: {arg}")
    return Skill(name, arg)

def plan(value, sites):
    if isinstance(value, str):
        value = json.loads(value)
    skills = value["skills"]
    if not isinstance(skills, list) or not 1 <= len(skills) <= 40:
        raise ValueError("Expected 1 to 40 ordered skills")
    return [parse(s, sites) for s in skills]

def hand(s):
    return s["chef"]["hand"] or {}

def food_tags(obj):
    return tuple((obj or {}).get(k) for k in ("kind","cook","chopped"))

def done(skill, start, s):
    name = skill.name
    initial, held = hand(start), hand(s)
    if name == "fetch":
        return held.get("kind") == skill.arg and held.get("cook") == "raw" and not held["chopped"]
    if name == "chop_held":
        return (food_tags(held) == (initial.get("kind"), initial.get("cook"), True) and not s["board"])
    if name == "fry_held":
        if skill.arg == "fire":
            return len(s["fire_ticks"]) > len(start["fire_ticks"])
        return food_tags(held) == (initial.get("kind"),"cooked",initial.get("chopped")) and s["pan"]["phase"] == "empty"
    if name == "load_pot_held":
        return not held and s["pot"]["ingredients"] == start["pot"]["ingredients"] + [initial]
    if name == "plate_held":
        before = (start["prep"] or {}).get("contents", [])
        return not held and (s["prep"] or {}).get("contents") == before + [initial]
    if name in ("serve_plate","boil_and_serve_soup"):
        return len(s["deliveries"]) > len(start["deliveries"])
    return (s["pan"]["phase"] == "empty" and not held and (s["tool"] or {}).get("kind") == "extinguisher")

def precondition(skill, s):
    name = skill.name
    held = hand(s)
    if name in ("chop_held","fry_held","load_pot_held","plate_held"):
        if held.get("kind") not in FOODS:
            return "Requires held food"
        if name == "chop_held" and s["board"]:
            return "Board occupied"
        if name == "fry_held" and s["pan"]["phase"] != "empty":
            return "Pan occupied"
        if name == "load_pot_held" and (s["pot"]["phase"] not in ("empty","loading") or len(s["pot"]["ingredients"]) >= 3):
            return "Pot cannot accept food"
    if name == "boil_and_serve_soup" and (held or not s["pot"]["ingredients"]):
        return "Requires loaded pot and empty hand"
    if name == "serve_plate" and not ((s["prep"] or {}).get("contents") or held.get("contents")):
        return "Requires plated food"
    if name == "extinguish_fire" and s["pan"]["phase"] != "fire":
        return "No active fire"
    return None
