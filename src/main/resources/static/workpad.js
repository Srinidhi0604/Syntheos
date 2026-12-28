/* Workpad keeps the original ink layer alongside an editable topology graph. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const board=new URLSearchParams(location.hash.slice(1)||location.search);
const sharedId=new URLSearchParams(location.search).get('shared'),isShared=sharedId!==null;
const scope=board.get('project')||board.get('site')||'';
const KEY='syntheos.workpad.v1'+(scope?'::'+scope:''),BG='#ffffff',PAD=24,ERASER_SCALE=4;
const canvas=$('pad'),wrap=$('canvasWrap'),ctx=canvas.getContext('2d');
let studio,shared;
const editable=()=>!isShared||!!shared?.editable();
const st={topology:WorkpadTopology.empty(),tool:'pen',color:'#111827',width:4,items:[],undo:[],redo:[],drawing:null,editor:null,shapes:null,found:null,sequence:null};

/* ---------- persistence ---------- */
function save(){
  showSources();
  if(isShared)return;
  try{localStorage.setItem(KEY,JSON.stringify({topology:st.topology,items:st.items,text:$('recText').value,verified:st.verified}))}
  catch{$('padNote').textContent='Browser storage is full. Download this board before leaving.'}
}
function load(){try{const d=JSON.parse(localStorage.getItem(KEY)||'null');if(d&&Array.isArray(d.items)){st.items=d.items;if(WorkpadTopology.valid(d.topology))st.topology=d.topology;st.verified=d.verified;}if(d&&typeof d.text==='string')$('recText').value=d.text}catch{}}

/* ---------- rendering (always from vector data) ---------- */
function drawItem(c,it){
  if(it.type==='stroke'){
    const p=it.points;if(!p.length)return;
    c.strokeStyle=it.tool==='eraser'?BG:it.color;c.fillStyle=c.strokeStyle;c.lineWidth=it.width;c.lineCap='round';c.lineJoin='round';
    if(p.length===1){c.beginPath();c.arc(p[0][0],p[0][1],it.width/2,0,Math.PI*2);c.fill();return}
    c.beginPath();c.moveTo(p[0][0],p[0][1]);
    for(let i=1;i<p.length-1;i++){const mx=(p[i][0]+p[i+1][0])/2,my=(p[i][1]+p[i+1][1])/2;c.quadraticCurveTo(p[i][0],p[i][1],mx,my)}
    const l=p[p.length-1];c.lineTo(l[0],l[1]);c.stroke();
  }else if(it.type==='label'){
    c.fillStyle=it.color;c.font=`${it.size||18}px system-ui,-apple-system,"Segoe UI",sans-serif`;c.textBaseline='top';c.fillText(it.text,it.x,it.y);
  }
}
function render(){
  const dpr=st.dpr||1,w=canvas.width/dpr,h=canvas.height/dpr;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  for(const it of st.items)drawItem(ctx,it);
  if(st.drawing)drawItem(ctx,st.drawing);
  $('padEmpty').hidden=st.items.length>0||st.topology.nodes.length>0||!!st.drawing;
  if(!st.drawing)studio?.render();
  $('undoBtn').disabled=isShared?!shared?.hasHistory('undo'):!st.undo.length;
  $('redoBtn').disabled=isShared?!shared?.hasHistory('redo'):!st.redo.length;
}
function resize(){
  const r=wrap.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1,8192/Math.max(r.width,r.height),Math.sqrt(16000000/(r.width*r.height)));
  st.dpr=dpr;
  const w=Math.max(1,Math.floor(r.width)),h=Math.max(1,Math.floor(r.height));
  if(canvas.width===w*dpr&&canvas.height===h*dpr)return;
  canvas.width=w*dpr;canvas.height=h*dpr;canvas.style.width=w+'px';canvas.style.height=h+'px';render();
}
new ResizeObserver(resize).observe(wrap);window.addEventListener('resize',resize);

/* ---------- history ---------- */
const state=()=>({items:st.items,topology:st.topology});
const hasBoard=()=>st.items.length||st.topology.nodes.length||st.topology.claim||st.topology.evidence||st.topology.target;
function commit(next,topology=st.topology){
  if(!editable())return;
  if(!WorkpadTopology.valid(topology)){note('padNote','Invalid links or diagram too large.',true);return}
  if(isShared)return shared.commit(state(),{items:next,topology});
  st.verified=false;st.undo.push(state());if(st.undo.length>200)st.undo.shift();st.redo=[];
  st.items=next;st.topology=topology;save();render();scheduleShapes();return true;
}
function undo(){if(isShared)return shared?.move('undo');if(!st.undo.length)return;st.verified=false;st.redo.push(state());Object.assign(st,st.undo.pop());save();render();scheduleShapes()}
function redo(){if(isShared)return shared?.move('redo');if(!st.redo.length)return;st.verified=false;st.undo.push(state());Object.assign(st,st.redo.pop());save();render();scheduleShapes()}

/* ---------- tools ---------- */
function setTool(t){
  closeEditor(true);st.tool=t;
  document.querySelectorAll('[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===t)));
  canvas.dataset.tool=t;wrap.dataset.tool=t;
}
document.querySelectorAll('[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
function pick(group,attr,fn){group.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{group.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));fn(b.dataset[attr]);if(st.tool==='eraser')setTool('pen')}))}
pick($('colorGroup'),'color',v=>st.color=v);
pick($('widthGroup'),'width',v=>st.width=+v);

const pos=e=>{const r=canvas.getBoundingClientRect();return[Math.round((e.clientX-r.left)*10)/10,Math.round((e.clientY-r.top)*10)/10]};
canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0&&e.pointerType==='mouse')return;
  const [px,py]=pos(e);
  const ref=st.items.find(it=>it.href&&px>=it.x&&py>=it.y&&py<it.y+21&&px<it.x+it.text.length*9);
  if(ref&&safeRef(ref.href)&&st.tool==='pen'){window.open(ref.href,'_blank','noopener');return}
  if(!editable()||isShared&&st.tool==='select')return;
  if(st.tool==='text'){e.preventDefault();openEditor(...pos(e));return}
  closeEditor(true);
  canvas.setPointerCapture(e.pointerId);
  st.drawing={type:'stroke',tool:st.tool,color:st.color,width:st.tool==='eraser'?st.width*ERASER_SCALE:st.width,points:[pos(e)]};render();
});
canvas.addEventListener('pointermove',e=>{
  if(!st.drawing||!canvas.hasPointerCapture(e.pointerId))return;
  const evs=e.getCoalescedEvents?e.getCoalescedEvents():[e];
  for(const x of evs){
    const points=st.drawing.points;
    if(isShared&&points.length>=20000)points[points.length-1]=pos(x);
    else points.push(pos(x));
  }
  render();
});
function endStroke(e){if(!st.drawing)return;const s=st.drawing;st.drawing=null;if(canvas.hasPointerCapture?.(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(!studio.beautify(s))commit([...st.items,s])}
canvas.addEventListener('pointerup',endStroke);canvas.addEventListener('pointercancel',endStroke);

/* inline text label editor */
function openEditor(x,y){
  closeEditor(true);
  const inp=document.createElement('input');inp.type='text';inp.className='wp-label-input';inp.setAttribute('aria-label','Label text, press Enter to place');
  if(isShared)inp.maxLength=1500;
  inp.style.left=x+'px';inp.style.top=y+'px';inp.style.color=st.color;wrap.append(inp);
  st.editor={inp,x,y,color:st.color};setTimeout(()=>inp.focus(),0);
  inp.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();closeEditor(true)}else if(e.key==='Escape'){e.preventDefault();closeEditor(false)}});
  inp.addEventListener('blur',()=>closeEditor(true));
}
function closeEditor(keep){
  const ed=st.editor;if(!ed)return;st.editor=null;
  const text=ed.inp.value.trim();ed.inp.remove();
  if(keep&&text){
    commit([...st.items,{type:'label',text,x:ed.x,y:ed.y,color:ed.color,size:18}]);
    const id=RunReview.context(new URLSearchParams({pdb:text,acc:text}));
    if((id.pdb||id.acc)&&!st.topology.nodes.length)studio.open(text);
  }
}

$('undoBtn').addEventListener('click',undo);$('redoBtn').addEventListener('click',redo);
let clearArmed=null;
$('clearBtn').addEventListener('click',()=>{
  const b=$('clearBtn');
  if(!editable()||!hasBoard())return;
  if(!clearArmed){b.textContent='Confirm clear';b.classList.add('danger');clearArmed=setTimeout(()=>{clearArmed=null;b.textContent='Clear';b.classList.remove('danger')},3000);return}
  clearTimeout(clearArmed);clearArmed=null;b.textContent='Clear';b.classList.remove('danger');commit([],WorkpadTopology.empty());note('padNote','Cleared. Undo (Ctrl+Z) brings it back.');
});
document.addEventListener('keydown',e=>{
  const tag=(e.target.tagName||'').toLowerCase();if(tag==='input'||tag==='textarea'||tag==='select'||e.target.isContentEditable)return;
  const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(mod&&k==='z'){e.preventDefault();e.shiftKey?redo():undo();return}
  if(mod&&k==='y'){e.preventDefault();redo();return}
  if(mod||e.altKey)return;
  if(k==='v')setTool('select');else if(k==='p')setTool('pen');else if(k==='e')setTool('eraser');else if(k==='t')setTool('text');
});

/* ---------- export ---------- */
function bbox(){
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;const m=document.createElement('canvas').getContext('2d');
  for(const it of st.items){
    if(it.type==='stroke'&&it.tool!=='eraser')for(const [x,y] of it.points){const h=it.width/2;x0=Math.min(x0,x-h);y0=Math.min(y0,y-h);x1=Math.max(x1,x+h);y1=Math.max(y1,y+h)}
    else if(it.type==='label'){m.font=`${it.size||18}px system-ui,sans-serif`;const w=m.measureText(it.text).width;x0=Math.min(x0,it.x);y0=Math.min(y0,it.y);x1=Math.max(x1,it.x+w);y1=Math.max(y1,it.y+(it.size||18)*1.3)}
  }
  return x0===Infinity?null:{x:x0-PAD,y:y0-PAD,w:x1-x0+PAD*2,h:y1-y0+PAD*2};
}
function exportPng(crop){
  const b=crop?bbox():null,dpr=window.devicePixelRatio||1,scale=Math.max(2,dpr);
  const r=b||{x:0,y:0,w:canvas.width/dpr,h:canvas.height/dpr};
  const c=document.createElement('canvas');
  return snapshot(c,r,scale);
}
function snapshot(c,r,scale){
  c.width=Math.ceil(r.w*scale);c.height=Math.ceil(r.h*scale);
  const x=c.getContext('2d');x.fillStyle=BG;x.fillRect(0,0,c.width,c.height);x.setTransform(scale,0,0,scale,-r.x*scale,-r.y*scale);
  for(const it of st.items)drawItem(x,it);
  return c.toDataURL('image/png');
}
// Send a bounded, static snapshot only to the originating residue review.
const reviewParams=new URLSearchParams(location.hash.slice(1));
if(!isShared&&reviewParams.has('review')&&window.BroadcastChannel){
  const channel=new BroadcastChannel('review-'+reviewParams.get('review'));
  const send=document.createElement('button');
  send.type='button';send.className='primary';
  document.querySelector('.wp-tools').prepend(send);
  const label='Attach to '+reviewParams.get('site');
  send.textContent=label;
  let timer;
  channel.onmessage=({data})=>{
    if(data==='attached'){clearTimeout(timer);send.textContent='Attached · return to viewer';}
  };
  send.onclick=async()=>{
    const b=bbox();
    if(!b&&!st.topology.nodes.length){send.textContent='Draw first, then attach';return}
    const c=document.createElement('canvas');
    let scale=1,png;
    do{
      png=st.topology.nodes.length?await studio.png(960*scale):snapshot(c,b,Math.min(2,960/Math.max(b.w,b.h))*scale);scale/=2;
    }while(png.length>400000);
    clearTimeout(timer);send.textContent='Attaching…';channel.postMessage({png,transcript:st.verified?$('recText').value.slice(0,2000):'',sources:st.items.filter(x=>safeRef(x.href)).map(x=>x.href).slice(0,20)});
    timer=setTimeout(()=>send.textContent='Reopen from the selected residue',2500);
  };
}


/* ---------- detection ---------- */
const {detect,findSequence,MAX_NAMES}=WorkpadDetect;

/* ---------- drawn structure (window.WorkpadShapes, loaded separately) ---------- */
const KIND_LABEL={helix:'Helix',strand:'Strand',loop:'Loop',domain:'Domain',arrow:'Arrow',unknown:'Unrecognized'};
// Personal symbols are visual labels only. They never change model input or classifications.
const symbolKey='syntheos.workpad.symbols';
let symbols=[];
try{symbols=JSON.parse(localStorage.getItem(symbolKey)||'[]')}catch{}
function sampleStroke(points){
  if(!points||points.length<3)return null;
  const distances=[0];let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  points.forEach(([x,y],i)=>{
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
    if(i)distances.push(distances[i-1]+Math.hypot(x-points[i-1][0],y-points[i-1][1]));
  });
  const size=Math.max(x1-x0,y1-y0);if(size<8)return null;
  const out=[];let j=1;
  for(let i=0;i<32;i++){
    const t=i*distances.at(-1)/31;
    while(j<points.length-1&&distances[j]<t)j++;
    const a=(t-distances[j-1])/(distances[j]-distances[j-1]||1);
    for(let k=0;k<2;k++)out.push((points[j-1][k]*(1-a)+points[j][k]*a-(k?y0:x0))/size);
  }
  return out;
}
function learned(shape){
  const sample=sampleStroke(st.items[shape.index]?.points);if(!sample)return '';
  let best=.065,label='';
  for(const s of symbols){
    const distance=sample.reduce((total,n,i)=>total+Math.abs(n-s.points[i]),0)/sample.length;
    if(distance<best){best=distance;label=s.label}
  }
  return label;
}
$('teachSymbol').onclick=()=>{
  const stroke=st.items.findLast(it=>it.type==='stroke'&&it.tool!=='eraser');
  const points=sampleStroke(stroke?.points),label=$('symbolName').value.trim();
  if(!points||!label){$('padNote').textContent='Draw a distinct stroke and enter a label.';return}
  symbols=[...symbols.filter(s=>s.label!==label),{label,points}].slice(-50);
  localStorage.setItem(symbolKey,JSON.stringify(symbols));runShapes();
  $('padNote').textContent='Saved “'+label+'” on this browser. Personal labels appear on recognized strokes only.';
};
$('forgetSymbol').onclick=()=>{
  symbols=symbols.filter(s=>s.label!==$('symbolName').value.trim());localStorage.setItem(symbolKey,JSON.stringify(symbols));runShapes();
  $('padNote').textContent=symbols.length+' personal labels saved.';
};
let shapeTimer=null;
function scheduleShapes(){clearTimeout(shapeTimer);shapeTimer=setTimeout(()=>{runShapes();renderStructure()},500)}
function runShapes(){
  if(!window.WorkpadShapes||typeof window.WorkpadShapes.classify!=='function'){st.shapes=null;return null}
  try{
    const r=window.WorkpadShapes.classify(st.items);
    st.shapes=r&&Array.isArray(r.elements)?r:null;
  }catch(e){st.shapes=null}
  const overlay=$('shapeOverlay')||document.createElement('div');
  overlay.id='shapeOverlay';overlay.replaceChildren();wrap.append(overlay);
  if(!$('snapInk').checked)return st.shapes;
  for(const shape of st.shapes?.elements||[]){
    const {x,y,w,h}=shape.bbox,box=document.createElement('span');
    const label=learned(shape);box.textContent=label?'Personal · '+label:KIND_LABEL[shape.kind]||shape.kind;
    Object.assign(box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
    const fix=document.createElement('button'),item=st.items[shape.index];fix.textContent=box.textContent;
    fix.onclick=()=>{if(editable()&&st.items[shape.index]===item)studio.correct(shape)};
    box.replaceChildren(fix);overlay.append(box);
  }
  return st.shapes;
}
$('snapInk').onchange=runShapes;
function hasElements(){return !!(st.shapes&&st.shapes.elements&&st.shapes.elements.length)}
function renderStructure(){
  const card=$('structCard'),body=$('structBody'),empty=$('structEmpty');
  if(!window.WorkpadShapes){card.hidden=true;$('structHead').hidden=true;return}
  $('structHead').hidden=false;
  card.hidden=false;
  if(!hasElements()){body.hidden=true;empty.hidden=false;return}
  const s=st.shapes;empty.hidden=true;body.hidden=false;
  const counts=s.counts||{};
  $('structSummary').textContent=s.summary||Object.entries(counts).filter(([,n])=>n>0).map(([k,n])=>n+' '+(KIND_LABEL[k]||k).toLowerCase()+(n>1?'s':'')).join(', ');
  $('structTopology').textContent=s.topology||'';
  $('structTopology').hidden=!s.topology;
  $('structTopologyPlain').textContent=s.topologyPlain||'';
  $('structTopologyPlain').hidden=!s.topologyPlain;
  const chips=$('structChips');chips.replaceChildren();
  for(const e of s.elements){
    const kind=KIND_LABEL[e.kind]||'Unrecognized';
    const c=el('span','wp-chip shape '+(e.kind||'unknown'),e.label?`${kind} · ${e.label}`:kind);
    if(typeof e.confidence==='number')c.title=`${kind}, confidence ${Math.round(e.confidence*100)}%`;
    chips.append(c);
  }
  const notes=$('structNotes');notes.replaceChildren();
  for(const n of (s.notes||[]))notes.append(el('li',null,String(n)));
  notes.hidden=!(s.notes&&s.notes.length);
}

/* ---------- full pre-wet-lab analysis ---------- */
const STATUS_TEXT={done:'Done',unavailable:'Unavailable',manual:'Needs you'};
function stepCard(step,n){
  const li=el('li','wp-step '+('status-'+(STATUS_TEXT[step.status]?step.status:'manual')));
  const head=el('div','wp-step-head');
  head.append(el('span','wp-step-n',String(n)),el('h4',null,step.title||step.id||('Step '+n)));
  const badge=el('span','wp-status',STATUS_TEXT[step.status]||String(step.status||'—'));
  head.append(badge);li.append(head);
  if(step.detail)li.append(el('p','wp-step-detail',step.detail));
  if(step.evidence)li.append(el('p','meta',step.evidence));
  const links=(step.links||[]).filter(l=>l&&l.href);
  if(links.length){
    const row=el('div','wp-actions');
    for(const l of links){const a=link(l.href,l.label||l.href,'btn',/^https?:/i.test(l.href));a.setAttribute('aria-label',(l.label||l.href)+' — '+(step.title||''));row.append(a)}
    li.append(row);
  }
  return li;
}
// Keep the exact returned lines separate from the displayed summaries.
let receipt=null,activeRead=null;
const draftKey=()=>JSON.stringify([st.items,st.topology,$('recText').value,!!st.verified]);
function savedReceipt(){
  if(!receipt||receipt.key!==draftKey()||!receipt.data.records.length)return null;
  return structuredClone(receipt.data);
}
function receiptView(data){
  const panel=el('details','wp-receipt');
  panel.append(el('summary',null,'Evidence receipt · '+data.records.length+' responses · '+data.state));
  panel.append(el('p','meta','Browser receipt from '+data.path+' · '+data.started+'. May include public source response text. Verify claims against the original sources.'));
  for(const r of data.records){
    const block=el('details');
    block.append(el('summary',null,r.title+' · '+r.received),el('pre',null,r.raw));
    panel.append(block);
  }
  const download=el('button','btn','Download receipt');
  download.type='button';
  download.onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download='workpad-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  panel.append(download);
  return panel;
}
async function runFullAnalysis(){
  // Detect from the current text, so this works even before "Analyze sketch" has run.
  const host=$('steps'),btn=$('runFullBtn'),text=$('recText').value,found=st.found&&st.found.ids.length?st.found:detect(text);
  if(!st.sequence)st.sequence=findSequence(text);
  const counts=(st.shapes&&st.shapes.counts)||{};
  const body={
    topology:(st.shapes&&(st.shapes.topologyPlain||st.shapes.topology))||'',
    elements:{helix:counts.helix||0,strand:counts.strand||0,loop:counts.loop||0,domain:counts.domain||0},
    proteins:found.ids.map(i=>i.key),
    variants:found.variants.map(v=>v.short),
    hypothesis:st.topology.claim
  };
  if(st.sequence)body.sequence=st.sequence;
  btn.disabled=true;
  host.replaceChildren(el('p','empty loading','Running the pre-wet-lab analysis of the proposed structure…'));
  const list=el('ol','wp-step-list'),status=el('p','empty loading','Reading evidence…');
  host.replaceChildren(status,list);
  const controller=new AbortController();
  const stop=el('button','btn','Stop');stop.type='button';stop.onclick=()=>controller.abort();host.prepend(stop);
  activeRead=controller;
  const data={path:'/api/workpad/stream',started:new Date().toISOString(),state:'partial',records:[]};
  const capture={key:draftKey(),data};
  receipt=capture;
  let reason='Stopped',idle;
  const waitForStep=()=>{
    clearTimeout(idle);
    idle=setTimeout(()=>{status.textContent='Waiting for the next check. You can stop and keep the responses already received.'},15000);
  };
  waitForStep();
  const timer=setTimeout(()=>{reason='Time limit reached';controller.abort()},90000);
  try{
    const response=await fetch('/api/workpad/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
    if(!response.ok)throw Error();
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending='',count=0;
    while(true){
      const {done,value}=await reader.read();if(done)break;
      const lines=(pending+value).split('\n');pending=lines.pop();
      for(const line of lines){
        if(!line.trim())continue;
        const step=JSON.parse(line),card=stepCard(step,++count);
        waitForStep();
        const received=new Date().toISOString();
        data.records.push({title:String(step.title||step.id||count),received,raw:line});
        const details=el('details');details.append(el('summary',null,'Evidence · '+received),el('pre',null,line));
        for(const source of step.sourcesSincePreviousStep||[]){
          const panel=el('details');
          const url=new URL(source.url);
          panel.append(el('summary',null,url.hostname+' · '+(source.cached?'Cached':'Fetched')+' · '+source.fetched),
            el('p','meta','Retrieved since the previous result. This source may support several checks.'),
            link(source.url,'Open original source','btn',true),
            el('pre',null,'SHA-256 · '+source.sha256+'\n'+(source.response??'Response omitted because of the receipt size limit.')));
          card.append(panel);
        }
        card.append(details);list.append(card);status.textContent=count+' checks received…';
      }
    }
    if(!count||pending.trim())throw Error();
    data.state='complete';
    status.textContent=count+' checks returned. Review each status.';
  }catch{
    status.textContent=(controller.signal.aborted?reason:'Analysis interrupted')+'. Completed checks remain available.';
  }finally{
    clearTimeout(timer);clearTimeout(idle);stop.remove();status.classList.remove('loading');btn.disabled=false;
    if(activeRead===controller)activeRead=null;
    if(receipt===capture&&data.records.length){
      host.append(receiptView(data));
      status.textContent+=capture.key===draftKey()?' Save the board to retain this receipt.':' Draft changed. Run again before saving evidence.';
    }
  }

}
$('runFullBtn').addEventListener('click',()=>{runFullAnalysis().catch(()=>$('steps').replaceChildren(el('p','error','The full analysis could not be completed.')))});

/* ---------- hypothesis dossier: one click, four steps, one saved page (side-car of the full analysis; it shares nothing but the draft) ---------- */
async function buildDossier(){
  const host=$('dossierOut'),btn=$('runDossierBtn'),text=$('recText').value,found=st.found&&st.found.ids.length?st.found:detect(text);
  const counts=(st.shapes&&st.shapes.counts)||{};
  const body={
    topology:(st.shapes&&(st.shapes.topologyPlain||st.shapes.topology))||'',
    elements:{helix:counts.helix||0,strand:counts.strand||0,loop:counts.loop||0,domain:counts.domain||0},
    proteins:found.ids.map(i=>i.key),variants:found.variants.map(v=>v.short),hypothesis:st.topology.claim,
    sequence:st.sequence||findSequence(text)||'',
    // A site pin labelled with a residue number (for example Glu35) is a protected site for the gate; without one the gate cannot test the active site.
    protectedSites:[...new Set(st.topology.nodes.filter(n=>n.kind==='pin').flatMap(n=>[...String(n.label||'').matchAll(/\d{1,5}/g)].map(m=>+m[0])))]
  };
  const NAMES=['Hypothesis captured','Geometry gate','Measured benchmarks','Literature check'];
  btn.disabled=true;
  const status=el('p','empty loading','Step 1 of 4: '+NAMES[0]+'\u2026'),list=el('ol','wp-step-list');
  host.replaceChildren(status,list);
  let count=0,saved=null;
  try{
    const response=await fetch('/api/dossier',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Error();
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending='';
    while(true){
      const {done,value}=await reader.read();if(done)break;
      const lines=(pending+value).split('\n');pending=lines.pop();
      for(const line of lines){
        if(!line.trim())continue;
        const msg=JSON.parse(line);
        if(msg.dossier!==undefined){saved=msg;continue}
        const card=el('li','wp-step status-'+msg.status);
        card.append(el('strong',null,++count+'. '+msg.title+' \u00b7 '+(msg.status==='done'?'answered':'not available')),el('p',null,msg.evidenceLine));
        if(msg.source)card.append(el('p','meta','Source: '+msg.source.label));
        list.append(card);
        status.textContent=count<4?'Step '+(count+1)+' of 4: '+NAMES[count]+'\u2026':'Saving the dossier\u2026';
      }
    }
  }catch{status.textContent='The dossier run was interrupted after '+count+' of 4 steps.'}
  finally{
    btn.disabled=false;status.classList.remove('loading');
    if(saved&&saved.dossier){status.textContent=count+' of 4 steps finished and saved.';host.append(link('/app/dossier?id='+encodeURIComponent(saved.dossier),'Open the saved dossier','btn primary'))}
    else if(saved)status.textContent=saved.error||'The dossier could not be saved.';
  }
}
$('runDossierBtn').addEventListener('click',()=>{buildDossier().catch(()=>$('dossierOut').replaceChildren(el('p','error','The dossier could not be built.')))});

/* ---------- small DOM helpers ---------- */
const el=Shell.el;
function link(href,text,cls,ext){const a=el('a',cls||'btn',text);a.href=href;if(ext){a.target='_blank';a.rel='noopener'}return a}
function note(id,msg,err){const n=$(id);n.textContent=msg||'';n.classList.toggle('error',!!err)}
const getJson=Shell.result;
const errText=(res,what)=>res.status===404?`${what}: not found in UniProt / PDB.`:res.status===503||res.status===0?`${what}: the structure service is unavailable right now. Try again shortly.`:`${what}: ${(res.data&&(res.data.message||res.data.error))||'lookup failed ('+res.status+')'}.`;

/* ---------- lookup + cards ---------- */
let runToken=0;
const protCache=new Map();// query -> Promise<{details,res,pdb}|{error}>

function lookup(item){
  const k=item.kind+':'+item.q.toLowerCase();
  if(!protCache.has(k))protCache.set(k,(async()=>{
    let acc=null,pdbFromResolve=null,name=item.q;
    if(item.kind==='uniprot'||item.kind==='af')acc=item.q;
    else{
      const q=item.kind==='pdb'?'PDB '+item.q:item.q;
      const r=await getJson('/api/structures/resolve?q='+encodeURIComponent(q));
      if(!r.ok){protCache.delete(k);return{error:errText(r,item.q)}}
      acc=r.data.uniprot||null;pdbFromResolve=r.data;name=r.data.name||name;
      if(!acc)return{resolved:r.data,query:item};
    }
    const d=await getJson('/api/structures/entry/'+encodeURIComponent(acc));
    if(!d.ok){if(d.status!==404)protCache.delete(k);return pdbFromResolve?{resolved:pdbFromResolve,query:item,note:errText(d,acc)}:{error:errText(d,acc)}}
    return{details:d.data,query:item,resolved:pdbFromResolve};
  })());
  return protCache.get(k);
}

function bandBar(af){
  const bar=el('div','wp-plddt');bar.setAttribute('role','img');
  const bands=[['veryHigh','Very high (≥90)','#0053D6'],['confident','Confident (70–90)','#65CBF3'],['low','Low (50–70)','#FFDB13'],['veryLow','Very low (<50)','#FF7D45']];
  bar.setAttribute('aria-label','pLDDT bands: '+bands.map(([k,l])=>`${l} ${Math.round((af[k]||0)*100)}%`).join(', '));
  for(const [k,l,c] of bands){const v=af[k]||0;if(v<=0)continue;const s=el('span');s.style.width=(v*100)+'%';s.style.background=c;s.title=`${l}: ${Math.round(v*100)}%`;bar.append(s)}
  return bar;
}

function workflowLinks(id,source,acc,hasAf,variant){
  const row=el('div','wp-actions');
  const context={pdb:source==='pdb'?id:'',acc:acc||(source==='af'?id:'')};
  if((board.get('model')||board.get('protein'))===id)context.chain=board.get('chain');
  row.append(link(RunReview.url('proteins',context),'View 3D structure','btn'));
  row.append(link(RunReview.url('protein-research',context),'Open in Protein Lab','btn'));
  row.append(link(RunReview.url('benchmarks',context),context.pdb?'Run a stability benchmark':'Benchmark viewer','btn'));
  // mutations.js only enters mutation mode for an AlphaFold model of a UniProt entry (source=af + accession).
  if(acc&&hasAf){const p={id:acc,source:'af',mode:'mutations'};if(variant)p.variant=variant;row.append(link('/app/proteins?'+new URLSearchParams(p),variant?`Check ${variant} stability`:'Mutation / stability check','btn'))}
  return row;
}

function proteinCard(res,variant){
  const card=el('article','wp-card card');
  if(res.error){card.classList.add('is-error');card.append(el('p','error',res.error));return card}
  const d=res.details,r=res.resolved;
  if(!d){// resolved to a PDB entry without a UniProt accession
    card.append(el('h3',null,r.name||res.query.q));
    if(res.note)card.append(el('p','hint',res.note));
    const ids=r.pdbIds||[];if(ids.length)card.append(el('p','meta','PDB: '+ids.slice(0,5).join(', ')));
    if(r.best&&r.best.id)card.append(workflowLinks(r.best.id,r.best.source,null,false,variant));
    return card;
  }
  const h=el('h3',null,d.name||d.accession);card.append(h);
  const meta=[d.gene&&('Gene '+d.gene),d.organism,d.length?d.length+' aa':null].filter(Boolean).join(' · ');
  if(meta)card.append(el('p','meta',meta));
  const ids=el('p','wp-ids');
  ids.append('UniProt ',link('https://www.uniprot.org/uniprotkb/'+encodeURIComponent(d.accession),d.accession,'mono',true));
  if(d.alphaFold)ids.append(' · ',link('https://alphafold.ebi.ac.uk/entry/'+encodeURIComponent(d.accession),'Model source','',true));
  card.append(ids);
  if(d.alphaFold){
    const af=d.alphaFold,box=el('div','wp-af');
    box.append(el('span','wp-af-mean','Mean pLDDT '+(+af.mean).toFixed(1)),bandBar(af));card.append(box);
  }else card.append(el('p','hint','No predicted model for this entry.'));
  const pdbs=d.pdbIds||[];
  card.append(el('p','meta',pdbs.length?'PDB: '+pdbs.slice(0,5).join(', ')+(pdbs.length>5?` (+${pdbs.length-5} more)`:''):'No experimental PDB structures listed.'));
  const useAf=!!d.alphaFold||!pdbs.length,id=useAf?d.accession:pdbs[0];
  card.append(workflowLinks(id,useAf?'af':'pdb',d.accession,!!d.alphaFold,variant));
  return card;
}

async function analyzeText(extra){
  const token=++runToken,text=$('recText').value;
  const found=detect(text);
  const seq=findSequence(text);st.sequence=seq;
  if(seq)found.names=found.names.filter(n=>!seq.includes(n.toUpperCase().replace(/[^A-Z]/g,'')));
  if(extra){found.names=[extra,...found.names.filter(n=>n.toLowerCase()!==extra.toLowerCase())].slice(0,MAX_NAMES)}
  st.found=found;
  runShapes();renderStructure();
  // chips
  const chips=$('chips');chips.replaceChildren();
  if(seq){const c=el('span','wp-chip seq',`Sequence · ${seq.length} aa`);c.title=seq.slice(0,60)+(seq.length>60?'…':'');chips.append(c)}
  for(const i of found.ids)chips.append(el('span','wp-chip',(i.kind==='pdb'?'PDB ':i.kind==='af'?'Predicted ':'UniProt ')+i.key));
  for(const v of found.variants){const c=el('span','wp-chip var',v.label);c.title='Variant '+v.short;chips.append(c)}
  for(const n of found.names)chips.append(el('span','wp-chip name',n));
  const variant=found.variants[0]&&found.variants[0].short;
  // proteins
  const host=$('proteins'),items=[...found.ids,...found.names.map(n=>({key:n,kind:'name',q:n}))];
  if(!items.length)host.replaceChildren(el('p','empty',text.trim()?'No protein names or IDs found. Select text and use "Look up selection" to search for it.':'No proteins detected yet.'));
  else{
    host.replaceChildren(el('p','empty loading','Looking up '+items.length+' candidate'+(items.length>1?'s':'')+' in UniProt and the model database…'));
    const results=await Promise.all(items.map(lookup));
    if(token!==runToken)return;
    const seen=new Set(),out=[];
    for(const r of results){const acc=r.details&&r.details.accession;if(acc){if(seen.has(acc))continue;seen.add(acc)}out.push(proteinCard(r,variant))}
    host.replaceChildren(...out);
  }

}

let debounce=null;
$('recText').addEventListener('input',()=>{st.verified=false;save();clearTimeout(debounce);debounce=setTimeout(()=>analyzeText(),700)});
$('reanalyzeBtn').addEventListener('click',()=>analyzeText());
$('lookupSelBtn').addEventListener('click',()=>{
  const t=$('recText'),sel=t.value.slice(t.selectionStart,t.selectionEnd).trim().replace(/\s+/g,' ');
  if(!sel||sel.length>60){note('ocrNote',sel?'Select a shorter phrase (up to 60 characters).':'Select a protein name in the text first.',true);return}
  note('ocrNote','Looking up “'+sel+'”…');analyzeText(sel).then(()=>note('ocrNote',''));
});

/* ---------- Analyze sketch: OCR + labels ---------- */
$('analyzeBtn').addEventListener('click',async()=>{
  closeEditor(true);
  const btn=$('analyzeBtn'),labels=st.items.filter(i=>i.type==='label').map(i=>i.text),hasInk=st.items.some(i=>i.type==='stroke'&&i.tool!=='eraser');
  if(!hasInk&&!labels.length){note('ocrNote','The workpad is empty. Draw or add a text label first, or type in the box below.',true);return}
  btn.disabled=true;let ocr='';
  try{
    if(hasInk){
      runShapes();renderStructure();
      const mode=hasElements()?'figure':'text';
      note('ocrNote',mode==='figure'?'Reading the diagram…':'Reading handwriting…');
      const crop=bbox(),inputItems=st.items;
      const r=await getJson('/api/workpad/ocr',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image:exportPng(true),mode})});
      if(r.ok&&r.data&&r.data.configured){if(inputItems!==st.items){note('ocrNote','The drawing changed. Run recognition again.');return}
        for(const area of r.data.regions||[]){
          if(!crop)break;
          const box=document.createElement('span');box.textContent=area.label;box.style.borderColor='#b56811';
          Object.assign(box.style,{left:crop.x+crop.w*area.x1/1000+'px',top:crop.y+crop.h*area.y1/1000+'px',
            width:crop.w*(area.x2-area.x1)/1000+'px',height:crop.h*(area.y2-area.y1)/1000+'px'});
          $('shapeOverlay')?.append(box);
        }
        ocr=(r.data.text||'').trim();note('ocrNote',ocr?`Read with ${r.data.engine||'OCR'}${r.data.model?' ('+r.data.model+')':''}. Fix any mistakes below.`:'OCR found no text in the drawing. Typed labels are still analyzed.')}
      else if(r.ok&&r.data&&r.data.configured===false)note('ocrNote',"Handwriting OCR (DeepSeek-OCR) isn't configured on this server; typed labels are still analyzed.");
      else note('ocrNote','OCR failed: '+((r.data&&(r.data.error||r.data.message))||('HTTP '+r.status))+'. Typed labels are still analyzed.',true);
    }else note('ocrNote','Only typed labels on the workpad; OCR skipped.');
    // Typed notes are the reviewer's own work: recognised text and drawn labels are added to them, never written over them.
    // A label that carries an href is a pinned reference, not a protein name, so it stays out of the analysed text.
    const typed=$('recText').value.trim(),
      added=[ocr,...st.items.filter(i=>i.type==='label'&&!i.href).map(i=>i.text)].filter(Boolean).filter(line=>!typed.includes(line));
    st.verified=false;$('recText').value=[typed,...added].filter(Boolean).join('\n');save();
    await analyzeText();
  }finally{btn.disabled=false}
});

/* ---------- start ---------- */
function safeRef(url){return typeof url==='string'&&(url.startsWith('/app/proteins?')||url.startsWith('https://doi.org/10.'))}
function pin(text,href){
  if(!safeRef(href)||st.items.some(x=>x.href===href))return;
  commit([...st.items,{type:'label',text,href,x:16,y:12+25*st.items.filter(x=>x.href).length,color:'#14625c',size:15}]);
}
function showSources(){
  const refs=$('pinnedSources');refs.replaceChildren();
  for(const it of st.items.filter(x=>safeRef(x.href))){
    const a=document.createElement('a');a.textContent=it.text;a.href=it.href;a.target='_blank';a.rel='noopener';refs.append(a);
    const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove '+it.text);
    remove.disabled=!editable();remove.onclick=()=>commit(st.items.filter(i=>i!==it));refs.append(remove);
  }
  $('confirmText').textContent=st.verified?'Transcript confirmed':'Confirm transcript';
}
function pinId(raw){
  const id=raw.trim().replace(/^https?:\/\/doi\.org\//i,'');
  if(/^10\.\d{4,9}\/\S{1,300}$/.test(id))pin('↗ '+id,'https://doi.org/'+id);
  else if(/^(?:[1-9][a-z0-9]{3}|[a-z][0-9][a-z0-9]{3,7}[0-9])$/i.test(id))pin('↗ '+id.toUpperCase(),'/app/proteins?id='+id.toUpperCase());
  else {$('padNote').textContent='Enter a DOI or a protein accession.';return}
  $('pinValue').value='';$('padNote').textContent='';
}
$('pinSource').onclick=()=>{
  const q=$('pinValue').value.trim();pinId(q);
  const ctx=RunReview.context(new URLSearchParams({pdb:q,acc:q}));
  if((ctx.pdb||ctx.acc)&&!st.topology.nodes.length)studio.open(q);
};
$('confirmText').onclick=()=>{
  if(!$('recText').value.trim()){$('ocrNote').textContent='Review or type text first.';return}
  st.verified=true;save();$('ocrNote').textContent=isShared?'Transcript confirmed for this tab.':'Saved as reviewed text on this browser.';
};
let baseRevision=0,versionToken=0;
const projectMenu=$('boardProject'),versions=$('boardVersion'),syncStatus=$('boardStatus');
const projectApi='/api/protein-projects';
function boardApi(){return '/api/boards/'+projectMenu.value}
async function send(url,body){
  const r=await fetch(url,body?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  if(!r.ok)throw Object.assign(Error(r.status===409?'Another version was saved elsewhere. Your draft is kept here.':
    r.status===404?'Project storage requires the Syntheos gateway. Your draft is still on this browser.':'Could not read or save the board.'),{status:r.status});
  return r.json();
}
function showProject(message){
  syncStatus.textContent=message+' ';
  if(projectMenu.value)syncStatus.append(link('/app/protein-research?project='+projectMenu.value,'Open project'));
}
function applyBoard(b){
  if(isShared)return false;
  if((hasBoard()||$('recText').value)&&!confirm('Replace this browser draft with the selected board?'))return false;
  activeRead?.abort();receipt=null;
  st.items=b.items;st.topology=WorkpadTopology.valid(b.topology)?b.topology:WorkpadTopology.empty();st.verified=b.verified;st.undo=[];st.redo=[];st.found=null;st.sequence=null;
  $('recText').value=b.text;$('steps').replaceChildren();$('chips').replaceChildren();
  if(Array.isArray(b.receipt?.records)&&b.receipt.records.every(r=>typeof r?.raw==='string')){
    receipt={key:draftKey(),data:b.receipt};
    $('steps').append(receiptView(b.receipt));
  }
  save();render();runShapes();renderStructure();return true;
}
/** Reads the saved revisions. After a failed save (conflict=true) the draft stays as it is and Save remains
 *  available, so the reviewer can add it as the next revision; the revision saved elsewhere keeps its place in history. */
async function historyList(conflict){
  const token=++versionToken;
  versions.replaceChildren();baseRevision=0;
  $('boardTitle').hidden=!!projectMenu.value;
  $('saveBoard').disabled=$('loadBoard').disabled=true;
  if(!projectMenu.value){$('saveBoard').disabled=false;showProject('Draft saved in this browser.');return}
  const list=await send(boardApi()+'/history');if(token!==versionToken)return;
  list.forEach(v=>versions.add(new Option('r'+v.revision+' · '+new Date(v.saved).toLocaleString(),v.revision)));
  $('loadBoard').disabled=!list.length;$('saveBoard').disabled=!!list.length&&!conflict;
  if(conflict&&list.length){
    baseRevision=Number(list[0].revision);
    showProject('r'+list[0].revision+' was saved elsewhere. Your draft is untouched: Save again to add it as r'+(list[0].revision+1)+', or Load to replace your draft with a saved revision.');
    return;
  }
  showProject(list.length?'Load a revision before saving changes.':'No saved revisions yet.');
}
const failBoard=e=>syncStatus.textContent=e.message;
projectMenu.onchange=()=>historyList().catch(failBoard);
$('loadBoard').onclick=async()=>{
  const token=versionToken;
  try{
    const b=await send(boardApi()+'/'+versions.value);
    if(token!==versionToken||!applyBoard(b.content))return;
    baseRevision=Number(versions.options[0].value);$('saveBoard').disabled=false;
    showProject('Loaded r'+b.revision+'. Saving creates a new revision.');
  }catch(e){failBoard(e)}
};
$('saveBoard').onclick=async()=>{
  const saveBtn=$('saveBoard');
  if(activeRead){showProject('Wait for the current checks or press Stop before saving.');return}
  if(!hasBoard()&&!$('recText').value.trim()){showProject('Draw or write something first.');return}
  saveBtn.disabled=projectMenu.disabled=true;
  try{
    const available=await fetch('/healthz');
    if(!available.ok)throw Error('Project storage requires the Syntheos gateway. The browser draft is retained.');
    if(!projectMenu.value){
      const title=$('boardTitle').value.trim();if(!title)throw Error('Enter a project name.');
      const id=crypto.randomUUID();
      await send(projectApi+'/'+id,{id,title,revision:0,entries:[],reviews:[],protein:board.get('protein')||'',source:'',question:'',report:''});
      projectMenu.add(new Option(title,id));projectMenu.value=id;$('boardTitle').hidden=true;
    }
    const draft=draftKey();
    // A missing raster preview must never prevent saving the editable board.
    let png='',previewFailed=false;
    try{png=st.topology.nodes.length?await studio.png(1500):bbox()?exportPng(true):''}
    catch{previewFailed=true}
    if(draft!==draftKey())throw Error('The drawing changed during export. Save again.');
    const content={receipt:savedReceipt(),topology:st.topology,items:st.items,text:$('recText').value,verified:!!st.verified,image:png.length<1000000?png:''};
    const result=await send(boardApi(),{revision:baseRevision,content});
    await historyList();baseRevision=result.revision;
    showProject('Saved board r'+result.revision+(content.receipt?' · Evidence included':receipt?' · Evidence omitted because the draft changed or no results arrived.':'')+(previewFailed?' Preview unavailable.':'')+(png&&!content.image?' • Large snapshot omitted.':''));
  }catch(e){failBoard(e);if(e.status===409)await historyList(true).catch(failBoard)}finally{saveBtn.disabled=projectMenu.disabled=false}
};
$('exampleBoard').onclick=()=>{
  const label=(x,y,text)=>({type:'label',text,x,y,size:16,color:'#14625c'});
  const items=[label(42,35,'Example • evidence review'),label(42,105,'Source'),label(270,105,'Question'),label(42,200,'What does the paper actually show?'),
    {type:'stroke',points:[[110,116],[250,116],[240,108],[250,116],[240,124]],color:'#14625c',width:3,tool:'pen'}];
  if(applyBoard({items,text:'Illustrative review board',verified:false}))showProject('Example loaded in your browser.');
};
if(!isShared)load();
studio=WorkpadStudio.create({st,commit,setTool,save,bbox,editable,isShared});
window.workpadStudio=studio;
setTool('select');resize();render();runShapes();renderStructure();
const selectSharedOrg=WorkpadShared.picker(sharedId);
if(isShared){
  const status=$('sharedStatus'),notice=$('sharedNotice');
  $('boardSync').hidden=true;$('sharedLocal').hidden=false;status.hidden=false;
  $('boardName').textContent='Shared board';
  shared=WorkpadShared.create({
    id:sharedId,topology:WorkpadTopology,wrap,
    onState(next){
      const newInk=!WorkpadShared.same(st.items,next.items),newGraph=!WorkpadShared.same(st.topology,next.topology);
      if(newInk||newGraph){
        if(newInk)st.items=next.items;
        if(newGraph)st.topology=next.topology;
        st.verified=false;save();scheduleShapes();
      }
      render();
    },
    onStatus(value,activeBoard){
      status.textContent=value;status.dataset.state=value.toLowerCase();
      if(activeBoard){$('boardName').textContent=activeBoard.title;selectSharedOrg(activeBoard.orgId)}
      const locked=value!=='Connected';
      for(const node of [$('palette'),$('inspectorBody'),$('starterMotifs'),document.querySelector('.wp-tools'),document.querySelector('.ts-search')])
        node.inert=locked;
      for(const id of ['claim','target','evidence'])$(id).readOnly=locked;
      for(const id of ['pinValue','pinSource'])$(id).disabled=locked;
      if(locked){
        closeEditor(false);st.drawing=null;studio.cancelDrag();
        if(value==='Read-only'){
          $('boardName').textContent='Shared board';
          activeRead?.abort();receipt=null;$('recText').value='';
          $('steps').replaceChildren();$('chips').replaceChildren();
        }
      }
      showSources();render();
    },
    onError(message){notice.hidden=false;notice.textContent=message}
  });
  shared.connect();
  return;
}
send(projectApi).then(list=>{
  for(const p of list)projectMenu.add(new Option(p.title,p.id));
  if(list.some(p=>p.id===board.get('project')))projectMenu.value=board.get('project');
  return historyList();
}).catch(failBoard);
$('boardName').textContent=(board.get('site')||board.get('title')||'Personal board')+' · Saved in this browser';
if(board.get('site')){
  const q=new URLSearchParams({id:board.get('protein')});
  for(const key of ['model','chain','residue','letter','source','end'])q.set(key,board.get(key)||'');
  q.set('pdb',board.get('model'));
  pin('↗ '+board.get('site'),'/app/proteins?'+q);
}else if(board.get('protein'))pinId(board.get('protein'));
if(board.get('doi'))pinId(board.get('doi'));
const initial=RunReview.context(board);
const ref=initial.pdb||initial.acc||board.get('model')||board.get('protein');
if(!st.topology.nodes.length&&ref&&/^[a-z0-9]{4,10}$/i.test(ref)){
  if(initial.pdb||initial.acc&&initial.chain)studio.open(ref,{pdb:initial.pdb,acc:initial.acc,chain:initial.chain||null});
  else studio.open(ref);
}
showSources();
/* Text handed over by Handwritten notes (notes.js), used once. The drawing stays. */
{let sent=null;try{sent=sessionStorage.getItem('syntheos.notes.workpad');sessionStorage.removeItem('syntheos.notes.workpad')}catch{}
if(sent){
  const old=$('recText').value,LIMIT=50000;
  if(!old.trim()||old===sent||confirm('Replace the text in this browser draft with your handwritten notes?')){
    $('recText').value=sent.slice(0,LIMIT);st.verified=false;save();
    $('ocrNote').textContent=sent.length>LIMIT?'From your handwritten notes. Only the first 50,000 characters fit here.':'From your handwritten notes.';
  }
  $('inkNotes').open=true;$('inkNotes').scrollIntoView({block:'start'});
}}
if($('recText').value.trim())analyzeText();
})();
