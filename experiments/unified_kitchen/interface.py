"""The shared model action space, observations, navigation and game replay."""
from collections import Counter
from copy import deepcopy
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path

from engine import Kitchen, route

HERE = Path(__file__).resolve().parent
TARGETS = ("onion", "tomato", "carrot", "lettuce", "beef", "bread", "plates",
           "pot", "pan", "board", "prep", "storage", "tool", "serve", "bin")
NAMES = ("onion dispenser", "tomato dispenser", "carrot dispenser", "lettuce dispenser",
         "beef dispenser", "bread dispenser", "plate dispenser", "soup pot", "frying pan",
         "chopping board", "assembly counter", "spare counter", "extinguisher rack",
         "serving window", "trash bin")
SOUP_INGREDIENTS = ("onion", "tomato", "carrot")
RULES = ("You control one chef in a mixed kitchen. Fill the visible orders on time. "
         "Choose a target and press either take/place or use once. Navigation walks there while "
         "both pans keep cooking. A take/place press at a dispenser picks up one item. "
         "At a counter it deposits, retrieves or combines food. "
         "For soup, put the requested raw vegetables in the pot, press USE empty-handed to start, "
         "then take the ready soup with a plate and serve it. A soup code gives counts of "
         "onion, tomato and carrot in that order. For burgers, load raw beef in the frying pan "
         "and collect cooked beef with a plate. Place lettuce on the board, USE to chop, "
         "then collect with a plate. Assemble bread and required toppings on a plate, and serve. "
         "With a fire, free your hands, take the extinguisher, USE at the pan until clear, "
         "return the tool, and discard burnt food. Wait advances one kitchen tick.")
QUESTION = "Which station and button should the chef choose next in this kitchen?"


def menu(game):
    """Named stations have both buttons; plain counters support taking or placing."""
    options = []
    for target, label in zip(TARGETS, NAMES):
        if target not in game.sites:
            continue
        for verb, title in (("take", "Pick up or put down"), ("use", "Use")):
            options.append({"value": f"{target}:{verb}", "description": f"{title} at the {label} once"})
    if game.level_id is not None:
        for target, (x, y) in game.counter_positions.items():
            options.append({"value": f"{target}:take",
                            "description": f"Pick up or put down at the plain counter at ({x}, {y})"})
    return options + [{"value":"wait", "description":"Wait for one kitchen tick"}]


def execute(game, value, on_step=None):
    moves = game.plan(value)
    performed = []
    for move in moves:
        if game.done:
            break
        state = game.step(move)
        performed.append(move)
        if on_step is not None:
            on_step(state, move)
    return performed


STATION_SPRITES = dict(onion="FreshOnion", tomato="FreshTomato", carrot="FreshCarrot",
    lettuce="LettuceStation", beef="BeefStation", bread="BreadStation", plates="PlateStation",
    pot="souppot", pan="Pan", board="cutboard", tool="fire_extinguisher", serve="delivery", bin="Dustbin")


@lru_cache(maxsize=128)
def sprite(name, size):
    from PIL import Image
    with Image.open(HERE/"web"/"assets"/(name+".png")) as img:
        img = img.convert("RGBA")
        img.thumbnail((size,size),Image.Resampling.NEAREST)
        return img.copy()


def draw_rgb(state):
    from PIL import Image, ImageDraw
    tile = 45
    grid = state["grid"]
    canvas = Image.new("RGB", (len(grid[0])*tile,len(grid)*tile+25), "#172523")
    draw = ImageDraw.Draw(canvas)
    expanded = state.get("ruleset") == "composition"
    if expanded:
        import composition_observation

    def paste(name, x, y, size):
        img = sprite(name,size)
        canvas.paste(img,(int(x-img.width/2),int(y-img.height/2)),img)

    def item(obj):
        if not obj:
            return None
        kind = obj["kind"]
        if kind == "plate":
            contents = obj.get("contents",[])
            if "bread" in contents:
                return ("BeefLettuceBurger" if {"chopped_lettuce","cooked_beef"}.issubset(contents)
                        else "BeefBurger" if "cooked_beef" in contents
                        else "LettuceBurger" if "chopped_lettuce" in contents else "Bread")
            return "Plate"
        if kind == "lettuce":
            return "ChoppedLettuce" if obj.get("state") == "chopped" else "FreshLettuce"
        if kind == "beef":
            return {"cooked":"FriedBeef","burnt":"OvercookedBeef"}.get(obj.get("state"),"Beef")
        return {"extinguisher":"fire_extinguisher","bread":"Bread","tomato":"FreshTomato",
                "onion":"FreshOnion","carrot":"FreshCarrot"}.get(kind)

    def draw_item(obj, x, y, size):
        if expanded and composition_observation.draw_object(obj, paste, x, y, size):
            return
        name = item(obj)
        if not name:
            return
        paste(name, x, y, size)
        if "level_id" not in state or obj["kind"] != "plate" or name != "Plate":
            return
        toppings = []
        for token in obj["contents"]:
            if token.startswith("soup:"):
                for veg, count in zip(SOUP_INGREDIENTS, map(int, token[5:].split(","))):
                    toppings.extend([STATION_SPRITES[veg]] * count)
            else:
                toppings.append({"chopped_lettuce": "ChoppedLettuce", "cooked_beef": "FriedBeef",
                                 "burnt_beef": "OvercookedBeef"}[token])
        for i, topping in enumerate(toppings):
            paste(topping, x + (i - (len(toppings)-1)/2)*size*.23, y, max(6, int(size*.44)))

    def meter(x, y, done, total, color):
        width = 32
        draw.rectangle((x-17, y+14, x+17, y+19), fill="#252525")
        filled = round(width * min(1, max(0, done / total)))
        if filled:
            draw.rectangle((x-16, y+15, x-17+filled, y+18), fill=color)

    for y,row in enumerate(grid):
        for x,cell in enumerate(row):
            color = "#d1ad7e" if cell == "#" else ("#eee0bf" if (x+y)%2 else "#f7ead3")
            draw.rectangle((x*tile,y*tile,(x+1)*tile-1,(y+1)*tile-1),fill=color,outline="#ad956f")
    for x,y in state.get("obstacles", ()):
        left,top = x*tile,y*tile
        draw.rectangle((left,top,left+tile-1,top+tile-1),fill="#747985",outline="#454956")
        for offset in (15,30):
            draw.line((left,top+offset,left+tile-1,top+offset),fill="#454956")
        for dx,dy in ((20,0),(33,15),(14,30)):
            draw.line((left+dx,top+dy,left+dx,top+dy+14),fill="#454956")
    for key,(x,y) in state["sites"].items():
        cx,cy=(x+.5)*tile,(y+.5)*tile
        name=STATION_SPRITES.get(key)
        if key=="tool" and not state["tool"]:
            name=None
        if name:
            paste(name,cx,cy,33)
        if key in ("board","prep","storage"):
            draw_item(state[key], cx, cy, 27)
        if key=="pan" and state["pan"]["phase"]!="empty":
            phase=state["pan"]["phase"]
            paste({"cooking":"Beef","ready":"FriedBeef","fire":"fire","burnt":"OvercookedBeef"}[phase],cx,cy,26)
        if key=="pot":
            for i,food in enumerate(state["pot"]["ingredients"]):
                paste(STATION_SPRITES[food],cx-10+i*10,cy,13)
        if "level_id" in state:
            if key == "board" and state["board"]:
                meter(cx, cy, state["board"]["progress"], 8, "#56c990")
            if key in ("pot","pan"):
                station = state[key]
                phase = station["phase"]
                if key == "pan" and phase == "ready":
                    meter(cx, cy, station["burn_at"] - station["progress"],
                          station["burn_at"] - station["duration"], "#ffb644")
                elif phase in ("cooking", "ready"):
                    meter(cx, cy, station["progress"], station["duration"], "#56c990")
                elif phase == "fire":
                    meter(cx, cy, station["fire_progress"], 5, "#63bded")
        elif key in ("pot","pan") and state[key]["phase"] in ("ready","cooking","fire","burnt"):
            draw.rectangle((cx-16,cy+16,cx+16,cy+19), fill={
                "ready":"#278a4f","cooking":"#f8b246","fire":"#ee432b","burnt":"#413932"}[state[key]["phase"]])
    for target, obj in state.get("counter_items", {}).items():
        _, x, y = target.split("_")
        draw_item(obj, (int(x)+.5)*tile, (int(y)+.5)*tile, 31)
    chef=state["chef"]
    x,y=chef["pos"]
    cx,cy=(x+.5)*tile,(y+.5)*tile
    paste("agent-blue-arrow_"+chef["facing"],cx,cy,42)
    draw_item(chef["hand"], cx+10, cy+6, 22)
    if expanded:
        composition_observation.draw_tickets(draw, paste, state, canvas.width, len(grid)*tile)
    else:
        text=" | ".join(t["recipe"] for t in state["orders"])
        draw.text((4,len(grid)*tile+4),f"{state['tick']}/{state['horizon']}  {text}",fill="#ffffff")
    out=BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()


def caption(state):
    keys = ("tick","horizon","chef","orders","pot","pan","board","prep","storage","tool")
    public = {k:state[k] for k in keys}
    rules = RULES
    if state.get("ruleset") == "composition":
        from composition_observation import RULES as expanded_rules, public_tickets
        rules = expanded_rules
        public["orders"] = public_tickets(state["orders"])
    if "level_id" in state:
        public["stations"] = [name for name in TARGETS if name in state["sites"]]
        for key in ("pot","pan","board","prep","storage","tool"):
            if key not in state["sites"]:
                public.pop(key)
        rules = rules.replace("in a mixed kitchen", "in this kitchen")
        rules += (" Place items on plain counters and retrieve them with take/place. "
                  "Return an empty plate to the plate dispenser or discard it at the bin. "
                  "At the bin, the first press empties a full plate and the next discards the empty plate.")
        if state.get("counter_items"):
            public["counter_items"] = state["counter_items"]
    return rules + "\nCurrent kitchen: " + json.dumps(public, separators=(",",":"))


def observe(game):
    state = game.snapshot()
    return draw_rgb(state), caption(state)


def play_episode(seed, policy, orders=None, horizon=320, actor="policy", capture=True, level=None):
    game = Kitchen(seed=seed, orders=orders, horizon=horizon, level=level)
    choices = menu(game)
    initial = game.snapshot()
    frames = [{"state":initial,"action":None,"target":None,"verb":None}] if capture else []
    decisions = []
    while not game.snapshot()["done"]:
        before = game.snapshot()["tick"]
        png, text = observe(game)
        value = policy(game, png, text, choices)
        target, _, verb = value.partition(":")
        def append(state, move):
            frames.append({"state":state,"action":move,"target":target,"verb":verb or "wait"})
        moves = execute(game,value,append if capture else None)
        assert moves and game.snapshot()["tick"] == before + len(moves)
        decisions.append({"tick":before,"choice":value,"moves":moves})
    record = {"version":1,"actor":actor,"seed":game.seed,"horizon":game.horizon,
            "order_recipes":[t["recipe"] for t in initial["orders"]],
            "schedule":orders,
            "frames":frames,"decisions":decisions,"final":game.snapshot()}
    if level is not None:
        record.update(version=2, level=deepcopy(level), schedule=deepcopy(level["orders"]))
    return record


def audit_replay(record):
    """Rebuild from the seed and orders, verify every chosen route, primitive key and ticket."""
    schedule = record.get("schedule",record["order_recipes"])
    game = Kitchen(seed=record["seed"],orders=schedule,horizon=record["horizon"],level=record.get("level"))
    frames = record["frames"]
    assert frames and frames[0]["state"] == game.snapshot()
    cursor = 0
    for decision in record["decisions"]:
        value = decision["choice"]
        target, _, verb = value.partition(":")
        assert game.snapshot()["tick"] == decision["tick"]
        def check(state, move):
            nonlocal cursor
            cursor += 1
            assert frames[cursor] == {"state":state,"action":move,"target":target,"verb":verb or "wait"}
        assert execute(game, value, check) == decision["moves"]
    assert cursor == len(frames)-1 and game.snapshot() == record["final"] and game.snapshot()["done"]
    return {"ticks":cursor,"decisions":len(record["decisions"]),
            "correct":sum(r["correct"] for r in record["final"]["deliveries"]),
            "choices":dict(Counter(row["choice"] for row in record["decisions"]))}
