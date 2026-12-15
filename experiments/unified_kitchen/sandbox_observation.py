"""Public station menu, caption and RGB view. Only this module reads the Gemini manifest."""
from functools import lru_cache
from io import BytesIO
import json
import os
from pathlib import Path
from PIL import Image, ImageDraw

from interface import STATION_SPRITES
from sandbox_recipes import FOODS

ASSETS = Path(os.environ.get("SANDBOX_KITCHEN_ASSETS", Path(__file__).resolve().parent / "web/assets"))
MANIFEST = ASSETS / "sandbox/manifest.json"
SPEC = json.loads(MANIFEST.read_bytes()) if MANIFEST.is_file() else {}
FALLBACK_COLORS = {"spinach": "#38894c", "chicken": "#d89579", "fish": "#629bbd",
                   "beef": "#a74743", "bread": "#d4a455"}
SHORT = {"spinach": "Sp", "chicken": "Ch", "fish": "Fi", "beef": "Bf", "bread": "Br"}


def menu(game):
    result = []
    for station in game.sites:
        for verb, title in (("take", "Pick up or put down"), ("use", "Use")):
            result.append({"value": f"{station}:{verb}", "description": f"{title} at the {station} once"})
    for key in game.counter_positions:
        result.append({"value": key + ":take", "description": "Pick up or put down at " + key})
    return result + [{"value": "wait", "description": "Advance one tick"}]


def describe(obj):
    if not obj:
        return "empty"
    if obj["kind"] == "extinguisher":
        return "extinguisher"
    if obj["kind"] == "plate":
        foods = (obj.get("soup") or {}).get("items_at_load", obj["contents"])
        return "plate(" + obj["dish"] + ": " + ", ".join(map(describe, foods)) + ")"
    cut = "chopped" if obj["chopped"] else "whole"
    if 0 < obj.get("chop_progress", 0) < 8:
        cut += f' chop {obj["chop_progress"]}/8'
    return f'{obj["kind"]} {cut} {obj["cook"]}'


def caption(s):
    chef, pan, pot = s["chef"], s["pan"], s["pot"]
    lines = [f'Customer: {s["request"]}', f'Tick {s["tick"]}/{s["horizon"]}. Chef {chef["pos"]} '
             f'facing {chef["facing"]}; hand: {describe(chef["hand"])}',
             f'pan: {pan["phase"]} | {describe(pan["item"])} ({pan["progress"]}/70); spray {pan["fire_progress"]}/5',
             f'pot: {pot["phase"]} ({pot["progress"]}/20) | loaded: '
             + (", ".join(map(describe, pot["ingredients"])) or "nothing")]
    surfaces = {k: s[k] for k in ("board", "prep", "storage", "tool") if k in s["sites"]}
    surfaces.update(s["counter_items"])
    lines.append(" | ".join(f"{k}: {describe(v)}" for k, v in surfaces.items()))
    return "\n".join(lines)


@lru_cache(maxsize=256)
def _sprite(path):
    if not path or not Path(path).is_file():
        return None
    with Image.open(path) as im:
        return im.convert("RGBA")


def _asset(name):
    return _sprite(ASSETS / (name + ".png")) if name else None


def _entry(kind, key):
    value = SPEC.get("ingredients", {}).get(kind, {}).get(key)
    if isinstance(value, str):
        base = ASSETS if value.startswith("sandbox/") else MANIFEST.parent
        return _sprite(base / value)
    return None


def _paste(canvas, sprite, x, y, size):
    if sprite is None:
        return
    copy = sprite.copy()
    copy.thumbnail((size, size), Image.Resampling.NEAREST)
    canvas.paste(copy, (round(x - copy.width / 2), round(y - copy.height / 2)), copy)


def _food_icon(obj, station=False):
    kind, cook = obj["kind"], obj.get("cook", "raw")
    chopped = obj.get("chopped", False)
    key = "station" if station else "chopped" if chopped else "whole"
    icon = _entry(kind, key)
    if icon is None:
        old = (STATION_SPRITES.get(kind) if station else "Chopped" + kind.title() if chopped
               else {"beef": "Beef", "bread": "Bread"}.get(kind, "Fresh" + kind.title()))
        icon = _asset(old)
    if icon is None:
        icon = Image.new("RGBA", (32, 32))
        d = ImageDraw.Draw(icon)
        color = FALLBACK_COLORS.get(kind, "#ad9a80")
        if chopped:
            for x, y in [(2, 5), (17, 3), (10, 17)]:
                d.rectangle((x, y, x+12, y+12), fill=color, outline="#252835")
        else:
            d.rounded_rectangle((1, 3, 30, 28), radius=3 if station else 10, fill=color, outline="#252835")
        d.text((8, 9), SHORT.get(kind, kind[:2]), fill="white", stroke_width=1, stroke_fill="#252835")
    if cook == "raw" or station:
        return icon
    override = None if chopped else _entry(kind, cook + "_whole_override") or _entry(kind, cook + "_override")
    if override is None and kind == "beef" and not chopped:
        override = _asset("FriedBeef" if cook == "cooked" else "OvercookedBeef")
    return override if override is not None else _tint(icon, cook)


@lru_cache(maxsize=128)
def _tinted_asset(path, cook):
    return _tint(_sprite(path), cook)


def _tint(icon, cook):
    result = icon.copy().convert("RGBA")
    if cook == "raw":
        return result
    ov = SPEC.get("cook_overlays", {}).get(cook, {})
    mixing = ov.get("blend_alpha", .5)
    out = []
    for idx, (r, g, b, a) in enumerate(result.getdata()):
        if a < 128 or max(r, g, b) < 32:
            out.append((r, g, b, a))
            continue
        if cook == "cooked":
            rgb = [int(c*(1-mixing)+v*mixing) for c,v in zip((r,g,b), ov.get("blend_rgb", [196,114,40]))]
        else:
            base = int(ov.get("desaturate_base",28) + (.299*r+.587*g+.114*b)*ov.get("desaturate_lum_scale",.19))
            rgb = [base + v for v in ov.get("warm_offset", [8,3,0])]
        if idx//result.width % ov.get("stripe_period",5) == ov.get("stripe_offset",2):
            rgb = [int(c*v) for c,v in zip(rgb, ov.get("stripe_scale", [.56,.5,.44]))]
        out.append((*rgb, a))
    result.putdata(out)
    return result


def _at(canvas, sprite, x, y, w, h=None):
    if sprite is None:
        return
    im = sprite.resize((max(1, int(w+.5)), max(1, int((w if h is None else h)+.5))), Image.Resampling.NEAREST)
    pos = (int(x+.5), int(y+.5))
    if canvas.mode == "RGBA":
        canvas.alpha_composite(im, pos)
    else:
        canvas.paste(im, pos, im)


@lru_cache(maxsize=96)
def _icon(kind, chopped, cook):
    sprite = _food_icon({"kind": kind, "chopped": chopped, "cook": cook})
    scale = 32/max(sprite.size)
    w,h = [max(1,int(v*scale+.5)) for v in sprite.size]
    out = Image.new("RGBA", (32,32))
    _at(out, sprite, (32-w)/2, (32-h)/2, w, h)
    return out


def _food(canvas, obj, x, y, size, badge=True):
    cook = obj.get("cook", "raw")
    _at(canvas, _icon(obj["kind"], obj.get("chopped", False), cook), x, y, size)
    path = SPEC.get("cook_overlays", {}).get(cook, {}).get("badge")
    if badge and path and size >= 20:
        dim = max(7, int(size*.3+.5))
        _at(canvas, _sprite(MANIFEST.parent / path), x+size-dim, y+size-dim, dim)


def broth_color(foods, hot=True):
    from PIL import ImageColor
    options = SPEC.get("soup_broth", {})
    if not hot:
        return options.get("unheated", "#47546a")
    colors = [ImageColor.getrgb(SPEC.get("ingredients", {}).get(f["kind"], {}).get("broth_color", "#b89f64"))
              for f in foods]
    if not colors:
        return options.get("default_hot", "#b89f64")
    avg = [int(sum(channel)/len(colors)+.5) for channel in zip(*colors)]
    if any(f["cook"] == "burnt" for f in foods):
        avg = [int(c*v+.5) for c,v in zip(avg, (.45,.42,.4))]
    return tuple(avg)


def draw_object(canvas, obj, cx, cy, size):
    if not obj:
        return
    x, y = cx-size/2, cy-size/2
    if obj["kind"] == "extinguisher":
        _at(canvas, _asset("fire_extinguisher"), x,y,size)
        return
    if obj["kind"] != "plate":
        _food(canvas, obj, x,y,size)
        return
    cfg = SPEC.get("plate_layouts", {})
    _at(canvas, _sprite(MANIFEST.parent/cfg.get("base_plate", "../Plate.png")), x,y,size)
    soup = obj.get("soup")
    foods = soup["items_at_load"] if soup else obj["contents"]
    if soup:
        _at(canvas, _sprite(MANIFEST.parent/cfg.get("soup_bowl", "../oc-soup-dish.png")), x,y,size)
        ImageDraw.Draw(canvas).ellipse((x+size*.23,y+size*.26,x+size*.77,y+size*.78), fill=broth_color(foods))
    if obj.get("dish") == "burger":
        bun = next(f for f in foods if f["kind"] == "bread" and not f["chopped"])
        fills = [f for f in foods if f is not bun]
        layers = cfg.get("burger", {})
        base = layers.get("bun_bottom", {"x":.12,"y":.65,"w":.76,"h":.19})
        top = layers.get("bun_top", {"h":.28})
        bread = SPEC.get("ingredients", {}).get("bread", {})
        bx, bw = x+size*base["x"], int(size*base["w"]+.5)
        def bun_layer(key, ypos, height):
            path = MANIFEST.parent / bread.get(key, "missing.png")
            sprite = _tinted_asset(path,bun["cook"]) if path.is_file() else _food_icon(bun)
            _at(canvas,sprite,bx,ypos,bw,size*height)
        bun_layer("bun_bottom", y+size*base["y"], base["h"])
        fsize = int(size*layers.get("filling_scale",.42)+.5)
        fy = y+size*layers.get("filling_start_y",.56)
        for i, f in enumerate(fills):
            dx = (1 if i%2 else -1)*size*.07 if len(fills)>1 else 0
            _food(canvas, f, cx-fsize/2+dx, fy-fsize/2, fsize, False)
            fy -= size*layers.get("filling_step_y",.12)
        bun_layer("bun_top", max(y+2, fy-size*layers.get("bun_top_offset_y",.25)), top["h"])
        return
    if foods:
        fallback = {"scale": .48, "spots": [[(i+.5)/len(foods)-.24,.25] for i in range(len(foods))]}
        slots = cfg.get("soup_garnish" if soup else "portions", {}).get(str(len(foods)), fallback)
        dim = max(9 if soup else 10, int(size*slots["scale"]+.5))
        for f, (dx,dy) in zip(foods, slots["spots"]):
            _food(canvas, f, x+dx*size, y+dy*size, dim, not soup and size >= 32)


def _draw_local(s):
    tile = 45
    grid = s["grid"]
    canvas = Image.new("RGB", (len(grid[0])*tile, len(grid)*tile+24), "#252835")
    d = ImageDraw.Draw(canvas)
    for y, row in enumerate(grid):
        for x, cell in enumerate(row):
            color = "#d1ad7e" if cell == "#" else ("#eee0bf" if (x+y)%2 else "#f7ead3")
            d.rectangle((x*tile, y*tile, (x+1)*tile-1, (y+1)*tile-1), fill=color, outline="#ad956f")
    for key, (x, y) in s["sites"].items():
        cx, cy = (x+.5)*tile, (y+.5)*tile
        if key in FOODS:
            _paste(canvas, _food_icon({"kind": key}, station=True), cx, cy, 33)
            continue
        if key != "tool":
            _paste(canvas, _asset(STATION_SPRITES.get(key)), cx, cy, 33)
        if key in ("board", "prep", "storage", "tool"):
            draw_object(canvas, s[key], cx, cy, 30)
        if key == "pan":
            draw_object(canvas, s["pan"]["item"], cx, cy, 29)
            if s["pan"]["phase"] == "fire":
                _paste(canvas, _asset("fire"), cx, cy, 34)
        if key == "pot":
            if s[key]["ingredients"]:
                d.ellipse((cx-11,cy-6,cx+11,cy+5),
                          fill=broth_color(s[key]["ingredients"], s[key]["phase"] in ("cooking","ready")))
            for i, f in enumerate(s[key]["ingredients"]):
                draw_object(canvas, f, cx + (i-(len(s[key]["ingredients"])-1)/2)*11, cy, 16)
        if key in ("pan", "pot") and s[key]["progress"] or key == "board" and s[key]:
            current, maximum = ((s[key]["chop_progress"], 8) if key == "board" else
                                (s[key]["progress"], 70 if key == "pan" else 20))
            d.rectangle((cx-16, cy+15, cx+16, cy+19), fill="#252835")
            if current:
                d.rectangle((cx-16, cy+16, cx-16+32*current/maximum, cy+18), fill="#eab654")
    for key, obj in s["counter_items"].items():
        _, x, y = key.split("_")
        draw_object(canvas, obj, (int(x)+.5)*tile, (int(y)+.5)*tile, 30)
    chef = s["chef"]
    x, y = chef["pos"]
    cx, cy = (x+.5)*tile, (y+.5)*tile
    _paste(canvas, _asset("agent-blue-arrow_" + chef["facing"]), cx, cy, 42)
    draw_object(canvas, chef["hand"], cx+10, cy+6, 25)
    d.text((4, len(grid)*tile+4), f'{s["tick"]}/{s["horizon"]}  {s["last_event"]}', fill="white")
    out = BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()


_worker = None


def draw_rgb(state):
    """Use the same pinned Pillow renderer in both course Python environments."""
    global _worker
    interpreter = os.environ.get("SANDBOX_RENDER_PYTHON")
    if not interpreter:
        return _draw_local(state)
    import base64
    import subprocess
    if _worker is None:
        _worker = subprocess.Popen([interpreter, "-Bu", __file__], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   env={k:v for k,v in os.environ.items() if k != "SANDBOX_RENDER_PYTHON"})
    _worker.stdin.write(json.dumps(state).encode() + b"\n")
    _worker.stdin.flush()
    line = _worker.stdout.readline()
    if not line:
        raise RuntimeError("Course renderer exited")
    return base64.b64decode(line.strip(), validate=True)


if __name__ == "__main__":
    import base64
    import sys
    for line in sys.stdin.buffer:
        print(base64.b64encode(_draw_local(json.loads(line))).decode(), flush=True)
