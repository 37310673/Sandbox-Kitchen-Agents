"""Draw English charts directly from the public benchmark tables. Python 3.10+."""
from pathlib import Path
from html import escape
import json
import math

ROOT = Path(__file__).resolve().parents[1]
def read(name):
    return json.loads((ROOT / name).read_bytes())

METRICS = read("results/metrics.json")
GET = METRICS["suites"]
GREEN, GOLD, RED, BLUE = "#17664f", "#c68b32", "#b94e30", "#416e8a"
INK, MUTED, LINE = "#183931", "#48655b", "#dce6df"
OUTPUT = []

def text(x, y, s, size=18, color=INK, bold=False, anchor="start"):
    OUTPUT.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}" '
                  f'font-weight="{700 if bold else 400}" text-anchor="{anchor}">{escape(str(s))}</text>')

def box(x, y, width, height, color, radius=0):
    OUTPUT.append(f'<rect x="{x}" y="{y}" width="{max(0,width):.2f}" height="{height}" rx="{radius}" fill="{color}"/>')

def start(num, title, subtitle, height):
    OUTPUT.clear()
    OUTPUT.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 {height}" width="1120" height="{height}" role="img" aria-labelledby="t d">')
    OUTPUT.append(f'<title id="t">{escape(title)}</title><desc id="d">{escape(subtitle)}</desc>')
    OUTPUT.append('<g font-family="Segoe UI, Helvetica, Arial, sans-serif" style="font-variant-numeric:tabular-nums">')
    box(0,0,1120,height,"#faf9f3")
    box(0,0,1120,6,GREEN)
    text(38,40,f"KITCHEN LAB     /     {num:02d}",15,RED,True)
    text(38,82,title,32,INK,True)
    text(38,115,subtitle,18,MUTED)
    box(38,135,1044,1,LINE)

def end(name):
    OUTPUT.append("</g></svg>")
    (ROOT / (name+".en.svg")).write_bytes(("\n".join(OUTPUT)+"\n").encode())

def cols(headings):
    for x, name in zip((38,370,738),headings):
        text(x,175,name,17,GREEN,True)

def bar(x,y,w,v,n,color,label=None):
    box(x,y-15,w,14,LINE,5)
    if v: box(x,y-15,w*v/n,14,color,5)
    text(x+w+16,y,label or f"{v}/{n}",18,INK,True)

def compare(num,name,title,subtitle,head,rows,foot):
    start(num,title,subtitle,268+len(rows)*53)
    cols(head)
    for i,(label,left,right) in enumerate(rows):
        y=217+53*i
        text(38,y,label,19)
        for (v,n),x,c in zip((left,right),(370,738),(GREEN,GOLD)):
            bar(x,y,228,v,n,c)
    text(38,y+54,foot,16,MUTED)
    end(name)

def score(actor,split="hard",order="native",key=""):
    s=GET[f"{actor}/{split}/{order}"]
    return s[key+"w"],s[key+"n"]

def main():
    methods=[("CNN C direct","cnn_c"),("Qwen 35B direct","qwen35-direct"),
             ("Qwen 35B + script","qwen35"),("Qwen 35B + Valen-9B","qwen35-valen-9b")]
    compare(1,"figures/paradigms","How many orders did the agent complete?",
            "Initial freeze   /   Original menu order   /   A pass requires the full task specification.",
            ["Decision system","Basic orders","Advanced orders"],
            [(n,score(a,"test"),score(a)) for n,a in methods],
            "Each row uses the same tasks. A station choice can expand into several game ticks.")

    start(2,"Planning time and task success","Mean model inference per order   /   Advanced tasks, original menu   /   Cached answers retain their original times.",528)
    text(38,174,"System",17,GREEN,True)
    text(348,174,"Seconds per order, logarithmic scale",17,GREEN,True)
    text(965,174,"Passed",17,GREEN,True)
    scale=lambda s: 350+math.log10(s)*168
    for second in (1,10,100):
        x=round(scale(second))
        box(x,194,1,257,LINE)
        text(x,472,str(second),15,MUTED,False,"middle")
    order=[("Qwen 35B direct","qwen35-direct"),("Qwen 35B + script","qwen35"),
           ("DeepSeek direct","deepseek-direct"),("DeepSeek + script","deepseek"),
           ("35B Thinking + script","qwen35-thinking")]
    for i,(label,a) in enumerate(order):
        d=GET[a+"/hard/native"]
        y=220+52*i
        x=round(scale(d["seconds"]))
        c=GOLD if i==4 else BLUE if i in (0,2) else GREEN
        text(38,y,label,19)
        box(350,y-11,x-350,5,c)
        box(x-8,y-17,16,16,c,8)
        text(x+17,y,f'{d["seconds"]:.2f} s',18,c if c!=GOLD else INK,True)
        text(965,y,f'{d["w"]}/{d["n"]}',19,INK,True)
    text(38,506,"Thinking is a follow-up on the same orders. Timing excludes execution, training and queueing.",16,MUTED)
    end("figures/latency")

    actors=[(n+" / "+k,a+"-"+b) for n,a in [("35B","qwen35"),("DeepSeek","deepseek"),("35B Thinking","qwen35-thinking")]
            for k,b in [("CNN","cnn"),("Valen-4B","valen-4b"),("Valen-9B","valen-9b")]]
    compare(3,"figures/transfer","Will the agent finish a dish with new ingredients?",
            "Original menu   /   Only orders that require picking up spinach, chicken or fish.",
            ["Planner / controller","Basic orders","Advanced orders"],
            [(n,score(a,"test",key="new_"),score(a,key="new_"))for n,a in actors],
            "Values count complete orders. Pickup alone is insufficient. Thinking uses the same tasks in a follow-up.")

    compare(4,"figures/ablation","What changed when the planner had time to think?",
            "Qwen 35B + scripted controller   /   Advanced orders   /   One initial run and three follow-up settings.",
            ["Planning configuration","Original menu","Shuffled menu"],
            [(n,score(a),score(a,order="shuffled"))for n,a in [("Initial freeze","qwen35"),("Grammar constraints","qwen35-grammar"),
             ("Preview and review","qwen35-preview"),("Thinking","qwen35-thinking")]],
            "Thinking also changes the generation budget. These results do not isolate reasoning alone.")

    start(5,"What do controller swaps reveal about failures?",
          "Advanced orders, original menu   /   Each bar counts failed orders by the evidence from scripted continuations.",690)
    legend=[("sufficient","Viable plan only",GREEN),("wrong","Wrong plan only",RED),("both","Both types",GOLD),("unresolved","Unresolved","#9daea2")]
    for i,(_,label,c)in enumerate(legend):
        box(40+255*i,163,16,16,c,3)
        text(66+255*i,177,label,17)
    for i,(label,a) in enumerate(actors):
        y=226+49*i
        text(38,y,label)
        stats=METRICS["attribution"][a+"/hard/native"]
        assert sum(stats.values())==24-score(a)[0]
        left=324
        for key,_,c in legend:
            count=stats.get(key,0)
            if not count:continue
            box(left,y-21,29*count,29,c,1)
            text(left+14.5*count,y,count,17,"white" if c in (RED,GREEN) else INK,True,"middle")
            left+=29*count
        text(left+12,y,sum(stats.values()),17,MUTED)
    text(38,660,"The script takes over at a recorded planning round. Multiple continuations can supply different evidence for one failure.",16,MUTED)
    end("figures/attribution")

    data=read("stretch/data/mechanism/results.json")["groups"]
    start(6,"Which cues help with the first pickup?",
          "Three maps × three new ingredients × two candidate orders per condition. The judge checks the dispensed item.",546)
    text(38,173,"Input condition",17,GREEN,True)
    text(323,173,"Correct pickups",17,GREEN,True)
    text(677,173,"Logit margin over the best alternative",17,GREEN,True)
    conditions=[("Full input","intact"),("Pixels masked","pixels_masked"),("Stations anonymous","sites_anonymous"),("Both masked","both_masked")]
    allm=[v for _,k in conditions for m in ("4b","9b") for v in data[m+"/new/"+k]["margins"]]
    lo=math.floor(min(allm)/5)*5
    hi=math.ceil(max(allm)/5)*5
    margin=lambda v: 690+362*(v-lo)/(hi-lo)
    for q in range(lo,hi+1,5):
        x=round(margin(q))
        box(x,189,1,278,LINE if q else MUTED)
        text(x,490,q,14,MUTED,False,"middle")
    for j,(label,k) in enumerate(conditions):
        y=222+70*j
        text(38,y+5,label,18)
        for model,off,color in [("4b",-10,BLUE),("9b",16,GREEN)]:
            d=data[model+"/new/"+k]
            text(270,y+off,model.upper(),15,color,True)
            bar(323,y+off,200,d["physically_correct"],d["n"],color)
            for i,v in enumerate(sorted(d["margins"])):
                box(round(margin(v))-2,y+off-16+i,5,5,color,2)
            box(round(margin(d["median_margin"]))-2,y+off-18,4,22,INK)
    text(38,527,"Each dot represents a decision. Black marks show medians. This test covers only the first pickup.",16,MUTED)
    end("stretch/mechanism")

    rows=read("stretch/data/skill_v2/ood-audit.json")["rows"]
    families=list(dict.fromkeys(r["family"] for r in rows))
    start(7,"Which recovery states supplied corrective actions?",
          "Counts of recoverable disagreements on familiar ingredients. Each row describes a different starting state.",654)
    cols(["Starting state","Training layouts","Validation layouts"])
    for i,f in enumerate(families):
        y=217+50*i
        text(38,y,f.capitalize(),18)
        for p,x,c in [("train",370,GREEN),("validation",738,GOLD)]:
            n=sum(r["eligible"] for r in rows if r["part"]==p and r["family"]==f)
            bar(x,y,228,n,64,c,str(n))
    text(38,620,"Counts refer to eligible actions before deduplication. The v2 checkpoint was evaluated separately.",16,MUTED)
    end("stretch/ood")

    r=read("stretch/data/reasoning/audit.json")
    start(8,"DeepSeek with and without reasoning",
          "Advanced orders, original menu   /   Scripted controller   /   Follow-up on the same 24 orders.",367)
    cols(["Setting","Passed","Planner seconds per order"])
    for j,(n,w,s) in enumerate([("Initial freeze",r["baseline"],GET["deepseek/hard/native"]["seconds"]),
                                 ("Reasoning enabled",r["passed"],r["mean_brain_seconds"])]):
        y=222+55*j
        text(38,y,n,19)
        bar(370,y,228,w,r["n"],GREEN)
        bar(738,y,228,s,5,GOLD,f"{s:.2f} s")
    text(38,333,"The reasoning run is an extension. Its scores remain separate from the 1,560 main runs.",16,MUTED)
    end("stretch/reasoning")

    wild=read("stretch/data/wild/results.json")["planners"]
    start(9,"Can both planners handle the same unusual orders?",
          "Same Valen-9B controller   /   First ten orders are feasible. The last two check for mistaken deliveries.",755)
    cols(["Order","Qwen 35B Thinking","DeepSeek"])
    labels=["Raw beef soup","Seared beef soup","Whole seared fish soup","Whole raw fish soup","Spinach salad","Chicken burger",
            "Pescatarian","Low carb","Toasted bun","Fire, recovery and burger","Missing pumpkin","Contradictory order"]
    for i,label in enumerate(labels):
        y=215+42*i
        text(38,y,f"{i+1:02d}   {label}",18)
        for x,key in zip((370,738),("qwen35-thinking","deepseek")):
            row=wild[key]["rows"][i]
            assert row["case"]==f"wild-{i+1:02d}"
            ok=row["physical_pass"]
            title=("Delivered" if row["delivered"] else "No delivery") if ok is None else ("Pass" if ok else "Fail")
            box(x,y-22,277,30,"#d8e9dc" if ok else "#e9e6dd" if ok is None else "#fae3d7",5)
            text(x+16,y,title,17,RED if ok is False else INK,True)
    text(38,728,"A missing delivery does not establish that the agent explicitly declined the order.",16,MUTED)
    end("stretch/wild")

if __name__ == "__main__":
    main()
