/* Structure pane (docs/icn3d-structure-pane.md). The only file that talks to iCn3D. iCn3D runs in a same-origin
   iframe (/structure-viewer.html) because agent-workspace.js owns the global `$`, which iCn3D needs for jQuery. */
(function(){
'use strict';
const app=document.getElementById('agentApp'),pane=document.getElementById('structurePane');
if(!app||!pane)return; // Reports and Reviews pages have no pane
const el=id=>document.getElementById(id);
const strip=el('structureStrip'),input=el('structureSearch'),list=el('structureList'),combo=input.parentElement,stage=el('structureStage'),viewer=el('icn3dViewer'),stateBox=el('structureState'),meta=el('structureMeta'),tools=stage.querySelector('.structure-tools');
const V='/vendor/icn3d/',WARM=[V+'lib/jquery-ui-1.13.2.min.css',V+'icn3d_3.55.0.css',V+'lib/jquery-3.5.0.min.js',V+'lib/jquery-ui-1.13.2.min.js',V+'icn3d_3.55.0.min.js','/structure-viewer.html'];
const KEY='evidencelab.structure',reduced=matchMedia('(prefers-reduced-motion: reduce)'),drawer=matchMedia('(max-width:1150px)');
// Keep identical to StructureService.PDB_REF and UNIPROT_REF.
const PDB_REF=/\bPDB(?:\s+(?:ID|entry|code))?[:\s]+([1-9][A-Za-z0-9]{3})\b/gi;
const UNIPROT_REF=/\bUniProt(?:KB)?(?:\s+(?:ID|accession))?[:\s]+([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/g;
let memory={};try{memory=JSON.parse(localStorage.getItem(KEY))||{}}catch{}
let catalog=null,catalogLoad,frameLoad,ui=null,current=null,token=0,queue=Promise.resolve(),userPaused=false,active=false,opener=null,warmed=false,webgl,options=[],pick=-1,resizeTimer;
let deep=new URLSearchParams(location.search).get('structure');
const idle=fn=>window.requestIdleCallback?requestIdleCallback(fn,{timeout:3000}):setTimeout(fn,200);
const remember=patch=>{Object.assign(memory,patch);try{localStorage.setItem(KEY,JSON.stringify(memory))}catch{}};
const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
const button=(text,fn)=>{const b=make('button',null,text);b.type='button';b.onclick=fn;return b};
const link=(text,href)=>{const a=make('a',null,text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
const sourceUrl=e=>e.source==='af'?'https://alphafold.ebi.ac.uk/entry/'+e.id:'https://www.rcsb.org/structure/'+e.id;
const isOpen=()=>app.classList.contains('structure-open');
const rotating=()=>!userPaused&&!reduced.matches&&!document.hidden&&isOpen();

// 1. Activation: the pane exists only in report mode (runs with status steps).
function sync(){
  const on=app.classList.contains('report-mode');if(on===active)return;
  active=on;pane.hidden=!on;app.classList.toggle('has-structure',on);
  if(!on)return setOpen(false,false);
  warm();
  if(deep){const id=deep;deep=null;openStructure({id})}else if(memory.open)setOpen(true,false);
}
// 2. Warm-up (D12): prefetch hints on idle; prefetch never executes code.
function warm(){if(warmed)return;warmed=true;idle(()=>{for(const href of WARM){const l=make('link');l.rel='prefetch';l.href=href;document.head.append(l)}})}
// 3. The viewer page loads jQuery -> jQuery UI -> iCn3D (three.js is bundled in this iCn3D build), once.
function loadViewer(){return frameLoad||=new Promise((resolve,reject)=>{
  const frame=make('iframe');frame.title='3D structure';frame.src='/structure-viewer.html';
  frame.onload=()=>{const w=frame.contentWindow;if(w.icn3d){w.alert=msg=>console.warn('iCn3D:',msg);w.open=()=>null;resolve(w)}else{frameLoad=null;frame.remove();reject(new Error('viewer'))}};
  viewer.append(frame)})}
// 4. The catalog, once.
function loadCatalog(){return catalogLoad||=fetch('/data/structures.json').then(r=>{if(!r.ok)throw new Error('catalog');return r.json()}).then(c=>catalog=c).catch(e=>{catalogLoad=null;throw e})}
const find=(c,q)=>{q=q.toLowerCase();return c.find(e=>e.id.toLowerCase()===q)||c.find(e=>[e.name,...(e.aliases||[])].some(n=>n.toLowerCase()===q))};
// 5. WebGL check; the probe context is freed at once.
function hasWebGL(){if(webgl===undefined){const gl=make('canvas').getContext('webgl2')||make('canvas').getContext('webgl');webgl=!!gl;gl?.getExtension('WEBGL_lose_context')?.loseContext()}return webgl}

// 6. Show one structure. Loads run one at a time; a newer request makes older ones skip (token).
function show(entry){
  const mine=++token;current=entry;remember({last:entry});setMeta(entry);
  setState('loading',`Loading ${entry.id}…`);viewer.classList.remove('ready');tools.hidden=true;
  queue=queue.then(()=>mine===token&&render(entry,mine)).catch(err=>{if(mine===token)showError(entry,err)});
  return queue;
}
async function render(entry,mine){
  if(!hasWebGL())throw Object.assign(new Error('webgl'),{webgl:true});
  if(!ui)setState('loading','Loading viewer…');
  const w=await loadViewer();
  if(mine!==token)return;
  setState('loading',`Loading ${entry.id}…`);viewer.classList.remove('ready');tools.hidden=true;
  if(ui){ // D11 fallback: free the old WebGL context before the next instance, so only one is ever live
    const c=w.document.querySelector('canvas'),gl=c&&(c.getContext('webgl2')||c.getContext('webgl'));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();w.document.getElementById('viewer').replaceChildren();ui=null;
  }
  const cfg={divid:'viewer',width:w.innerWidth,height:w.innerHeight,resize:true,showmenu:false,showtitle:false,showcommand:false,showlogo:false};
  if(entry.file)cfg.url='pdb|'+entry.file; // offline file (D6)
  else cfg[entry.source==='af'?'afid':'pdbid']=entry.id;
  if(rotating())cfg.rotate='right';
  const next=new w.icn3d.iCn3DUI(cfg);ui=next;
  await Promise.race([next.show3DStructure(),new Promise((_,no)=>setTimeout(()=>no(new Error('timeout')),20000))]);
  if(!Object.keys(next.icn3d.structures||{}).length)throw new Error('empty');
  if(mine!==token)return;
  applyRotation();setState('');viewer.classList.add('ready');tools.hidden=false;
}
function setState(kind,content){stateBox.className='structure-state'+(kind?' '+kind:'');stateBox.replaceChildren(...(content?[typeof content==='string'?make('p',null,content):content]:[]))}
function setMeta(e){
  const predicted=e.kind==='predicted';
  meta.replaceChildren(make('b',null,e.name),make('span',predicted?'badge-predicted':'badge-experimental',predicted?'Predicted model':'Experimental structure'),make('br'),link(predicted?`AlphaFold model of ${e.id}`:`PDB ${e.id}`,sourceUrl(e)),predicted?' · Estimate for researcher review':'',' · shown with iCn3D (NCBI)');
}
function message(lines,...actions){current=null;viewer.classList.remove('ready');tools.hidden=true;const box=make('div');for(const [cls,text] of lines)box.append(make(cls==='h3'?'h3':'p',cls==='h3'?null:cls,text));const row=make('div','actions');row.append(...actions);box.append(row);setState('',box)}
function showError(entry,err){
  if(err.webgl)return message([['error','WebGL is turned off in this browser.']],link('How to fix ↗','https://get.webgl.org/troubleshooting'));
  message([['error',`Could not load ${entry.id}.`]],button('Try again',()=>show(entry)),link(entry.source==='af'?'Open on AlphaFold DB ↗':'Open on RCSB ↗',sourceUrl(entry)));
}
function empty(){
  current=null;meta.replaceChildren();viewer.classList.remove('ready');tools.hidden=true;
  const box=make('div');box.append(make('div','glyph','◈'),make('h3',null,'No structure selected'),make('p',null,'Pick a reference protein, search by name or UniProt ID, or click ◈ 3D in the report'));
  setState('',box);
  loadCatalog().then(c=>{for(const e of c.filter(e=>e.kind==='experimental').slice(0,3)){const b=button(`${e.name} · ${e.id}`,()=>show(e));b.className='suggestion';box.append(b)}}).catch(()=>{});
}

// 7. Open and close. The canvas resizes once the layout settles (debounced ResizeObserver), not every frame.
function setOpen(open,user){
  const was=isOpen();
  app.classList.toggle('structure-open',open);pane.classList.toggle('collapsed',!open);strip.setAttribute('aria-expanded',String(open));
  if(!open){app.classList.remove('structure-wide');closeList()}
  if(user)remember({open});
  applyRotation();
  if(open&&!was){if(!current&&!stateBox.childElementCount)memory.last?show(memory.last):empty();if(user)input.focus({preventScroll:true})}
  if(!open&&was&&user){(opener?.isConnected?opener:strip).focus();opener=null}
}
function applyRotation(){
  if(!ui?.icn3d)return;const i=ui.icn3d;
  if(!rotating()){i.bStopRotate=true;return}
  if(i.bStopRotate!==false){i.bStopRotate=false;i.transformCls.rotateCount=0;i.transformCls.rotateCountMax=6000;i.ROT_DIR='right';i.resizeCanvasCls.rotStruc('right')}
}
new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{const w=viewer.firstElementChild?.contentWindow;if(ui?.icn3d&&w&&w.innerWidth)ui.icn3d.resizeCanvasCls.resizeCanvas(w.innerWidth,w.innerHeight,true,true)},120)}).observe(stage);

// 8. Picker: one combobox over the catalog; the resolver only when nothing matches.
function renderList(){
  const raw=input.value.trim(),q=raw.toLowerCase();list.replaceChildren();options=[];pick=-1;input.removeAttribute('aria-activedescendant');
  const hits=(catalog||[]).filter(e=>!q||[e.name,e.id,e.category,...(e.aliases||[])].some(s=>s.toLowerCase().includes(q)));
  let group;
  for(const e of hits){if(e.category!==group){group=e.category;const g=make('li','group',group);g.setAttribute('role','presentation');list.append(g)}addOption(e.name,e.id,()=>show(e))}
  if(raw&&!hits.length)addOption(`Search UniProt / PDB for "${raw}"`,'',()=>openStructure({name:raw}));
  list.hidden=!options.length;combo.setAttribute('aria-expanded',String(!list.hidden));
}
function addOption(text,note,action){const li=make('li',null,text);li.id='structure-opt-'+options.length;li.setAttribute('role','option');li.setAttribute('aria-selected','false');if(note)li.append(make('small',null,note));li.onmousedown=e=>{e.preventDefault();choose(options.indexOf(li))};li.action=action;options.push(li);list.append(li)}
function choose(i){const o=options[i];if(!o)return;closeList();input.value='';o.action()}
function closeList(){list.hidden=true;combo.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant')}
function move(step){if(!options.length)return;options[pick]?.setAttribute('aria-selected','false');pick=(pick+step+options.length)%options.length;const o=options[pick];o.setAttribute('aria-selected','true');input.setAttribute('aria-activedescendant',o.id);o.scrollIntoView({block:'nearest'})}
input.addEventListener('focus',()=>loadCatalog().catch(()=>{}));
input.addEventListener('click',()=>loadCatalog().then(renderList,renderList));
input.addEventListener('input',renderList);
input.addEventListener('blur',closeList);
input.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(list.hidden)renderList();move(e.key==='ArrowDown'?1:-1)}
  else if(e.key==='Enter'){e.preventDefault();choose(pick<0?0:pick)}
  else if(e.key==='Escape'&&!list.hidden){e.stopPropagation();closeList()}
});

// 10.1 Public API: open({source,id}) or open({name}).
async function openStructure(req={},chip){
  if(!active)return;
  if(chip){opener=chip;chip.classList.add('flash');setTimeout(()=>chip.classList.remove('flash'),900)}
  const q=String(req.id||req.name||'').trim();
  if(!q){setOpen(true,true);return}
  let entry=null;try{entry=find(await loadCatalog(),q)}catch{}
  if(!entry&&req.source==='af')entry={id:q.toUpperCase(),source:'af',kind:'predicted',name:`AlphaFold model of ${q.toUpperCase()}`};
  if(entry){show(entry);setOpen(true,true);return}
  const mine=++token;current=null;meta.replaceChildren();viewer.classList.remove('ready');tools.hidden=true;
  setState('loading',`Searching UniProt / PDB for "${q}"…`);setOpen(true,true);
  try{
    const r=await fetch('/api/structures/resolve?q='+encodeURIComponent(q));
    if(mine!==token)return;
    if(r.status===404||r.status===400)return message([['h3','No structure available'],['',`No structure is available for "${q}". This protein may not have a solved or predicted structure.`]]);
    if(!r.ok)throw new Error(String(r.status));
    const d=await r.json();
    if(mine===token)show({id:d.best.id,source:d.best.source,kind:d.best.kind,name:d.name||d.best.id});
  }catch{if(mine===token)message([['error','Could not reach UniProt or the PDB in time.']],button('Try again',()=>openStructure(req)))}
}

// 10.3 Chips: after the report renders, on idle. One chip per distinct ID, at its first mention.
function attach(view){idle(()=>loadCatalog().then(c=>addChips(view,c),()=>addChips(view,[])))}
function addChips(view,c){
  if(!view.isConnected)return;
  const names=c.filter(e=>e.kind==='experimental').flatMap(e=>[e.name,...(e.aliases||[])].map(n=>[n.toLowerCase(),e])).sort((a,b)=>b[0].length-a[0].length);
  const byName=new Map(names),esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const NAME_REF=names.length?new RegExp('(?<![\\p{L}\\p{N}-])('+names.map(n=>esc(n[0])).join('|')+')(?![\\p{L}\\p{N}-])','giu'):null;
  const refs=[...view.querySelectorAll(':scope > h2')].find(h=>h.textContent==='References')?.nextElementSibling;
  const walker=document.createTreeWalker(view,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('a,button,th,.citation-pill,.structure-chip')||refs?.contains(n)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
  const texts=[];while(walker.nextNode())texts.push(walker.currentNode);
  const seen=new Set();let added=0;
  for(const node of texts){
    const found=[],taken=(a,b)=>found.some(f=>a<f.end&&b>f.start);
    const scan=(re,req)=>{if(re)for(const m of node.data.matchAll(re)){const start=m.index,end=start+m[0].length;if(!taken(start,end))found.push({start,end,...req(m)})}};
    scan(PDB_REF,m=>({key:m[1].toUpperCase(),label:'PDB '+m[1].toUpperCase(),req:{source:'pdb',id:m[1].toUpperCase()}}));
    scan(UNIPROT_REF,m=>({key:m[1],label:'UniProt '+m[1],req:{source:'af',id:m[1]}}));
    scan(NAME_REF,m=>{const e=byName.get(m[1].toLowerCase());return {key:e.id,label:e.name,req:{id:e.id}}});
    const keep=found.sort((a,b)=>a.start-b.start).filter(f=>!seen.has(f.key)&&seen.add(f.key));
    for(const f of keep.reverse()){ // from the end, so earlier offsets stay valid
      const chip=make('button','structure-chip','◈ 3D');chip.type='button';chip.title=`Show ${f.label} in 3D`;chip.onclick=()=>openStructure(f.req,chip);
      node.splitText(f.end).before(chip);added++;
    }
  }
  strip.querySelector('.strip-dot').hidden=!added;
}

// Controls and events.
strip.addEventListener('click',()=>{opener=strip;setOpen(true,true)});
el('structureClose').addEventListener('click',()=>setOpen(false,true));
el('structureBack').addEventListener('click',()=>setOpen(false,true));
tools.addEventListener('click',e=>{
  const b=e.target.closest('[data-tool]');if(!b||!ui?.icn3d)return;const i=ui.icn3d;
  if(b.dataset.tool==='reset'){i.transformCls.resetOrientation();i.drawCls.draw()}
  if(b.dataset.tool==='rotate'){userPaused=!userPaused;applyRotation();b.textContent=userPaused?'▶':'❚❚';b.title=b.ariaLabel=userPaused?'Resume rotation':'Pause rotation'}
  if(b.dataset.tool==='wide')b.setAttribute('aria-pressed',String(app.classList.toggle('structure-wide')));
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()&&drawer.matches&&el('evidenceBackdrop')?.hidden!==false)setOpen(false,true)});
document.addEventListener('pointerdown',e=>{if(isOpen()&&drawer.matches&&!pane.contains(e.target)&&!e.target.closest('.structure-chip'))setOpen(false,true)});
document.addEventListener('visibilitychange',applyRotation);
reduced.addEventListener('change',applyRotation);
new MutationObserver(sync).observe(app,{attributes:true,attributeFilter:['class']});
const canvasPane=el('canvasPane');new MutationObserver(()=>{if(canvasPane.classList.contains('canvas-expanded')&&isOpen())setOpen(false,false)}).observe(canvasPane,{attributes:true,attributeFilter:['class']});
sync();
window.StructurePane={open:openStructure,attach};
})();
