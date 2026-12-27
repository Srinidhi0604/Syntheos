/* Mutation check on the Protein structures page, for human proteins that have an AlphaFold model.
   Scores and verdicts come from MutationController (/api/mutations/...). The verdict is worked out on the server by fixed rules; this file only shows it.
   It talks to proteins.js through two events, protein:shown and protein:hidden, so that file does not need to know about this panel. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const {el}=Shell;
const AMINO='ACDEFGHIKLMNPQRSTVWY';   // the order the server sends scores in
const ORDER='AVLIMCFWYGPSTNQHKRDE';   // the rows of the map, grouped by kind of amino acid
const BENIGN_BELOW=.34,PATHOGENIC_ABOVE=.564; // keep identical to MutationService
const CLASS_TEXT={LBen:'likely benign',Amb:'uncertain',LPath:'likely pathogenic'};
const classOf=s=>s<BENIGN_BELOW?'LBen':s>PATHOGENIC_ABOVE?'LPath':'Amb';
// Colour ramp of the map and the 3D view: blue (tolerated), pale (uncertain), red (damaging). Always read together with the words.
const STOPS=[[0,[47,95,168]],[.34,[185,201,228]],[.45,[233,228,216]],[.564,[240,185,160]],[1,[200,64,46]]];
function ramp(score){
  for(let i=1;i<STOPS.length;i++)if(score<=STOPS[i][0]){
    const [a,c1]=STOPS[i-1],[b,c2]=STOPS[i],t=(score-a)/(b-a||1);
    return `rgb(${c1.map((v,k)=>Math.round(v+(c2[k]-v)*t)).join(',')})`;
  }
  return `rgb(${STOPS[STOPS.length-1][1].join(',')})`;
}
// Canvas colours come from the theme tokens, so the map reads on light and dark grounds alike.
const cssVar=(name,fallback)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;
const RAMP_CSS='linear-gradient(90deg,'+STOPS.map(([p,c])=>`rgb(${c.join(',')}) ${p*100}%`).join(',')+')';
const LABEL=34,TOP=30,ROW=11;           // map geometry, in CSS pixels (the top strip holds the position numbers and the paper pins)
const initial=(()=>{const p=new URLSearchParams(location.search);return{mode:p.get('mode'),variant:(p.get('variant')||'').trim()}})();

const s={ctx:null,land:null,mode:'structure',pos:0,aa:'',token:0,cw:3,hover:null,used:false,ev:null,byVariant:new Map(),byPos:new Map(),checked:null};

const eligible=c=>c&&c.kind==='uniprot'&&c.source==='af'&&!!c.accession;
const api=Shell.result;

/* ---------- events from the page ---------- */
document.addEventListener('protein:shown',e=>{
  reset();s.ctx=e.detail;
  $('modeSwitch').hidden=!eligible(s.ctx);
  if(eligible(s.ctx)&&!s.used&&initial.mode==='mutations'){s.used=true;enter()}
});
document.addEventListener('protein:hidden',reset);
function reset(){
  if(s.mode==='mutations')leave(false);
  s.token++;s.ctx=null;s.land=null;s.pos=0;s.aa='';s.ev=null;s.byVariant=new Map();s.byPos=new Map();s.checked=null;
  $('mutStructureNote').textContent='';
  $('modeSwitch').hidden=true;$('mutations').hidden=true;
  setPressed('structure');
}
function setPressed(mode){s.mode=mode;$('modeStructure').setAttribute('aria-pressed',String(mode==='structure'));$('modeMutations').setAttribute('aria-pressed',String(mode==='mutations'))}

/* ---------- switching view ---------- */
$('modeStructure').onclick=()=>s.mode==='mutations'&&leave(true);
$('modeMutations').onclick=()=>s.mode!=='mutations'&&enter();

async function enter(){
  if(!eligible(s.ctx))return;
  const mine=++s.token;
  setPressed('mutations');
  document.querySelector('.protein-info').hidden=true;$('colourCtl').hidden=true;$('mutations').hidden=false;
  if(!s.land){
    busy('Loading AlphaMissense scores…');
    const r=await api('/api/mutations/'+encodeURIComponent(s.ctx.accession));
    if(mine!==s.token)return;
    if(!r.ok){unavailable(r.status===404,r.data?.message||'The scores did not load.');return}
    s.land=r.data;
  }
  ready();
  showLandscapeStructure();
  loadEvidence();
  await paint3d(mine);
  const want=initial.variant&&!s.pos?initial.variant:'';
  if(want){$('mutIn').value=want;check(want)}
}
function leave(restore){
  setPressed('structure');s.token++;
  $('mutations').hidden=true;document.querySelector('.protein-info').hidden=false;
  if(!restore)return;
  s.ctx.viewer.unpaint();$('colourCtl').hidden=false;
  $('colourSelect').dispatchEvent(new Event('change')); // proteins.js puts its own colour and legend back
  s.ctx.viewer.highlight(null);
}
async function paint3d(mine){
  const v={};s.land.mean.forEach((m,i)=>{if(m>=0)v[String(i+1)]=m*100});
  await s.ctx.viewer.paint(v);
  if(mine!==s.token)return;
  const box=$('legend');box.replaceChildren(el('b',null,'Predicted risk of change (AlphaMissense)'));
  const bar=el('div','bar');bar.style.background=RAMP_CSS;box.append(bar,el('div','item','Blue: changes here are likely tolerated. Red: likely damaging.'),el('div','item','Average over the 19 possible changes at each position.'));
  box.hidden=false;
}

/* ---------- states of the panel ---------- */
function busy(text){
  $('mutForm').hidden=true;$('mutHint').textContent=text;$('mutResult').replaceChildren();document.querySelector('.mut-map').hidden=true;
}
function unavailable(none,message){
  busy('');$('mutHint').textContent=message;
  if(!none){const b=el('button','btn','Try again');b.type='button';b.onclick=enter;$('mutResult').replaceChildren(b)}
}
function ready(){
  $('mutForm').hidden=false;document.querySelector('.mut-map').hidden=false;
  $('mutHint').textContent='Type a change, or click a square in the map.';$('mutHint').classList.remove('error');
  drawMap();
}
function structureLine(structure){
  if(!structure)return '';
  const id=structure.accession||structure.model||'';
  return `${structure.sourceLabel||'AlphaFold DB - predicted'} · ${id}${structure.modelVersion?' · model v'+structure.modelVersion:''} · ${structure.kind||'predicted'} reference`;
}
function showLandscapeStructure(){
  const st=s.land?.structure,box=$('mutStructureNote');
  if(!st){box.textContent='';return}
  const warning=st.warnings?.[0]||'';
  box.textContent=structureLine(st)+(warning?' — '+warning:'');
}
function provenanceBlock(box,c){
  const st=c.structure;if(!st)return;
  const wrap=el('div','mut-provenance');
  wrap.append(el('p','mut-caveat',structureLine(st)+'. Each structure-dependent reason uses this wild-type reference model only.'));
  if(st.warnings?.length){
    const d=el('details','');d.append(el('summary',null,'Source-aware warnings ('+st.warnings.length+')'));
    const ul=el('ul');for(const t of st.warnings)ul.append(el('li',null,t));d.append(ul);wrap.append(d);
  }
  const checks=[];
  if(c.checksRun?.length)checks.push('Checks run: '+c.checksRun.join('; '));
  if(c.checksNotRun?.length)checks.push('Checks not run: '+c.checksNotRun.join('; '));
  if(checks.length){
    const d=el('details','');d.append(el('summary',null,'Checks run and not run'));
    for(const t of checks)d.append(el('p','hint',t));wrap.append(d);
  }
  box.append(wrap);
}

/* ---------- the map ---------- */
const canvas=$('mutCanvas'),ctx2=canvas.getContext('2d');
function geometry(){
  const n=s.land.length,w=$('mutScroll').clientWidth||600;
  s.cw=Math.max(3,Math.floor((w-LABEL-2)/n));
  return{w:LABEL+n*s.cw+2,h:TOP+(ORDER.length+1)*ROW+2};
}
function drawMap(){
  if(!s.land)return;
  const {w,h}=geometry(),dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);canvas.style.width=w+'px';canvas.style.height=h+'px';
  const c=ctx2;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  const ink=cssVar('--ink','#fff'),muted=cssVar('--muted','#aaa'),empty=cssVar('--line','rgba(255,255,255,.07)');
  c.font='10px ui-monospace,Menlo,monospace';c.textBaseline='middle';c.fillStyle=muted;
  for(let p=1;p<=s.land.length;p++)if(p===1||p%50===0){c.textAlign='left';c.fillText(String(p),LABEL+(p-1)*s.cw,8)}
  const rows=['mean',...ORDER];
  rows.forEach((aa,r)=>{
    const y=TOP+r*ROW;c.textAlign='right';c.fillStyle=muted;c.fillText(aa==='mean'?'avg':aa,LABEL-6,y+ROW/2);
    for(let i=0;i<s.land.length;i++){
      const score=aa==='mean'?s.land.mean[i]:s.land.scores[i][AMINO.indexOf(aa)];
      if(score<0){c.fillStyle=empty}else c.fillStyle=ramp(score);
      c.fillRect(LABEL+i*s.cw,y,s.cw-(s.cw>3?1:0),ROW-1);
    }
  });
  drawPins(c);
  if(s.pos){ // the chosen position, and the chosen change
    c.strokeStyle=ink;c.lineWidth=1.5;c.strokeRect(LABEL+(s.pos-1)*s.cw-.5,TOP-1,s.cw+(s.cw>3?0:1),(ORDER.length+1)*ROW+1);
    if(s.aa){const r=ORDER.indexOf(s.aa)+1;c.lineWidth=2;c.strokeRect(LABEL+(s.pos-1)*s.cw-1,TOP+r*ROW-1,s.cw+1,ROW+1)}
  }
}
// A pin sits above its position: filled circle agrees, diamond conflicts, hollow circle has no clear call. Shape carries the meaning, colour only helps.
function drawPins(c){
  const risk=cssVar('--risk','#ff9582'),ok=cssVar('--ok','#79d9a8'),muted=cssVar('--muted','#a19eac'),edge=cssVar('--ink','#000');
  for(const [pos,info] of s.byPos){
    const x=LABEL+(pos-1)*s.cw+s.cw/2,y=TOP-9,r=3.4;
    c.beginPath();
    if(info.status==='conflict'){c.moveTo(x,y-r-1);c.lineTo(x+r+1,y);c.lineTo(x,y+r+1);c.lineTo(x-r-1,y);c.closePath();c.fillStyle=risk}
    else{c.arc(x,y,r,0,Math.PI*2);c.fillStyle=info.status==='agree'?ok:'transparent'}
    c.fill();c.strokeStyle=info.status==='unclear'?muted:edge;c.lineWidth=info.status==='unclear'?1.3:1;c.stroke();
  }
}
window.addEventListener('themechange',drawMap);
const cellAt=ev=>{
  const r=canvas.getBoundingClientRect(),x=ev.clientX-r.left-LABEL,y=ev.clientY-r.top-TOP;
  if(x<0)return null;
  if(y<0){const p=Math.floor(x/s.cw)+1;return p>=1&&p<=s.land.length&&s.byPos.has(p)?{pos:p,aa:'',pin:true}:null}
  const pos=Math.floor(x/s.cw)+1,row=Math.floor(y/ROW);
  if(pos<1||pos>s.land.length||row>ORDER.length)return null;
  return{pos,aa:row===0?'':ORDER[row-1]};
};
function describe(pos,aa,pin){
  const wild=s.land.sequence[pos-1];
  if(pin){const i=s.byPos.get(pos);return `Position ${pos} · papers mention ${[...i.variants].join(', ')} · ${i.counts.agree} agree, ${i.counts.conflict} conflict, ${i.counts.unclear} no clear call. Click to open.`}
  if(!aa){const m=s.land.mean[pos-1];return `Position ${pos} · ${wild} · average ${m<0?'unknown':m.toFixed(2)} · ${s.land.pathogenic[pos-1]} of 19 changes likely pathogenic`+conf(pos)}
  const score=s.land.scores[pos-1][AMINO.indexOf(aa)];
  return score<0?`${wild}${pos} is the amino acid already there`:`${wild}${pos}${aa} · AlphaMissense ${score.toFixed(2)} · ${CLASS_TEXT[classOf(score)]}`+conf(pos);
}
const conf=pos=>{const p=s.land.plddt[pos-1];return p>=0?` · structure confidence ${p.toFixed(0)}`:''};
canvas.addEventListener('mousemove',e=>{const h=cellAt(e);$('mutReadout').textContent=h?describe(h.pos,h.aa,h.pin):'Hover a square to read it.'});
canvas.addEventListener('mouseleave',()=>{$('mutReadout').textContent=s.pos?describe(s.pos,s.aa):'Hover a square to read it.'});
canvas.addEventListener('click',e=>{const h=cellAt(e);if(!h)return;if(h.pin){const v=[...s.byPos.get(h.pos).variants][0];choose(h.pos,v.slice(-1));return}choose(h.pos,h.aa)});
canvas.addEventListener('keydown',e=>{
  const move={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1],PageUp:[-10,0],PageDown:[10,0]}[e.key];
  if(move){
    e.preventDefault();const pos=Math.min(s.land.length,Math.max(1,(s.pos||1)+move[0]));
    let row=s.aa?ORDER.indexOf(s.aa)+1:0;row=Math.min(ORDER.length,Math.max(0,row+move[1]));
    choose(pos,row?ORDER[row-1]:'',{check:false});
  }else if(e.key==='Enter'&&s.pos&&s.aa)choose(s.pos,s.aa);
});
function choose(pos,aa,{check:run=true}={}){
  s.pos=pos;s.aa=aa;drawMap();$('mutReadout').textContent=describe(pos,aa);
  scrollTo(pos);focus3d(pos);
  const wild=s.land.sequence[pos-1];
  if(aa&&wild&&s.ctx){
    document.dispatchEvent(new CustomEvent('protein:mutation',{detail:{accession:s.ctx.accession,variant:wild+pos+aa,position:pos,wild,mutant:aa}}));
  }
  if(aa&&run&&s.land.scores[pos-1][AMINO.indexOf(aa)]>=0){const code=wild+pos+aa;$('mutIn').value=code;check(code)}
}
function scrollTo(pos){const box=$('mutScroll'),x=LABEL+(pos-1)*s.cw;if(x<box.scrollLeft+LABEL||x>box.scrollLeft+box.clientWidth-20)box.scrollLeft=Math.max(0,x-box.clientWidth/2)}
function focus3d(pos){const r=s.ctx.residues[0];if(r)s.ctx.viewer.highlight(String(pos),r.chain)}

/* ---------- the check ---------- */
$('mutForm').addEventListener('submit',e=>{e.preventDefault();check($('mutIn').value)});
async function check(text){
  if(!s.land)return;
  const mine=s.token;$('mutHint').classList.remove('error');$('mutHint').textContent='Checking…';
  const r=await api(`/api/mutations/${encodeURIComponent(s.ctx.accession)}/check?variant=${encodeURIComponent(text)}`);
  if(mine!==s.token)return;
  if(!r.ok){
    $('mutHint').textContent=r.data?.message||'The check did not finish.';$('mutHint').classList.add('error');$('mutResult').replaceChildren();return;
  }
  $('mutHint').textContent='';
  const c=r.data;s.checked=c.variant;s.pos=c.position;s.aa=c.variant.slice(-1);drawMap();focus3d(c.position);scrollTo(c.position);
  $('mutReadout').textContent=describe(s.pos,s.aa);
  show(c);
  if(s.ctx){
    document.dispatchEvent(new CustomEvent('protein:mutation',{detail:{accession:s.ctx.accession,variant:c.variant,position:c.position,wild:c.wild,mutant:c.mutant}}));
  }
  // Keep the other query fields, project above all: rebuilding the string dropped it and a reload lost the project.
  const url=new URL(location.href);
  for(const [k,v] of [['id',s.ctx.accession],['source','af'],['mode','mutations'],['variant',c.variant]])url.searchParams.set(k,v);
  history.replaceState(null,'',url);
}
function show(c){
  const box=$('mutResult');box.replaceChildren();
  const head=el('div','mut-verdict '+c.verdict);
  head.append(el('b',null,c.headline),el('span',null,`${c.variant} · ${c.wild} to ${c.mutant}`));
  const meter=el('div','mut-meter');meter.setAttribute('role','img');meter.setAttribute('aria-label',`AlphaMissense score ${c.score.toFixed(2)} of 1, ${CLASS_TEXT[c.cls]}`);
  meter.style.background=RAMP_CSS;const dot=el('i');dot.style.left=(c.score*100)+'%';meter.append(dot);
  const scale=el('div','mut-meter-scale');scale.append(el('span',null,'0 benign'),el('span',null,`score ${c.score.toFixed(2)}`),el('span',null,'1 pathogenic'));
  const reasons=el('ul','mut-reasons');for(const t of c.reasons)reasons.append(el('li',null,t));
  box.append(head,meter,scale,reasons);
  for(const t of c.caveats)box.append(el('p','mut-caveat',t));
  provenanceBlock(box,c);
  if(c.alternatives.length){
    box.append(el('h3',null,'Least risky options at this position'));
    const row=el('div','mut-alts');
    for(const a of c.alternatives){const b=el('button','mut-alt',`${a.variant} · ${a.score.toFixed(2)}`);b.type='button';b.title=CLASS_TEXT[a.cls];b.onclick=()=>choose(c.position,a.aa);row.append(b)}
    box.append(row);
    if(c.alternatives.every(a=>a.cls==='LPath'))box.append(el('p','mut-caveat','Even these are likely pathogenic: this position does not tolerate change.'));
  }
  box.append(el('p','mut-foot',c.note));
  showPins(box,c.variant);
  const b=$('mutSearch');b.hidden=false;b.textContent=`Search the literature for ${c.variant}`;
}

/* ---------- papers ---------- */
async function loadEvidence(search){
  const mine=s.token,sum=$('mutEvSummary');
  sum.classList.remove('error');sum.textContent=search?`Searching OpenAlex and Crossref for ${search}. This can take up to a minute…`:'Reading your library and saved research sessions…';
  const r=await api(`/api/mutations/${encodeURIComponent(s.ctx.accession)}/evidence`+(search?'?search='+encodeURIComponent(search):''));
  if(mine!==s.token)return;
  if(!r.ok){sum.textContent=r.data?.message||'The papers could not be read.';sum.classList.add('error');return}
  s.ev=r.data;s.byVariant=new Map();s.byPos=new Map();
  for(const p of s.ev.pins){
    if(!s.byVariant.has(p.variant))s.byVariant.set(p.variant,[]);s.byVariant.get(p.variant).push(p);
    const i=s.byPos.get(p.position)||{status:'unclear',variants:new Set(),counts:{agree:0,conflict:0,unclear:0}};
    i.variants.add(p.variant);i.counts[p.status]++;
    i.status=i.counts.conflict?'conflict':i.counts.agree?'agree':'unclear';s.byPos.set(p.position,i);
  }
  drawMap();summarise();
  if(s.checked)showPins($('mutResult'),s.checked);
}
function summarise(){
  const sum=$('mutEvSummary'),box=$('mutConflicts');box.replaceChildren();
  const e=s.ev;if(!e)return;
  const conflicts=[...s.byVariant].filter(([,ps])=>ps.some(p=>p.status==='conflict'));
  const failures=[...s.byVariant].filter(([,ps])=>ps.some(p=>p.failure));
  if(!e.papersRead)sum.textContent='No papers to read yet. Save papers to your library, run a research session on this protein, or search below.';
  else if(!e.pins.length)sum.textContent=`Read ${e.papersRead} paper${e.papersRead===1?'':'s'}. None names an amino-acid change of this protein.${e.unmatched.length?` ${e.unmatched.length} mention${e.unmatched.length===1?'':'s'} could not be tied to it.`:''}`;
  else sum.textContent=`Read ${e.papersRead} paper${e.papersRead===1?'':'s'}: ${s.byVariant.size} change${s.byVariant.size===1?'':'s'} found, ${conflicts.length} where a paper conflicts with AlphaMissense, ${failures.length} reported as a failure.${e.searched?` Includes a live search for ${e.searched}.`:''}`;
  for(const [v] of conflicts){const b=el('button','mut-alt conflict',v);b.type='button';b.title='A paper conflicts with AlphaMissense';b.onclick=()=>{$('mutIn').value=v;check(v)};box.append(b)}
  for(const [v] of failures){const b=el('button','mut-alt failure',v);b.type='button';b.title='A paper reports this change as a failure. The AI is told not to propose it.';b.onclick=()=>{$('mutIn').value=v;check(v)};box.append(b)}
}
const STATUS_TEXT={agree:'Agrees with AlphaMissense',conflict:'Conflicts with AlphaMissense',unclear:'No clear call'};
function showPins(box,variant){
  box.querySelector('.mut-pins')?.remove();
  const pins=s.byVariant.get(variant)||[];
  const wrap=el('div','mut-pins');wrap.append(el('h3',null,pins.length?`What papers say about ${variant}`:`Papers on ${variant}`));
  if(!pins.length){wrap.append(el('p','mut-caveat','No paper in your library or saved sessions mentions this change. Search the literature below to look further.'))}
  for(const p of pins){
    const item=el('div','mut-pin '+p.status);
    const top=el('div','mut-pin-top');top.append(el('span','mut-chip '+p.status,STATUS_TEXT[p.status]));
    if(p.failure)top.append(el('span','mut-chip failure',`Reported as a failure (“${p.failure}”)`));
    const meta=[p.year,p.source,p.field].filter(Boolean).join(' · ');
    item.append(top,el('b',null,p.title||'Untitled paper'),el('small',null,meta));
    const q=el('blockquote',null,p.quote);item.append(q);
    item.append(el('small',null,(p.cue?`Reads as ${p.reading} (“${p.cue}”). `:'')+p.note));
    if(p.doi&&/^10\./.test(p.doi)){const a=el('a',null,'Open paper');a.href='https://doi.org/'+p.doi;a.target='_blank';a.rel='noopener noreferrer';item.append(a)}
    wrap.append(item);
  }
  box.append(wrap);
}
/* ---------- AI candidates ---------- */
const VERDICT_TEXT={pass:'Passed',flag:'Flagged',reject:'Rejected',invalid:'Not usable'};
$('aiForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const goal=$('aiGoal').value.trim(),hint=$('aiHint'),out=$('aiOut');
  hint.classList.remove('error');
  if(!goal){hint.textContent='Say what you want to improve, for example: make the protein more stable.';hint.classList.add('error');return}
  const mine=s.token,btn=$('aiBtn');btn.disabled=true;out.replaceChildren();hint.textContent='Asking the AI, checking each change, and running a second round if several are rejected. This can take up to a minute…';
  let r;
  try{
    const res=await fetch(`/api/mutations/${encodeURIComponent(s.ctx.accession)}/propose`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({goal})});
    let data=null;try{data=await res.json()}catch{}
    r={ok:res.ok,data};
  }catch{r={ok:false,data:{message:'The server could not be reached.'}}}
  btn.disabled=false;
  if(mine!==s.token)return;
  if(!r.ok){hint.textContent=r.data?.message||'The AI round did not finish.';hint.classList.add('error');return}
  hint.textContent='';renderProposal(r.data);
});
function candidate(c){
  const row=el('div','mut-cand '+c.status),top=el('div','mut-cand-top');
  if(c.check){const b=el('button','mut-alt',c.variant);b.type='button';b.title='Open the full check';b.onclick=()=>{$('mutIn').value=c.variant;check(c.variant)};top.append(b,el('span','mut-chip '+c.status,`${VERDICT_TEXT[c.status]} · ${c.check.score.toFixed(2)}`))}
  else top.append(el('b',null,c.variant),el('span','mut-chip invalid',VERDICT_TEXT.invalid));
  row.append(top);
  if(c.rationale)row.append(el('small',null,`AI’s reason, not checked: ${c.rationale}`));
  row.append(el('small',null,c.check?c.check.reasons[0]:c.problem));
  if(c.rejectionReasons?.length&&c.status!=='pass')row.append(el('small',null,'Why it did not pass: '+c.rejectionReasons.join(' ')));
  if(c.structure)row.append(el('small',null,'Structure: '+structureLine(c.structure)+(c.structure.warnings?.[0]?' - '+c.structure.warnings[0]:'')));
  return row;
}
function renderProposal(p){
  const out=$('aiOut');out.replaceChildren();
  out.append(el('h3',null,p.ranked.length?'Best candidates, lowest risk first':'No usable candidates'));
  for(const c of p.ranked)out.append(candidate(c));
  for(const round of p.rounds){
    const d=el('details','mut-round');
    const failing=round.candidates.filter(c=>c.status!=='pass').length;
    d.append(el('summary',null,`Round ${round.number}: ${round.candidates.length} proposed, ${failing} did not pass`+(round.number<p.rounds.length?'. Their reasons went back to the AI.':'')));
    for(const c of round.candidates)d.append(candidate(c));
    out.append(d);
  }
  out.append(el('p','mut-foot',p.note));
}
$('mutSearch').onclick=async()=>{
  const b=$('mutSearch');if(!s.checked)return;b.disabled=true;
  try{await loadEvidence(s.checked)}finally{b.disabled=false}
};
new ResizeObserver(()=>{if(s.land&&s.mode==='mutations')drawMap()}).observe($('mutScroll'));
})();
