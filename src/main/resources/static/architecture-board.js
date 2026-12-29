// Live board on the architecture page: plays one Syntheos run at a time through Agnes, our own code, evidence and results.
// The markup is a finished still and stays readable without this file.
(()=>{
const stage=document.getElementById('lbStage');if(!stage)return;
const $=id=>document.getElementById(id),calm=matchMedia('(prefers-reduced-motion: reduce)');
const wires=stage.querySelector('.lb-wires'),fly=stage.querySelector('.lb-fly'),side=stage.querySelector('.lb-side'),engine=stage.querySelector('.lb-engine');
const core=$('lbCore'),code=$('lbCode'),evidence=$('lbEvidence'),results=$('lbResults'),grid=$('lbGrid'),pauseButton=$('lbPause');
const cards=[...stage.querySelectorAll('.lb-card')],starters=[...stage.querySelectorAll('button.lb-row')];
const FLASH='agnes-3.0-flash',PRO='agnes-3.0-pro',MOVE=420,READ=1500,EASE='cubic-bezier(.65,0,.35,1)',OUT='cubic-bezier(.22,1,.36,1)';

/* Recorded design run: deploy/demo-seed/runs/design-runs/e2de6e61*.json, field "evaluated". Name, passed, and which check refused it. */
const MUTATIONS=[['C64A',0,2],['C76A',0,2],['C94A',0,2],['C115A',0,2],['C127A',0,2],['T43W',0,1],['T43P',0,1],['L83R',0,3],['L83W',1],['W123R',1],['A10A',1],['M12G',1],['I55W',0,1],['S60D',0,1],['L129Y',1]];
/* Recorded research run: session 44edcf60 in deploy/demo-seed/core/workspace.json.sqlite. Which of its 50 screened papers were kept. */
const KEPT=new Set([5,10,15,20,46]);

const agnes=(job,model,say,then)=>({at:'core',job,model,say,then});
const ours=(check,say,then)=>({at:'code',check,say,then});
const you=say=>({at:'side',say});
const round=(n,say)=>ours(undefined,say,()=>gate(n));   // gate() lights the check that refused
/* Steps follow run_design (pipeline.py), ResearchRun, DossierReviewer, NotesService with VerdictJudge, and VisualService. */
const RUNS={
  design:{row:'design',tag:'Recorded 13 Dec 2026',kind:'mutations',code:['Load 1LYZ','Active site','Disulfide bonds','Packing and burial','Score and rank'],
    count:'5 of 15 mutations passed',done:'5 of 15 passed',sum:'Agnes proposed 15 mutations to lysozyme over three rounds. Five passed the physics gate.',
    steps:[
      ours(0,'The lab structure of hen lysozyme is loaded. Residues 35 and 52 are protected.'),
      agnes('Proposes five mutations',FLASH,'Agnes proposes five single changes.'),
      round(0,'Round 1: all five would break a disulfide bond. The reasons go back to Agnes.'),
      agnes('Tries again with the reasons',FLASH,'Agnes reads why each one failed and proposes five more.'),
      round(1,'Round 2: two pass. T43W is 3.23 Å from the active site, and the limit is 6 Å.'),
      agnes('Tries a third time',FLASH,'Fewer than four have passed, so Agnes gets a last round.'),
      round(2,'Round 3: three more pass. That makes five of 15.'),
      ours(4,'Our code scores and ranks the five that passed.'),
      agnes('Judges the candidates',FLASH,'Agnes weighs the five candidates against each other.'),
      agnes('Triages likely stress','agnes-sys1-1.0','A decision model picks which candidates deserve a closer look. Two of five go on.'),
      agnes('Explains their behaviour',PRO,'Agnes describes how those two may behave.')]},
  research:{row:'research',tag:'Recorded 28 Dec 2026, models as set up today',kind:'papers',code:['Search open indexes','Rank the top 50','Check exact quotes','Check citations'],
    count:'5 of 50 papers kept',done:'Report ready',sum:'1,246 papers found on stabilising lysozyme, 50 screened, five kept for the cited report.',
    steps:[
      agnes('Plans the searches',FLASH,'Agnes turns one lysozyme question into three more searches.'),
      ours(0,'OpenAlex, Semantic Scholar, PubMed, Europe PMC and Crossref are searched. 1,246 papers come back.'),
      ours(1,'Our code ranks them and passes the top 50 on.',()=>seen()),
      agnes('Screens 50 papers',FLASH,'Agnes tests each paper against five criteria. Five are kept.',()=>keep()),
      agnes('Extracts the findings',FLASH,'Agnes fills a table from the five papers.'),
      ours(2,'Each supporting quote must appear in its paper. 25 data points are recorded.'),
      agnes('Writes the report',PRO,'Agnes writes the answer from those papers only.'),
      ours(3,'Statements that cite an unknown source are dropped.')]},
  reviewer:{row:'reviewer',tag:'How it works',kind:'chips',code:['Plan 6 searches','Search papers','Match the protein','Check exact quotes','Rank by severity'],
    chips:[['Quote found','The objection is kept'],['Quote not found','The objection is dropped']],
    count:'Every objection needs a quote',done:'Objections, ranked',sum:'Reviewer 2 looks for published evidence against your hypothesis and quotes it word for word.',
    steps:[
      agnes('Splits the hypothesis',PRO,'Agnes breaks your hypothesis into two to five testable claims.'),
      ours(0,'Our code plans six searches meant to prove you wrong.'),
      ours(1,'New papers are searched and saved ones are added.'),
      ours(2,'Papers that never name your protein are set aside.'),
      agnes('Screens the sources',PRO,'Agnes keeps the papers that speak to your claims, up to three in a normal run.'),
      agnes('Raises objections',PRO,'Agnes argues against you, with a quote of 10 to 60 words each time.'),
      ours(3,'A quote that is not in the paper removes its objection.',()=>chips()),
      ours(4,'What is left is ranked, strongest first.')]},
  notes:{row:'notes',tag:'How it works',kind:'chips',code:['Search open indexes','Check exact quotes','Count the papers','Apply fixed rules'],
    chips:[['Supports','A finding agrees'],['Contradicts','A finding disagrees'],['Silent','It does not test the claim']],
    count:'One stance per paper',done:'Verdict by fixed rules',sum:'A photographed page becomes a hypothesis, and fixed rules turn the papers into a verdict.',
    steps:[
      agnes('Reads the handwriting',PRO,'Agnes turns a photo of your notes into text.'),
      you('You correct the text and pick the hypothesis to test.'),
      agnes('Plans the searches',PRO,'Agnes plans searches for that hypothesis.'),
      ours(0,'The same open indexes are searched.'),
      agnes('Screens and extracts',PRO,'Agnes keeps the relevant papers and pulls out their findings.'),
      agnes('Judges each paper',PRO,'Agnes marks each paper: supports, contradicts or silent.',()=>chips()),
      ours(1,'A stance only counts if its quote is in the paper.'),
      ours(2,'Our code counts the papers on each side.'),
      ours(3,'Supported or contradicted needs at least two papers. The model does not choose the verdict.')]},
  visuals:{row:'research',tag:'Image from the saved demo',kind:'image',code:['Check it is cited','Save beside the report'],
    count:'One cited finding, three panels',done:'Storyboard saved',sum:'A cited lysozyme finding became this three-panel storyboard.',
    steps:[
      ours(0,'You open the lysozyme report and pick a finding. It must have a citation.'),
      agnes('Draws three panels','agnes-image-2.5-flash','Agnes draws the finding as context, observation and implication.',()=>picture()),
      ours(1,'The storyboard is saved beside its sources.')]}
};
const ORDER=['design','research','reviewer','notes','visuals'];

/* ---------- elements ---------- */
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e};
const say=text=>$('lbSay').textContent=text;
const cardOf=key=>cards.find(c=>c.dataset.run===key),rowOf=key=>starters.find(r=>r.dataset.run===RUNS[key].row);
const GLYPHS=['M2 11q2.5-9 5 0t5 0','M2 5h10M2 10h10','M3 11l4-8 4 6'];
function glyph(i){
  const s=document.createElementNS(NS,'svg'),p=document.createElementNS(NS,'path');
  s.setAttribute('viewBox','0 0 14 14');p.setAttribute('d',GLYPHS[i%3]);s.append(p);return s;
}
const NS='http://www.w3.org/2000/svg';
const tiles=()=>[...grid.querySelectorAll('.lb-tile')];
function setGrid(run){
  grid.dataset.kind=run.kind;grid.replaceChildren();
  if(run.kind==='papers')for(let i=0;i<50;i++)grid.append(el('i','lb-tile'));
  if(run.kind==='mutations')MUTATIONS.forEach((_,i)=>{if(i%5===0)grid.append(el('b','lb-round','Round '+(i/5+1)));grid.append(el('i','lb-tile'))});
  if(run.kind==='chips')run.chips.forEach(([a,b])=>{const c=el('div','lb-chip wait');c.append(el('b','',a),el('span','',b));grid.append(c)});
  if(run.kind==='image')for(let i=0;i<3;i++)grid.append(el('i','lb-tile'));
}
function setCode(run){$('lbChecks').replaceChildren(...run.code.map(t=>el('li','',t)))}
const count=text=>$('lbCount').textContent=text;
function addRow(what,where,from,bad){
  const list=$('lbRows'),li=el('li',bad?'new bad':'new');
  if(list.firstElementChild?.firstElementChild.textContent===what)list.firstElementChild.remove();
  list.querySelectorAll('.new').forEach(x=>x.classList.remove('new','bad'));
  li.append(el('b','',what),el('span','',where),el('small','',from));list.prepend(li);
  while(list.children.length>4)list.lastChild.remove();
  if(!calm.matches)go(list,{transform:['translateY(-34px)','none']},{duration:420,easing:OUT});
}

/* ---------- wires ---------- */
const box=e=>{const s=stage.getBoundingClientRect(),r=e.getBoundingClientRect(),ox=s.left+stage.clientLeft,oy=s.top+stage.clientTop;return {l:r.left-ox,r:r.right-ox,t:r.top-oy,b:r.bottom-oy,x:(r.left+r.right)/2-ox,y:(r.top+r.bottom)/2-oy}};
const wide=()=>box(cards[0]).l>box(evidence).r;
/** On a phone the cards form a column, so its wires meet the first and last card instead of crossing the rest. */
const column=()=>!wide()&&box(cards[1]).t>=box(cards[0]).b;
/** An elbow between two boxes: sideways when b is to the right of a, otherwise downwards. */
function link(a,b,y=a.y){
  if(b.l>=a.r){const m=(a.r+b.l)/2;return [[a.r,y],[m,y],[m,b.y],[b.l,b.y]]}
  const m=(a.b+b.t)/2;return [[a.x,a.b],[a.x,m],[b.x,m],[b.x,b.t]];
}
const PATHS={
  in:key=>{const a=box(side),r=box(rowOf(key)),c=box(core);return c.l>a.r?link({...a,y:r.y},c):link({...a,x:r.x},c)},
  work:()=>link(box(core),box(code)),
  save:()=>link(box(code),box(evidence)),
  back:()=>{const a=box(code),c=box(core),y=Math.max(a.b,c.b)+10;return a.l>=c.r?[[a.x,a.b],[a.x,y],[c.x,y],[c.x,c.b]]:PATHS.work().reverse()},
  use:key=>link(box(evidence),box(column()?cards[0]:cardOf(key))),
  end:key=>{
    const c=box(column()?cards.at(-1):cardOf(key)),r=box(results),e=box(engine);
    return wide()?[[c.r,c.y],[e.r-13,c.y],[e.r-13,e.b-13],[r.x,e.b-13],[r.x,r.b]]:link(c,r);
  }
};
const lines=[];
function wire(name,key){
  const p=document.createElementNS(NS,'path');p.setAttribute('pathLength',1);if(name==='back')p.classList.add('lb-back');
  wires.append(p);lines.push({name,key,p});
}
for(const key of new Set(ORDER.map(k=>RUNS[k].row)))wire('in',key);
['work','save','back'].forEach(n=>wire(n));ORDER.forEach(k=>{wire('use',k);wire('end',k)});
lines.find(l=>l.name==='back').p.removeAttribute('pathLength');
const draw=()=>lines.forEach(({name,key,p})=>p.setAttribute('d','M'+PATHS[name](key).join('L')));
const lineOf=(name,key)=>lines.find(l=>l.name===name&&(l.key===undefined||l.key===(name==='in'?RUNS[key].row:key))).p;

/* ---------- motion: everything runs through go(), so one switch pauses or cancels it all ---------- */
const live=new Set();let held=false,visible=false,protein=null;
const stopped=()=>held||!visible;
function go(target,frames,options){
  const a=target.animate(frames,options);live.add(a);if(stopped())a.pause();
  const end=a.finished.finally(()=>live.delete(a));end.catch(()=>{});return end;
}
const wait=ms=>go(fly,{opacity:[1,1]},ms);
const cancel=()=>[...live].forEach(a=>a.cancel());
function sync(){
  live.forEach(a=>stopped()?a.pause():a.play());
  if(protein)stopped()?protein.pause():protein.resume();
  pauseButton.textContent=held?'Play':'Pause';
}
async function travel(name,key,cls='',reverse){
  const pts=PATHS[name](key),at=[0],line=lineOf(name,key);if(reverse)pts.reverse();
  for(let i=1;i<pts.length;i++)at.push(at[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
  const dot=el('i',cls);fly.append(dot);line.classList.add('on');
  try{await go(dot,pts.map((p,i)=>({transform:`translate(${p[0]}px,${p[1]}px)`,offset:at.at(-1)?at[i]/at.at(-1):i/(pts.length-1)})),{duration:MOVE+at.at(-1)*.45,easing:EASE,fill:'forwards'})}
  finally{dot.remove();line.classList.remove('on')}
}

/* ---------- what lands in evidence ---------- */
const pop=(t,delay=0)=>calm.matches||go(t,{opacity:[0,1],transform:['scale(.6)','none']},{duration:360,delay,easing:OUT,fill:'backwards'});
function fillMutation(i){const [name,ok]=MUTATIONS[i],t=tiles()[i];t.textContent=name;t.classList.add(ok?'kept':'out');pop(t)}
let refused=false;
async function gate(n){
  const checks=$('lbChecks').children;
  for(let i=n*5;i<n*5+5;i++){
    const [,ok,which]=MUTATIONS[i];
    if(!ok)checks[which].classList.add('no');
    lineOf('save').classList.add('on');fillMutation(i);
    count(MUTATIONS.slice(0,i+1).filter(m=>m[1]).length+' of '+(i+1)+' passed');
    await wait(190);
  }
  lineOf('save').classList.remove('on');refused=n<2;
  if(!n)addRow('5 of 5 rejected in round 1','Protein design',RUNS.design.tag,true);
}
function seen(){tiles().forEach((t,i)=>{t.classList.add('seen');pop(t,(i%5+Math.floor(i/5))*35)});count('50 papers to screen')}
function keep(){tiles().forEach((t,i)=>{t.classList.remove('seen');if(KEPT.has(i)){t.classList.add('kept');t.append(glyph(i));pop(t)}});count(RUNS.research.count)}
function chips(){[...grid.children].forEach((c,i)=>{c.classList.remove('wait');pop(c,i*120)});count(playing.count)}
function picture(){
  const f=el('figure'),img=el('img');img.src='/lysozyme-storyboard.webp';img.width=960;img.height=411;img.alt='Three drawn panels of a lysozyme molecule, the last one glowing';
  f.append(img,el('figcaption','','Drawn by Agnes from the lysozyme report. A concept image, not data.'));grid.dataset.kind='picture';grid.replaceChildren(f);pop(f);count(playing.count);
}

/* ---------- a run ---------- */
let playing=RUNS.design,next=null;
function begin(key){
  playing=RUNS[key];refused=false;fly.replaceChildren();
  lines.forEach(l=>l.p.classList.remove('on'));
  cards.forEach(c=>{const on=c.dataset.run===key;c.classList.toggle('on',on);c.setAttribute('aria-pressed',on);if(on)c.classList.remove('done');c.style.setProperty('--p',0)});
  starters.forEach(r=>r.classList.toggle('on',r===rowOf(key)));
  setCode(playing);setGrid(playing);count('Waiting for evidence');
  $('lbTag').textContent=playing.tag;$('lbJob').textContent='Ready';$('lbModel').textContent='';
}
function finish(key){
  const c=cardOf(key);c.classList.add('done');c.querySelector('.lb-state').textContent=playing.done;c.style.setProperty('--p',1);
}
async function run(key){
  begin(key);const {steps}=playing,card=cardOf(key);let at='side';
  for(const [i,step] of steps.entries()){
    if(step.at!==at){
      if(at==='side'){await travel('in',key);if(step.at==='code')await travel('work')}
      else if(step.at==='side')await travel('in',key,'',true);
      else if(at==='core')await travel('work');
      else if(refused)await travel('back',key,'no');
      else await travel('work',key,'',true);
      at=step.at;
    }
    refused=false;say(step.say);card.style.setProperty('--p',(i+1)/(steps.length+1));
    [...$('lbChecks').children].forEach((li,n)=>li.className=step.check===n?'on':'');
    $('lbJob').textContent=step.job||(step.at==='side'?'Waiting for you':'Waiting for our code');$('lbModel').textContent=step.model||'';
    if(step.at==='core')go($('lbProtein'),[{transform:'none',opacity:0,offset:0},{opacity:1,offset:.15},{opacity:1,offset:.85},{transform:`translateY(${$('lbProtein').clientHeight}px)`,opacity:0,offset:1}],{duration:READ-200,easing:'ease-in-out',pseudoElement:'::after'});
    if(step.then)await step.then();
    await wait(READ);
  }
  $('lbJob').textContent='Ready';$('lbModel').textContent='';[...$('lbChecks').children].forEach(li=>li.className='');
  if(at==='core')await travel('work');
  await travel('save');await travel('use',key);finish(key);say(playing.sum);
  await travel('end',key,'end');addRow(playing.count,card.querySelector('b').textContent,playing.tag.split(',')[0]);
  await wait(2400);
}
/** The finished picture of a run, with nothing moving. */
function settle(key){
  begin(key);[...$('lbChecks').children].forEach(li=>li.className='on');
  if(playing.kind==='mutations')MUTATIONS.forEach((_,i)=>fillMutation(i));
  if(playing.kind==='papers')keep();
  if(playing.kind==='chips')chips();
  if(playing.kind==='image')picture();
  const last=playing.steps.findLast(s=>s.model);$('lbJob').textContent=last.job;$('lbModel').textContent=last.model;
  count(playing.count);finish(key);say(playing.sum);[lineOf('in',key),lineOf('use',key)].forEach(p=>p.classList.add('on'));
}
async function loop(){
  let i=0;
  while(!calm.matches){
    if(next){i=ORDER.indexOf(next);next=null}
    try{await run(ORDER[i]);i=(i+1)%ORDER.length}
    catch(e){if(e.name!=='AbortError')throw e}   // a pick or a settings change cancelled this run
  }
  settle(ORDER[i]);
}
function pick(key){
  if(calm.matches)return settle(key);
  next=key;held=false;cancel();sync();
}
[...cards,...starters].forEach(b=>{
  b.addEventListener('click',()=>pick(b.dataset.run));
  const focus=on=>{
    const row=b.dataset.run,keys=b.matches('.lb-card')?[row]:ORDER.filter(k=>RUNS[k].row===row);
    stage.classList.toggle('focus',on);stage.querySelectorAll('.hot').forEach(x=>x.classList.remove('hot'));
    if(!on)return;
    keys.forEach(k=>[cardOf(k),rowOf(k),lineOf('in',k),lineOf('use',k),lineOf('end',k)].forEach(x=>x.classList.add('hot')));
    ['work','save','back'].forEach(n=>lineOf(n).classList.add('hot'));
  };
  b.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')focus(true)});b.addEventListener('pointerleave',()=>focus(false));
  b.addEventListener('focus',()=>{if(b.matches(':focus-visible'))focus(true)});b.addEventListener('blur',()=>focus(false));
});
pauseButton.addEventListener('click',()=>{held=!held;sync()});
calm.addEventListener('change',()=>{pauseButton.hidden=calm.matches;if(calm.matches)cancel();else loop()});
document.addEventListener('visibilitychange',()=>setTimeout(sync));   // after the protein's own listener, which would restart it

draw();new ResizeObserver(draw).observe(stage);
document.fonts?.ready.then(draw);
new IntersectionObserver(([e])=>{
  visible=e.isIntersecting;setTimeout(sync);
  if(visible&&!protein&&window.Ribbon){
    protein={pause(){},resume(){}};   // holds the place while the structure loads
    Ribbon.mount($('lbProtein'),{src:'/data/pdb/1LYZ.pdb',spin:.5,fit:1.38,parallax:false,colourA:'#0e4c47',colourB:'#45721f',rim:'#2f8a7c',label:'Hen lysozyme, PDB 1LYZ'}).then(r=>{protein=r;sync()},()=>{});
  }
},{threshold:.1}).observe(stage);
pauseButton.hidden=calm.matches;
if(calm.matches)settle('design');
else{
  lines.forEach(({name,p},i)=>name==='back'||go(p,{strokeDasharray:['1 1','1 1'],strokeDashoffset:[1,0]},{duration:700,delay:i*40,easing:'ease-in-out',fill:'backwards'}));
  [side,...engine.children].forEach((p,i)=>go(p,{opacity:[0,1],transform:['translateY(12px)','none']},{duration:520,delay:i*70,easing:OUT,fill:'backwards'}).then(draw,draw));   // measure again once nothing is offset
  loop();
}
})();
