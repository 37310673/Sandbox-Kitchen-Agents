"""Deterministically specify physically playable kitchens before running the teacher."""
import hashlib
from collections import deque
from itertools import combinations
import random


VEGS = ("onion", "tomato", "carrot")
PALETTES = [p for length in (1,2,3) for p in combinations(VEGS, length)]
BURGER_PALETTES = [("lettuce","bread"), ("beef","bread"), ("lettuce","beef","bread")]
BURGERS = ("lettuce_burger", "beef_burger", "combo_burger")
HELD = ("soup:2,0,1", "soup:0,1,2")
CONTROLS = ("soup:1,0,2", "soup:0,2,1")
SOUPS = tuple(f"soup:{o},{t},{n-o-t}" for n in (1,2,3)
              for o in range(n+1) for t in range(n-o+1))
GROUPS = {"train":10,"validation":3,"test":5,"explore":2}
CODES = {"train":"TR","validation":"VA","test":"TE","explore":"EX"}
NAMES = {"onion":"洋葱","tomato":"番茄","carrot":"胡萝卜","lettuce":"生菜","beef":"牛肉","bread":"面包"}
BURGER_NAMES = {"lettuce_burger":"生菜堡","beef_burger":"牛肉堡","combo_burger":"双拼堡"}
LAYOUT_NAMES = ("港口小馆","集市午餐","街角食堂","河岸厨房","林边餐屋","山脚驿站",
                "车站食堂","旧城灶台","码头伙房","松林小屋")


def counts(recipe):
    return tuple(map(int,recipe[5:].split(",")))


def soup_name(recipe):
    return "·".join(f"{NAMES[v]}×{n}" for v,n in zip(VEGS,counts(recipe)) if n)


def eligible(palette):
    return [r for r in SOUPS if r not in HELD and
            all(v in palette or n == 0 for v,n in zip(VEGS,counts(r)))]


def schedule(recipes, horizon, stagger=False):
    return [{"recipe":r, "issued":i*48 if stagger else 0,"deadline":horizon}
            for i,r in enumerate(recipes)]


def soup_scenario(group, slot, split):
    if slot < 7:
        palette = PALETTES[slot]
        options = eligible(palette)
        # Start with recipes that use every available ingredient at least once.
        options.sort(key=lambda r:(-sum(n > 0 for n in counts(r)), sum(counts(r)), r))
        first = options[group % len(options)]
        return palette, [first], "single", [], None
    if slot == 7:
        p = PALETTES[3+group%3]
        options = eligible(p)
        return p, [options[(group+i*2)%len(options)] for i in range(3)], "service", [], None
    if slot == 8:
        p = PALETTES[3+group%3]
        recipe = eligible(p)[(group+3)%len(eligible(p))]
        first = next(v for v,n in zip(VEGS,counts(recipe)) if n)
        return p, [recipe], "handoff", [first+":take","pot:take"], None
    if slot == 9:
        p = PALETTES[3+group%3]
        veg, wrong = p
        recipe = "soup:"+",".join(str(2*int(v==veg)) for v in VEGS)
        return p,[recipe],"wrong_soup",[wrong+":take","pot:take","pot:use"]+["wait"]*20,None
    pair = (slot-10)//2
    p = (("onion","carrot"),("tomato","carrot"))[pair] if group%2==0 else VEGS
    control = CONTROLS[pair]
    if split != "test":
        options = eligible(p)
        recipe = control if slot%2==0 else options[(group*3+pair)%len(options)]
        return p, [recipe], "single", [], None
    recipe = control if slot%2==0 else HELD[pair]
    return p,[recipe],"ratio_control" if slot%2==0 else "new_ratio",[],f"R{pair+1}"


def burger_scenario(group, slot):
    if slot < 3:
        return BURGER_PALETTES[slot],[BURGERS[slot]],"single",[],None
    if slot < 6:
        return BURGER_PALETTES[2],[BURGERS[(group+slot)%3]],"single",[],None
    if slot in (6,7,8):
        order = [BURGERS[(group+slot+i)%3] for i in range(2+(slot%2))]
        return BURGER_PALETTES[2],order,"service",[],None
    if slot == 9:
        return BURGER_PALETTES[2],["combo_burger"],"chopped_handoff",["lettuce:take","board:take"]+["board:use"]*8,None
    if slot == 10:
        return BURGER_PALETTES[1],["beef_burger"],"cooked_handoff",["beef:take","pan:take"]+["wait"]*30,None
    if slot == 11:
        return BURGER_PALETTES[2],["beef_burger"],"wrong_ingredient",["lettuce:take"],None
    if slot == 12:
        return BURGER_PALETTES[2],["combo_burger"],"fire",["beef:take","pan:take"]+["wait"]*70,None
    return BURGER_PALETTES[2],["lettuce_burger"],"wrong_ingredient",["beef:take"],None


def neighbours(x,y):
    return ((x+1,y),(x-1,y),(x,y+1),(x,y-1))


def geometry_key(grid):
    """Canonical shape including internal walls, modulo the eight plane symmetries."""
    variants = []
    rows = tuple(grid)
    for _ in range(4):
        variants.extend(("/".join(rows),"/".join(r[::-1] for r in rows)))
        rows = tuple("".join(row) for row in zip(*reversed(rows)))
    return hashlib.sha256(min(variants).encode()).hexdigest()


def geometry(rng, used):
    while True:
        width,height = rng.choice((7,8,9)),rng.choice((6,7,8))
        floor = {(x,y) for x in range(1,width-1) for y in range(1,height-1)}
        obstacles = rng.sample(sorted(floor),rng.choice((1,2,3,4,5)))
        floor.difference_update(obstacles)
        seen={min(floor)}
        pending=deque(seen)
        while pending:
            for pos in neighbours(*pending.popleft()):
                if pos in floor and pos not in seen:
                    seen.add(pos)
                    pending.append(pos)
        if seen != floor:
            continue
        rows=["".join("." if (x,y) in floor else "#" for x in range(width)) for y in range(height)]
        key=geometry_key(rows)
        if key not in used:
            used.add(key)
            return rows,key


def stations(track,palette):
    sites = [*palette,"plates","serve","bin","storage"]
    if track in ("soup","mixed"):
        sites += ["pot"]
    if track in ("burger","mixed"):
        sites += ["prep"]
        if "beef" in palette:
            sites += ["pan","tool"]
        if "lettuce" in palette:
            sites += ["board"]
    return sites


def placements(grid,names,seed):
    rng=random.Random(seed)
    height,width=len(grid),len(grid[0])
    floor=[(x,y) for y in range(height) for x in range(width) if grid[y][x]=="."]
    adj=set().union(*(set(neighbours(x,y)) for x,y in floor))-set(floor)
    slots=sorted(p for p in adj if 0<=p[0]<width and 0<=p[1]<height)
    rng.shuffle(slots)
    return dict(zip(names,slots)),list(rng.choice(floor)),rng.choice(("up","left","right","down"))


def levels():
    used=set()
    for split_index,(split,ngroups) in enumerate(GROUPS.items()):
        for group in range(ngroups):
            family_seed=80072000+split_index*10000+group*40
            rows,geom=geometry(random.Random(family_seed),used)
            family=f"{CODES[split]}-M{group+1:02d}"
            tracks=("mixed",) if split=="explore" else ("soup","burger")
            for track in tracks:
                nslots=3 if track=="mixed" else 14
                for slot in range(nslots):
                    if track=="soup":
                        palette,recipes,kind,prefix,pair = soup_scenario(group,slot,split)
                    elif track=="burger":
                        palette,recipes,kind,prefix,pair = burger_scenario(group,slot)
                    else:
                        palette=(*VEGS,*BURGER_PALETTES[2])
                        recipes=[("soup:1,1,1","soup:1,1,0","soup:0,1,1")[slot],BURGERS[(slot+group)%3]]
                        kind,prefix,pair="mixed_service",[],None
                    horizon = 480 if len(recipes)>1 else 300 if kind in ("fire","wrong_soup") else 225
                    stage = slot-slot%2 if pair else slot
                    seed=family_seed*100 + {"soup":0,"burger":20,"mixed":40}[track] + stage
                    sites,spawn,facing=placements(rows,stations(track,palette),seed)
                    idx=group*nslots+slot+1
                    ident=f"{track[0].upper()}-{CODES[split]}-{idx:03d}"
                    title=soup_name(recipes[0])+"汤" if track=="soup" else BURGER_NAMES[recipes[0]] if track=="burger" else "汤堡双单"
                    suffix={"fire":"灭火救单","wrong_soup":"换锅重做","wrong_ingredient":"整理错料",
                            "handoff":"接手备料","service":"连续点单","chopped_handoff":"砧板接手","cooked_handoff":"熟肉接手"}
                    if kind in suffix:
                        title=suffix[kind]+" · "+title
                    meta=dict(id=ident,title=title,track=track,split=split,palette=list(palette),recipes=recipes,
                              kind=kind,layout=LAYOUT_NAMES[group%len(LAYOUT_NAMES)],layout_family=family,
                              geometry_sha256=geom,horizon=horizon,order_count=len(recipes),
                              suite="composition" if pair else "exploration" if split=="explore" else "layout",
                              pair_id=f"{family}-{pair}" if pair else None)
                    config=dict(id=ident,grid=rows,sites={k:list(v) for k,v in sites.items()},spawn=spawn,
                                facing=facing,orders=schedule(recipes,horizon,kind=="service" and slot%2==1),
                                horizon=horizon,prefix=prefix,seed=seed)
                    yield meta,config
