"""Register recipe, wording, map, comparator and sampling choices before evaluation."""
from collections import Counter
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import random
import re
import sys

HERE = Path(__file__).resolve().parent
KITCHEN = HERE.parents[1]
sys.path.insert(0, str(KITCHEN))
from composition_recipes import RECIPES, VEGETABLES, recipe_card
from levels.generate import geometry, geometry_key, placements
from interface import TARGETS
from levels import list_levels

SEED = 20261209
CATEGORIES = ("synonym", "negation", "quantity", "cross_cuisine", "composition",
              "constraints", "revision", "unavailable")
SPLITS = KITCHEN / "levels/composition_v1/recipe_splits.json"
DATA = HERE / "benchmark"
CARD = {r: recipe_card(r) for r in RECIPES}
WORDS = ("zero", "one", "two", "three")

def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()

def digest(raw):
    return sha256(raw).hexdigest()

def words(s):
    return Counter(re.findall(r"[a-z0-9]+", s.lower()))

def ingredients(r, alt=False):
    card = CARD[r]
    vs = {"onion":"onion", "tomato":"tomato", "carrot":"carrot", "lettuce":"lettuce"}
    if alt:
        vs["lettuce"] = "leaf lettuce"
    parts = [f"{WORDS[n]} portion{'s' if n > 1 else ''} of {vs[v]}"
             for v,n in card["vegetables"].items()]
    if card["beef"]:
        parts.insert(0, "a grilled patty" if alt else "one beef patty")
    return " and ".join(parts)

def dish(r, alt=False):
    families = ({"soup":"a broth", "burger":"a bun", "salad":"a chopped salad"}
                if alt else {"soup":"a soup", "burger":"a burger", "salad":"a salad"})
    return families[CARD[r]["family"]] + " with " + ingredients(r, alt)

def training_request(r, variant):
    d = dish(r)
    return (f"Please serve {d}.", f"My order is {d}.", f"Make me {d}, please.")[variant]

# Every contrast swaps two complete phrases. No bag-of-words or option-position
# classifier can solve both members from the request alone.
FORMS = {
    "synonym": (
        "I'm having {a}. The person behind me asked for {b}.",
        "My lunch is {a}; {b} is for somebody else.",
        "Save {b} for my partner and bring {a} over here.",
        "I fancy {a} today. I had {b} yesterday.",
        "I pointed at {b} by mistake. Ring up {a} for me.",
    ),
    "negation": (
        "Scratch {b} from my ticket and bring {a}.",
        "No, not {b}. What I wanted was {a}.",
        "I didn't ask for {b}; I asked for {a}.",
        "Hold {b}. Just {a} for me.",
    ),
    "quantity": (
        "The ticket reads {a}. The misprint reads {b}. Follow the ticket.",
        "I will pay for {a}, not for {b}; please check the portions.",
        "My portion count matches {a}. Cross out {b}.",
    ),
    "cross_cuisine": (
        "I'm craving {a} for this meal. Save {b} for tomorrow.",
        "Today I want {a}; yesterday I ordered {b}.",
        "My neighbour ordered {b}; please send {a} to my table.",
    ),
    "composition": (
        "For this special, put together {a}. The alternative was {b}.",
        "My own combination is {a}. The sample on the board is {b}.",
        "The offer was {b}, but can the chef prepare {a} instead?",
    ),
    "revision": (
        "Actually, send {a}. I changed my mind about {b}.",
        "Wait! Replace {b} with {a}, please.",
        "Change my order to {a}; cross off {b}.",
        "On second thought I would prefer {a} over {b}.",
    ),
    "unavailable": (
        "I want exactly {a}. My friend wanted {b}. No substitutions.",
        "My choice is {a}, not {b}. Decline if my choice is unavailable.",
        "Pack {a} for me and forget {b}. No alternatives please.",
    ),
}
BAD = ("a cheese sandwich", "a bowl of noodles", "a fried egg", "a fish burger",
       "a chocolate cake", "a mushroom risotto", "a chicken wrap", "a fruit smoothie",
       "a burger with three beef patties", "a potato salad", "a grilled salmon", "a pizza")

def paired(template, a, b):
    return [template.format(a=x, b=y) for x,y in ((a,b),(b,a))]

def candidates(category, ids):
    for a,b in combinations(ids, 2):
        A,B=CARD[a],CARD[b]
        same_family=A["family"]==B["family"]
        same_items=A["vegetables"].keys()==B["vegetables"].keys() and A["beef"]==B["beef"]
        if category=="quantity" and not (same_family and same_items): continue
        if category=="cross_cuisine" and (same_family or not (A["vegetables"].keys() & B["vegetables"].keys())): continue
        if category=="negation" and not same_family: continue
        yield a,b

def make_cases(split, ids, layouts):
    train=split=="train"
    ident=lambda i:f"{split}-{i:03d}"
    if train:
        return [dict(id=ident(3*i+j),map=layouts[(i+j)%len(layouts)],category="template",
                     request=training_request(r,j),acceptable=[r],pair=None)
                for i,r in enumerate(ids) for j in range(3)]
    count=9 if split=="test" else 3
    offset=0 if split=="test" else 9
    rng=random.Random(SEED + offset)
    rows=[]
    used=Counter()
    seen=set()
    for ci,cat in enumerate(CATEGORIES):
        pool=list(candidates(cat,ids))
        rng.shuffle(pool)
        for j in range(count):
            n=j+offset
            # Coverage, followed by deterministic random tie breaking.
            def rank(ab):
                x,y=ab
                if cat=="cross_cuisine":
                    matched=CARD[x]["vegetables"]==CARD[y]["vegetables"]
                    return (not matched,used[x]+used[y])
                return (used[x]+used[y],)
            pairs=sorted(pool,key=rank)
            if not pairs: raise ValueError((split,cat))
            for a,b in pairs:
                if rng.randrange(2): a,b=b,a
                options=[[a],[b]]
                first=None
                if cat=="constraints":
                    # Specify today's specials so all acceptable alternatives can
                    # be enumerated without silently excluding other valid dishes.
                    if n%2==0:
                        field="beef"
                        pos=[r for r in ids if CARD[r][field]]
                        neg=[r for r in ids if not CARD[r][field]]
                        kinds=("meat eater","vegetarian")
                        wording=("The meat eater needs a beef patty; the vegetarian eats no meat. "
                                 "The {a} is ordering and the {b} is just watching.")
                    else:
                        v,w=rng.sample(list(VEGETABLES),2)
                        pos=[r for r in ids if v not in CARD[r]["vegetables"] and w in CARD[r]["vegetables"]]
                        neg=[r for r in ids if w not in CARD[r]["vegetables"] and v in CARD[r]["vegetables"]]
                        kinds=(v,w)
                        wording="I am allergic to {a}, but {b} is fine. Choose a safe special."
                    if not (pos and neg): continue
                    rng.shuffle(pos);rng.shuffle(neg)
                    options=[pos[:1+(j%3==0)],neg[:1+(j%3==1)]]
                    offers=options[0]+options[1];rng.shuffle(offers)
                    lead="Today's only specials: "+" or ".join(dish(r) for r in offers)+". "
                    messages=[lead+s for s in paired(wording,*kinds)]
                else:
                    name_a,name_b=dish(a,True),dish(b,True)
                    if cat=="unavailable":
                        name_b=BAD[n];options[1]=[]
                    template=FORMS[cat][n%len(FORMS[cat])]
                    messages=paired(template,name_a,name_b)
                    if cat=="revision":
                        first="Could you start a plain beef burger for me?"
                    # When the inventory permits a direct contrast, vary the
                    # quantities or cuisine words in the order itself.
                    if cat=="quantity" and CARD[a]["family"]==CARD[b]["family"]:
                        ca,cb=CARD[a]["vegetables"],CARD[b]["vegetables"]
                        diff=[v for v in ca if ca[v]!=cb[v]]
                        if len(diff)==2 and ca[diff[0]]==cb[diff[1]] and ca[diff[1]]==cb[diff[0]]:
                            v,w=diff
                            prefix=f"In my {CARD[a]['family']}, use {WORDS[ca[v]]} portions of "
                            suffix=f" and {WORDS[ca[w]]} portions of "
                            messages=[prefix+x+suffix+y+"." for x,y in ((v,w),(w,v))]
                    if cat=="cross_cuisine" and CARD[a]["vegetables"]==CARD[b]["vegetables"] and CARD[a]["beef"]==CARD[b]["beef"]:
                        pre="Using "+ingredients(a)+", "
                        messages=[pre+s for s in paired("make a {a} rather than a {b}.",CARD[a]["family"],CARD[b]["family"])]
                if any(s in seen for s in messages) or messages[0]==messages[1]: continue
                if words(messages[0])!=words(messages[1]): raise ValueError(messages)
                break
            else:
                raise ValueError(("exhausted",cat,j))
            seen.update(messages)
            pair=f"{split}-{cat}-{j+1:02d}"
            for req,accept in zip(messages,options):
                row=dict(id=ident(len(rows)),map=layouts[(j+ci)%len(layouts)],category=cat,
                         request=first or req,acceptable=sorted(accept),pair=pair)
                if first: row.update(revision=req, trigger="first_raw_beef_pickup")
                rows.append(row);used.update(accept)
    return rows

def maps():
    used=set()
    for split in ("train","validation","test","stress","explore"):
        used.update(x["geometry_sha256"] for x in list_levels(split=split))
    archived=json.loads((KITCHEN/"models/mixed_course_v1/exam.json").read_bytes())
    for rows in archived.values():
        if isinstance(rows,list):
            used.update(geometry_key(row["level"]["grid"]) for row in rows if "level" in row)
    all_maps={}
    for si,(split,n) in enumerate((("train",6),("validation",2),("test",3))):
        for i in range(n):
            seed=SEED+1000*si+i
            grid,key=geometry(random.Random(seed),used)
            sites,spawn,facing=placements(grid,list(TARGETS),seed)
            if set(sites)!=set(TARGETS): raise ValueError("Map lacks stations")
            name=f"LK-{split}-{i+1}"
            all_maps[name]=dict(id=name,seed=seed,grid=grid,sites=sites,spawn=spawn,facing=facing,
                                split=split,geometry_sha256=key)
    return all_maps

def register():
    layouts=maps()
    recipe_rows=json.loads(SPLITS.read_bytes())["recipes"]
    files={"maps.json":encode(layouts)}
    sets={}
    for split in ("train","validation","test"):
        ids=sorted(r["recipe"] for r in recipe_rows if r["split"]==split)
        sets[split]=make_cases(split,ids,[n for n,m in layouts.items() if m["split"]==split])
        files[split+".json"]=encode(sets[split])
    all_words=[(c.get("revision") or c["request"]) for group in sets.values() for c in group]
    if len(all_words)!=len(set(all_words)): raise ValueError("Repeated request across partitions")
    for split,group in sets.items():
        allowed={r["recipe"] for r in recipe_rows if r["split"]==split}
        covered={r for c in group for r in c["acceptable"]}
        if covered!=allowed: raise ValueError(("recipe coverage",split,sorted(allowed-covered)))
    rng=random.Random(SEED)
    ids_for=lambda group:[c["id"] for c in group]
    pilot=rng.sample(ids_for(sets["validation"]),10)
    thinking=[]
    for cat in CATEGORIES:
        p=sorted({c["pair"] for c in sets["test"] if c["category"]==cat})
        selected=rng.sample(p,2)
        thinking.extend(c["id"] for c in sets["test"] if c["pair"] in selected)
    regs=dict(version="language-kitchen-v1",seed=SEED,horizon=240,sha256={n:digest(v) for n,v in files.items()},
              recipe_split_sha256=digest(SPLITS.read_bytes()),validation_timing_pilot=pilot,
              thinking_budget_subset=thinking,shuffle_seed=SEED+1,validation_prompt_round_limit=10,
              scoring="First native receipt in the acceptable set. Revision must actually trigger. "
              "Report unavailable separately, including the answerable foil. Explicit decline has no food receipt. "
              "Pairs pass only if both sides pass. Wall-clock decision latency includes model calls and retries.",
              triggers={"first_raw_beef_pickup":"Revision delivered immediately after first actual pickup of raw beef."},
              policies="Unchanged A2/C; matched bag-of-words CNN; oracle; 89-ID-or-decline parser then teacher; "
              "direct full-text scoring, thinking, replanning, their shuffled counterparts, cached-head fits (large and 4B).")
    files["protocol.json"]=encode(regs)
    DATA.mkdir(exist_ok=True)
    for name,raw in files.items():
        dest=HERE/name if name=="protocol.json" else DATA/name
        if dest.exists() and dest.read_bytes()!=raw: raise ValueError(f"Conflicting existing registration: {dest}")
    for name,raw in files.items():
        dest=HERE/name if name=="protocol.json" else DATA/name
        if not dest.exists(): dest.write_bytes(raw)
    return regs

def load():
    p=json.loads((HERE/"protocol.json").read_bytes())
    if p["recipe_split_sha256"]!=digest(SPLITS.read_bytes()): raise ValueError("Recipe split hash changed")
    blobs={n:(DATA/n).read_bytes() for n in p["sha256"]}
    if {n:digest(v) for n,v in blobs.items()}!=p["sha256"]: raise ValueError("Frozen data hash changed")
    return p,{n.removesuffix(".json"):json.loads(v) for n,v in blobs.items()}

if __name__=="__main__":
    print(json.dumps(register(),indent=2))
