"use strict";
window.KitchenScene = (() => {
  // Draw in source pixels first; the canvas scales the finished board as a single sprite.
  const TILE = 48;
  const dirs = {left: [-1,0], right: [1,0], up: [0,-1], down: [0,1]};
  const pieces = ["chef_down","chef_left","chef_up","chef_right","carrot","lettuce","beef","bread",
    "cooked_beef","burnt_beef","chopped_lettuce","chopped_carrot","beef_burger","lettuce_burger",
    "combo_burger","beef_lettuce","board","pan","tool","bin","fire","plate","lettuce_stock","beef_stock",
    "bread_stock","plates_stock","delivery"];
  const images = new Map();
  const garnishes = new Map();
  const vegetables = ["onion","tomato","carrot","lettuce"];
  const looseChops = {chopped_onion:"ChoppedOnion",chopped_tomato:"ChoppedTomato"};
  const ink = "#252835";
  let board, terrain, geom, previous, walk, lastDraw, timeout, pending = false;

  function redraw() {
    if (pending || document.hidden || !lastDraw) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; draw(...lastDraw); });
  }
  function asset(file) {
    if (!images.has(file)) {
      const img = new Image();
      images.set(file,img);
      img.onload = () => { terrain = null; redraw(); };
      img.src = "assets/"+file+".png";
    }
    const img = images.get(file);
    return img.complete && img.naturalWidth ? img : null;
  }
  function rect(g, x,y,w,h, color) {
    g.fillStyle = color; g.fillRect(x,y,w,h);
  }
  function sprite(g, name, x,y, size) {
    x=Math.round(x); y=Math.round(y); size=Math.round(size);
    const index = pieces.indexOf(name);
    if (index >= 0) {
      const sheet = asset("dpt-counter-sprites");
      if (sheet) g.drawImage(sheet,(index%8)*32,Math.floor(index/8)*32,32,32,x,y,size,size);
    } else if (name==="onion" || name==="tomato" || name==="soup" || looseChops[name]) {
      const img = asset(looseChops[name] || (name==="soup"?"oc-soup-dish":"oc-"+name));
      if (!img) return;
      const scale = size/Math.max(img.width,img.height);
      const w=Math.round(img.width*scale), h=Math.round(img.height*scale);
      g.drawImage(img,x+Math.floor((size-w)/2),y+Math.floor((size-h)/2),w,h);
    }
  }

  function locationId(s,x,y) {
    if (s.obstacles?.some(([col,row])=>x===col && y===row))return null;
    const site = Object.entries(s.sites).find(([,pos])=>pos[0]===x && pos[1]===y);
    if (site) return site[0];
    if (s.grid[y]?.[x]!=="#") return null;
    return Object.values(dirs).some(([dx,dy])=>s.grid[y+dy]?.[x+dx]===".")
      ? "counter_"+x+"_"+y : null;
  }
  function floor(g,x,y,odd) {
    const img=asset("oc-floor");
    if(img) g.drawImage(img,x,y,TILE,TILE);
    else rect(g,x,y,TILE,TILE,"#c7b299");
    if(odd)rect(g,x,y,TILE,TILE,"#fff0be27");
    rect(g,x,y,TILE,1,"#a6947d"); rect(g,x,y,1,TILE,"#b19c83");
    rect(g,x+1,y+1,TILE-2,1,"#e5d4af");rect(g,x+1,y+1,1,TILE-2,"#e0cdae");
  }
  function counter(g,x,y,id) {
    // The amber counter top follows Overcooked-AI. The apron marks its accessible raised surface.
    const img=asset("oc-counter");
    if(img)g.drawImage(img,x,y,TILE,TILE); else rect(g,x,y,TILE,TILE,"#996600");
    if (!id) {
      rect(g,x,y,48,47,"#5d5145");rect(g,x+1,y+1,46,42,"#76695a");
      rect(g,x+2,y+2,44,2,"#908272");rect(g,x+3,y+4,2,36,"#827464");
      return;
    }
    rect(g,x+1,y+1,46,39,"#b48a4e"); rect(g,x+2,y+2,44,2,"#d6ad6a");
    rect(g,x+2,y+4,2,34,"#c99e61");rect(g,x+4,y+38,42,2,"#9d733f");
    rect(g,x,y+41,48,6,"#895b35");rect(g,x+1,y+41,46,1,"#c19456");
    rect(g,x,y+47,48,1,"#624432");rect(g,x+47,y,1,46,"#84613d");
  }
  function tiled(g,file,x,y,size) {
    const img=asset("oc-"+file);
    if(img)g.drawImage(img,x,y,size,size);
  }
  function insert(g,x,y,w,h) {
    rect(g,x,y,w,h,"#494957");rect(g,x+2,y+2,w-4,h-4,"#a0a4a1");
    rect(g,x+3,y+3,w-6,2,"#cfd3c0");rect(g,x+3,y+h-4,w-6,2,"#777c7e");
  }
  function prepSurface(g) {
    insert(g,5,6,38,31);
    rect(g,8,10,31,21,"#b2b8aa");
    rect(g,10,14,3,12,"#c1c7b5");rect(g,35,14,2,12,"#98a092");
  }
  function dispenser(g,id) {
    if(id==="plates") {tiled(g,"dishes",4,3,39);return;}
    if(id==="onion" || id==="tomato") {
      tiled(g,id==="onion"?"onions":"tomatoes",4,3,39);return;
    }
    if(id==="carrot") {
      rect(g,4,3,39,39,"#996600");
      for(const [x,y] of [[7,5],[22,9],[7,22]])sprite(g,"carrot",x,y,17);
      return;
    }
    sprite(g,id+"_stock",4,3,39);
  }
  function staticStation(g,id) {
    if (!id || id.startsWith("counter_") || id==="storage")return;
    if (vegetables.includes(id) || ["plates","lettuce","beef","bread"].includes(id))dispenser(g,id);
    else if(id==="prep")prepSurface(g);
    else if(id==="serve") {
      tiled(g,"serve",3,3,41);rect(g,5,4,37,3,"#cdd1c3");rect(g,5,6,2,32,"#bfc2b6");
      sprite(g,"delivery",7,7,32);
    } else if(id==="pot" || id==="pan") {
      insert(g,2,2,44,41);rect(g,7,6,34,29,"#575960");
      rect(g,9,9,30,24,"#34383f");rect(g,7,36,34,3,"#747a7b");
    } else if(id==="tool") {
      rect(g,11,5,25,34,"#875c41");rect(g,13,7,21,30,"#a77d56");
      rect(g,16,12,15,3,"#5e5550");rect(g,16,28,15,3,"#5e5550");
    } else sprite(g,id,5,2,38);
  }
  function terrainFor(s) {
    const key = JSON.stringify([s.grid,s.sites,s.obstacles]);
    if(terrain?.key===key)return terrain;
    const canvas=document.createElement("canvas");
    canvas.width=s.grid[0].length*TILE;canvas.height=s.grid.length*TILE;
    const g=canvas.getContext("2d");g.imageSmoothingEnabled=false;
    const cells=[];
    s.grid.forEach((row,y)=>Array.from(row).forEach((tile,x)=>{
      if(s.obstacles?.some(([col,r])=>col===x && r===y)) {
        const px=x*TILE,py=y*TILE;
        floor(g,px,py,(x+y)%2);
        rect(g,px+4,py+36,40,6,"#746755");
        rect(g,px+5,py+5,38,36,"#4c5552");rect(g,px+7,py+6,34,29,"#9ca5a0");
        rect(g,px+9,py+8,30,23,"#788580");rect(g,px+9,py+32,30,4,"#58635f");
        for(const [a,b] of [[10,9],[34,9],[10,26],[34,26]])rect(g,px+a,py+b,3,3,"#c6cec0");
        rect(g,px+15,py+17,18,5,"#e5ba60");
        for(const n of [0,8])rect(g,px+16+n,py+17,3,5,"#48483e");
        return;
      }
      if(tile===".") {floor(g,x*TILE,y*TILE,(x+y)%2);return;}
      const id=locationId(s,x,y);
      counter(g,x*TILE,y*TILE,id);
      if(id) {
        cells.push({id,x,y});g.save();g.translate(x*TILE,y*TILE);staticStation(g,id);g.restore();
      }
    }));
    terrain={key,canvas,cells};return terrain;
  }

  function meter(g,fraction,color) {
    const px=Math.round(Math.min(1,Math.max(0,fraction))*37);
    rect(g,3,39,42,8,ink);rect(g,5,41,38,4,"#414656");
    if(px) {rect(g,5,41,px,4,color);rect(g,5,41,px,1,"#f5f4c99c");}
    for(const x of [14,24,33])rect(g,x,41,1,4,"#27293e52");
  }
  function steam(g,cycle) {
    for(let i=0;i<2;i++) {
      const n=(cycle+3*i)%8,x=13+i*16+(n<4?1:-1),y=8-n;
      rect(g,x,y,2,3,"#fff3d1");rect(g,x+2,y-2,2,2,"#fff3d1bb");
    }
  }
  function heat(g,cycle) {
    for(let j=0;j<3;j++) {
      const x=12+j*10,h=3+(cycle+j)%3;
      rect(g,x,37-h,4,h,"#de6235");rect(g,x+1,37-h,2,h-1,"#ffce5e");
    }
  }
  function garnish(food,size) {
    const key=food+size;
    if(garnishes.has(key))return garnishes.get(key);
    if(!asset(pieces.includes(food)?"dpt-counter-sprites":"oc-"+food))return null;
    const mask=document.createElement("canvas"),icon=document.createElement("canvas");
    mask.width=mask.height=size;icon.width=icon.height=size+2;
    const m=mask.getContext("2d"),k=icon.getContext("2d");
    m.imageSmoothingEnabled=false;k.imageSmoothingEnabled=false;
    sprite(m,food,0,0,size);
    m.globalCompositeOperation="source-in";rect(m,0,0,size,size,"#4c382c");
    for(const [dx,dy] of Object.values(dirs)) k.drawImage(mask,1+dx,1+dy);
    sprite(k,food,1,1,size);
    garnishes.set(key,icon);return icon;
  }
  function ingredients(g,list) {
    // Three separate silhouettes fit inside the circular well even when all ingredients match.
    const positions = [[], [[17,12]], [[11,11],[25,15]], [[10,14],[19,7],[26,18]]][list.length];
    const size=list.length===1?15:12;
    list.forEach((food,i)=>{
      const icon=garnish(food,size),[x,y]=positions[i];
      if(icon)g.drawImage(icon,x-1,y-1);
    });
  }
  function soupPot(g,p,cycle) {
    // DPT supplies the two-handled pot silhouette. Keep its rim visible above the hob.
    const pot=asset("souppot");
    rect(g,12,28,24,7,"#363848");rect(g,16,35,16,2,"#303240");
    if(pot)g.drawImage(pot,1,4,98,77,1,3,46,34);
    rect(g,2,17,3,3,"#8a624e");rect(g,43,17,3,3,"#8a624e");
    if (p.phase!=="empty") {
      const list=p.ingredients, t=list.filter(v=>v==="tomato").length, o=list.filter(v=>v==="onion").length;
      const hot=p.phase==="cooking"||p.phase==="ready";
      const broth=hot?(t>o?"#a3664c":list.includes("carrot")?"#ce974e":list.includes("lettuce")?"#91a45a":"#bdab65"):"#47546a";
      rect(g,15,8,18,24,broth);rect(g,11,11,26,18,broth);rect(g,9,14,30,12,broth);
      if(t+o===list.length && hot) {
        const sheet=asset("oc-cooked-pots");
        const idx=[0,0,2,5][list.length]+t;
        // Use the broth palette/ratio from the matching Overcooked-AI cooked frame.
        if(sheet) {
          g.save();g.globalAlpha=.3;
          g.drawImage(sheet,idx%3*15+1,Math.floor(idx/3)*15+4,13,3,11,13,26,14);g.restore();
        }
      }
      if(hot){
        rect(g,15+cycle%4,27,3,1,"#f7dda0");rect(g,24+cycle%3,10,2,2,"#ffe6af");
      }
      ingredients(g,list);
      if(p.phase==="cooking") {heat(g,cycle);steam(g,cycle);meter(g,p.progress/p.duration,"#f8c352");}
      if(p.phase==="ready") {steam(g,cycle);meter(g,1,"#72de91");}
    }
  }
  function pan(g,p,cycle) {
    if(p.phase==="cooking"||p.phase==="ready"||p.phase==="fire")heat(g,cycle);
    g.save();g.translate(24,20);g.rotate(.48);sprite(g,"pan",-18,-18,36);g.restore();
    if(p.phase==="empty")return;
    const beef=p.phase==="cooking"?"beef":p.phase==="ready"?"cooked_beef":"burnt_beef";
    sprite(g,beef,13,12,18);
    if(p.phase==="fire") {
      const delta=(cycle%3)-1; sprite(g,"fire",7+delta,1-delta,35);
      meter(g,p.fire_progress/5,"#6bd4ed");
    } else if(p.phase==="cooking") {
      steam(g,cycle);meter(g,p.progress/p.duration,"#f8c352");
    } else if(p.phase==="ready") {
      const left=(p.burn_at-p.progress)/(p.burn_at-p.duration);
      steam(g,cycle);meter(g,left,left>.5?"#72de91":left>.22?"#f6b54e":"#f56b43");
    } else meter(g,1,"#a27364");
  }
  function platePortions(g,parts,x,y,size) {
    const spots=parts.length===1?[[.22,.14]]:parts.length===2?[[.08,.18],[.45,.26]]:
      [[.11,.24],[.45,.27],[.31,.06]];
    const scale=parts.length===1?.56:.45;
    parts.forEach((id,i)=>{
      const [dx,dy]=spots[i%spots.length];
      sprite(g,id,x+size*dx,y+size*dy,size*scale);
    });
  }
  function stackedBurger(g,parts,x,y,size) {
    const sheet=asset("dpt-counter-sprites");
    if(!sheet)return;
    const sx=7*32, left=x+size*.09, width=size*.82;
    const filling=parts.filter(p=>p!=="bread").sort((a,b)=>Number(b==="cooked_beef")-Number(a==="cooked_beef"));
    let height=y+size*.62;
    g.drawImage(sheet,sx,18,32,10,left,height,width,size*.24);
    for(const id of filling) {
      height-=size*.105;
      if(id==="cooked_beef"){
        g.drawImage(sheet,1,33,30,30,left+size*.06,height,width-size*.12,size*.18);
      } else {
        const layerHeight=size*.25;
        g.save();g.translate(left+size*.05,height-size*.04);g.scale(1,layerHeight/(width*.60));
        sprite(g,id,0,0,width*.60);sprite(g,id,width*.31,0,width*.60);g.restore();
      }
    }
    g.drawImage(sheet,sx,5,32,13,left,height-size*.24,width,size*.31);
  }
  function plate(g,item,x,y,size) {
    sprite(g,"plate",x,y,size);
    const parts=item.contents||[];
    if(!parts.length)return;
    if(parts[0].startsWith("soup:") || parts[0].startsWith("soup4:")) {
      const counts=parts[0].split(":")[1].split(",").map(Number);
      sprite(g,"soup",x,y,size);
      const veg=counts.flatMap((count,i)=>Array(count).fill(vegetables[i]));
      const small=Math.max(3,Math.round(size*.24));
      const start=x+(size-small*veg.length)/2;
      veg.forEach((id,i)=>sprite(g,id,start+i*small,y+size*.39,small));
      return;
    }
    const beef=parts.includes("cooked_beef"), lettuce=parts.includes("chopped_lettuce");
    if(parts.some(p=>p.startsWith("chopped_") && p!=="chopped_lettuce") ||
      parts.filter(p=>p==="chopped_lettuce").length>1) {
      if(parts.includes("bread"))stackedBurger(g,parts,x,y,size);
      else platePortions(g,parts,x,y,size);
      return;
    }
    let combined = null;
    if(parts.includes("bread")) {
      if(beef||lettuce)combined=beef&&lettuce?"combo_burger":beef?"beef_burger":"lettuce_burger";
    } else if(beef&&lettuce)combined="beef_lettuce";
    if(combined)sprite(g,combined,x+size*.1,y+size*.06,size*.8);
    else parts.forEach((id,i)=>sprite(g,id,x+size*.16+i*size*.16,y+size*.13,size*.68));
  }
  function object(g,item,x,y,size) {
    if(!item)return;
    if(item.kind==="plate")plate(g,item,x,y,size);
    else {
      let id=item.kind;
      if(id==="extinguisher")id="tool";
      if(id==="beef"&&item.state!=="raw")id=item.state+"_beef";
      if(vegetables.includes(id)&&item.state==="chopped")id="chopped_"+id;
      sprite(g,id,x,y,size);
    }
  }
  function station(g,s,id,cycle) {
    if(id==="pot")soupPot(g,s.pot,cycle);
    else if(id==="pan")pan(g,s.pan,cycle);
    else if(id==="board" && s.board) {
      object(g,s.board,10,7,27);
      meter(g,s.board.progress/8,s.board.state==="chopped"?"#72de91":"#9dd34e");
    } else if(id==="tool") {if(s.tool)sprite(g,"tool",6,2,37);}
    else if(id==="prep"||id==="storage")object(g,s[id],6,2,36);
    else object(g,s.counter_items?.[id],6,2,36);
  }
  function focus(g) {
    for(const [x,y,dx,dy] of [[1,1,1,1],[46,1,-1,1],[1,46,1,-1],[46,46,-1,-1]]) {
      rect(g,dx>0?x:x-7,dy>0?y:y-2,8,3,ink);
      rect(g,dx>0?x:x-2,dy>0?y:y-7,3,8,ink);
      rect(g,dx>0?x:x-5,y,6,1,"#fff7a2");
      rect(g,x,dy>0?y:y-5,1,6,"#fff7a2");
    }
  }
  function draw(canvas,s,itemSprite,goal,editCell=null) {
    lastDraw=[canvas,s,itemSprite,goal,editCell];clearTimeout(timeout);
    const now=performance.now(), still=matchMedia("(prefers-reduced-motion: reduce)").matches;
    const current=terrainFor(s), w=canvas.clientWidth||650;
    const cols=s.grid[0].length,rows=s.grid.length;
    const h=Math.round(Math.max(230,Math.min(528,w*rows/cols*.94+12)));
    const dpr=Math.min(3,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    }
    canvas.style.height=h+"px";
    const z=Math.floor(Math.min((w-16)/cols,(h-16)/rows)*dpr)/dpr;
    const left=Math.round((w-z*cols)/2),top=Math.round((h-z*rows)/2);
    geom={canvas,left,top,z,s};
    if(!board || board.width!==current.canvas.width || board.height!==current.canvas.height) {
      board=document.createElement("canvas");board.width=current.canvas.width;board.height=current.canvas.height;
    }
    const [x,y]=s.chef.pos;
    if(previous?.state!==s) {
      walk=null;
      if(previous?.key===current.key && s.tick===previous.tick+1 && Math.abs(x-previous.x)+Math.abs(y-previous.y)===1)
        walk={x:previous.x,y:previous.y,start:now};
      previous={state:s,key:current.key,tick:s.tick,x,y};
    }
    const g=board.getContext("2d");g.imageSmoothingEnabled=false;g.drawImage(current.canvas,0,0);
    const target=goal || facing(s),cycle=still?1:Math.floor(now/165)%24;
    for(const {id,x:col,y:row} of current.cells) {
      g.save();g.translate(col*TILE,row*TILE);station(g,s,id,cycle);if(id===target)focus(g);g.restore();
    }
    const fraction=walk&&!still?Math.min(1,(now-walk.start)/105):1;
    const px=Math.round((x+(walk?walk.x-x:0)*(1-fraction))*TILE);
    const py=Math.round((y+(walk?walk.y-y:0)*(1-fraction))*TILE);
    rect(g,px+14,py+40,20,3,"#796d61");rect(g,px+10,py+38,28,3,"#8f8171");
    sprite(g,"chef_"+s.chef.facing,px+2,py+1,43);
    if(s.chef.hand){
      const hx=s.chef.facing==="left"?px:px+26;
      object(g,s.chef.hand,hx,py+21,22);
    }
    if(editCell) {
      g.save();g.translate(editCell[0]*TILE,editCell[1]*TILE);
      g.strokeStyle="#fff8c4";g.lineWidth=3;g.strokeRect(2.5,2.5,TILE-5,TILE-5);
      g.strokeStyle="#494e49";g.lineWidth=1;g.strokeRect(4.5,4.5,TILE-9,TILE-9);g.restore();
    }
    const out=canvas.getContext("2d");
    out.setTransform(dpr,0,0,dpr,0,0);out.imageSmoothingEnabled=false;
    rect(out,0,0,w,h,"#34404a");
    for(let y=0;y<h;y+=12)rect(out,0,y,w,1,"#384650");
    rect(out,left-3,top-3,z*cols+6,z*rows+7,"#1b252d");
    rect(out,left-1,top-1,z*cols+2,z*rows+2,"#a4a797");
    out.drawImage(board,left,top,z*cols,z*rows);
    const hot=["cooking","ready","fire"].includes(s.pan.phase)||["cooking","ready"].includes(s.pot.phase);
    if(!still&&!s.done&&!document.hidden) {
      if(fraction<1)redraw();
      else if(hot)timeout=setTimeout(redraw,165);
    }
  }
  function cellAt(event) {
    if(!geom)return null;
    const {canvas,left,top,z,s}=geom,r=canvas.getBoundingClientRect();
    const x=Math.floor((event.clientX-r.left-left)/z),y=Math.floor((event.clientY-r.top-top)/z);
    return y>=0 && y<s.grid.length && x>=0 && x<s.grid[y].length ? [x,y] : null;
  }
  function hit(event) {
    const cell=cellAt(event);
    return cell ? locationId(geom.s,...cell) : null;
  }
  function facing(s) {
    const [dx,dy]=dirs[s.chef.facing]||dirs.down,[x,y]=s.chef.pos;
    return locationId(s,x+dx,y+dy);
  }
  document.addEventListener("visibilitychange",redraw);
  return {draw,hit,facing,cellAt};
})();
