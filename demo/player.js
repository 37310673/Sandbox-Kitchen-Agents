'use strict';
const $=s=>document.querySelector(s), {groups,records}=window.KITCHEN;
let time=0,max=0,lanes=[],timer=null,epoch=0;
const setText=(el,s,v)=>{el.querySelector(s).textContent=v};
const foods={onion:'洋葱',tomato:'番茄',carrot:'胡萝卜',lettuce:'生菜',beef:'牛肉',bread:'面包',spinach:'菠菜',chicken:'鸡肉',fish:'鱼'};
const verbs={'fry_held(cooked)':'煎熟','fry_held(fire)':'引发火警','chop_held()':'切碎','load_pot_held()':'入汤锅','plate_held()':'装盘','serve_plate()':'上菜','boil_and_serve_soup()':'煮汤交付','extinguish_fire()':'灭火清锅'};
function summarizePlan(p){
  if(!p)return '逐步选工位';
  if(!Array.isArray(p.skills)||!p.skills.length)return '本轮回复没有列出技能';
  const groups=[];
  for(const v of p.skills){
    const m=String(v).match(/^fetch\(([^)]+)\)$/);
    if(m){groups.push(['取'+(foods[m[1]]??m[1])]);continue;}
    if(!groups.length)groups.push([]);
    groups.at(-1).push(verbs[v]??String(v));
  }
  const label=p.reason==='opening'?'开局计划':'第 '+p.t+' 拍重规划';
  return label+' · '+groups.map(g=>g.join('→')).join('，');
}
function stop(){clearInterval(timer);timer=null;$('#play').textContent='▶ 播放'}
function draw(){
  $('#scrub').value=time;$('#tick').textContent='拍 '+time+' / '+max;
  for(const {el,r,images} of lanes){
    const t=Math.min(time,r.end,r.n-1), page=Math.floor(t/r.per), frame=t%r.per;
    const im=images[page], c=el.querySelector('canvas');
    if(im.complete&&im.naturalWidth){c.dataset.drawn=String(t);c.getContext('2d').drawImage(im,(frame%r.cols)*r.w,Math.floor(frame/r.cols)*r.h,r.w,r.h,0,0,r.w,r.h);}
    const d=r.decs.findLast(x=>x.t<=t),p=r.plans.findLast(x=>x.t<=t),s=r.segs.findLast(x=>x.start<=t);
    setText(el,'.digest',summarizePlan(p));
    setText(el,'.plan',p?.skills?.length?p.skills.join(' → '):r.plans.length?'本轮没有合法技能序列':'逐步选择工位');
    setText(el,'.skill',s?.skill??(d?.idle?'等待终止':'工位直选'));setText(el,'.action',d?.choice??'开局');
    setText(el,'.ms',d?.ms==null?'未记录':d.ms+' ms');el.querySelector('progress').value=s?Math.min(100,100*(t-s.start)/Math.max(1,s.end-s.start)):100*t/Math.max(1,r.end);
    const v=el.querySelector('.verdict');v.textContent=t<r.end?'执行中':(r.passed?'✓ 通过':'× 未通过');v.className='verdict '+(t<r.end?'':r.passed?'ok':'no');
  }
}
function play(){if(timer){stop();return}if(time>=max)time=0;$('#play').textContent='Ⅱ 暂停';draw();timer=setInterval(()=>{time=Math.min(time+1,max);draw();if(time>=max)stop()},1000/Number($('#speed').value))}
function select(id){
  stop();epoch++;const e=epoch;
  document.querySelectorAll('nav button').forEach(n=>{n.classList.toggle('on',n.dataset.id===id);n.setAttribute('aria-pressed',String(n.dataset.id===id))});
  const g=groups.find(x=>x[0]===id);$('#lead').textContent=g[2];$('#caseTitle').textContent=g[1];$('#gif').href='../media/'+g[3]+'.gif';$('#lanes').replaceChildren();time=0;
  lanes=g[4].map(([label,key])=>{
    const r=records[key],el=$('#lane').content.firstElementChild.cloneNode(true);
    el.querySelector('.native').href=r.native||('native/'+key+'.json.gz');setText(el,'h3',label);setText(el,'.req',r.req);setText(el,'pre',JSON.stringify(r.eventReceipt?{events:r.eventReceipt,deliveries:r.delivery}:r.delivery,null,2));$('#lanes').append(el);
    const c=el.querySelector('canvas');c.width=r.w;c.height=r.h;c.setAttribute('aria-label',label+' · '+r.case+' 的原生游戏画面');
    const images=r.pages.map(src=>{const i=new Image();i.onload=()=>{if(epoch===e)draw()};i.src=src;return i});return {el,r,images};
  });
  max=Math.max(...lanes.map(x=>Math.min(x.r.end,x.r.n-1)));$('#scrub').max=max;draw();
}
for(const [id,label] of groups){const btn=document.createElement('button');btn.dataset.id=id;btn.textContent=label;btn.onclick=()=>select(id);$('#cases').append(btn)}
$('#play').onclick=play;$('#reset').onclick=()=>{stop();time=0;draw()};$('#scrub').oninput=e=>{stop();time=Number(e.target.value);draw()};$('#speed').onchange=()=>{if(timer){stop();play()}};
document.addEventListener('keydown',e=>{if(e.target.matches('input,select,button,summary')||$('#kitchen').hidden)return;if(e.code==='Space'){e.preventDefault();play()}if(['ArrowLeft','ArrowRight'].includes(e.key)){stop();time=Math.max(0,Math.min(max,time+(e.key==='ArrowRight'?1:-1)));draw()}});
select(groups.some(g=>g[0]===location.hash.slice(1))?location.hash.slice(1):'valen');

if(new URLSearchParams(location.search).get('play')==='1' && !document.getElementById('kitchen').hidden)play();
