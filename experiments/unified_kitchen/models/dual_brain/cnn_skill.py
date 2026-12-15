"""Train a fixed-vocabulary image/state CNN on the same audited old-food demonstrations."""
from collections import Counter
from io import BytesIO
import gzip
import json
import numpy as np
from PIL import Image
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import TensorDataset, DataLoader
from skill_data import DATA,HERE,OLD,observation
from training_leakage_audit import digest
from deepseek_client import dump
from sandbox_observation import draw_rgb
from skill_dsl import LIMIT

OUT=HERE/"weights"/"cnn"
def pixels(data):
    with Image.open(BytesIO(data)) as im:
        arr=np.asarray(im.convert("RGB").resize((56,56)),dtype=np.float32)/255
    return torch.from_numpy(arr.transpose(2,0,1).copy())

def features(row):
    skill=row["skill"]
    name,arg=skill[:-1].split("(")
    s=json.loads(row["text"].split("\n",1)[1])
    kinds=(*OLD,"plate","extinguisher")
    vec=[float(name==k) for k in LIMIT]+[float(arg==k) for k in (*OLD,"cooked","fire")]
    for obj in (s["chef"]["hand"],s["board"],s["prep"],s["tool"],s["pan"]["item"]):
        obj=obj or {}
        vec.extend(float(obj.get("kind")==k) for k in kinds)
        vec.extend((float(not obj),float(obj.get("chopped",False)),obj.get("chop_progress",0)/8,
                    float(obj.get("cook")=="cooked"),float(obj.get("cook")=="burnt"),len(obj.get("contents",[]))/4,
                    float(bool(obj.get("soup")))))
    vec.extend(float(s[station]["phase"]==k) for station,phases in (("pot",("empty","loading","cooking","ready")),
                     ("pan",("empty","cooking","ready","burnt","fire"))) for k in phases)
    vec.extend((s["pan"]["progress"]/70,s["pan"]["fire_progress"]/5,s["pot"]["progress"]/20,
                len(s["pot"]["ingredients"])/3))
    return torch.tensor(vec,dtype=torch.float32)

class Net(nn.Module):
    def __init__(self,n,m):
        super().__init__()
        self.image=nn.Sequential(nn.Conv2d(3,12,5,2),nn.ReLU(),nn.Conv2d(12,16,3,2),nn.ReLU(),
                                 nn.AdaptiveAvgPool2d((2,2)),nn.Flatten())
        self.head=nn.Sequential(nn.Linear(n+64,160),nn.ReLU(),nn.Linear(160,128),nn.ReLU(),nn.Linear(128,m))
    def forward(self,x,v):
        return self.head(torch.cat((self.image(x),v),dim=1))

def dataset(rows,vocab,cache):
    images=[]
    for r in rows:
        h=r["png_sha256"]
        if h not in cache:cache[h]=pixels((DATA/"images"/(h+".png")).read_bytes())
        images.append(cache[h])
    return TensorDataset(torch.stack(images),torch.stack([features(r) for r in rows]),
                         torch.tensor([vocab.index(r["target"]) for r in rows]))

def train():
    audit=json.loads((HERE/"training_leakage_audit.json").read_bytes())
    parts=[]
    for sp in ("train","validation"):
        f=DATA/(sp+".jsonl.gz")
        if digest(f)!=audit["splits"][sp]["dataset_sha256"]:raise ValueError("Unregistered training data")
        with gzip.open(f,"rb") as g:parts.append([json.loads(x) for x in g])
    vocab=sorted({a for r in parts[0] for a in r["menu"]})
    torch.set_num_threads(3)
    torch.manual_seed(47)
    cache={}
    tr,va=[dataset(rows,vocab,cache) for rows in parts]
    model=Net(tr[0][1].numel(),len(vocab))
    opt=torch.optim.AdamW(model.parameters(),lr=.002)
    best=float("inf")
    hist=[]
    OUT.mkdir(parents=True,exist_ok=True)
    for ep in range(80):
        model.train()
        for imgs,x,y in DataLoader(tr,batch_size=96,shuffle=True):
            opt.zero_grad()
            loss=F.cross_entropy(model(imgs,x),y)
            loss.backward()
            opt.step()
        total=correct=0
        model.eval()
        with torch.inference_mode():
            for imgs,x,y in DataLoader(va,batch_size=128):
                logits=model(imgs,x)
                total+=float(F.cross_entropy(logits,y,reduction="sum"))
                correct+=int((logits.argmax(1)==y).sum())
        mean=total/len(va)
        hist.append(dict(epoch=ep+1,validation_ce=mean,correct=correct))
        if mean<best-1e-6:
            best,best_ep=mean,ep
            torch.save(dict(state=model.state_dict(),vocab=vocab,features=tr[0][1].numel()),OUT/"best.tmp")
            (OUT/"best.tmp").replace(OUT/"best.pt")
        elif ep-best_ep>=6:break
    dump(OUT/"training.json",dict(history=hist,best_epoch=best_ep+1,train_steps=len(tr),
         validation_steps=len(va),seed=47,weights_sha256=digest(OUT/"best.pt"),
         training_sha256=audit["splits"]["train"]["dataset_sha256"]))
    print(hist[best_ep],flush=True)

class Policy:
    def __init__(self):
        torch.set_num_threads(1)
        ck=torch.load(OUT/"best.pt",map_location="cpu",weights_only=True)
        self.vocab=ck["vocab"]
        self.net=Net(ck["features"],len(self.vocab))
        self.net.load_state_dict(ck["state"])
        self.net.eval()

    @torch.inference_mode()
    def __call__(self,skill,s,initial,menu):
        row=observation(skill,s,menu,include_png=False)
        logits=self.net(pixels(draw_rgb(s))[None],features(row)[None])[0]
        legal=set(row["menu"])
        idx=max((i for i,a in enumerate(self.vocab) if a in legal),key=lambda i:float(logits[i]))
        return self.vocab[idx]

if __name__=="__main__":train()
