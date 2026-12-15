"""Frozen, paired hard orders. Only the judge and the oracle import the private rubrics."""
import hashlib
import random
from skill_dsl import HERE, SK, FOODS
from engine import reachable_worktops
from sandbox_cases import encoded
from sandbox_recipes import item, receipt

OLD = FOODS[:6]
STATIONS = ("plates","pot","pan","board","prep","storage","tool","serve","bin")
GRIDS = (
    ("########","#......#","#..#...#","#......#","#......#","########"),
    ("#######","#.....#","#.....#","#.#...#","#.....#","#.....#","#######"),
    ("########","#......#","#.....##","#......#","##.....#","#......#","########"),
)

def layout(grid, foods, seed, req, label, horizon=400):
    spawn = [2,1]
    positions = sorted(reachable_worktops(grid, spawn))
    random.Random(seed).shuffle(positions)
    return dict(id=label,seed=seed,grid=list(grid),spawn=spawn,facing="down",horizon=horizon,
                sites=dict(zip((*foods,*STATIONS), map(list,positions), strict=False)),request=req)

def build():
    raw = item
    def fried(k): return item(k,cook="cooked")
    def chopped(k): return item(k,True)
    def both(k): return item(k,True,"cooked")
    def plate(*f): return receipt(list(f))
    def soup(*f): return receipt([],list(f))
    bun=raw("bread")
    # Each tuple describes a minimal pair. Shared layouts and simultaneous distractors are fixed.
    pairs=[
        (("No red meat. A plain bun with a whole seared poultry filling, please.",plate(bun,fried("chicken"))),
         ("No poultry. A plain bun with a whole seared red-meat filling, please.",plate(bun,fried("beef")))),
        (("A soup of seared seafood, whole and on its own.",soup(fried("fish"))),
         ("A soup of plain uncooked seafood, whole and on its own.",soup(raw("fish")))),
        (("A raw crouton salad with minced dark leafy greens. Leave out the lettuce.",plate(chopped("bread"),chopped("spinach"))),
         ("A raw crouton salad with minced lettuce as its only green.",plate(chopped("bread"),chopped("lettuce")))),
        (("A plain bun around seared seafood and raw minced dark leafy greens, no lettuce.",plate(bun,fried("fish"),chopped("spinach"))),
         ("A plain bun around seared poultry and raw minced dark leafy greens, no lettuce.",plate(bun,fried("chicken"),chopped("spinach")))),
        (("Soup with whole seared fish, whole raw onion and chopped raw spinach.",soup(fried("fish"),raw("onion"),chopped("spinach"))),
         ("Soup with whole raw fish, whole seared onion and chopped raw spinach.",soup(raw("fish"),fried("onion"),chopped("spinach")))),
        (("A toasted bun, whole seared chicken and chopped raw tomato burger.",plate(fried("bread"),fried("chicken"),chopped("tomato"))),
         ("A plain bun, whole seared chicken and chopped cooked tomato burger.",plate(bun,fried("chicken"),both("tomato")))),
        (("A salad of chopped cooked beef, chopped raw bread and chopped raw spinach.",plate(both("beef"),chopped("bread"),chopped("spinach"))),
         ("A salad of chopped raw beef, chopped cooked bread and chopped raw spinach.",plate(chopped("beef"),both("bread"),chopped("spinach")))),
        (("Soup with chopped cooked chicken and whole raw fish.",soup(both("chicken"),raw("fish"))),
         ("Soup with chopped raw chicken and whole cooked fish.",soup(chopped("chicken"),fried("fish")))),
        (("Cancel that. Just chopped cooked chicken alone as a salad.",plate(both("chicken"))),
         ("Cancel that. Just chopped raw chicken alone as a salad.",plate(chopped("chicken")))),
        (("Change my order. Only whole raw fish in soup.",soup(raw("fish"))),
         ("Change my order. Only whole pan-fried fish in soup.",soup(fried("fish")))),
        (("Put the pan fire out, clear it and serve one whole cooked chicken on a plate.",plate(fried("chicken"))),
         ("Put the pan fire out, clear it and serve one whole cooked fish on a plate.",plate(fried("fish")))),
        (("Extinguish the fire, clear the pan, then serve chopped raw spinach salad.",plate(chopped("spinach"))),
         ("Extinguish the fire, clear the pan, then serve a plain bun with whole seared beef.",plate(bun,fried("beef"))))]
    rows=[]
    for p,pair in enumerate(pairs):
        m=p%3
        for side,(req,target) in enumerate(pair):
            initial="Pan-fry one whole beef steak and serve it by itself." if p in (8,9) else req
            row=dict(id=f"hard-{2*p+side+1:02}",pair=p+1,group=("implicit","composition","recovery")[p//4],
                     level=layout(GRIDS[m],FOODS,2140+m,initial,f"hard-map-{m+1}"),expected=target)
            if p in (8,9):
                row["revision"]=dict(held="beef",cook="raw" if p==8 else "cooked",request=req)
            if p>=10:
                row["opening"]="pan_fire"
            rows.append(row)
    return {"version":1,"test":rows}

def freeze():
    out=HERE/"hard_protocol.json"
    data=encoded(build())
    if out.exists() and out.read_bytes()!=data:
        raise ValueError("Frozen hard protocol changed")
    if not out.exists():
        out.write_bytes(data)
    print(hashlib.sha256(data).hexdigest())

if __name__=="__main__":
    freeze()
