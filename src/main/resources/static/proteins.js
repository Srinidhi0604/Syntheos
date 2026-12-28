/* Protein structures page: find a protein, see its AlphaFold model or a lab structure in 3D, or fold a pasted sequence.
   3D drawing is StructureViewer (structure-viewer.js); AlphaFold DB metadata, coordinates and PAE come from
   ProteinStructureController (/api/proteins/..., /api/structures/{id}/...). */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const {icon,el}=Shell;
const AF=window.AlphaFoldView;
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
const state={kind:null,accession:null,name:'',details:null,source:null,pdbId:null,text:null,residues:[],colour:null,predicted:false,token:0,cur:-1,sel:-1,
  models:[],model:null,modelMeta:null,selectedModelId:null,pae:null,paeSource:null,stripItems:[],overlay:[],overlayWarning:'',confGeom:null,paeGeom:null};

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
const link=(text,href)=>{const a=el('a','btn',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
// Nothing is shown, so nothing that acts on a model stays available.
function hideModel(){
  Intelligence.clear();ResidueReview.close();
  document.dispatchEvent(new CustomEvent('protein:hidden'));
  $('viewerHost').classList.remove('ready');$('tools').hidden=true;$('legend').hidden=true;$('colourCtl').hidden=true;$('styleCtl').hidden=true;
  $('imageBtn').disabled=true;$('researchBtn').disabled=true;$('saveRefBtn').disabled=true;
  $('modelSelect').hidden=true;
  $('confPanel').hidden=true;$('paePanel').hidden=true;$('paeCanvas').hidden=true;$('paeLegend').hidden=true;$('paeReadout').hidden=true;
  $('paeEmpty').hidden=true;$('paeEmpty').replaceChildren();$('paeNote').textContent='';
  $('mutationOverlay').hidden=true;$('mutationOverlay').replaceChildren();
  state.model=null;state.modelMeta=null;state.selectedModelId=null;state.pae=null;state.paeSource=null;
  state.confGeom=null;state.paeGeom=null;state.overlay=[];state.overlayWarning='';
  state.residues=[];state.stripItems=[];state.cur=-1;state.sel=-1;state.range=null;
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
  let r;try{r=await api('/api/proteins/resolve?q='+encodeURIComponent(q))}catch{r={ok:false,status:0,data:{message:'UniProt did not answer. Try again in a moment.'}}}
  if(!r.ok){$('note').textContent=r.status===400?(r.data?.message||'Check the search term.'):(r.data?.message||'UniProt did not answer. Try again in a moment.');return}
  const d=r.data||{};
  if(d.state==='resolved'&&d.resolved)return openProtein(d.resolved.accession);
  if(d.state==='no-match'||d.state==='no-entry'){$('note').textContent=d.message||`No reviewed UniProt entry matches "${q}". Try a gene name such as TP53, or a UniProt accession.`;return}
  const matches=Array.isArray(d.matches)?d.matches:[];
  if(!matches.length){$('note').textContent=d.message||`No reviewed UniProt entry matches "${q}".`;return}
  if(matches.length===1)return openProtein(matches[0].accession);
  $('note').textContent=`${matches.length} matches. Choose one.`;
  const list=$('matches');list.replaceChildren();
  for(const m of matches)list.append(row(m.name,[m.gene,m.organism,`${m.length} aa`,m.pdbCount?`${m.pdbCount} lab structures`:'no lab structure'].filter(Boolean).join(' · '),()=>openProtein(m.accession)));
  list.hidden=false;
}

/* ---------- open a protein (UniProt entry) ---------- */
async function openProtein(accession,{source,pdb,model}={}){
  const mine=++state.token;hideModel();$('info').hidden=true;
  state.models=[];state.model=null;state.modelMeta=null;state.selectedModelId=null;
  setSide('find');loading(`Looking up ${accession}…`);
  let r;try{r=await api('/api/proteins/'+encodeURIComponent(accession)+'/predictions')}catch{r={ok:false,status:0,data:{message:'The protein service could not be reached.'}}}
  if(mine!==state.token)return;
  if(!r.ok){
    const title=r.status===404?'No such protein':r.status===400?'Check the accession':'Lookup failed';
    const msg=r.status===400?(r.data?.message||'The accession is not a canonical UniProt accession.'):(r.data?.message||'The lookup did not finish.');
    setStage('',stageMessage('info',title,msg,button('Try again',()=>openProtein(accession,{source,pdb,model}))));
    return;
  }
  const listing=r.data||{},d=listing.protein;
  if(!d){
    Object.assign(state,{kind:null,accession:accession.toUpperCase(),name:accession.toUpperCase(),details:null,source:null,pdbId:null,predicted:false,residues:[],models:[],model:null,modelMeta:null});
    setStage('',stageMessage('info','No such protein',listing.message||`UniProt has no entry ${accession}.`,link('Open on UniProt','https://www.uniprot.org/uniprotkb/'+encodeURIComponent(accession.toUpperCase()))));
    return;
  }
  Object.assign(state,{kind:'uniprot',accession:d.accession,name:d.name,details:d,text:null,models:Array.isArray(listing.models)?listing.models:[],model:null,modelMeta:null,pae:null,paeSource:null,pdbId:null});
  remember({type:'uniprot',id:d.accession,name:d.name});
  const pdbIds=Array.isArray(d.pdbIds)?d.pdbIds:[];
  const hasAf=state.models.length>0,hasPdb=pdbIds.length>0;
  setSourceSwitch(hasAf,hasPdb);
  fillPdbSelect(pdbIds);
  if(!hasAf&&!hasPdb){
    Object.assign(state,{pdbId:null,source:null,predicted:false,residues:[]});
    Intelligence.open(state,null);
    renderFacts();$('info').hidden=false;
    const seq=d.sequence||'';
    renderStrip(seq.split('').map((c,i)=>({letter:c,resi:String(i+1),b:null,plddt:null,sequenceIndex:i+1,chain:''})),false);
    renderLegend();renderConfidencePanel();renderMutationOverlay();
    setStage('',stageMessage('info','No structure available',listing.message||`${d.name} has neither a lab structure nor a predicted model. This is common for very large proteins and for proteins that were never studied.`,link('Open on UniProt','https://www.uniprot.org/uniprotkb/'+d.accession)));
    return;
  }
  const use=source==='pdb'&&hasPdb?'pdb':hasAf?'af':'pdb';
  if(use==='pdb'){
    const id=pdbIds.includes(pdb)?pdb:pdbIds[0];
    await showStructure({source:'pdb',id},mine);
  }else{
    const chosen=state.models.find(m=>m.id===model||m.modelEntityId===model||m.modelIdentifier===model)||state.models.find(m=>!m.providerId||m.providerId==='GDM')||state.models[0];
    await showAlphaFoldModel(chosen,mine);
  }
}

/* ---------- open a PDB entry directly ---------- */
async function openPdb(id,{file,name}={}){
  const mine=++state.token;hideModel();$('info').hidden=true;setSide('find');loading(`Loading ${id}…`);
  state.models=[];state.selectedModelId=null;
  let r;try{r=await api('/api/structures/pdb/'+encodeURIComponent(id))}catch{r={ok:false,status:0,data:{}}}
  if(mine!==state.token)return;
  // Only a 404 means the entry does not exist: a service outage said "no such entry" about perfectly real structures.
  if(!r.ok&&!file){setStage('',r.status===404
    ?stageMessage('info','No such PDB entry',`The Protein Data Bank has no entry ${id}.`)
    :stageMessage('info','Lookup failed',r.data?.message||'The structure service did not answer.',button('Try again',()=>openPdb(id,{file,name}))));return}
  const info=r.ok?r.data:{id,title:name||id,method:'',resolution:null};
  Object.assign(state,{kind:'pdb',accession:null,name:name||info.title,details:{pdbInfo:info,pdbIds:[id]},text:null,model:null,modelMeta:null,pae:null,paeSource:null});
  remember({type:'pdb',id,name:name||info.title});
  setSourceSwitch(false,false);$('pdbSelect').hidden=true;
  await showStructure({source:'pdb',id,file},mine);
}

/* ---------- fold a pasted sequence ---------- */
async function fold(raw){
  const mine=++state.token;hideModel();$('info').hidden=true;
  state.models=[];state.selectedModelId=null;
  loading('Predicting the structure. This takes a few seconds, up to a minute for long sequences.');
  let r;try{r=await api('/api/structures/fold',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sequence:raw})})}catch{r={ok:false,status:0,data:{message:'The folding service did not answer. Try again later.'}}}
  if(mine!==state.token)return;
  if(!r.ok){
    const msg=r.status===400||r.status===429?r.data.message:'The folding service did not answer. Try again later.';
    setStage('',stageMessage('info',r.status===400?'Check the sequence':'Could not fold',msg));return;
  }
  Object.assign(state,{kind:'fold',accession:null,name:'Your sequence',details:{fold:r.data},source:'fold',pdbId:null,model:null,modelMeta:null,pae:null,paeSource:null});
  setSourceSwitch(false,false);$('pdbSelect').hidden=true;
  await draw(mine,{entry:{text:r.data.pdb,kind:'predicted'},downloadName:'folded-sequence.pdb'});
}

/* ---------- AlphaFold DB model ---------- */
function renderModelSelect(){
  const s=$('modelSelect');
  if(!s)return;
  const models=state.models||[];
  s.replaceChildren(...models.map(m=>{
    const label=['Model v'+(m.modelVersion||'?'),m.providerId||m.toolUsed||'AlphaFold DB',m.modelEntityId||m.modelIdentifier||m.id].filter(Boolean).join(' · ');
    const o=el('option',null,label);o.value=m.id;return o;
  }));
  const show=state.source==='af'&&models.length>1;
  s.hidden=!show;
  if(state.model&&state.model.id)s.value=state.model.id;
}
async function showAlphaFoldModel(model,mine){
  if(!model)return;
  hideModel();
  state.source='af';state.pdbId=null;state.predicted=true;state.model=model;state.modelMeta=null;state.selectedModelId=model.id;state.pae=null;state.paeSource=null;
  $('srcAf').setAttribute('aria-pressed','true');$('srcPdb').setAttribute('aria-pressed','false');
  $('pdbSelect').hidden=true;
  loading(`Loading AlphaFold DB model v${model.modelVersion||'?'} for ${state.accession}…`);
  let metaR;try{metaR=await api('/api/structures/'+encodeURIComponent(model.id)+'/metadata')}catch{metaR={ok:false,status:0,data:{message:'The structure metadata could not be reached.'}}}
  if(mine!==state.token)return;
  if(!metaR.ok){
    state.modelMeta=model;
    Intelligence.open(state,null);renderFacts();$('info').hidden=false;
    const msg=metaR.data?.message||'The structure metadata did not load.';
    setStage('',stageMessage('info','Could not load the model',msg,button('Try again',()=>showAlphaFoldModel(model,++state.token))));
    return;
  }
  const meta=metaR.data;state.model=meta;state.modelMeta=meta;state.selectedModelId=meta.id;
  renderModelSelect();
  if(!meta.coordinates||!meta.coordinates.available){
    Intelligence.open(state,null);renderFacts();$('info').hidden=false;
    if(meta.sequence){
      renderStrip(meta.sequence.split('').map((c,i)=>({letter:c,resi:String(i+1),b:null,plddt:null,sequenceIndex:i+1,chain:''})),true);
      renderLegacyConfidenceFromMeta(meta);renderConfidencePanel();renderMutationOverlay();
    }
    setupPae(mine,meta);
    setStage('',stageMessage('info','No coordinates available',meta.coordinates?.message||'This AlphaFold DB record has no downloadable coordinates.'));
    return;
  }
  let text;
  try{
    const url=meta.coordinates.internalUrl||`/api/structures/${encodeURIComponent(meta.id)}/coordinates`;
    const res=await fetch(url);
    if(!res.ok){
      let msg='AlphaFold DB coordinates could not be loaded.';
      try{const j=await res.json();if(j&&j.message)msg=j.message}catch{}
      throw new Error(msg);
    }
    text=await res.text();
  }catch(err){
    if(mine!==state.token)return;
    Intelligence.open(state,null);renderFacts();$('info').hidden=false;
    setStage('',stageMessage('info','Could not load coordinates',err.message||'AlphaFold DB coordinates could not be loaded.',button('Try again',()=>showAlphaFoldModel(model,++state.token))));
    return;
  }
  if(mine!==state.token)return;
  const entry={source:'af',id:meta.id,text,kind:'predicted'};
  const ok=await draw(mine,{entry,downloadName:`AF-${state.accession}-${meta.modelVersion?'v'+meta.modelVersion:'model'}.pdb`,retry:()=>showAlphaFoldModel(model,++state.token),metadata:meta});
  if(!ok||mine!==state.token)return;
  const url=new URL(location.href);
  url.searchParams.set('id',state.accession);url.searchParams.set('source','af');
  url.searchParams.delete('pdb');url.searchParams.set('model',meta.id);
  if(originalProject)url.searchParams.set('project',originalProject);
  history.replaceState(null,'',url);
}
function renderLegacyConfidenceFromMeta(meta){
  // Used only when coordinates are unavailable but the listing already has average confidence.
  state.residues=[];renderLegend();
}

/* ---------- show one structure ---------- */
async function showStructure({source,id,file},mine=++state.token){
  state.source=source;state.pdbId=source==='pdb'?id:null;
  if(source==='pdb'){state.model=null;state.modelMeta=null;state.pae=null;state.paeSource=null;state.selectedModelId=null}
  $('srcAf').setAttribute('aria-pressed',String(source==='af'));$('srcPdb').setAttribute('aria-pressed',String(source==='pdb'));
  if(source==='pdb'&&state.kind==='uniprot')$('pdbSelect').value=id;
  $('pdbSelect').hidden=!(source==='pdb'&&state.kind==='uniprot'&&(state.details?.pdbIds||[]).length>1);
  renderModelSelect();
  loading(`Loading ${source==='af'?'the predicted model of '+id:id}…`);hideModel();
  const entry={source,id,file,kind:source==='af'?'predicted':'experimental'};
  if(!await draw(mine,{entry,downloadName:(source==='af'?'AF-'+id:id)+'.pdb',retry:()=>showStructure({source,id,file},++state.token)}))return;
  if(mine===state.token){
    const url=new URL(location.href);
    if(state.kind==='uniprot'){url.searchParams.set('id',state.accession);url.searchParams.set('source','pdb');url.searchParams.set('pdb',id);url.searchParams.delete('model')}
    else if(state.kind==='pdb'){url.searchParams.set('id',id);url.searchParams.set('source','pdb');url.searchParams.delete('model')}
    else url.search='';
    if(originalProject)url.searchParams.set('project',originalProject);
    if(incoming.runId&&state.source==='pdb'&&state.pdbId===incoming.pdb){
      url.searchParams.set('runId',incoming.runId);
      if(incoming.chain)url.searchParams.set('chain',incoming.chain);
    }
    history.replaceState(null,'',url);
  }
}
// Fetches (when the entry has no text), draws and then fills the page. Returns true when the model is showing.
async function draw(mine,{entry,downloadName,retry,metadata}){
  const predicted=entry.kind==='predicted';state.predicted=predicted;
  const meta=metadata||state.modelMeta;
  const hasConfidence=predicted&&(!meta||!meta.confidence||meta.confidence.available);
  const colours=hasConfidence?['confidence','secondary structure','chain','rainbow']:['secondary structure','chain','rainbow'];
  const labels={confidence:'Confidence','secondary structure':'Secondary structure',chain:'Chain',rainbow:'Rainbow'};
  const palette=$('colourSelect');palette.replaceChildren(...colours.map(c=>{const o=el('option',null,labels[c]);o.value=c;return o}));
  state.colour=hasConfidence?StructureViewer.defaultColour(entry.kind):'secondary structure';palette.value=state.colour;$('styleSelect').value='cartoon';
  let result;
  try{result=await viewer.load(entry)}
  catch(err){
    if(mine!==state.token)return false;
    Intelligence.open(state,null);renderFacts();$('info').hidden=false;
    const again=button('Try again',retry||(()=>draw(mine,{entry,downloadName})));
    setStage('',err.code==='webgl'
      ?stageMessage('info','WebGL is turned off','The 3D view needs WebGL. Turn on hardware acceleration in your browser settings.',link('How to fix','https://getwebgl.org/troubleshooting'))
      :err.code==='file'?stageMessage('info','Could not load the structure',err.message,again)
      :stageMessage('info','Could not draw the structure','The 3D viewer failed on this file.',again));
    return false;
  }
  if(!result||mine!==state.token)return false;
  state.text=result.text;state.computedSecondary=!!result.computedSecondary;state.residues=viewer.residues();state.cur=-1;state.sel=-1;state.range=null;
  setStage('');$('viewerHost').classList.add('ready');$('tools').hidden=false;
  $('colourCtl').hidden=false;$('styleCtl').hidden=false;
  const stripItems=predicted&&meta&&Array.isArray(meta.residues)&&meta.residues.length
    ?meta.residues.map(r=>({letter:r.aa||'X',resi:String(r.resi),b:r.plddt,plddt:r.plddt,chain:r.chain||'',sequenceIndex:r.sequenceIndex,insertionCode:r.insertionCode}))
    :state.residues.map(r=>({letter:ONE[r.resn]||'X',resi:String(r.resi),b:r.b,plddt:r.b,chain:r.chain||'',sequenceIndex:null}));
  renderFacts();
  renderStrip(stripItems,predicted);
  renderModelSelect();
  renderLegend();
  renderConfidencePanel();
  renderMutationOverlay();
  setupPae(mine,meta);
  $('info').hidden=false;
  enableActions(downloadName);
  viewer.resize();
  // Other panels on the page (the mutation check) listen for this; they get the viewer and what is showing.
  document.dispatchEvent(new CustomEvent('protein:shown',{detail:{viewer,kind:state.kind,source:state.source,accession:state.accession,name:state.name,details:state.details,residues:state.residues,model:meta,models:state.models,pae:state.pae,confidence:meta?.confidence,mapping:meta?.mapping}}));
  Intelligence.open(state,i=>{setCur(i,{scroll:true});if(state.sel!==i)select(i)});
  const saved=ResidueReview.restore(state);
  if(saved>=0){setCur(saved,{scroll:true});select(saved,false,ResidueReview.endIndex(state,saved))}
  return true;
}

/* ---------- details, legend, sequence ---------- */
const {checkIdSafe}=ProteinsLogic;
const confidenceResidues=()=>ProteinsLogic.confidenceResidues(state);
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
  const summary=AF.summarize(confidenceResidues());
  if(!summary.available){box.hidden=true;return}
  const count=summary.count||1;
  const bands=[{...BANDS[0],share:(summary.counts['very-high']||0)/count},{...BANDS[1],share:(summary.counts.confident||0)/count},{...BANDS[2],share:(summary.counts.low||0)/count},{...BANDS[3],share:(summary.counts['very-low']||0)/count}];
  box.replaceChildren(el('b',null,'Confidence (pLDDT)'));
  const bar=el('div','bar');for(const b of bands){const seg=el('span');seg.style.cssText=`width:${b.share*100}%;background:${b.colour}`;bar.append(seg)}box.append(bar);
  for(const b of bands){const it=el('div','item'),sw=el('span','sw');sw.style.background=b.colour;it.append(sw,el('span',null,`${b.label}, ${b.range}`),el('span','pc',pct(b.share)));box.append(it)}
  box.hidden=false;
}
function fact(dl,k,v){if(v===''||v==null)return;dl.append(el('dt',null,k));const dd=el('dd');if(v instanceof Node)dd.append(v);else dd.textContent=v;dl.append(dd)}
function renderFacts(){
  const root=$('facts');root.className='facts';root.replaceChildren();
  const d=state.details||{},dl=el('dl'),meta=state.modelMeta;
  let kindText=state.kind==='fold'?'Predicted by ESMFold (not AlphaFold DB)':state.source==='af'||(state.kind==='uniprot'&&state.predicted)?'AlphaFold DB — predicted':state.source==='pdb'||state.kind==='pdb'?'RCSB PDB — experimental':'No structure';
  const kind=el('span','kind'+(state.predicted?' predicted':''),kindText);
  root.append(kind);
  if(state.overlay.length)root.append(el('span','kind overlay','Wild-type reference with mutation overlay'));
  root.append(el('h3',null,state.name));
  if(state.kind==='uniprot'){
    root.append(el('p','sub',[d.gene,d.organism].filter(Boolean).join(' · ')));
    fact(dl,'Length',`${d.length} amino acids`);
    const a=el('a',null,d.accession);a.href='https://www.uniprot.org/uniprotkb/'+encodeURIComponent(d.accession);a.target='_blank';a.rel='noopener noreferrer';fact(dl,'UniProt',a);
    if(meta){
      const provider=meta.provenance?.provider||'AlphaFold Protein Structure Database';
      fact(dl,'Source',provider);
      fact(dl,'Model',[meta.providerId?meta.providerId:null,meta.modelVersion?'version '+meta.modelVersion:'version unknown',meta.modelEntityId?`model ${meta.modelEntityId}`:null].filter(Boolean).join(' · '));
      if(meta.coverage&&(meta.coverage.start!=null||meta.coverage.end!=null))fact(dl,'Modeled range',`${meta.coverage.start??'?'}–${meta.coverage.end??'?'}`);
      const conf=meta.confidence;
      if(conf)fact(dl,'Model confidence',conf.available&&Number.isFinite(conf.mean)?`${Number(conf.mean).toFixed(1)} mean pLDDT (prediction confidence, not stability)`:'No confidence data');
      else if(meta.metric&&Number.isFinite(meta.metric.meanPlddt))fact(dl,'Model confidence',`${Number(meta.metric.meanPlddt).toFixed(1)} mean pLDDT (prediction confidence, not stability)`);
      const pae=meta.pae;
      if(pae)fact(dl,'PAE',pae.available===true?'Available':pae.availability==='unknown'?'Availability unknown':'Not provided for this model');
      const co=meta.coordinates;
      if(co&&co.available)fact(dl,'Coordinates',`PDB${co.size?` · ${Math.max(1,Math.round(co.size/1024))} KB`:''}${meta.cached?' · cached copy':''}`);
      if(meta.retrievedAt)fact(dl,'Retrieved',new Date(meta.retrievedAt).toLocaleString());
      const provUrl=meta.provenance?.sourceRecordUrl;
      if(provUrl&&checkIdSafe(provUrl)){const pa=el('a',null,'AlphaFold DB record');pa.href=provUrl;pa.target='_blank';pa.rel='noopener noreferrer';fact(dl,'Provenance',pa)}
    }else if(d.alphaFold){
      fact(dl,'Model confidence',`${d.alphaFold.mean.toFixed(1)} on average`);
    }
    fact(dl,'Lab structures',(d.pdbIds||[]).length?`${d.pdbIds.length} in the Protein Data Bank`:'none');
  }else if(state.kind==='fold'){
    fact(dl,'Length',`${d.fold.length} amino acids`);fact(dl,'Confidence',`${d.fold.meanConfidence.toFixed(1)} on average`);fact(dl,'Model','ESMFold v1 (Meta)');
    fact(dl,'Fold source','ESM Atlas / ESMFold');
  }
  if(state.source==='pdb'||state.kind==='pdb'){
    const p=state.kind==='pdb'?d.pdbInfo:state.pdbInfoCache;
    if(p){fact(dl,'PDB entry',p.id);fact(dl,'Method',p.method?p.method.toLowerCase().replace(/^./,c=>c.toUpperCase()):'');fact(dl,'Resolution',p.resolution?p.resolution+' Å':'');if(state.kind==='uniprot')fact(dl,'Title',p.title)}
  }
  let caution;
  if(state.overlay.length||state.overlayWarning)caution='Wild-type reference with mutation overlay. The marker shows where a proposed change would be; no mutant structure was predicted. Contacts, clashes and annotated active or catalytic sites are not evaluated.';
  else if(state.predicted)caution='A computer prediction, not a measured structure. pLDDT is prediction confidence, not stability; PAE is predicted aligned error, not a measured displacement.';
  else if(state.source==='pdb'||state.kind==='pdb')caution='A measured structure from the Protein Data Bank.';
  else caution='';
  root.append(dl,el('p','caution',caution));
  if(state.source==='pdb'&&state.kind==='uniprot'&&state.pdbId&&!(state.pdbInfoCache&&state.pdbInfoCache.id===state.pdbId))loadPdbInfo(state.pdbId);
}
async function loadPdbInfo(id){
  const r=await api('/api/structures/pdb/'+encodeURIComponent(id));
  if(r.ok&&state.pdbId===id){state.pdbInfoCache=r.data;renderFacts()}
}
function renderStrip(items,predicted){
  const strip=$('strip');strip.replaceChildren();state.stripItems=items;
  $('stripHead').textContent=predicted?'Sequence, coloured by pLDDT confidence':'Sequence';
  const frag=document.createDocumentFragment();let chain=null,prevSeq=null;
  items.slice(0,MAX_STRIP).forEach((it,i)=>{
    if(it.chain&&it.chain!==chain){chain=it.chain;if(items.some(x=>x.chain!==it.chain))frag.append(el('span','chain','Chain '+chain))}
    if(predicted&&prevSeq!=null&&it.sequenceIndex!=null&&it.sequenceIndex-prevSeq>1){
      const gap=el('span','chain gap',`… ${it.sequenceIndex-prevSeq-1} missing`);
      gap.title=`${it.sequenceIndex-prevSeq-1} residue(s) not present in this model`;
      frag.append(gap);
    }
    const val=AF.valueOf(it);
    const s=el('span',predicted&&val!=null&&val>0?'b-'+bandOf(val).key:'',it.letter);
    s.dataset.i=i;frag.append(s);
    if(it.sequenceIndex!=null)prevSeq=it.sequenceIndex;
  });
  strip.append(frag);
  if(items.length>MAX_STRIP)strip.append(el('span','chain',`+${items.length-MAX_STRIP} more`));
  $('readout').textContent=items.length?'Select a residue. Shift-click a second residue to extend the selection.':'';
  applyStripMarkers();
}
const stripSpan=i=>$('strip').querySelector(`[data-i="${i}"]`);
const matchesMarker=(it,m)=>it&&m&&(it.sequenceIndex!=null&&m.position!=null?Number(it.sequenceIndex)===Number(m.position):String(it.resi)===String(m.position));
function applyStripMarkers(){
  const strip=$('strip');
  strip.querySelectorAll('[data-i]').forEach(sp=>{
    const it=state.stripItems[Number(sp.dataset.i)];
    const marker=state.overlay.find(m=>matchesMarker(it,m));
    sp.classList.toggle('mut-marker',!!marker);
    if(marker)sp.title=`${marker.code} — proposed mutation marker; not structurally validated`;
    else sp.removeAttribute('title');
  });
}
function readout(i){
  const it=state.stripItems?.[i];if(!it)return;
  const val=AF.valueOf(it);
  const conf=state.predicted&&val!=null&&val>0?` · pLDDT ${Number(val).toFixed(1)} (${bandOf(val).label.toLowerCase()})`:'';
  const position=it.sequenceIndex!=null?`sequence position ${it.sequenceIndex} (PDB residue ${it.resi})`:`residue ${it.resi}`;
  const src=state.source==='af'?'AlphaFold DB predicted model':state.source==='fold'?'ESMFold predicted model':state.source==='pdb'?'RCSB PDB experimental structure':'';
  const marker=state.overlay.find(m=>matchesMarker(it,m));
  $('readout').textContent=`Residue ${position}${it.chain?' · chain '+it.chain:''} · ${it.letter}${conf}${src?' · '+src:''}${marker?` · ${marker.code} proposed marker (not structurally validated)`:''}`;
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
  if((state.sel===i&&end===i)||!state.stripItems?.[i]||!state.residues.length){state.sel=-1;state.range=null;viewer.highlight(null);ResidueReview.close();return}
  state.sel=i;stripSpan(i)?.classList.add('sel');const it=state.stripItems[i];const range=state.stripItems.slice(i,end+1);
  state.range=range; // what ProteinFocus.clear() puts back after a peek
  if(range.length>1){
    for(let k=i;k<=end;k++)stripSpan(k)?.classList.add('in-range');
    viewer.highlightRange(range);
  }else viewer.highlight(it.resi,it.chain);
  ResidueReview.open(state,it,()=>select(i),range);
}

/* Text → 3D. A source snippet anywhere on the page asks for one canonical sequence position to be shown.
   A peek never changes the selection or the annotation form: clear() puts the selected highlight and readout back. */
let peeking=false;
window.ProteinFocus={
  peek(position){
    if(peeking)this.clear();
    // The same guard the viewer's own residue clicks use: the mutation overlay owns the highlight while it is open.
    if(!$('viewerHost').classList.contains('ready')||!$('mutations').hidden||!state.stripItems?.length)return false;
    // Only a residue this file has mapped to the canonical sequence. On a structure with no mapping a hover does
    // nothing at all, rather than pointing at whichever residue happens to carry that number.
    const i=state.stripItems.findIndex(x=>x.sequenceIndex!=null&&Number(x.sequenceIndex)===Number(position));
    if(i<0)return false;
    const it=state.stripItems[i];
    peeking=true;stripSpan(i)?.classList.add('peek'); // no scrollIntoView: a hover must never move the page under the pointer
    readout(i);viewer.highlight(it.resi,it.chain);
    return true;
  },
  clear(){
    if(!peeking)return;
    peeking=false;
    $('strip').querySelectorAll('.peek').forEach(el=>el.classList.remove('peek'));
    const range=state.range;
    if(range?.length>1)viewer.highlightRange(range);
    else if(range?.length===1)viewer.highlight(range[0].resi,range[0].chain);
    else viewer.highlight(null);
    if(state.cur>=0)readout(state.cur);
    else $('readout').textContent=state.stripItems?.length?'Select a residue. Shift-click a second residue to extend the selection.':'';
  }
};

/* ---------- confidence panel ---------- */
function renderConfidencePanel(){
  const box=$('confPanel'),canvas=$('confCanvas'),readoutBox=$('confReadout'),note=$('confNote');
  if(!state.predicted){box.hidden=true;return}
  box.hidden=false;
  const meta=state.modelMeta;
  const residues=confidenceResidues();
  const summary=AF.summarize(residues);
  const available=meta&&meta.confidence?meta.confidence.available:summary.available;
  if(!available){
    canvas.hidden=true;readoutBox.hidden=false;
    $('confNote').textContent='';
    $('confHead').textContent='pLDDT confidence';
    readoutBox.textContent='No confidence data in this model. pLDDT values were unavailable or all zero, so confidence colours are not shown.';
    state.confGeom=null;
    return;
  }
  canvas.hidden=false;readoutBox.hidden=false;
  $('confHead').textContent='pLDDT confidence';
  note.textContent=`Mean ${summary.mean} · ${summary.count} of ${residues.length} modeled residues · higher is more confident. pLDDT is prediction confidence, not stability or a B-factor.`;
  readoutBox.textContent='Hover or focus the plot to read a residue. Click to select it in 3D.';
  drawConfidencePlot();
  bindConfidenceEvents();
}
function drawConfidencePlot(){
  const canvas=$('confCanvas');if(!canvas||canvas.hidden)return;
  const residues=confidenceResidues().filter(r=>Number.isFinite(AF.valueOf(r))&&AF.valueOf(r)>0);
  if(!residues.length){state.confGeom=null;return}
  const wrap=canvas.parentElement;
  const w=Math.max(240,Math.min(680,wrap?.clientWidth||520));
  const h=132,dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);canvas.style.width=w+'px';canvas.style.height=h+'px';
  const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  const left=34,top=10,right=10,bottom=20,plotW=w-left-right,plotH=h-top-bottom;
  const cssVar=(name,fallback)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;
  const ink=cssVar('--ink','#1c2521'),muted=cssVar('--muted','#75827c'),line=cssVar('--line','rgba(0,0,0,.14)');
  const yFor=v=>top+plotH*(1-Math.max(0,Math.min(100,v))/100);
  const xFor=i=>left+(residues.length<=1?plotW/2:plotW*i/(residues.length-1));
  // Confidence bands behind the line.
  const bands=[{min:90,max:100,colour:'rgba(0,83,214,.18)'},{min:70,max:90,colour:'rgba(101,203,243,.22)'},{min:50,max:70,colour:'rgba(255,219,19,.20)'},{min:0,max:50,colour:'rgba(255,125,69,.16)'}];
  for(const b of bands){const y1=yFor(b.max),y2=yFor(b.min);c.fillStyle=b.colour;c.fillRect(left,y1,plotW,y2-y1)}
  c.strokeStyle=line;c.lineWidth=1;c.strokeRect(left,top,plotW,plotH);
  c.font='10px ui-monospace,Menlo,monospace';c.fillStyle=muted;c.textAlign='right';c.textBaseline='middle';
  for(const tick of [0,50,70,90,100]){const y=yFor(tick);c.fillText(String(tick),left-5,y);if(tick!==0&&tick!==100){c.beginPath();c.moveTo(left,y);c.lineTo(left+plotW,y);c.strokeStyle=line;c.lineWidth=.6;c.stroke()}}
  // Line and points.
  c.beginPath();let started=false;
  for(let i=0;i<residues.length;i++){
    const v=AF.valueOf(residues[i]);const x=xFor(i),y=yFor(v);
    if(!started){c.moveTo(x,y);started=true}else c.lineTo(x,y);
  }
  c.strokeStyle=ink;c.lineWidth=1.5;c.stroke();
  const pointR=residues.length>400?1.2:2;
  for(let i=0;i<residues.length;i++){
    const v=AF.valueOf(residues[i]);const x=xFor(i),y=yFor(v);
    c.beginPath();c.arc(x,y,pointR,0,Math.PI*2);c.fillStyle=bandOf(v).colour;c.fill();
  }
  // Current selection marker.
  const selIt=state.sel>=0?state.stripItems[state.sel]:null;
  if(selIt){
    const idx=residues.findIndex(r=>String(r.resi)===String(selIt.resi)&&r.chain===selIt.chain&&(selIt.sequenceIndex==null||r.sequenceIndex===selIt.sequenceIndex));
    if(idx>=0){const x=xFor(idx);c.strokeStyle=ink;c.lineWidth=1.2;c.beginPath();c.moveTo(x,top);c.lineTo(x,top+plotH);c.stroke()}
  }
  state.confGeom={residues,left,top,plotW,plotH,w,h,pointR};
  canvas.setAttribute('aria-label',`Per-residue pLDDT confidence plot for ${residues.length} modeled residues, mean ${AF.summarize(residues).mean}. Use left and right arrow keys to select a residue.`);
}
function confPointAt(ev){
  const g=state.confGeom,canvas=$('confCanvas');if(!g)return null;
  const r=canvas.getBoundingClientRect(),x=ev.clientX-r.left;
  if(x<g.left-8||x>g.left+g.plotW+8)return null;
  const ratio=Math.max(0,Math.min(1,(x-g.left)/g.plotW));
  const idx=Math.round(ratio*(g.residues.length-1));
  return {idx,residue:g.residues[idx]};
}
function showConfReadout(residue){
  if(!residue)return;
  const v=AF.valueOf(residue);
  const position=residue.sequenceIndex!=null?`sequence position ${residue.sequenceIndex}`:`residue ${residue.resi}`;
  $('confReadout').textContent=`Residue ${position} · chain ${residue.chain||'—'} · ${residue.letter} · pLDDT ${v.toFixed(1)} (${bandOf(v).label.toLowerCase()})`;
}
function selectResidueByKey(key){
  const g=state.confGeom;if(!g)return;
  let idx=g.residues.findIndex(r=>state.sel>=0&&state.stripItems[state.sel]&&String(r.resi)===String(state.stripItems[state.sel].resi)&&r.chain===state.stripItems[state.sel].chain);
  if(idx<0)idx=0;
  const stripIndex=state.stripItems.findIndex(x=>String(x.resi)===String(g.residues[idx].resi)&&x.chain===g.residues[idx].chain&&(g.residues[idx].sequenceIndex==null||x.sequenceIndex===g.residues[idx].sequenceIndex));
  if(stripIndex>=0){setCur(stripIndex,{scroll:true});select(stripIndex)}
}
let confBound=false;
function bindConfidenceEvents(){
  const canvas=$('confCanvas');if(!canvas||confBound)return;confBound=true;
  canvas.addEventListener('mousemove',e=>{const p=confPointAt(e);if(p)showConfReadout(p.residue)});
  canvas.addEventListener('mouseleave',()=>{if(!state.confGeom)return;$('confReadout').textContent='Hover or focus the plot to read a residue. Click to select it in 3D.'});
  canvas.addEventListener('click',e=>{const p=confPointAt(e);if(!p)return;const key=p.residue;const idx=state.stripItems.findIndex(x=>String(x.resi)===String(key.resi)&&x.chain===key.chain&&(key.sequenceIndex==null||x.sequenceIndex===key.sequenceIndex));if(idx>=0){setCur(idx,{scroll:true});select(idx)}});
  canvas.addEventListener('keydown',e=>{
    const g=state.confGeom;if(!g)return;
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      e.preventDefault();
      let idx=g.residues.findIndex(r=>state.sel>=0&&state.stripItems[state.sel]&&String(r.resi)===String(state.stripItems[state.sel].resi)&&r.chain===state.stripItems[state.sel].chain);
      if(idx<0)idx=0;idx=Math.max(0,Math.min(g.residues.length-1,idx+(e.key==='ArrowRight'?1:-1)));
      const stripIndex=state.stripItems.findIndex(x=>String(x.resi)===String(g.residues[idx].resi)&&x.chain===g.residues[idx].chain&&(g.residues[idx].sequenceIndex==null||x.sequenceIndex===g.residues[idx].sequenceIndex));
      if(stripIndex>=0){setCur(stripIndex,{scroll:true});select(stripIndex)}showConfReadout(g.residues[idx]);
    }else if(e.key==='Enter'||e.key===' '){e.preventDefault();selectResidueByKey()}
  });
}

/* ---------- predicted aligned error ---------- */
async function setupPae(mine,meta){
  const panel=$('paePanel'),canvas=$('paeCanvas'),legend=$('paeLegend'),readoutBox=$('paeReadout'),note=$('paeNote'),empty=$('paeEmpty');
  if(state.source!=='af'||!meta||!meta.pae){panel.hidden=true;return}
  panel.hidden=false;canvas.hidden=true;legend.hidden=true;readoutBox.hidden=true;empty.hidden=true;empty.replaceChildren();
  state.pae=null;state.paeGeom=null;state.paeSource=null;
  const pae=meta.pae;
  if(pae.available!==true){
    note.textContent=pae.availability==='unknown'?'PAE availability unknown for this model.':'PAE not provided for this model.';
    empty.hidden=false;empty.textContent=pae.message||(pae.availability==='unknown'?'The provider listed a PAE URL that could not be verified.':'No PAE matrix is available for this model.');
    return;
  }
  note.textContent='Loading PAE matrix…';
  const url=pae.internalUrl||`/api/structures/${encodeURIComponent(meta.id)}/pae`;
  let r;try{r=await api(url)}catch{r={ok:false,status:0,data:{message:'The PAE matrix could not be reached.'}}}
  if(mine!==state.token||state.modelMeta!==meta)return;
  if(!r.ok){
    const msg=r.status===404?(r.data?.message||'PAE not provided for this model.'):(r.data?.message||'The PAE matrix could not be loaded.');
    note.textContent=msg;empty.hidden=false;empty.textContent='';empty.append(button('Try again',()=>setupPae(++state.token,meta)));
    return;
  }
  const raw=r.data;
  if(!raw||!Array.isArray(raw.pae)||!raw.pae.length){note.textContent='PAE data was empty or unreadable.';empty.hidden=false;empty.textContent='No usable PAE matrix was returned.';return}
  const down=AF.downsample(raw.pae,260);
  if(!down){note.textContent='PAE data was not a square numeric matrix.';empty.hidden=false;empty.textContent='No usable PAE matrix was returned.';return}
  state.pae=raw;state.paeSource={url,units:raw.units||'Å',description:raw.description||''};
  canvas.hidden=false;legend.hidden=false;readoutBox.hidden=false;
  const n=raw.size||raw.pae.length;const labels=Array.isArray(raw.residueNumbers)?raw.residueNumbers:[];
  state.paeGeom={raw,down,labels,selected:null,hover:null};
  const base=raw.description||'Predicted aligned error from AlphaFold DB. Larger values mean greater predicted uncertainty in the relative position of two residues; this is not a measured displacement or molecular dynamics.';
  note.textContent=down.method==='max'
    ?`${base} Downsampled from ${down.sourceSize}×${down.sourceSize} to ${down.size}×${down.size} for display using the maximum in each cell; the raw matrix is unchanged.`
    :base;
  readoutBox.textContent='Hover or focus the heatmap to read a residue pair. Click or press Enter to select the row residue in 3D.';
  renderPaeLegend();drawPae();bindPaeEvents();
}
function paeBinLabel(g,index){
  const starts=g.down.binStarts;if(!starts||index<0||index>=g.down.size)return '?';
  const a=starts[index],b=Math.max(a,starts[index+1]-1);
  const la=g.labels[a]!=null?String(g.labels[a]):String(a+1),lb=g.labels[b]!=null?String(g.labels[b]):String(b+1);
  return la===lb?la:`${la}–${lb}`;
}
function renderPaeLegend(){
  const box=$('paeLegend');box.replaceChildren();
  const max=AF.paeDomain(state.paeGeom.raw).domain;
  const ramp=el('div','pae-ramp');
  ramp.style.background='linear-gradient(90deg,#1a6ba0 0%,#65bed6 25%,#ffde59 50%,#f49042 75%,#bd2d26 100%)';
  const ticks=el('div','pae-ticks');
  const mid=(max/2).toFixed(1);
  ticks.append(el('span',null,'0 Å'),el('span',null,`${mid} Å`),el('span',null,`${max.toFixed(1)} Å`));
  box.append(el('b',null,'Predicted aligned error (Å)'),ramp,ticks,el('small',null,'Blue = lower predicted error; red = higher. Not a measured displacement.'));
}
function drawPae(){
  const canvas=$('paeCanvas'),g=state.paeGeom;if(!canvas||canvas.hidden||!g)return;
  const wrap=canvas.parentElement;
  const size=Math.max(220,Math.min(460,wrap?.clientWidth||400));
  const dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(size*dpr);canvas.height=Math.round(size*dpr);canvas.style.width=size+'px';canvas.style.height=size+'px';
  const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,size,size);
  const left=40,top=28,right=8,bottom=32,plotW=size-left-right,plotH=size-top-bottom;
  const m=g.down.size,mSize=Math.max(1,g.down.matrix.length);
  const cellW=plotW/mSize,cellH=plotH/mSize;
  const cssVar=(name,fallback)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;
  const muted=cssVar('--muted','#75827c'),ink=cssVar('--ink','#1c2521'),line=cssVar('--line','rgba(0,0,0,.14)');
  const domain=AF.paeDomain(g.raw).domain;
  for(let i=0;i<mSize;i++){
    const row=g.down.matrix[i];
    for(let j=0;j<mSize;j++){
      const v=row?.[j];
      c.fillStyle=Number.isFinite(v)?AF.paeColor(v,domain):'rgba(128,128,128,.15)';
      c.fillRect(left+j*cellW,top+i*cellH,Math.ceil(cellW)+.5,Math.ceil(cellH)+.5);
    }
  }
  c.strokeStyle=line;c.lineWidth=1;c.strokeRect(left,top,plotW,plotH);
  c.font='10px ui-monospace,Menlo,monospace';c.fillStyle=muted;
  const ticks=Math.min(7,mSize);c.textBaseline='bottom';
  for(let t=0;t<ticks;t++){
    const k=Math.round(t*(mSize-1)/Math.max(1,ticks-1)),x=left+(k+.5)*cellW;
    c.textAlign='center';c.fillText(paeBinLabel(g,k),x,top-6);
  }
  c.textBaseline='middle';c.textAlign='right';
  for(let t=0;t<ticks;t++){
    const k=Math.round(t*(mSize-1)/Math.max(1,ticks-1)),y=top+(k+.5)*cellH;
    c.fillText(paeBinLabel(g,k),left-6,y);
  }
  c.textAlign='center';c.textBaseline='top';c.fillText('Scored residue',left+plotW/2,size-16);
  c.save();c.translate(12,top+plotH/2);c.rotate(-Math.PI/2);c.textBaseline='middle';c.fillText('Aligned residue',0,0);c.restore();
  const boxOf=(idx)=>({x:left+idx.j*cellW,y:top+idx.i*cellH,w:cellW,h:cellH});
  if(g.hover){const b=boxOf(g.hover);c.strokeStyle=ink;c.lineWidth=1;c.strokeRect(b.x,b.y,b.w,b.h)}
  if(g.selected){const b=boxOf(g.selected);c.strokeStyle=ink;c.lineWidth=2;c.strokeRect(b.x-.5,b.y-.5,b.w+1,b.h+1)}
  g.left=left;g.top=top;g.cellW=cellW;g.cellH=cellH;g.mSize=mSize;
  const first=g.labels[0]||'1',last=g.labels[(g.down.sourceSize||g.down.size)-1]||String(g.down.sourceSize||g.down.size);
  canvas.setAttribute('aria-label',`Predicted aligned error heatmap for residues ${first} to ${last}, ${g.down.sourceSize} by ${g.down.sourceSize}${g.down.method==='max'?`, shown downsampled to ${g.down.size} by ${g.down.size}`:''}. Use arrow keys to move and Enter to select the row residue in 3D.`);
}
function paeCellAt(ev){
  const canvas=$('paeCanvas'),g=state.paeGeom;if(!g)return null;
  const r=canvas.getBoundingClientRect(),x=ev.clientX-r.left,y=ev.clientY-r.top;
  if(x<g.left||y<g.top||x>=g.left+g.cellW*g.mSize||y>=g.top+g.cellH*g.mSize)return null;
  return {i:Math.min(g.mSize-1,Math.max(0,Math.floor((y-g.top)/g.cellH))),j:Math.min(g.mSize-1,Math.max(0,Math.floor((x-g.left)/g.cellW)))};
}
function paeDescribe(cell){
  const g=state.paeGeom;if(!g||!cell)return '';
  const row=paeBinLabel(g,cell.i),col=paeBinLabel(g,cell.j);
  const v=g.down.matrix[cell.i]?.[cell.j];
  const val=Number.isFinite(v)?`${v.toFixed(1)} Å`:'no value';
  if(g.down.method==='max')return `Residues ${row} × ${col}: maximum ${val} predicted aligned error in this display bin (downsampled from ${g.down.sourceSize}×${g.down.sourceSize} for display). Not a measured displacement.`;
  return `Residue ${row} × ${col}: ${val} predicted aligned error. Larger means more uncertainty; not a measured displacement.`;
}
function paeSelectCell(cell){
  const g=state.paeGeom;if(!g||!cell)return;
  g.selected={i:cell.i,j:cell.j};
  $('paeReadout').textContent=paeDescribe(cell);
  drawPae();
  const rawI=g.down.binStarts[cell.i]??cell.i;
  const residue=AF.paeResidue(state.modelMeta,rawI,g.raw.size||g.raw.pae.length);
  if(residue){
    const idx=state.stripItems.findIndex(x=>String(x.resi)===String(residue.resi)&&x.chain===residue.chain&&(residue.sequenceIndex==null||x.sequenceIndex===residue.sequenceIndex||String(x.resi)===String(residue.sequenceIndex)));
    if(idx>=0){setCur(idx,{scroll:true});select(idx)}
  }
}
let paeBound=false;
function bindPaeEvents(){
  const canvas=$('paeCanvas');if(!canvas||paeBound)return;paeBound=true;
  canvas.addEventListener('mousemove',e=>{const g=state.paeGeom;if(!g)return;g.hover=paeCellAt(e);drawPae();if(g.hover)$('paeReadout').textContent=paeDescribe(g.hover)});
  canvas.addEventListener('mouseleave',()=>{const g=state.paeGeom;if(!g)return;g.hover=null;drawPae()});
  canvas.addEventListener('click',e=>{const cell=paeCellAt(e);if(cell)paeSelectCell(cell)});
  canvas.addEventListener('keydown',e=>{
    const g=state.paeGeom;if(!g)return;
    const base=g.selected||{i:0,j:0};
    const next={...base};
    if(e.key==='ArrowRight'){next.j=Math.min(g.mSize-1,next.j+1)}
    else if(e.key==='ArrowLeft'){next.j=Math.max(0,next.j-1)}
    else if(e.key==='ArrowDown'){next.i=Math.min(g.mSize-1,next.i+1)}
    else if(e.key==='ArrowUp'){next.i=Math.max(0,next.i-1)}
    else if(e.key==='Enter'||e.key===' '){e.preventDefault();paeSelectCell(base);return}
    else return;
    e.preventDefault();g.selected=next;$('paeReadout').textContent=paeDescribe(next);drawPae();
  });
}

/* ---------- mutation overlay (events from mutations.js) ---------- */
function renderMutationOverlay(){
  const box=$('mutationOverlay');box.replaceChildren();
  const has=state.overlay.length||state.overlayWarning;
  if(!has){box.hidden=true;return}
  box.hidden=false;
  const head=el('div','ov-head');
  head.append(el('b',null,'Wild-type reference with mutation overlay'));
  if(state.overlay.length){
    for(const m of state.overlay){
      const b=el('button','mut-marker-btn',`${m.code} — proposed; not structurally validated`);
      b.type='button';b.title='Show this residue in the wild-type reference';
      b.onclick=()=>focusMarker(m);head.append(b);
    }
  }
  box.append(head);
  if(state.overlayWarning){const p=el('p','ov-warning',state.overlayWarning);p.setAttribute('role','alert');box.append(p)}
  box.append(el('p','ov-note','The marker shows where a proposed change would be; no mutant structure has been predicted. Contacts, clashes and annotated active or catalytic sites: not evaluated (no validated annotation source loaded).'));
}
function focusMarker(m){
  if(!m)return;
  const idx=state.stripItems.findIndex(it=>matchesMarker(it,m));
  if(idx<0)return;
  if($('mutations').hidden){setCur(idx,{scroll:true});select(idx)}
  else{const it=state.stripItems[idx];setCur(idx,{scroll:true});viewer.highlight(it.resi,it.chain)}
}
function applyMutationEvent(detail){
  if(!detail||state.kind!=='uniprot'||!state.accession)return;
  if(String(detail.accession||'').toUpperCase()!==state.accession)return;
  if(state.source!=='af'||!state.modelMeta)return;
  const code=detail.variant||`${detail.wild||''}${detail.position??''}${detail.mutant||''}`;
  const check=AF.validateMutation(state.modelMeta,{position:detail.position,wild:detail.wild,chain:detail.chain});
  if(!check.ok){
    state.overlay=[];state.overlayWarning=`${code} marker not placed: ${check.reason}`;
    applyStripMarkers();renderMutationOverlay();renderFacts();return;
  }
  const marker={code,position:Number(detail.position),wild:detail.wild,mutant:detail.mutant,chain:check.residue.chain,resi:String(check.residue.resi)};
  state.overlay=[marker];state.overlayWarning='';
  applyStripMarkers();renderMutationOverlay();renderFacts();focusMarker(marker);
}
document.addEventListener('protein:mutation',e=>applyMutationEvent(e.detail));
document.addEventListener('protein:mutation-clear',()=>{
  state.overlay=[];state.overlayWarning='';applyStripMarkers();renderMutationOverlay();renderFacts();
});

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
  $('saveRefBtn').disabled=!['af','pdb'].includes(state.source);
}
function currentStructure(){
  if(!['af','pdb'].includes(state.source))return null;
  const meta=state.modelMeta||{},sel=state.sel>=0?state.stripItems[state.sel]:null;
  const model=state.source==='pdb'?state.pdbId:(state.accession||meta.uniprotAccession||meta.id);
  if(!model)return null;
  return{source:state.source,kind:state.source==='af'?'predicted':'experimental',model,
    internalId:state.source==='af'?(meta.id||state.selectedModelId||null):null,
    accession:state.source==='af'?(state.accession||meta.uniprotAccession||null):null,
    modelIdentifier:state.source==='af'?(meta.modelIdentifier||meta.id||null):state.pdbId,
    modelVersion:state.source==='af'?(meta.modelVersion||null):null,
    provider:state.source==='af'?(meta.provenance?.provider||'AlphaFold Protein Structure Database'):'RCSB Protein Data Bank',
    name:String(state.name||meta.description||state.accession||state.pdbId||'').slice(0,300),
    chain:sel?.chain||null,residue:sel?String(sel.resi):null,letter:sel?.letter||null,selectedAt:new Date().toISOString()};
}
async function projectJson(url,options){
  const r=await fetch(url,options),data=await r.json().catch(()=>null);
  if(!r.ok)throw Error(r.status===409?'Project changed in another tab. Close this dialog and try again.':
    r.status===400?'The project could not be saved. Check the title and reference.':'The project service did not answer. Try again.');
  return data;
}
let refDialogProject=null;
$('saveRefBtn').onclick=async()=>{
  const ref=currentStructure();if(!ref)return;
  const form=$('saveRefForm'),select=form.elements.project;
  refDialogProject=ref;$('saveRefStatus').textContent='';$('saveRefStatus').replaceChildren();
  $('saveRefAbout').textContent='Saves this exact structure source and version on a Protein Lab project. It does not create a mutant structure.';
  select.replaceChildren(new Option('Create a new project',''));
  try{
    const list=await projectJson('/api/protein-projects');
    for(const p of list)select.add(new Option(p.title,p.id));
  }catch(e){$('saveRefStatus').textContent=e.message}
  const preferred=originalProject&&[...select.options].some(o=>o.value===originalProject)?originalProject:'';
  select.value=preferred;$('saveRefNewTitle').hidden=!!preferred;
  form.elements.title.value=preferred?'':(state.name||ref.model).slice(0,160);
  if(!preferred)form.elements.title.value=form.elements.title.value.trim();
  $('saveRefDialog').showModal();
};
$('saveRefForm').elements.project.onchange=e=>{
  const has=!!e.target.value;$('saveRefNewTitle').hidden=has;
};
$('saveRefClose').onclick=$('saveRefCancel').onclick=()=>$('saveRefDialog').close();
$('saveRefForm').onsubmit=async e=>{
  e.preventDefault();if(!refDialogProject)return;
  const form=$('saveRefForm'),select=form.elements.project,title=form.elements.title.value.trim();
  const status=$('saveRefStatus'),btn=$('saveRefSubmit');
  if(!select.value&&!title){status.textContent='Enter a title for the new project.';return}
  btn.disabled=true;status.textContent='Saving…';
  try{
    const id=select.value||crypto.randomUUID();
    const p=select.value?await projectJson('/api/protein-projects/'+encodeURIComponent(id)):
      {id,revision:0,title,protein:refDialogProject.model,source:refDialogProject.source,report:'',question:'',entries:[]};
    if(!p.protein)p.protein=refDialogProject.model;if(!p.source)p.source=refDialogProject.source;
    p.structure=refDialogProject;
    const saved=await projectJson('/api/protein-projects/'+encodeURIComponent(id),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
    status.textContent='Saved to '+saved.title+' (revision '+saved.revision+').';
    const a=el('a',null,' Open Protein Lab');a.href='/app/protein-research?project='+encodeURIComponent(saved.id);status.append(a);
    select.replaceChildren(new Option(saved.title,saved.id));select.value=saved.id;$('saveRefNewTitle').hidden=true;
  }catch(err){status.textContent=err.message}
  finally{btn.disabled=false}
};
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
$('srcAf').onclick=()=>{
  if(!state.models?.length)return;
  const chosen=state.models.find(m=>m.id===state.selectedModelId||m.id===state.model?.id)||state.models.find(m=>!m.providerId||m.providerId==='GDM')||state.models[0];
  showAlphaFoldModel(chosen,++state.token);
};
$('srcPdb').onclick=()=>state.details?.pdbIds?.length&&showStructure({source:'pdb',id:$('pdbSelect').value||state.details.pdbIds[0]},++state.token);
$('pdbSelect').onchange=()=>showStructure({source:'pdb',id:$('pdbSelect').value},++state.token);
$('modelSelect').onchange=()=>{
  const model=state.models.find(m=>m.id===$('modelSelect').value);
  if(model)showAlphaFoldModel(model,++state.token);
};
$('colourSelect').onchange=async()=>{state.colour=$('colourSelect').value;await viewer.setColour(state.colour);renderLegend()};
$('styleSelect').onchange=()=>viewer.setStyle($('styleSelect').value);
$('tools').addEventListener('click',e=>{
  const b=e.target.closest('[data-tool]');if(!b)return;
  if(b.dataset.tool==='reset')viewer.reset();
  if(b.dataset.tool==='rotate'){const p=viewer.togglePause();b.replaceChildren(icon(p?'play':'pause'));b.title=b.ariaLabel=p?'Resume rotation':'Pause rotation'}
  if(b.dataset.tool==='full'){document.fullscreenElement?document.exitFullscreen():$('stage').requestFullscreen?.()}
});
document.addEventListener('fullscreenchange',()=>{viewer.resize();drawConfidencePlot();drawPae()});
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
let resizeTimer;
window.addEventListener('themechange',()=>{if(!$('confPanel').hidden)drawConfidencePlot();if(!$('paeCanvas').hidden)drawPae()});
window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('confPanel').hidden)drawConfidencePlot();if(!$('paeCanvas').hidden)drawPae()},120)});

/* ---------- start ---------- */
$('modeMutations').addEventListener('click',()=>{if(state.sel>=0)select(state.sel)});
function start(){
  renderReference();renderRecent();
  const p=new URLSearchParams(location.search),id=(p.get('id')||'').trim(),q=(p.get('q')||'').trim();
  if(id&&ACCESSION.test(id.toUpperCase()))return openProtein(id.toUpperCase(),{source:p.get('source'),pdb:p.get('pdb'),model:p.get('model')});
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
