'use strict';
const uiText=window.kitchenText, english=window.kitchenEnglish;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const el=(tag,cls='',txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n};
const btn=(label,fn,cls='mini')=>{const n=el('button',cls,label);n.type='button';n.onclick=fn;return n};
const nf=n=>n.toLocaleString('en-US'), opt=(label,value)=>new Option(label,value);
const statusMsg=s=>{$('#status').textContent=s;$('#status').hidden=!s};
const fail=e=>{console.error(e);statusMsg(uiText('回放读取失败。请完整解压全部文件，用新版 Chrome 或 Edge 打开 replays/index.html。 ')+e.message)};
const categories=[
[uiText('主实验与技能检验'),{hard:uiText('进阶 24 题'),test:uiText('基础 16 题'),skillval:uiText('旧食材技能验证'),planval:uiText('规划器验证'),sandval:uiText('沙盒基线验证'),rule:uiText('规则厨师基础题'),compat:uiText('旧配方兼容检查')}],
[uiText('Jev 与同条件对照'),{jev:uiText('Jev 闭环与基线'),jevone:uiText('Jev 单步探针'),jevroute:uiText('Jev 两段路由'),cutoff:uiText('统一停止条件')}],
[uiText('扩展与机制实验'),{wild:uiText('Wild 极限订单'),witness:uiText('Wild 可行性示范'),reasoning:uiText('DeepSeek 推理对照'),v2:uiText('9B-v2 进阶复测'),probe:uiText('首步取料遮挡探针'),oodval:uiText('异常状态留出图'),ood:uiText('异常状态采样')}],
[uiText('诊断与训练记录'),{counter:uiText('失败归因 · 切换执行器'),syntax:uiText('格式与参数容错'),draft:uiText('预演草稿与复审'),seed:uiText('小规模试跑'),teacher:uiText('技能教师示范'),dagger:uiText('DAgger 闭环'),example:uiText('原有演示副本')}],
[uiText('语言与多订单厨房'),{language:uiText('语言厨房 · 配方与动作'),langteach:uiText('语言厨房教师示范'),langorder:uiText('早期自由点单'),pan:uiText('煎锅末拍选择'),mix:uiText('混合菜谱课程'),mixteach:uiText('混合班次训练'),card:uiText('配方卡测试'),compose:uiText('组合规则迁移'),queue:uiText('多单队列'),commit:uiText('订单锁定'),live:uiText('实时改单诊断')}],
[uiText('经典厨房与导航'),{scale:uiText('旧版规模实验'),classic:uiText('经典演示与评测原片'),classicteach:uiText('经典教师动作'),stress:uiText('连续出餐压力测试'),stressdiag:uiText('队列可见性诊断'),proof:uiText('压力测试可行性'),nav:uiText('原子导航'),navservice:uiText('导航与整局出餐')}],
[uiText('前期独立实验 · 事件回放'),{kitchen_comparison:uiText('早期对照'),kitchen_learning_curves:uiText('学习曲线'),burger_solo:uiText('单人汉堡'),burger_service:uiText('连续汉堡订单'),burger_teaching:uiText('汉堡示范学习'),burger_transfer:uiText('汉堡迁移'),cook_generalization:uiText('烹饪泛化'),joint_cook:uiText('联合任务'),cook_recovery_probe:uiText('烹饪恢复探针'),overcooked_solo:uiText('早期单人任务'),overcooked_limits:uiText('环境边界探针')}]
];
const names=Object.assign({},...categories.map(v=>v[1]));
const splitNames={frozen:uiText('首次冻结'),post:uiText('后续干预'),test:uiText('测试'),hard:uiText('进阶'),train:uiText('训练'),validation:uiText('验证'),reject:uiText('拒单与可做对照'),pilot:uiText('先导试验'),new:uiText('新食材'),old:uiText('旧食材'),positive:uiText('可完成'),negative:uiText('不可完成'),heldout:uiText('留出'),closed:uiText('闭环'),criteria:uiText('改写候选描述'),archive:uiText('历史记录'),single:uiText('单步'),service:uiText('出餐'),composition:uiText('组合规则'),schedule:uiText('排程题'),classic:uiText('经典'),sandbox:uiText('沙盒'),demo:uiText('演示'),live:uiText('实时点单'),mixed_shift:uiText('混合班次'),retention:uiText('旧任务保留')};
const orderNames={native:uiText('原序'),shuffled:uiText('乱序'),fixed:uiText('固定设置'),'perm-0':uiText('排列 1'),'perm-1':uiText('排列 2')};
const famLabels={a2:'Valen A2',cnn_c:'CNN C',oracle:uiText('Oracle + 规则'),qwen4b:uiText('Qwen 4B + 规则'),qwen35:uiText('Qwen 35B + 规则'),deepseek:uiText('DeepSeek + 规则'),'qwen35-direct':uiText('Qwen 35B 逐步直选'),'deepseek-direct':uiText('DeepSeek 逐步直选'),'qwen35-thinking':uiText('35B Thinking + 规则'),'qwen35-grammar':uiText('35B 约束语法 + 规则'),'qwen35-preview':uiText('35B 预演复审 + 规则'),'deepseek-thinking-control':uiText('DeepSeek 推理 + 规则'),'deepseek-valen-9b-ood-v2':'DeepSeek + Valen-9B v2',cnn:'CNN-Skill','valen-4b':'Valen-4B-Skill','valen-9b':'Valen-9B-Skill','jev-1.13.0':'Jev 1.13.0','jev-2step':uiText('Jev 两段路由'),'jev-explicit':uiText('Jev 改写候选描述'),'a2-archive':uiText('Valen A2 · 存档复跑'),teacher:uiText('脚本教师'),rule:uiText('规则厨师'),witness:uiText('可行性示范'),bow_cnn:uiText('词袋 + CNN'),qwen4_35b_ms_head:uiText('Qwen 35B 冻结特征头'),valen4_head:uiText('Valen 4B 冻结特征头'),v1:'Valen-9B v1',v2:'Valen-9B v2'};
for(const [u,up] of [['qwen35','Qwen 35B'],['deepseek','DeepSeek'],['qwen35-thinking','35B Thinking']]){
for(const [l,lo] of [['cnn','CNN'],['valen-4b','Valen-4B'],['valen-9b','Valen-9B']])famLabels[u+'-'+l]=up+' + '+lo}
for(const m of ['4b','9b'])for(const [k,label]of Object.entries({intact:uiText('完整输入'),pixels_masked:uiText('遮挡图像'),sites_anonymous:uiText('工位匿名'),both_masked:uiText('两者都遮挡')}))famLabels[m+'-'+k]=m.toUpperCase()+' · '+label;
const baseName=a=>famLabels[a]||a.replace('qwen4_35b_ms_','35B · ').replace('qwen35_4b_','4B · ').replace('parse-v',uiText('读单 v')).replace('direct-v',uiText('直选 v')).replace('think-v',uiText('思考 v')).replace('plan-v',uiText('规划 v'));
function who(r){
 if(r.g==='wild')return (r.a==='deepseek'?'DeepSeek':'35B Thinking')+' + Valen-9B';
 if(r.g==='cutoff'&&r.a==='jev')return 'Jev';
 if(r.g==='jev'&&r.a==='qwen35')return uiText('Qwen 35B 直选');
 if(r.g==='language'&&r.a==='oracle')return uiText('Oracle 读单');
 if(['classic','stress','compose','live','langorder','pan','example'].includes(r.g))return r.a;
 return baseName(r.a)
}
Object.assign(splitNames,{legacy:uiText('旧配方'),reference:uiText('参考组'),diagnostic:uiText('诊断'),reserve:uiText('留置'),lesson:uiText('示范'),confirmation:uiText('确认'),main:uiText('主体'),card:uiText('有卡'),no_card:uiText('无卡'),recovery:uiText('恢复'),known:uiText('已知'),explore:uiText('探索'),paraphrases:uiText('同义改写'),soup_controls:uiText('汤品对照')});
const phase=r=>splitNames[r.b]||r.b, ordering=r=>orderNames[r.o]||r.o;
const desc={
 hard:uiText('24 道题、12 对订单。隐含要求、组合加工、异常恢复各 8 题。候选顺序与首次冻结 / 后续干预分开记录。'),
 test:uiText('16 道配对订单。8 道组合题、8 道迁移题。其中 6 道必须取新食材。'),
 counter:uiText('反事实轨迹。先重放真实前缀，再从指定规划轮次换用脚本。相同订单可有多个分支，不进入原始成绩。'),
 syntax:uiText('只重放受格式或参数处理影响的案例。这里的局数不能当作完整考场分母。'),
 draft:uiText('预演对照的草稿、复审和遗漏诊断。属于同题回放，不重复计入规划器成绩。'),
 seed:uiText('早期试跑保留作追溯，不与正式套件合计。'),example:uiText('从原有演示目录收录，可能与正式考题使用同一轨迹。'),
 probe:uiText('只考第一步是否取到目标食材。每种条件 3 张图 × 3 种原料 × 2 种候选排列。多组输入可共享同一条物理分支。屏幕显示原环境。'),
 skillval:uiText('独立的 18 局旧食材验证，所有执行器接收正确技能序列。'),dagger:uiText('在旧食材训练班次上由学生滚动。先导批次与全量训练检查分开。'),
 ood:uiText('由旧食材构成的纠错开局，考核当前技能完成情况。'),oodval:uiText('16 道异常开局技能题，使用留出的旧食材地图，v1 和 v2 成对比较。'),
 wild:uiText('每个规划器各有 10 道可做题与 2 道不可做题。不可做单只记录误交付，未交菜不能等同主动拒单。'),
 witness:uiText('读取目标的可行性示范，仅说明可完成。'),v2:uiText('仅含旧食材的纠错训练之后复测同一批题。原始 v1 成绩保持冻结。'),
 reasoning:uiText('换用推理配置后的 24 题复测，仍使用规则执行器。'),language:uiText('旧引擎按配方交付或拒单计分。测试拆分为七类主考题 126 局和单列的 18 局拒单与可做对照。直选仅有部分测试。'),
 jevone:uiText('26 道动作题可查看从给定状态执行所选动作的分支，另有 4 道文字排程题。结果按归档的有效动作集合计。'),jev:uiText('6 道闭环题含 5 道交菜题和 1 道事件题。改写候选描述的两局触发预算保护，历史副本另列。'),jevroute:uiText('先选分组再选配方或拒单，后续交由规则厨师。'),cutoff:uiText('两碗牛肉汤、菠菜沙拉与鸡肉汉堡。统一上限为 35 次工位选择，连续 5 次无效也会停止。只计正确交付。'),
 teacher:uiText('132 局训练与 18 局验证的脚本技能示范。'),mix:uiText('区分 CNN 与 Valen、不同比例对照及汇总文件副本。多订单以原有清场标记为准。'),nav:uiText('只考指定工位导航及交互。'),navservice:uiText('比较原子导航与寻路对照的出餐轨迹。')
};
const fallback=uiText('历史实验按原始记录展示。多订单报告正确、错误与过期次数，缺少统一整局标签时不换算成胜率。');
const timeHelp=uiText('早期独立实验保存了动作或状态事件。按记录序号播放，缺失的图像和中间步不插值。');
const groups=['hard','test','new','skills','jev','extra','probe','lang','ledger'];
const titles=[uiText('进阶 · 24'),uiText('基础 · 16'),uiText('新食材 · 21'),uiText('技能验证 · 18'),uiText('Jev 对照'),uiText('后续探索'),uiText('取料机制'),uiText('语言厨房'),uiText('更多实验')];
const headings=[uiText('进阶多图订单'),uiText('基础配对订单'),uiText('取齐食材之后，能做对整张订单吗？'),uiText('正确技能指令下的执行能力'),uiText('闭环、单步与配方路由'),uiText('固定考场，逐项替换一个配置'),uiText('首次取料的两种输入干预'),uiText('旧版语言厨房')];
const notes=[uiText('隐含要求、组合加工、异常恢复各 8 题。每局秒数只累计大脑推理，缓存按原回复计时。Oracle 读取答案，只验证可解性。'),uiText('每个方案固定相同的 16 张订单。通过要求包括入锅状态、顺序和交付。时间仅含大脑推理。'),uiText('固定进阶原序中需要新工位的 21 局。取齐要求发生出料事件并核对手持物。最终通过还需要满足全部菜品要求。'),uiText('给三个技能小脑相同的正确指令，独立检验旧食材控制。验证集不计入主表。'),uiText('六局闭环用相同题目。单步按原生有效选择计，另保留预设标签。两段路由由规则厨师完成实际操作。'),uiText('每一段只在相同协议内横向比较。极限订单的两道不可做单另列，未送菜不等于正确拒绝。'),uiText('每个条件各 18 次。只核对首步取到目标物，测试画面重现实际游戏状态。'),uiText('旧引擎有七类主考题和一组拒单对照。只在相同题集与顺序内比较。覆盖不完整的直选记录单列。')];
const rank=['cnn_c','a2','qwen35-direct','deepseek-direct','qwen4b','qwen35','deepseek','qwen35-cnn','qwen35-valen-4b','qwen35-valen-9b','deepseek-cnn','deepseek-valen-4b','deepseek-valen-9b','oracle','qwen35-grammar','qwen35-preview','qwen35-thinking','qwen35-thinking-cnn','qwen35-thinking-valen-4b','qwen35-thinking-valen-9b'];
let rows=[],byId,board='hard',ord='native',csvRows=[],subset=null,page=0,chosen=[null,null],lanes=[],pos=0,stopAt=0,clock=null,epoch=0,section='bench';
const index=new Map(),outcome=r=>r.w===null?'-':r.w?'1':'0';
const count=arr=>arr.reduce((n,r)=>n+(r.w===true),0);
const label=r=>r.w===null?(r.b==='negative'?uiText('误交付检查'):uiText('单独记录')):r.w?uiText('通过'):uiText('未通过');
const tagOf=r=>el('span','badge '+(r.w===null?'':r.w?'win':'lose'),label(r));
function saveFile(name,data,type='application/json'){
 const a=el('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},5000)
}
async function decode(key){
 if(!('DecompressionStream'in window))throw Error(uiText('浏览器缺少 gzip 支持。'));
 if(!window.KITCHEN_ARCHIVE[key])await new Promise((resolve,reject)=>{const s=el('script');s.src='../../../replays/'+key+'.js';s.onload=resolve;s.onerror=()=>reject(Error(uiText('缺少 ')+key));document.head.append(s)});
 const str=atob(window.KITCHEN_ARCHIVE[key]),bytes=new Uint8Array(str.length);
 for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
 return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
}
async function entry(r){
 if(!index.has(r.file)){if(index.size>4)index.delete(index.keys().next().value);index.set(r.file,decode(r.file))}
 const chunk=await index.get(r.file);
 return chunk[r.ref||r.id]
}
function groupBy(arr,fn){
 const m=new Map();for(const v of arr){const k=fn(v);if(!m.has(k))m.set(k,[]);m.get(k).push(v)}return m
}
function show(id){
 stop();section=id;
 for(const k of ['list','watch','bench'])$('#'+k).hidden=k!==id;
 for(const n of $$('#tabs button')){n.classList.toggle('on',n.dataset.go===id);n.setAttribute('aria-pressed',String(n.dataset.go===id))}
 if(id!=='watch'){epoch++;statusMsg('');replaceLink(id)}
 window.scrollTo(0,0)
}
function replaceLink(fragment){try{history.replaceState(null,'',location.href.split('#')[0]+'#'+fragment)}catch{}}
const exact=(g,c,a,o='native')=>rows.find(r=>r.g===g&&r.c===c&&r.a===a&&r.o===o);
function pair(g,c,a,b){launch(exact(g,c,a),exact(g,c,b),true)}
function buildBoard(){
 const idx=groups.indexOf(board);$('#boardTitle').textContent=headings[idx];$('#boardNote').textContent=notes[idx];
 $('#orderTabs').hidden=!['hard','test','lang'].includes(board);
 for(const b of $$('#orderTabs button'))b.classList.toggle('on',b.dataset.order===ord);
 for(const b of $$('#boards button'))b.classList.toggle('on',b.dataset.id===board);
 const table=el('table'),head=el('thead'),body=el('tbody'),tr=el('tr');
 const main=['test','hard'].includes(board);
 pairPanel(main?rows.filter(r=>r.g===board&&r.o===ord):[]);
 $('#ledgerGroup').hidden=board!=='ledger';
 if(board==='ledger'){ledger();return}
 const cols=[uiText('方案'),uiText('通过 / 评测'),uiText('通过率'),main?uiText('大脑秒 / 局'):board==='new'?uiText('取齐新食材'):uiText('评测范围'),uiText('逐题')];
 for(const h of cols)tr.append(el('th','',h));
 csvRows=[[uiText('考场'),uiText('分组'),uiText('候选顺序'),...cols.slice(0,-1)]];
 head.append(tr);table.append(head,body);
 const block=(title,set,context='',post=false)=>{
    if(!set.length)return;
    const group=el('tr','sub'+(post?' post':'')),titleCell=el('td','',title);titleCell.colSpan=5;group.append(titleCell);body.append(group);
    const ranking=a=>a==='jev'?-1:rank.indexOf(a)>=0?rank.indexOf(a):999;
    const pairs=[...groupBy(set,r=>r.a)];
    if(main||board==='new'||set[0]?.g==='cutoff')pairs.sort(([a],[b])=>ranking(a)-ranking(b));
    const byProbe=['4b-intact','4b-pixels_masked','4b-sites_anonymous','4b-both_masked','9b-intact','9b-pixels_masked','9b-sites_anonymous','9b-both_masked'];
    if(board==='probe')pairs.sort(([a],[b])=>byProbe.indexOf(a)-byProbe.indexOf(b));
    for(const [a,xs]of pairs){
      const r=xs[0],n=xs.length,w=count(xs),score=w+' / '+n,percent=(100*w/n).toFixed(1)+'%';
      const row=el('tr');row.dataset.row=a;
      const name=el('td');name.append(el('b','',who(r)));
      const bar=el('div','bar'+(post?' post':'')),line=el('i'),ink=el('i');ink.style.width=percent;line.append(ink);bar.append(el('b','',score),line);
      const cell=el('td');cell.append(bar);
      const sec=xs.reduce((s,v)=>s+(v.sec||0),0)/n;
      let value=main?(a==='oracle'||!sec?'—':sec.toFixed(2)):context;
      if(board==='new')value=xs.filter(x=>x.acquired).length+' / '+n;
      if(board==='jev'&&r.g==='cutoff'){
         const original=xs.map(x=>a==='jev'?rows.find(q=>q.g==='jev'&&q.a==='jev-1.13.0'&&comparable(q,x)):exact('test',x.c,a));
         value=uiText('原规则 ')+count(original)+' / '+n;
      }
      const play=el('td');play.append(btn(uiText('查看 ')+n+uiText(' 局 →'),()=>openSet(xs,title+' · '+who(r))));
      row.onclick=e=>{if(!e.target.closest('button'))openSet(xs,title+' · '+who(r))};
      row.append(name,cell,el('td','',percent),el('td','',value),play);body.append(row);
      csvRows.push([headings[idx],title,[...new Set(xs.map(ordering))].join(' / '),who(r),score,percent,value])
    }
 };
 const inside=(g,b,o)=>rows.filter(r=>r.g===g&&(!b||r.b===b)&&(!o||r.o===o));
 if(main){
    const set=inside(board,null,ord);
    block(uiText('首次冻结 · 直接决策头'),set.filter(r=>rank.indexOf(r.a)<2));
    block(uiText('首次冻结 · 大模型逐步直选'),set.filter(r=>rank.indexOf(r.a)>=2&&rank.indexOf(r.a)<4));
    block(uiText('首次冻结 · 规划器 + 规则执行器'),set.filter(r=>rank.indexOf(r.a)>=4&&rank.indexOf(r.a)<=6));
    block(uiText('首次冻结 · 规划器 + 学习型执行器'),set.filter(r=>rank.indexOf(r.a)>=7&&rank.indexOf(r.a)<=12));
    block(uiText('后续干预 · 同题复测'),set.filter(r=>r.b==='post'),'',true);
    block(uiText('可解性上限 · 持有标准答案'),set.filter(r=>r.a==='oracle'));
 }else if(board==='new'){
    const set=inside('hard',null,'native').filter(r=>r.u&&r.acquired!=null);
    for(const key of ['qwen35','deepseek','qwen35-thinking'])block(key==='qwen35'?uiText('首次冻结 · Qwen 35B'):key==='deepseek'?uiText('首次冻结 · DeepSeek'):uiText('后续干预 · 35B Thinking'),set.filter(r=>r.a.startsWith(key+'-')&&(key!=='qwen35'||!r.a.includes('thinking'))),'',key.includes('thinking'))
 }else if(board==='skills'){
    block(uiText('正确技能计划 · 独立验证班次'),inside('skillval'),uiText('旧食材 · 乱序'));
    block(uiText('单技能恢复 · 两张留出图'),inside('oodval'),uiText('异常开局 · 乱序'),true)
 }else if(board==='jev'){
    block(uiText('闭环 · 六道共同订单'),inside('jev','closed'),uiText('真实执行'));
    block(uiText('两道牛肉汤 · 描述消融'),inside('jev','criteria'),uiText('后续重测'),true);
    block(uiText('单步探针 · 按有效选择判分'),inside('jevone'),uiText('26 动作 + 4 排程'));
    block(uiText('两段路由 · 有规则厨师'),inside('jevroute'),uiText('配方或拒单'));
    block(uiText('四道相同交菜题 · 上限 35 次选择，连续 5 次无效提前结束'),inside('cutoff'),uiText('上限重测'),true)
 }else if(board==='extra'){
    const frozen=inside('hard','frozen','native');
    block(uiText('进阶原序 · 规则执行器与推理设置'),frozen.filter(r=>r.a==='deepseek').concat(inside('reasoning')),uiText('24 道同题'),true);
    block(uiText('进阶原序 · 固定 DeepSeek，替换 9B 权重'),frozen.filter(r=>r.a==='deepseek-valen-9b').concat(inside('v2')),uiText('24 道同题'),true);
    block(uiText('Wild · 固定 Valen-9B v1'),inside('wild','positive'),uiText('可完成订单'),true);
 }else if(board==='probe'){
    block(uiText('新食材 · 菠菜、鸡肉、鱼'),inside('probe','new'),uiText('首步取料'));
    block(uiText('旧食材 · 生菜、牛肉、番茄'),inside('probe','old'),uiText('首步取料'))
 }else{
    for(const sp of ['test','reject']){
        const set=inside('language',sp,ord),max=sp==='test'?126:18;
        const sizes=groupBy(set,r=>r.a);
        block(sp==='test'?uiText('主考题 · 七类订单'):uiText('不可做与可做对照'),set.filter(r=>sizes.get(r.a).length===max),max+uiText(' 局完整'));
        block(uiText('覆盖不完整 · 仅展示已跑题目'),set.filter(r=>sizes.get(r.a).length!==max),uiText('部分记录'),true)
    }
 }
 const scroll=el('div','scroll');scroll.append(table);$('#table').replaceChildren(scroll);
 if(board==='extra')$('#table').append(btn(uiText('查看 4 条不可完成订单的记录 →'),()=>openSet(inside('wild','negative'),uiText('Wild · 不可做对照')),'more'));
 if(board==='jev')$('#table').append(el('p','footnote',uiText('单步按原预设标签为 18/30，按归档的有效选择为 17/30。六局闭环唯一通过的是起火事件，要求交菜的五局均未交付。改写描述的两局触发预算保护。四道共同订单一栏只计正确交付，第四列另列各方案按原规则的结果。')))
}

const acquired=Object.fromEntries([["qwen35-cnn/probe-09",false],
["qwen35-cnn/probe-11",false],
["qwen35-cnn/probe-13",false],
["qwen35-cnn/probe-14",false],
["qwen35-cnn/probe-15",false],
["qwen35-cnn/probe-16",false],
["qwen35-cnn/hard-01",false],
["qwen35-cnn/hard-03",false],
["qwen35-cnn/hard-04",false],
["qwen35-cnn/hard-05",false],
["qwen35-cnn/hard-07",false],
["qwen35-cnn/hard-08",false],
["qwen35-cnn/hard-09",false],
["qwen35-cnn/hard-10",false],
["qwen35-cnn/hard-11",false],
["qwen35-cnn/hard-12",false],
["qwen35-cnn/hard-13",false],
["qwen35-cnn/hard-14",false],
["qwen35-cnn/hard-15",false],
["qwen35-cnn/hard-16",false],
["qwen35-cnn/hard-17",false],
["qwen35-cnn/hard-18",false],
["qwen35-cnn/hard-19",false],
["qwen35-cnn/hard-20",false],
["qwen35-cnn/hard-21",false],
["qwen35-cnn/hard-22",false],
["qwen35-cnn/hard-23",false],
["qwen35-valen-4b/probe-09",true],
["qwen35-valen-4b/probe-11",true],
["qwen35-valen-4b/probe-13",true],
["qwen35-valen-4b/probe-14",false],
["qwen35-valen-4b/probe-15",false],
["qwen35-valen-4b/probe-16",false],
["qwen35-valen-4b/hard-01",true],
["qwen35-valen-4b/hard-03",true],
["qwen35-valen-4b/hard-04",false],
["qwen35-valen-4b/hard-05",true],
["qwen35-valen-4b/hard-07",false],
["qwen35-valen-4b/hard-08",false],
["qwen35-valen-4b/hard-09",true],
["qwen35-valen-4b/hard-10",true],
["qwen35-valen-4b/hard-11",true],
["qwen35-valen-4b/hard-12",false],
["qwen35-valen-4b/hard-13",false],
["qwen35-valen-4b/hard-14",false],
["qwen35-valen-4b/hard-15",true],
["qwen35-valen-4b/hard-16",true],
["qwen35-valen-4b/hard-17",false],
["qwen35-valen-4b/hard-18",false],
["qwen35-valen-4b/hard-19",false],
["qwen35-valen-4b/hard-20",false],
["qwen35-valen-4b/hard-21",false],
["qwen35-valen-4b/hard-22",false],
["qwen35-valen-4b/hard-23",false],
["qwen35-valen-9b/probe-09",true],
["qwen35-valen-9b/probe-11",true],
["qwen35-valen-9b/probe-13",true],
["qwen35-valen-9b/probe-14",false],
["qwen35-valen-9b/probe-15",true],
["qwen35-valen-9b/probe-16",true],
["qwen35-valen-9b/hard-01",true],
["qwen35-valen-9b/hard-03",true],
["qwen35-valen-9b/hard-04",false],
["qwen35-valen-9b/hard-05",true],
["qwen35-valen-9b/hard-07",true],
["qwen35-valen-9b/hard-08",true],
["qwen35-valen-9b/hard-09",true],
["qwen35-valen-9b/hard-10",true],
["qwen35-valen-9b/hard-11",true],
["qwen35-valen-9b/hard-12",false],
["qwen35-valen-9b/hard-13",false],
["qwen35-valen-9b/hard-14",false],
["qwen35-valen-9b/hard-15",true],
["qwen35-valen-9b/hard-16",true],
["qwen35-valen-9b/hard-17",false],
["qwen35-valen-9b/hard-18",false],
["qwen35-valen-9b/hard-19",false],
["qwen35-valen-9b/hard-20",false],
["qwen35-valen-9b/hard-21",true],
["qwen35-valen-9b/hard-22",true],
["qwen35-valen-9b/hard-23",true],
["deepseek-cnn/probe-09",false],
["deepseek-cnn/probe-11",false],
["deepseek-cnn/probe-13",false],
["deepseek-cnn/probe-14",false],
["deepseek-cnn/probe-15",false],
["deepseek-cnn/probe-16",false],
["deepseek-cnn/hard-01",false],
["deepseek-cnn/hard-03",false],
["deepseek-cnn/hard-04",false],
["deepseek-cnn/hard-05",false],
["deepseek-cnn/hard-07",false],
["deepseek-cnn/hard-08",false],
["deepseek-cnn/hard-09",false],
["deepseek-cnn/hard-10",false],
["deepseek-cnn/hard-11",false],
["deepseek-cnn/hard-12",false],
["deepseek-cnn/hard-13",false],
["deepseek-cnn/hard-14",false],
["deepseek-cnn/hard-15",false],
["deepseek-cnn/hard-16",false],
["deepseek-cnn/hard-17",false],
["deepseek-cnn/hard-18",false],
["deepseek-cnn/hard-19",false],
["deepseek-cnn/hard-20",false],
["deepseek-cnn/hard-21",false],
["deepseek-cnn/hard-22",false],
["deepseek-cnn/hard-23",false],
["deepseek-valen-4b/probe-09",true],
["deepseek-valen-4b/probe-11",true],
["deepseek-valen-4b/probe-13",true],
["deepseek-valen-4b/probe-14",false],
["deepseek-valen-4b/probe-15",false],
["deepseek-valen-4b/probe-16",false],
["deepseek-valen-4b/hard-01",false],
["deepseek-valen-4b/hard-03",false],
["deepseek-valen-4b/hard-04",true],
["deepseek-valen-4b/hard-05",true],
["deepseek-valen-4b/hard-07",false],
["deepseek-valen-4b/hard-08",false],
["deepseek-valen-4b/hard-09",true],
["deepseek-valen-4b/hard-10",true],
["deepseek-valen-4b/hard-11",true],
["deepseek-valen-4b/hard-12",false],
["deepseek-valen-4b/hard-13",false],
["deepseek-valen-4b/hard-14",false],
["deepseek-valen-4b/hard-15",true],
["deepseek-valen-4b/hard-16",true],
["deepseek-valen-4b/hard-17",false],
["deepseek-valen-4b/hard-18",false],
["deepseek-valen-4b/hard-19",false],
["deepseek-valen-4b/hard-20",false],
["deepseek-valen-4b/hard-21",false],
["deepseek-valen-4b/hard-22",false],
["deepseek-valen-4b/hard-23",false],
["deepseek-valen-9b/probe-09",true],
["deepseek-valen-9b/probe-11",true],
["deepseek-valen-9b/probe-13",true],
["deepseek-valen-9b/probe-14",false],
["deepseek-valen-9b/probe-15",true],
["deepseek-valen-9b/probe-16",true],
["deepseek-valen-9b/hard-01",true],
["deepseek-valen-9b/hard-03",false],
["deepseek-valen-9b/hard-04",true],
["deepseek-valen-9b/hard-05",true],
["deepseek-valen-9b/hard-07",true],
["deepseek-valen-9b/hard-08",true],
["deepseek-valen-9b/hard-09",true],
["deepseek-valen-9b/hard-10",true],
["deepseek-valen-9b/hard-11",true],
["deepseek-valen-9b/hard-12",false],
["deepseek-valen-9b/hard-13",false],
["deepseek-valen-9b/hard-14",false],
["deepseek-valen-9b/hard-15",true],
["deepseek-valen-9b/hard-16",true],
["deepseek-valen-9b/hard-17",false],
["deepseek-valen-9b/hard-18",false],
["deepseek-valen-9b/hard-19",false],
["deepseek-valen-9b/hard-20",false],
["deepseek-valen-9b/hard-21",false],
["deepseek-valen-9b/hard-22",false],
["deepseek-valen-9b/hard-23",false],
["qwen35-thinking-cnn/probe-09",false],
["qwen35-thinking-cnn/probe-11",false],
["qwen35-thinking-cnn/probe-13",false],
["qwen35-thinking-cnn/probe-14",false],
["qwen35-thinking-cnn/probe-15",false],
["qwen35-thinking-cnn/probe-16",false],
["qwen35-thinking-cnn/hard-01",false],
["qwen35-thinking-cnn/hard-03",false],
["qwen35-thinking-cnn/hard-04",false],
["qwen35-thinking-cnn/hard-05",false],
["qwen35-thinking-cnn/hard-07",false],
["qwen35-thinking-cnn/hard-08",false],
["qwen35-thinking-cnn/hard-09",false],
["qwen35-thinking-cnn/hard-10",false],
["qwen35-thinking-cnn/hard-11",false],
["qwen35-thinking-cnn/hard-12",false],
["qwen35-thinking-cnn/hard-13",false],
["qwen35-thinking-cnn/hard-14",false],
["qwen35-thinking-cnn/hard-15",false],
["qwen35-thinking-cnn/hard-16",false],
["qwen35-thinking-cnn/hard-17",false],
["qwen35-thinking-cnn/hard-18",false],
["qwen35-thinking-cnn/hard-19",false],
["qwen35-thinking-cnn/hard-20",false],
["qwen35-thinking-cnn/hard-21",false],
["qwen35-thinking-cnn/hard-22",false],
["qwen35-thinking-cnn/hard-23",false],
["qwen35-thinking-valen-4b/probe-09",true],
["qwen35-thinking-valen-4b/probe-11",true],
["qwen35-thinking-valen-4b/probe-13",true],
["qwen35-thinking-valen-4b/probe-14",true],
["qwen35-thinking-valen-4b/probe-15",false],
["qwen35-thinking-valen-4b/probe-16",false],
["qwen35-thinking-valen-4b/hard-01",false],
["qwen35-thinking-valen-4b/hard-03",true],
["qwen35-thinking-valen-4b/hard-04",true],
["qwen35-thinking-valen-4b/hard-05",true],
["qwen35-thinking-valen-4b/hard-07",false],
["qwen35-thinking-valen-4b/hard-08",false],
["qwen35-thinking-valen-4b/hard-09",true],
["qwen35-thinking-valen-4b/hard-10",true],
["qwen35-thinking-valen-4b/hard-11",true],
["qwen35-thinking-valen-4b/hard-12",true],
["qwen35-thinking-valen-4b/hard-13",false],
["qwen35-thinking-valen-4b/hard-14",false],
["qwen35-thinking-valen-4b/hard-15",true],
["qwen35-thinking-valen-4b/hard-16",true],
["qwen35-thinking-valen-4b/hard-17",false],
["qwen35-thinking-valen-4b/hard-18",false],
["qwen35-thinking-valen-4b/hard-19",false],
["qwen35-thinking-valen-4b/hard-20",false],
["qwen35-thinking-valen-4b/hard-21",false],
["qwen35-thinking-valen-4b/hard-22",false],
["qwen35-thinking-valen-4b/hard-23",false],
["qwen35-thinking-valen-9b/probe-09",true],
["qwen35-thinking-valen-9b/probe-11",true],
["qwen35-thinking-valen-9b/probe-13",true],
["qwen35-thinking-valen-9b/probe-14",true],
["qwen35-thinking-valen-9b/probe-15",true],
["qwen35-thinking-valen-9b/probe-16",true],
["qwen35-thinking-valen-9b/hard-01",true],
["qwen35-thinking-valen-9b/hard-03",true],
["qwen35-thinking-valen-9b/hard-04",true],
["qwen35-thinking-valen-9b/hard-05",true],
["qwen35-thinking-valen-9b/hard-07",true],
["qwen35-thinking-valen-9b/hard-08",true],
["qwen35-thinking-valen-9b/hard-09",true],
["qwen35-thinking-valen-9b/hard-10",true],
["qwen35-thinking-valen-9b/hard-11",true],
["qwen35-thinking-valen-9b/hard-12",true],
["qwen35-thinking-valen-9b/hard-13",false],
["qwen35-thinking-valen-9b/hard-14",true],
["qwen35-thinking-valen-9b/hard-15",true],
["qwen35-thinking-valen-9b/hard-16",true],
["qwen35-thinking-valen-9b/hard-17",false],
["qwen35-thinking-valen-9b/hard-18",false],
["qwen35-thinking-valen-9b/hard-19",false],
["qwen35-thinking-valen-9b/hard-20",false],
["qwen35-thinking-valen-9b/hard-21",true],
["qwen35-thinking-valen-9b/hard-22",true],
["qwen35-thinking-valen-9b/hard-23",true]]);
const evidence={native:uiText('引擎轨迹'),frames:uiText('原始画面'),branch:uiText('单步分支'),events:uiText('事件记录')};
const jevCases={'raw-beef-soup':'probe-01','fried-beef-soup':'probe-02','spinach-salad':'probe-09','chicken-burger':'probe-11'};
function matchKey(r){
 if(r.g==='jev'&&jevCases[r.c])return 'test/'+jevCases[r.c];
 const prefix={reasoning:'hard',v2:'hard',witness:'wild',cutoff:'test'}[r.g]||r.g;
 return prefix+'/'+r.c
}
const same=r=>rows.filter(o=>matchKey(o)===matchKey(r));
const comparable=(r,s)=>matchKey(r)===matchKey(s)&&r.y!=='timeline'&&r.y===s.y&&r.q===s.q;
const listFields=['actor','split','order','query','outcome'];
let scope='',searchBase=[];
function chooseGroup(g=''){
 scope='';subset=null;$('#group').value=g;
 refreshFilters()
}
function openSet(set,title){
 subset=set;scope=title;$('#group').value='';
 refreshFilters();show('list')
}
function refreshFilters(){
 for(const id of listFields)$('#'+id).value='';
 const g=$('#group').value;
 searchBase=subset||(g?rows.filter(r=>r.g===g):rows);
 $('#group').disabled=!!subset;
 $('#libraryLead').textContent=subset?uiText('当前范围　')+scope+uiText('　·　点「清空筛选」返回全部档案。'):uiText('选中两条记录放在左右两侧，或点「同题」对照多种方案。');
 for(const [id,attr,fn]of [['actor','a',who],['split','b',phase],['order','o',ordering]]){
    const select=$('#'+id);select.replaceChildren(opt(uiText('全部'),''));
    const items=[...groupBy(searchBase,r=>r[attr])].map(([key,set])=>[key,[...new Set(set.map(fn))].join(' / '),set.length]);
    if(id==='actor')items.sort((a,b)=>a[1].localeCompare(b[1],'zh'));
    for(const [val,title,num] of items)select.add(opt(title+'  ('+nf(num)+')',val))
 }
 const key=g||searchBase[0]?.g;
 $('#groupHelp').textContent=g||subset?desc[key]||(searchBase[0]?.h==='events'?timeHelp:fallback):uiText('原序和乱序用相同订单。训练、诊断分支、复测与原有演示副本均可检索，不合并计算总胜率。');
 for(const n of $$('#quick button'))n.classList.toggle('active',n.dataset.key===g&&!subset);
 list(0)
}
function setTray(){
 const tray=$('#tray');tray.replaceChildren(el('strong','',uiText('同屏对照')));
 for(let i=0;i<2;i++){
    const r=chosen[i],name=i?uiText('右'):uiText('左');
    const n=btn(r?name+' · '+r.c+' '+who(r)+'　×':name+uiText(' · 待选择'),()=>{chosen[i]=null;list(page)},'slot');
    n.disabled=!r;if(r)n.title=r.c+' · '+who(r)+' · '+phase(r)+' · '+ordering(r)+uiText('　点击移除');tray.append(n)
 }
 const play=btn(uiText('▶ 同步播放'),()=>launch(...chosen,true),'primary');
 play.disabled=!chosen.every(Boolean)||chosen[0]===chosen[1];tray.append(play);
 if(chosen[0])tray.append(btn(uiText('只看左侧同题'),()=>openSet(same(chosen[0]),chosen[0].c+uiText(' · 同题实验'))));
 if(chosen.some(Boolean))tray.append(btn(uiText('清空'),()=>{chosen=[null,null];list(page)}))
}
function list(p){
 const [a,b,o,q,w]=listFields.map(id=>$('#'+id).value);
 const words=q.toLowerCase().trim().split(/\s+/).filter(Boolean);
 const all=searchBase.filter(r=>(!a||r.a===a)&&(!b||r.b===b)&&(!o||r.o===o)&&(!w||outcome(r)===w)&&words.every(v=>r.search.includes(v)));
 const n=all.length,size=20,limit=Math.max(1,Math.ceil(n/size));page=Math.min(limit-1,Math.max(0,p));
 $('#prev').disabled=!page;$('#next').disabled=page>=limit-1;$('#pages').textContent=(page+1)+' / '+limit;
 $('#filterCount').textContent=nf(n)+uiText(' 条记录')+(n?uiText('　·　第 ')+(page*size+1)+'–'+Math.min(n,(page+1)*size)+uiText(' 条'):'');
 setTray();
 const into=$('#results');into.replaceChildren();
 if(!n){into.append(el('p','empty',uiText('没有符合条件的记录。请调整条件或清空筛选。')));return}
 const scroll=el('div','scroll'),table=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');
 for(const title of [uiText('订单 / 任务'),uiText('方案'),uiText('实验与阶段'),uiText('结果'),uiText('回放类型'),uiText('播放与对照')])tr.append(el('th','',title));
 head.append(tr);table.append(head,body);scroll.append(table);into.append(scroll);
 for(const r of all.slice(page*size,(page+1)*size)){
   const row=el('tr'),task=el('td','case'),stat=el('td'),agent=el('td','actor'),info=el('td'),tools=el('td'),bar=el('div','actions');
   task.append(el('b','',r.c),el('p','',uiText(r.q)));task.title=r.q;
   agent.append(el('b','',who(r)),el('div','smalltxt',ordering(r)));
   info.append(el('span','',names[r.g]),el('div','smalltxt',[phase(r),uiText(r.k)].filter(Boolean).join(' · ')));
   stat.append(tagOf(r));if(r.acquired!=null)stat.append(el('div','smalltxt',r.acquired?uiText('已取齐'):uiText('未取齐')));
   const form=el('td');form.append(el('span','smalltxt',r.v==='question'?uiText('排程题'):evidence[r.h]),el('div','smalltxt',r.h==='events'?r.n+uiText(' 条'):r.n+uiText(' 次选择')));
   bar.append(btn(uiText('单看'),()=>launch(r,null,true)));
   for(const i of [0,1]){
     const pick=btn(i?uiText('放右'):uiText('放左'),()=>{chosen[i]=chosen[i]===r?null:r;list(page)});
     pick.classList.toggle('picked',chosen[i]===r);bar.append(pick)
   }
   bar.append(btn(uiText('同题'),()=>{chosen=[r,null];openSet(same(r),r.c+uiText(' · 同题对照'))}));
   tools.append(bar);row.append(task,agent,info,stat,form,tools);body.append(row)
 }
}
const viewNames={classic:uiText('经典厨房'),sandbox:uiText('自由沙盒'),question:uiText('文字排程'),timeline:uiText('早期事件')};
function expand(raw){
 if(raw.journal)return raw.journal.map((e,i)=>({t:i,action:e.action,j:e}));
 let prev={};
 return raw.f.map(([t,action,diff,lost])=>{
    const state={...prev,...diff,tick:t};for(const key of lost||[])delete state[key];
    prev=state;return {t,action,state}
 })
}
const brief=v=>v==null?'—':typeof v==='string'?v:JSON.stringify(v);
function point(l,t){const frames=l.frames;let i=frames.findIndex(f=>f.t>=t);return i<0?frames.length-1:i}
function maxPos(l){
 if(l.raw.journal||$('#tail').checked)return l.frames.length-1;
 return Math.max(0,l.frames.findLastIndex(f=>f.t<=l.r.t))
}
function stop(){if(clock)clearInterval(clock);clock=null;$('#play').textContent=uiText('▶ 播放')}
function start(){
 if(!lanes.length||!stopAt)return;
 stop();if(pos>=stopAt)seek(0);
 $('#play').textContent=uiText('Ⅱ 暂停');
 clock=setInterval(()=>seek(pos+1),1000/Number($('#speed').value))
}
function seek(n){
 pos=Math.min(stopAt,Math.max(0,n));if(pos>=stopAt)stop();
 $('#clock').value=pos;$('#progress').textContent=pos+' / '+stopAt;
 for(const l of lanes)render(l)
}
function resize(){
 stopAt=Math.max(0,...lanes.map(maxPos));$('#clock').max=stopAt;
 for(const name of ['play','reset','clock','back','forward'])$('#'+name).disabled=stopAt===0;
 seek(pos)
}
function jump(l,sign){
 const idx=sign>0?l.steps.find(x=>x>pos):l.steps.findLast(x=>x<pos);
 stop();seek(idx==null?(sign>0?maxPos(l):0):Math.min(maxPos(l),idx))
}
function render(l){
 const {r,raw,get,frames}=l,idx=Math.min(pos,maxPos(l)),fr=frames[idx],t=fr.t,dl=get('.data');dl.replaceChildren();
 const pair=(key,value,em=false)=>dl.append(el('dt','',key),el('dd',em?'highlight':'',brief(value)));
 const final=idx>=maxPos(l);
 get('.stepTime').textContent=(fr.j?uiText('记录 ')+(idx+1)+' / '+frames.length:'tick '+t+' / '+frames[maxPos(l)].t)+(final?uiText('　结束'):'');
 get('.prevDecision').disabled=pos===0;get('.nextDecision').disabled=final;
 if(fr.j){
    const panel=get('.journal');panel.replaceChildren(el('small','',viewNames[r.v]),el('br'),el('b','',brief(fr.action)),el('pre','',JSON.stringify(fr.j.record,null,2)));
    if(fr.j.t!=null)pair(uiText('事件时间'),fr.j.t);
    if(fr.j.moves)pair(uiText('移动记录'),fr.j.moves);
    pair(uiText('证据'),uiText(r.z)||timeHelp);return
 }
 const st=fr.state;
 if(r.v==='sandbox')l.scenes[0].draw(get('canvas'),st,raw.goal);
 else l.scenes[1].draw(get('canvas'),st,null,raw.goal);
 const d=(raw.d||[]).findLast(d=>d.t<=t),seg=raw.s?.findLast(s=>s.start<=t&&s.end>=t);
 const plan=raw.p?.findLast(p=>p[0]<=t);
 if(st.request&&st.request!==r.q)pair(uiText('当前请求'),uiText(st.request),true);else if(d?.r&&d.r!==r.q)pair(uiText('当前请求'),uiText(d.r),true);
 const skill=seg?.skill||d?.s;
 if(skill){
   pair(uiText('原子技能'),skill,true);
   if(seg){
     const n=raw.s.indexOf(seg)+1;
     const bar=el('progress');bar.value=Math.max(0,t-seg.start);bar.max=Math.max(1,seg.end-seg.start);bar.title=uiText('技能 ')+n+' / '+raw.s.length;
     dl.lastChild.append(el('span','smalltxt','　'+n+' / '+raw.s.length),bar)
   }
 }
 if(d){
   pair(uiText('工位选择'),d.a+'　@'+d.t+(d.p==='idle'?uiText(' · 补时'):d.p==='setup'?uiText(' · 场景设置'):''),!skill);
   if(d.m!=null)pair(uiText('决策耗时'),d.m.toLocaleString('en-US',{maximumFractionDigits:3})+' ms')
 }
 pair(uiText('当前动作'),fr.action||uiText('初始状态'));
 pair(uiText('手持物'),st.chef?.hand||uiText('空手'));
 if(st.last_event||st.events?.length)pair(uiText('现场事件'),st.last_event||st.events);
 if(plan)pair(uiText('本轮计划'),plan[1].join(' → '));
 if(final&&st.deliveries?.length)pair(uiText('实际交付'),st.deliveries);
 if(r.z)pair(uiText('说明'),uiText(r.z))
}

let picked=['qwen35-valen-9b','qwen35-thinking-valen-9b'];
function pairPanel(set){
 const target=$('#paired');target.replaceChildren();target.hidden=!set.length;
 if(!set.length)return;
 const systems=groupBy(set,r=>r.a);
 const arms=rank.filter(a=>systems.has(a));
 const labels=el('div','pairSelectors');
 if(!systems.has(picked[0]))picked[0]=arms.find(v=>v!==picked[1]);
 if(!systems.has(picked[1]))picked[1]=arms.find(v=>v!==picked[0]);
 for(const [i,side]of ['A','B'].entries()){
    const select=el('select'),label=el('label','',side);
    for(const a of arms){
      const sample=systems.get(a)[0];
      const choice=opt(who(sample)+(sample.b==='post'?uiText(' · 后续'):uiText(' · 首次')),a);
      choice.disabled=a===picked[1-i];select.add(choice)
    }
    select.value=picked[i];select.onchange=()=>{picked[i]=select.value;pairPanel(set)};
    label.append(select);labels.append(label)
 }
 const pairs=systems.get(picked[0]).map(l=>[l,systems.get(picked[1]).find(r=>r.c===l.c)]).filter(([a,b])=>b&&comparable(a,b));
 const shortcuts=el('div','outcomes');
 target.append(el('h2','',uiText('逐题对照')),labels,shortcuts);
 const key=(l,r)=>Number(l.w)*2+Number(r.w);
 for(const [j,name]of [[1,uiText('仅 B 通过')],[2,uiText('仅 A 通过')],[3,uiText('均通过')],[0,uiText('均未通过')]]){
    const items=pairs.filter(([a,b])=>key(a,b)===j);
    const line=el('div','out'+j),chips=el('div','quick');
    line.append(el('b','',name+'　'+items.length),chips);
    for(const [l,r]of items){
       const choice=btn(l.c.split('-').at(-1),()=>launch(l,r,true));choice.title=l.c+' · '+uiText(l.q);
       choice.setAttribute('aria-label',uiText('对照 ')+l.c);chips.append(choice)
    }
    shortcuts.append(line)
 }
 target.append(el('p','smalltxt',uiText('共 ')+pairs.length+uiText(' 道开局、候选顺序与请求相同的题。点编号同步播放 A 与 B。')))
}
let ledgerId='cutoff';
function ledger(){
 const root=$('#table'),title=names[ledgerId];
 $('#boardTitle').textContent=title;
 const set=rows.filter(r=>r.g===ledgerId);
 $('#boardNote').textContent=(desc[ledgerId]||(set[0].h==='events'?timeHelp:fallback))+uiText('  仅对有判定的记录计数。各行题量可能不同，训练与诊断记录不参与榜单。');
 $('#ledgerGroup').value=ledgerId;
 const scroll=el('div','scroll'),table=el('table'),tr=el('tr'),head=el('thead'),body=el('tbody');
 const cols=[uiText('方案'),uiText('划分'),uiText('候选顺序'),uiText('通过 / 有判定'),uiText('无统一标签'),uiText('逐条记录')];
 for(const col of cols)tr.append(el('th','',col));head.append(tr);table.append(head,body);
 csvRows=[[uiText('实验'),...cols.slice(0,-1),uiText('记录数')]];
 for(const set1 of groupBy(set,r=>JSON.stringify([r.b,r.o,r.a])).values()){
    const r=set1[0],scores=set1.filter(x=>x.w!=null);
    const cells=[who(r),phase(r),ordering(r),scores.length?count(scores)+' / '+scores.length:'—',String(set1.length-scores.length)];
    const row=el('tr');row.dataset.row=r.a;
    for(const value of cells)row.append(el('td','',value));
    const open=()=>openSet(set1,[title,who(r),phase(r),ordering(r)].join(' · '));
    const link=el('td');link.append(btn(uiText('查看 ')+set1.length+uiText(' 条 →'),open));
    row.onclick=e=>{if(!e.target.closest('button'))open()};
    row.append(link);body.append(row);csvRows.push([title,...cells,String(set1.length)])
 }
 scroll.append(table);root.replaceChildren(scroll)
}

function mount(r,raw,slot){
 const card=$('#lane').content.firstElementChild.cloneNode(true),get=s=>card.querySelector(s);
 const frames=expand(raw),l={card,raw,r,frames,get,scenes:slot?[window.SandboxScene,window.KitchenScene]:window.leftScenes};
 l.steps=raw.journal?frames.map(f=>f.t):(raw.d||[]).map(d=>point(l,d.t));
 get('.side').textContent=slot?'B':'A';get('.suite').textContent=names[r.g];get('.phase').textContent=phase(r)+' · '+ordering(r)+(r.g==='counter'?' · '+r.k:'');
 get('.badge').replaceWith(tagOf(r));get('.model').textContent=who(r);
 get('.orderText').textContent=r.c+'　'+uiText(r.q);get('.orderText').title=r.q;
 get('canvas').hidden=!!raw.journal;get('.journal').hidden=!raw.journal;
 const alternatives=get('select');
 const weights=s=>Number(!comparable(s,r))*4+Number(s.o!==r.o)*2+Number(s.b!==r.b);
 const links=same(r).sort((a,b)=>weights(a)-weights(b)||who(a).localeCompare(who(b),'zh'));
 const idLabel=s=>[who(s),names[s.g],phase(s),ordering(s),uiText(s.k),label(s)].filter(Boolean).join(' · ');
 const dup=groupBy(links,idLabel);
 for(const v of links){
    alternatives.add(opt(idLabel(v)+(dup.get(idLabel(v)).length>1?' · '+v.id.slice(0,6):''),v.id))
 }
 alternatives.value=r.id;alternatives.disabled=links.length<2;
 alternatives.onchange=()=>{const next=lanes.map(k=>k.r);next[slot]=byId.get(alternatives.value);launch(next[0],next[1],false,pos)};
 get('.prevDecision').onclick=()=>jump(l,-1);get('.nextDecision').onclick=()=>jump(l,1);
 get('.change').onclick=()=>{chosen=lanes.map(k=>k.r);chosen[slot]=null;chooseGroup();show('list')};
 const last=frames.at(-1);
 get('details pre').textContent=JSON.stringify({[uiText('档案编号')]:r.id,[uiText('取证')]:evidence[r.h],[uiText('类型')]:viewNames[r.v],[uiText('实验')]:r.g,[uiText('方案')]:r.a,[uiText('判定')]:label(r),[uiText('分类')]:uiText(r.k)||undefined,[uiText('取齐新食材')]:r.acquired,[uiText('本组计分')]:desc[r.g],[uiText('关卡原目标')]:raw.goal,[uiText('交付')]:last.state?.deliveries,[uiText('末拍')]:last.t,[uiText('补充数据')]:raw.extra,[uiText('说明')]:uiText(r.z)},null,2);
 get('.save').onclick=()=>{const {search,...record}=r;saveFile('kitchen-'+r.id+'.json',JSON.stringify({record,decisions:raw.d,segments:raw.s,plans:raw.p,goal:raw.goal,extra:raw.extra,frames:raw.f?frames:undefined,journal:raw.journal},null,2))};
 return l
}
async function launch(a,b,play=false,at=0){
 if(!a)return;
 const call=++epoch;
 show('watch');statusMsg(uiText('加载本地记录…'));$('#lanes').replaceChildren();lanes=[];$('#watchTitle').textContent=a.c;
 $('#compareInfo').textContent='';$('#swap').hidden=$('#single').hidden=!b;
 for(const e of $$('#watch button,#watch input,#watch select'))e.disabled=true;
 try{
    const selected=[a,b].filter(Boolean),contents=await Promise.all(selected.map(entry));
    if(call!==epoch)return;
    for(const e of $$('#watch button,#watch input,#watch select'))e.disabled=false;
    lanes=selected.map((r,i)=>mount(r,contents[i],i));chosen=[a,b||null];
    const game=selected.every(r=>r.h!=='events'),match=b&&comparable(a,b);
    const protocol=b&&a.g!==b.g?uiText(' · 跨实验，请留意停止与计分规则'):'';
    const note=!b?viewNames[a.v]+' · '+(a.v==='question'?uiText('单题选择'):evidence[a.h]):match?uiText('同题 · 同布局 · ')+(a.o===b.o?ordering(a):uiText('候选顺序不同'))+protocol:game?uiText('自由对照 · 订单或开局不同'):uiText('自由对照 · 仅对齐记录序号');
    $('#watchTitle').textContent=a.c+(b&&a.c!==b.c?'  ×  '+b.c:'');
    $('#compareInfo').textContent=note+(game?uiText('　按游戏步同步，短局停在末拍。耗时为原记录，播放速度独立。'):uiText('　仅显示留存的证据。'));
    $('#lanes').classList.toggle('one',!b);$('#lanes').replaceChildren(...lanes.map(l=>l.card));
    $('#tail').disabled=!selected.some(r=>r.x>r.t);
    replaceLink('a='+a.id+(b?'&b='+b.id:''));statusMsg('');pos=at;resize();if(play)start()
 }catch(e){if(call===epoch)fail(e)}
}
const demo=()=>pair('hard','hard-09','qwen35-valen-9b','qwen35-thinking-valen-9b');
function connect(){
 for(const [i,id] of groups.entries()){
    const n=btn(titles[i],()=>{board=id;buildBoard()},'');n.dataset.id=id;$('#boards').append(n)
 }
 for(const n of $$('#orderTabs button'))n.onclick=()=>{ord=n.dataset.order;buildBoard()};
 $('#hero').onclick=demo;
 $('#exportScores').onclick=()=>saveFile('kitchen-'+(board==='ledger'?ledgerId:board)+(['hard','test','lang'].includes(board)?'-'+ord:'')+'.csv','\uFEFF'+csvRows.map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n'),'text/csv;charset=utf-8');
 for(const [num,title,detail,open] of [
 ['01　/　hard-03',uiText('整鱼汤需要切鱼吗？'),uiText('固定 Valen-9B，切换 35B 的思考模式。'),()=>pair('hard','hard-03','qwen35-valen-9b','qwen35-thinking-valen-9b')],
 ['02　/　probe-09',uiText('谁能取到菠菜？'),uiText('固定 DeepSeek，比较 CNN 与 Valen-9B。'),()=>pair('test','probe-09','deepseek-cnn','deepseek-valen-9b')],
 ['03　/　hard-01',uiText('纠错训练后的鸡肉汉堡'),uiText('同题检查 9B v1 与 v2 的动作差异。'),()=>launch(exact('hard','hard-01','deepseek-valen-9b'),exact('v2','hard-01','deepseek-valen-9b-ood-v2'),true)]
 ]){
    const card=btn('',open,'card');card.append(el('span','num',num+'　↗'),el('b','',title),el('span','',detail));$('#picks').append(card)
 }
 const selector=$('#group');selector.add(opt(uiText('全部实验'),''));const sets=groupBy(rows,r=>r.g);
 for(const [category,items] of categories){
    const group=el('optgroup');group.label=category;
    for(const [k,name]of Object.entries(items))if(sets.has(k))group.append(opt(name+' ('+nf(sets.get(k).length)+')',k));
    selector.append(group)
 }
 const ledgerChoice=$('#ledgerGroup');
 for(const item of selector.querySelectorAll('optgroup'))ledgerChoice.append(item.cloneNode(true));
 ledgerChoice.value=ledgerId;ledgerChoice.onchange=()=>{ledgerId=ledgerChoice.value;ledger()};
 selector.onchange=()=>chooseGroup(selector.value);
 for(const k of ['','hard','test','jev','wild','language','counter','probe','v2','mix','teacher']){
    const n=btn(k?names[k]:uiText('全部'),()=>chooseGroup(k));n.dataset.key=k;$('#quick').append(n)
 }
 for(const id of listFields)$('#'+id).oninput=()=>list(0);
 $('#clear').onclick=()=>chooseGroup();
 for(const [key,n]of [['prev',-1],['next',1]])$('#'+key).onclick=()=>{list(page+n);$('.listHead').scrollIntoView({block:'start'})};
 const toList=()=>{list(page);show('list')};
 $('#toList').onclick=toList;
 for(const n of $$('#tabs button'))n.onclick=()=>{
    const id=n.dataset.go;
    if(id==='list')toList();
    else if(id==='bench')show('bench');
    else if(!chosen[0]&&!chosen[1])demo();
    else launch(chosen[0]||chosen[1],chosen[0]?chosen[1]:null,false,chosen[0]===lanes[0]?.r?pos:0)
 };
 $('#moreSame').onclick=()=>{const r=lanes[0]?.r;if(r)openSet(same(r),r.c+uiText(' · 同题实验'))};
 $('#swap').onclick=()=>launch(lanes[1].r,lanes[0].r,false,pos);$('#single').onclick=()=>launch(lanes[0].r,null,false,pos);
 $('#play').onclick=()=>clock?stop():start();$('#reset').onclick=()=>{seek(0);start()};
 $('#clock').oninput=e=>{stop();seek(+e.target.value)};
 $('#back').onclick=()=>{stop();seek(pos-1)};$('#forward').onclick=()=>{stop();seek(pos+1)};
 $('#speed').onchange=()=>{if(clock)start()};$('#tail').onchange=()=>{stop();resize()};
 document.addEventListener('keydown',e=>{
    if(section!=='watch'||!lanes.length||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input,select,textarea,summary')||e.target.matches('button')&&e.key===' ')return;
    const fire={' ':()=>$('#play').click(),ArrowLeft:()=>$('#back').click(),ArrowRight:()=>$('#forward').click(),ArrowUp:()=>jump(lanes[0],-1),ArrowDown:()=>jump(lanes[0],1)};
    if(Object.hasOwn(fire,e.key)){e.preventDefault();fire[e.key]()}
 });
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
}
async function boot(){
 rows=await decode('catalog');
 const food={spinach:'菠菜',chicken:'鸡肉',poultry:'鸡肉',fish:'鱼',seafood:'鱼 海鲜',beef:'牛肉',soup:'汤',salad:'沙拉',burger:'汉堡',fire:'火',tomato:'番茄 西红柿',onion:'洋葱',lettuce:'生菜',bread:'面包',pan:'煎锅',seared:'煎',raw:'生'};
 for(const r of rows){
   if(['hard','test'].includes(r.g)&&r.o==='native')r.acquired=acquired[r.a+'/'+r.c];
   const line=[r.id,r.a,r.g,r.k,r.c,r.q,uiText(r.q),uiText(r.k),r.b,r.o,who(r),names[r.g],phase(r),ordering(r),r.z,uiText(r.z)].join(' ').toLowerCase();
   r.search=line+' '+Object.keys(food).filter(k=>line.includes(k)).map(k=>food[k]).join(' ')
 }
 byId=new Map(rows.map(r=>[r.id,r]));
 $('#total').textContent=nf(rows.length);
 const pickLang=$('.language-switch');
 if(pickLang)pickLang.addEventListener('click',()=>{
    const url=new URL(pickLang.href);
    url.searchParams.set('board',board);url.searchParams.set('menu',ord);
    if(section==='list'){
      for(const id of ['group',...listFields])if($('#'+id).value)url.searchParams.set(id,$('#'+id).value)
    }
    pickLang.href=url.href;
 });
 $('#tally').textContent=uiText('主表 ')+nf(rows.filter(r=>['hard','test'].includes(r.g)).length)+uiText(' 局　·　档案 ')+nf(rows.length)+uiText(' 条，含复用与诊断分支');
 await Promise.all([leftScenes[0].loadManifest(),SandboxScene.loadManifest()]);
 connect();buildBoard();refreshFilters();statusMsg('');
 const query=new URL(location.href).searchParams;
 if(groups.includes(query.get('board'))){board=query.get('board');ord=query.get('menu')==='shuffled'?'shuffled':'native';buildBoard()}
 const hash=location.hash.slice(1),params=new URLSearchParams(hash);
 if(byId.has(params.get('a')))await launch(byId.get(params.get('a')),byId.get(params.get('b')));
 else if(hash==='list'){
   if(query.has('group')&&names[query.get('group')])chooseGroup(query.get('group'));
   for(const id of listFields)if(query.has(id))$('#'+id).value=query.get(id);
   list(0);show('list')
 }else show('bench')
}
boot().catch(fail);
