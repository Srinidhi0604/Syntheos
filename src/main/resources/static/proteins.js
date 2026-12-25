/* Protein structures page: find a protein, see its AlphaFold model or a lab structure in 3D, or fold a pasted sequence.
   3D drawing is StructureViewer (structure-viewer.js); data comes from StructureController (/api/structures/...). */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const {icon,el}=Shell;
// Keep identical to ACCESSION and PDB_ID in ProteinSources.
const ACCESSION=/^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;
const PDB_ID=/^[1-9][A-Za-z0-9]{3}$/;
const ONE={ALA:'A',ARG:'R',ASN:'N',ASP:'D',CYS:'C',GLN:'Q',GLU:'E',GLY:'G',HIS:'H',ILE:'I',LEU:'L',LYS:'K',MET:'M',PHE:'F',PRO:'P',SER:'S',THR:'T',TRP:'W',TYR:'Y',VAL:'V'};
// AlphaFold's own confidence bands (pLDDT, 0-100) and colours.
const BANDS=[{key:'vh',min:90,label:'Very high',range:'90 and above',colour:'#0053d6'},{key:'c',min:70,label:'Confident',range:'70 to 90',colour:'#65cbf3'},{key:'l',min:50,label:'Low',range:'50 to 70',colour:'#ffdb13'},{key:'vl',min:0,label:'Very low',range:'under 50',colour:'#ff7d45'}];
const bandOf=b=>BANDS.find(x=>b>=x.min)||BANDS[3];
const EXAMPLE='MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG'; // ubiquitin
const MAX_STRIP=3000,KEY='evidencelab.proteins.recent';

const viewer=StructureViewer.create($('viewerHost'),{rotate:true,onResidue:(a,extend)=>{
  if(!$('viewerHost').classList.contains('ready')||!$('mutations').hidden)return;
  const i=state.stripItems.findIndex(x=>x.chain===a.chain&&String(x.resi)===String(a.resi));
  if(i>=0){setCur(i,{scroll:true});if(i!==state.sel)select(i,extend)}
}});
const incoming=RunReview.context(new URLSearchParams(location.search));
const originalProject=incoming.project;
const state={kind:null,accession:null,name:'',details:null,source:null,pdbId:null,text:null,residues:[],colour:null,predicted:false,token:0,cur:-1,sel:-1};

/* ---------- small helpers ---------- */
const api=Shell.result;
const remember=item=>{
  let list=[];try{list=JSON.parse(localStorage.getItem(KEY))||[]}catch{}
  list=[item,...list.filter(x=>x.id!==item.id)].slice(0,6);
  try{localStorage.setItem(KEY,JSON.stringify(list))}catch{}
  renderRecent();
};
function setStage(kind,content){
  const box=$('stageState');box.className='stage-state'+(kind?' '+kind:'');box.replaceChildren(...(content?[content]:[]));
}
const stageMessage=(glyph,title,text,...actions)=>{
  const box=el('div');if(glyph){const g=el('div','glyph');g.append(icon(glyph));box.append(g)}
  if(title)box.append(el('h3',null,title));if(text)box.append(el('p',null,text));
  if(actions.length){const row=el('div','row');row.append(...actions);box.append(row)}
  return box;
};
const loading=text=>{const box=el('div');box.append(el('div','spin'),el('p',null,text));setStage('loading',box)};
const button=(text,fn,cls='btn')=>{const b=el('button',cls,text);b.type='button';b.onclick=fn;return b};
// Nothing is shown, so nothing that acts on a model stays available.
function hideModel(){
  Intelligence.clear();ResidueReview.close();
  document.dispatchEvent(new CustomEvent('protein:hidden'));
  $('viewerHost').classList.remove('ready');$('tools').hidden=true;$('legend').hidden=true;$('colourCtl').hidden=true;$('styleCtl').hidden=true;
  $('imageBtn').disabled=true;$('researchBtn').disabled=true;
  const a=$('pdbBtn');a.setAttribute('aria-disabled','true');a.tabIndex=-1;a.removeAttribute('href');a.removeAttribute('download');
}

/* ---------- lists ---------- */
function row(name,meta,onClick,current){
  const li=el('li'),b=el('button');b.type='button';b.append(el('span','n',name));if(meta)b.append(el('span','m',meta));
  if(current)b.setAttribute('aria-current','true');b.onclick=onClick;li.append(b);return li;
}
async function renderReference(){
  let catalog=[];try{catalog=await StructureViewer.catalog()}catch{}
  const list=$('refList');list.replaceChildren();
  for(const e of catalog)list.append(row(e.name,`${e.kind==='predicted'?'Predicted model':'Lab structure'} · ${e.id}`,()=>e.kind==='predicted'?openProtein(e.id,{source:'af'}):openPdb(e.id,{file:e.file,name:e.name})));
}
function renderRecent(){
  let items=[];try{items=JSON.parse(localStorage.getItem(KEY))||[]}catch{}
  $('recentHead').hidden=!items.length;const list=$('recentList');list.replaceChildren();
  for(const it of items)list.append(row(it.name,it.id,()=>it.type==='pdb'?openPdb(it.id,{name:it.name}):openProtein(it.id)));
}

/* ---------- find ---------- */
async function find(raw){
  const q=raw.trim();if(!q)return;
  $('matches').hidden=true;$('note').textContent='';
  if(ACCESSION.test(q.toUpperCase()))return openProtein(q.toUpperCase());
  if(PDB_ID.test(q)&&/[A-Za-z]/.test(q))return openPdb(q.toUpperCase());
  $('note').textContent='Searching UniProt…';
  const r=await api('/api/structures/search?q='+encodeURIComponent(q));
  if(!r.ok){$('note').textContent=r.status===400?r.data.message:'UniProt did not answer. Try again in a moment.';return}
  if(!r.data.length){$('note').textContent=`No reviewed UniProt entry matches "${q}". Try a gene name such as TP53, or a UniProt accession.`;return}
  if(r.data.length===1)return openProtein(r.data[0].accession);
  $('note').textContent=`${r.data.length} matches. Choose one.`;
  const list=$('matches');list.replaceChildren();
  for(const m of r.data)list.append(row(m.name,[m.gene,m.organism,`${m.length} aa`,m.pdbCount?`${m.pdbCount} lab structures`:'no lab structure'].filter(Boolean).join(' · '),()=>openProtein(m.accession)));
  list.hidden=false;
}

/* ---------- open a protein (UniProt entry) ---------- */
async function openProtein(accession,{source,pdb}={}){
  const mine=++state.token;hideModel();$('info').hidden=true;
  setSide('find');loading(`Looking up ${accession}…`);
  const r=await api('/api/structures/entry/'+encodeURIComponent(accession));
  if(mine!==state.token)return;
  if(!r.ok){
    setStage('',stageMessage('info',r.status===404?'No such protein':'Lookup failed',r.status===404?`UniProt has no entry ${accession}.`:(r.data?.message||'The lookup did not finish.'),button('Try again',()=>openProtein(accession,{source,pdb}))));
    return;
  }
  const d=r.data;Object.assign(state,{kind:'uniprot',accession:d.accession,name:d.name,details:d,text:null});
  remember({type:'uniprot',id:d.accession,name:d.name});
  const hasAf=!!d.alphaFold,hasPdb=d.pdbIds.length>0;
  setSourceSwitch(hasAf,hasPdb);
  fillPdbSelect(d.pdbIds);
  if(!hasAf&&!hasPdb){
    Object.assign(state,{pdbId:null,source:null,predicted:false,residues:[]});Intelligence.open(state,null);
    renderFacts();$('info').hidden=false;renderStrip(d.sequence.split('').map((c,i)=>({letter:c,resi:String(i+1),b:null,chain:''})),false);
    setStage('',stageMessage('info','No structure available',`${d.name} has neither a lab structure nor a predicted model. This is common for very large proteins and for proteins that were never studied.`,link('Open on UniProt','https://www.uniprot.org/uniprotkb/'+d.accession)));
    return;
  }
  const use=source==='pdb'&&hasPdb?'pdb':hasAf?'af':'pdb';
  await showStructure(use==='pdb'?{source:'pdb',id:d.pdbIds.includes(pdb)?pdb:d.pdbIds[0]}:{source:'af',id:d.accession},mine);
}
const link=(text,href)=>{const a=el('a','btn',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};

/* ---------- open a PDB entry directly ---------- */
async function openPdb(id,{file,name}={}){
  const mine=++state.token;hideModel();$('info').hidden=true;setSide('find');loading(`Loading ${id}…`);
  const r=await api('/api/structures/pdb/'+encodeURIComponent(id));
  if(mine!==state.token)return;
  // Only a 404 means the entry does not exist: a service outage said "no such entry" about perfectly real structures.
  if(!r.ok&&!file){setStage('',r.status===404
    ?stageMessage('info','No such PDB entry',`The Protein Data Bank has no entry ${id}.`)
    :stageMessage('info','Lookup failed',r.data?.message||'The structure service did not answer.',button('Try again',()=>openPdb(id,{file,name}))));return}
  const info=r.ok?r.data:{id,title:name||id,method:'',resolution:null};
  Object.assign(state,{kind:'pdb',accession:null,name:name||info.title,details:{pdbInfo:info,pdbIds:[id]},text:null});
  remember({type:'pdb',id,name:name||info.title});
  setSourceSwitch(false,false);$('pdbSelect').hidden=true;
  await showStructure({source:'pdb',id,file},mine);
}

/* ---------- fold a pasted sequence ---------- */
async function fold(raw){
  const mine=++state.token;hideModel();$('info').hidden=true;
  loading('Predicting the structure. This takes a few seconds, up to a minute for long sequences.');
  const r=await api('/api/structures/fold',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sequence:raw})});
  if(mine!==state.token)return;
  if(!r.ok){
    const msg=r.status===400||r.status===429?r.data.message:'The folding service did not answer. Try again later.';
    setStage('',stageMessage('info',r.status===400?'Check the sequence':'Could not fold',msg));return;
  }
  Object.assign(state,{kind:'fold',accession:null,name:'Your sequence',details:{fold:r.data},source:'fold',pdbId:null});
  setSourceSwitch(false,false);$('pdbSelect').hidden=true;
  await draw(mine,{entry:{text:r.data.pdb,kind:'predicted'},downloadName:'folded-sequence.pdb'});
}

/* ---------- show one structure ---------- */
async function showStructure({source,id,file},mine=++state.token){
  state.source=source;state.pdbId=source==='pdb'?id:null;
  $('srcAf').setAttribute('aria-pressed',String(source==='af'));$('srcPdb').setAttribute('aria-pressed',String(source==='pdb'));
  if(source==='pdb'&&state.kind==='uniprot')$('pdbSelect').value=id;
  $('pdbSelect').hidden=!(source==='pdb'&&state.kind==='uniprot'&&state.details.pdbIds.length>1);
  loading(`Loading ${source==='af'?'the predicted model of '+id:id}…`);hideModel();
  const entry={source,id,file,kind:source==='af'?'predicted':'experimental'};
  if(!await draw(mine,{entry,downloadName:(source==='af'?'AF-'+id:id)+'.pdb',retry:()=>showStructure({source,id,file},++state.token)}))return;
  if(mine===state.token){
    history.replaceState(null,'',state.kind==='uniprot'?`?id=${state.accession}&source=${source}${source==='pdb'?'&pdb='+id:''}`:state.kind==='pdb'?`?id=${id}&source=pdb`:location.pathname);
    const url=new URL(location.href);
    if(originalProject)url.searchParams.set('project',originalProject);
    if(incoming.runId&&state.source==='pdb'&&state.pdbId===incoming.pdb){
      url.searchParams.set('runId',incoming.runId);
      if(incoming.chain)url.searchParams.set('chain',incoming.chain);
    }
    history.replaceState(null,'',url);
  }
}
// Fetches (when the entry has no text), draws and then fills the page. Returns true when the model is showing.
async function draw(mine,{entry,downloadName,retry}){
  const predicted=entry.kind==='predicted';state.predicted=predicted;
  const colours=predicted?['confidence','secondary structure','chain','rainbow']:['secondary structure','chain','rainbow'];
  const labels={confidence:'Confidence','secondary structure':'Secondary structure',chain:'Chain',rainbow:'Rainbow'};
  const palette=$('colourSelect');palette.replaceChildren(...colours.map(c=>{const o=el('option',null,labels[c]);o.value=c;return o}));
  state.colour=StructureViewer.defaultColour(entry.kind);palette.value=state.colour;$('styleSelect').value='cartoon';
  let result;
  try{result=await viewer.load(entry)}
  catch(err){
    if(mine!==state.token)return false;
    Intelligence.open(state,null);renderFacts();$('info').hidden=false;
    const again=button('Try again',retry||(()=>draw(mine,{entry,downloadName})));
    setStage('',err.code==='webgl'
      ?stageMessage('info','WebGL is turned off','The 3D view needs WebGL. Turn on hardware acceleration in your browser settings.',link('How to fix','https://get.webgl.org/troubleshooting'))
      :err.code==='file'?stageMessage('info','Could not load the structure',err.message,again)
      :stageMessage('info','Could not draw the structure','The 3D viewer failed on this file.',again));
    return false;
  }
  if(!result||mine!==state.token)return false;
  state.text=result.text;state.computedSecondary=!!result.computedSecondary;state.residues=viewer.residues();state.cur=-1;state.sel=-1;
  setStage('');$('viewerHost').classList.add('ready');$('tools').hidden=false;
  $('colourCtl').hidden=false;$('styleCtl').hidden=false;
  renderLegend();renderFacts();renderStrip(state.residues.map(r=>({letter:ONE[r.resn]||'X',resi:r.resi,b:r.b,chain:r.chain})),predicted);$('info').hidden=false;
  enableActions(downloadName);
  viewer.resize();
  // Other panels on the page (the mutation check) listen for this; they get the viewer and what is showing.
  document.dispatchEvent(new CustomEvent('protein:shown',{detail:{viewer,kind:state.kind,source:state.source,accession:state.accession,name:state.name,details:state.details,residues:state.residues}}));
  Intelligence.open(state,i=>{setCur(i,{scroll:true});if(state.sel!==i)select(i)});
  const saved=ResidueReview.restore(state);
  if(saved>=0){setCur(saved,{scroll:true});select(saved,false,ResidueReview.endIndex(state,saved))}
  return true;
}

/* ---------- details, legend, sequence ---------- */
function shares(){
  const n=state.residues.length||1,c={vh:0,c:0,l:0,vl:0};
  for(const r of state.residues)c[bandOf(r.b).key]++;
  return BANDS.map(b=>({...b,share:c[b.key]/n}));
}
const pct=x=>(x*100).toFixed(x>0&&x<.1?1:0)+'%';
function renderLegend(){
  const box=$('legend');
  // Where the file carried no HELIX or SHEET records, the ribbons come from this page's own calculation, not from the
  // deposited structure or a published assignment. Say so wherever that colouring is on screen.
  if(state.computedSecondary&&state.colour==='secondary structure'){
    box.replaceChildren(el('b',null,'Secondary structure'),
      el('div','item','Helices and strands calculated from the model\u2019s backbone angles. This file states none, so the assignment is computed, not experimental.'));
    box.hidden=false;return;
  }
  if(!state.predicted||state.colour!=='confidence'){box.hidden=true;return}
  const s=shares();box.replaceChildren(el('b',null,'Confidence (pLDDT)'));
  const bar=el('div','bar');for(const b of s){const seg=el('span');seg.style.cssText=`width:${b.share*100}%;background:${b.colour}`;bar.append(seg)}box.append(bar);
  for(const b of s){const it=el('div','item'),sw=el('span','sw');sw.style.background=b.colour;it.append(sw,el('span',null,`${b.label}, ${b.range}`),el('span','pc',pct(b.share)));box.append(it)}
  box.hidden=false;
}
function fact(dl,k,v){if(v===''||v==null)return;dl.append(el('dt',null,k));const dd=el('dd');if(v instanceof Node)dd.append(v);else dd.textContent=v;dl.append(dd)}
function renderFacts(){
  const root=$('facts');root.className='facts';root.replaceChildren();
  const d=state.details||{},dl=el('dl');
  const kind=el('span','kind'+(state.predicted?' predicted':''),state.kind==='fold'?'Predicted by ESMFold':state.predicted?'Predicted model':state.source==='pdb'||state.kind==='pdb'?'Lab structure':'No structure');
  root.append(kind,el('h3',null,state.name));
  if(state.kind==='uniprot'){
    root.append(el('p','sub',[d.gene,d.organism].filter(Boolean).join(' · ')));
    fact(dl,'Length',`${d.length} amino acids`);
    const a=el('a',null,d.accession);a.href='https://www.uniprot.org/uniprotkb/'+d.accession;a.target='_blank';a.rel='noopener noreferrer';fact(dl,'UniProt',a);
    if(d.alphaFold)fact(dl,'Model confidence',`${d.alphaFold.mean.toFixed(1)} on average`);
    fact(dl,'Lab structures',d.pdbIds.length?`${d.pdbIds.length} in the Protein Data Bank`:'none');
  }else if(state.kind==='fold'){
    fact(dl,'Length',`${d.fold.length} amino acids`);fact(dl,'Confidence',`${d.fold.meanConfidence.toFixed(1)} on average`);fact(dl,'Model','ESMFold v1 (Meta)');
  }
  if(state.source==='pdb'||state.kind==='pdb'){
    const p=state.kind==='pdb'?d.pdbInfo:state.pdbInfoCache;
    if(p){fact(dl,'PDB entry',p.id);fact(dl,'Method',p.method?p.method.toLowerCase().replace(/^./,c=>c.toUpperCase()):'');fact(dl,'Resolution',p.resolution?p.resolution+' Å':'');if(state.kind==='uniprot')fact(dl,'Title',p.title)}
  }
  root.append(dl,el('p','caution',state.predicted?'A computer prediction, not a measured structure. Check the confidence colours before trusting a region.':state.source==='pdb'||state.kind==='pdb'?'A measured structure from the Protein Data Bank.':''));
  if(state.source==='pdb'&&state.kind==='uniprot'&&state.pdbId&&!(state.pdbInfoCache&&state.pdbInfoCache.id===state.pdbId))loadPdbInfo(state.pdbId);
}
async function loadPdbInfo(id){
  const r=await api('/api/structures/pdb/'+encodeURIComponent(id));
  if(r.ok&&state.pdbId===id){state.pdbInfoCache=r.data;renderFacts()}
}
function renderStrip(items,predicted){
  const strip=$('strip');strip.replaceChildren();state.stripItems=items;
  $('stripHead').textContent=predicted?'Sequence, coloured by confidence':'Sequence';
  const frag=document.createDocumentFragment();let chain=null;
  items.slice(0,MAX_STRIP).forEach((it,i)=>{
    if(it.chain&&it.chain!==chain){chain=it.chain;if(items.some(x=>x.chain!==it.chain))frag.append(el('span','chain','Chain '+chain))}
    const s=el('span',predicted&&it.b!=null?'b-'+bandOf(it.b).key:'',it.letter);s.dataset.i=i;frag.append(s);
  });
  strip.append(frag);
  if(items.length>MAX_STRIP)strip.append(el('span','chain',`+${items.length-MAX_STRIP} more`));
  $('readout').textContent=items.length?'Select a residue. Shift-click a second residue to extend the selection.':'';
}
const stripSpan=i=>$('strip').querySelector(`[data-i="${i}"]`);
function readout(i){
  const it=state.stripItems?.[i];if(!it)return;
  const conf=state.predicted&&it.b!=null?` · confidence ${Number(it.b).toFixed(1)} (${bandOf(it.b).label.toLowerCase()})`:'';
  $('readout').textContent=`Residue ${it.resi}${it.chain?' (chain '+it.chain+')':''} · ${it.letter}${conf}`;
}
function setCur(i,{scroll}={}){
  stripSpan(state.cur)?.classList.remove('cur');state.cur=i;const s=stripSpan(i);if(!s)return;s.classList.add('cur');if(scroll)s.scrollIntoView({block:'nearest'});readout(i);
}
function select(i,extend=false,end=i){
  if(extend&&state.sel>=0&&i!==state.sel){
    const anchor=state.anchor??state.sel;
    if(state.stripItems[anchor].chain!==state.stripItems[i].chain){
      $('readout').textContent='Choose both ends on the same chain.';return;
    }
    end=Math.max(anchor,i);i=Math.min(anchor,i);
  }else state.anchor=i;
  strip.querySelectorAll('.in-range').forEach(el=>el.classList.remove('in-range'));
  stripSpan(state.sel)?.classList.remove('sel');
  if((state.sel===i&&end===i)||!state.stripItems?.[i]||!state.residues.length){state.sel=-1;viewer.highlight(null);ResidueReview.close();return}
  state.sel=i;stripSpan(i)?.classList.add('sel');const it=state.stripItems[i];const range=state.stripItems.slice(i,end+1);
  if(range.length>1){
    for(let k=i;k<=end;k++)stripSpan(k)?.classList.add('in-range');
    viewer.highlightRange(range);
  }else viewer.highlight(it.resi,it.chain);
  ResidueReview.open(state,it,()=>select(i),range);
}

/* ---------- controls ---------- */
function setSide(mode){
  const find=mode==='find';
  $('paneFind').hidden=!find;$('paneFold').hidden=find;
  $('tabFind').setAttribute('aria-selected',String(find));$('tabFold').setAttribute('aria-selected',String(!find));
}
function setSourceSwitch(hasAf,hasPdb){
  const both=hasAf&&hasPdb;
  $('sourceSwitch').hidden=!both;$('srcAf').disabled=!hasAf;$('srcPdb').disabled=!hasPdb;
}
function fillPdbSelect(ids){
  const s=$('pdbSelect');s.replaceChildren(...ids.map(id=>{const o=el('option',null,id);o.value=id;return o}));
  s.hidden=true;
}
function enableActions(downloadName){
  const a=$('pdbBtn'),blob=new Blob([state.text],{type:'text/plain'});
  if(a.dataset.url)URL.revokeObjectURL(a.dataset.url);
  a.dataset.url=a.href=URL.createObjectURL(blob);a.download=downloadName;a.removeAttribute('aria-disabled');a.tabIndex=0;
  $('imageBtn').disabled=false;$('researchBtn').disabled=!state.accession;
}
$('findForm').addEventListener('submit',e=>{e.preventDefault();find($('q').value)});
$('tabFind').onclick=()=>setSide('find');$('tabFold').onclick=()=>{setSide('fold');$('seq').focus()};
$('exampleSeq').onclick=()=>{$('seq').value=EXAMPLE;countSeq()};
function cleanSeq(raw){return raw.split(/\r?\n/).filter(l=>!l.startsWith('>')).join('').replace(/[\s\d]/g,'').toUpperCase()}
function countSeq(){
  const n=cleanSeq($('seq').value).length,bad=/[^ACDEFGHIKLMNPQRSTVWY]/.test(cleanSeq($('seq').value));
  $('seqCount').textContent=!n?'10 to 400 amino acids':bad?'Only the 20 standard amino acid letters are allowed':`${n} amino acids${n<10?' (at least 10 needed)':n>400?' (at most 400)':''}`;
}
$('seq').addEventListener('input',countSeq);
$('foldForm').addEventListener('submit',async e=>{e.preventDefault();$('foldBtn').disabled=true;try{await fold($('seq').value)}finally{$('foldBtn').disabled=false}});
$('srcAf').onclick=()=>state.details?.alphaFold&&showStructure({source:'af',id:state.accession},++state.token);
$('srcPdb').onclick=()=>state.details?.pdbIds?.length&&showStructure({source:'pdb',id:$('pdbSelect').value||state.details.pdbIds[0]},++state.token);
$('pdbSelect').onchange=()=>showStructure({source:'pdb',id:$('pdbSelect').value},++state.token);
$('colourSelect').onchange=async()=>{state.colour=$('colourSelect').value;await viewer.setColour(state.colour);renderLegend()};
$('styleSelect').onchange=()=>viewer.setStyle($('styleSelect').value);
$('tools').addEventListener('click',e=>{
  const b=e.target.closest('[data-tool]');if(!b)return;
  if(b.dataset.tool==='reset')viewer.reset();
  if(b.dataset.tool==='rotate'){const p=viewer.togglePause();b.replaceChildren(icon(p?'play':'pause'));b.title=b.ariaLabel=p?'Resume rotation':'Pause rotation'}
  if(b.dataset.tool==='full'){document.fullscreenElement?document.exitFullscreen():$('stage').requestFullscreen?.()}
});
document.addEventListener('fullscreenchange',()=>viewer.resize());
$('imageBtn').onclick=()=>{
  const url=viewer.image();if(!url)return;
  const a=el('a');a.href=url;a.download=(state.accession||state.pdbId||'structure')+'.png';a.click();
};
$('projectBtn').onclick=()=>{
  const params=new URLSearchParams(location.search);
  if(incoming.runId&&state.source==='pdb'&&state.pdbId===incoming.pdb){
    location.href=RunReview.url('protein-research',incoming);return;
  }
  if(originalProject){location.href='/app/protein-research?project='+encodeURIComponent(originalProject);return}
  const lab=new URLSearchParams({protein:params.get('id')||state.accession||'',source:params.get('source')||''});
  if(state.source==='pdb'&&state.pdbId)lab.set('pdb',state.pdbId);
  if(state.kind==='uniprot'&&state.accession)lab.set('acc',state.accession);
  if(state.residues?.[state.sel]?.chain)lab.set('chain',state.residues[state.sel].chain);
  location.href='/app/protein-research?'+lab;
};
$('researchBtn').onclick=()=>{
  if(!state.accession)return;
  const d=state.details;
  const q=`What is known about ${d.name}${d.gene?' ('+d.gene+')':''} in ${d.organism}, UniProt ${d.accession}? Summarise its function, its structure and any disease associations.`;
  location.href='/app/agent?q='+encodeURIComponent(q);
};
const strip=$('strip');
strip.addEventListener('mouseover',e=>{const s=e.target.closest('[data-i]');if(s)readout(Number(s.dataset.i))});
strip.addEventListener('click',e=>{const s=e.target.closest('[data-i]');if(s){setCur(Number(s.dataset.i));select(Number(s.dataset.i),e.shiftKey)}});
strip.addEventListener('focus',()=>{if(state.cur<0)setCur(0)});
strip.addEventListener('keydown',e=>{
  const n=Math.min(state.stripItems?.length||0,MAX_STRIP);if(!n)return;
  const cols=Math.max(1,Math.floor((strip.clientWidth-8)/17));
  const move={ArrowRight:1,ArrowLeft:-1,ArrowDown:cols,ArrowUp:-cols,Home:-1e9,End:1e9}[e.key];
  if(move!==undefined){e.preventDefault();setCur(Math.max(0,Math.min(n-1,(state.cur<0?0:state.cur)+move)),{scroll:true})}
  else if(e.key==='Enter'||e.key===' '){e.preventDefault();select(state.cur<0?0:state.cur,e.shiftKey)}
});

/* ---------- start ---------- */
$('modeMutations').addEventListener('click',()=>{if(state.sel>=0)select(state.sel)});
function start(){
  renderReference();renderRecent();
  const p=new URLSearchParams(location.search),id=(p.get('id')||'').trim(),q=(p.get('q')||'').trim();
  if(id&&ACCESSION.test(id.toUpperCase()))return openProtein(id.toUpperCase(),{source:p.get('source'),pdb:p.get('pdb')});
  if(id&&PDB_ID.test(id)){
    const token=state.token;
    return StructureViewer.catalog().catch(()=>[]).then(list=>{
      if(token===state.token)return openPdb(id.toUpperCase(),list.find(x=>x.id===id.toUpperCase()));
    });
  }
  if(q){$('q').value=q;find(q);return}
  const box=el('div');const g=el('div','glyph');g.append(icon('protein'));
  box.append(g,el('h3',null,'Find a protein'),el('p',null,'Search by name, gene, UniProt or PDB ID to see its predicted model or a lab structure in 3D. Or fold your own sequence.'));
  for(const [label,fn] of [['Tumour protein p53',()=>openProtein('P04637')],['Human insulin',()=>openProtein('P01308')],['Green fluorescent protein',()=>openProtein('P42212')]]){const b=el('button','suggest',label);b.type='button';b.onclick=fn;box.append(b)}
  setStage('',box);
}
start();
})();
