(()=>{
'use strict';
const workpad=!!window.workpadStudio;
const resumeKey='syntheos.handsfree.next';
const pending=JSON.parse(sessionStorage.getItem(resumeKey)||'null');
sessionStorage.removeItem(resumeKey);
const resume=pending?.path===location.pathname&&Date.now()-pending.at<120000;
if(!workpad){
  const host=document.createElement('div');
  host.id='assistantDock';
  host.innerHTML='<button id="launchVoice" type="button" aria-label="Open hands-free mode">Hands-free</button><form id="direct" hidden><div class="feedback" hidden><output id="ticker"></output><button type="button" id="dismiss" aria-label="Dismiss">×</button></div><button type="button" id="mic" aria-pressed="false">Mic</button><input id="directive" maxlength="600" aria-label="Direct Syntheos" placeholder="Ask Syntheos or type help"><button type="button" id="undoDirect" disabled>Undo</button><button id="goDirect">Run</button><button type="button" id="closeVoice" aria-label="Close">×</button></form>';
  document.body.append(host);
}
const $=id=>document.getElementById(id),layout=document.querySelector('.wp-layout');
const chainCache=new WeakMap();
let lastView=[];
const studio=window.workpadStudio||{pickRows(){},restore(){},context(){
  const frame=[...document.querySelectorAll('iframe[src^="/structure-viewer.html"]')].find(f=>f.getClientRects().length);
  const mol=frame?.contentWindow?.mol;
  let chains=mol?.rows&&chainCache.get(mol.rows);
  if(!chains){
    chains=new Map();
    if(mol?.rows)chainCache.set(mol.rows,chains);
    for(const r of mol?.rows||[]){
    if(!chains.has(r.chain))chains.set(r.chain,[]);
      chains.get(r.chain).push(r);
    }
  }
  const q=new URLSearchParams(location.search),id=mol?.entry?.id||q.get('id')||q.get('pdb')||q.get('acc')||'';
  const source=identity(id);
  if(source.pdb&&source.pdb===q.get('pdb'))source.acc=identity(q.get('acc')).acc;
  source.chain=$('labChain')?.value||q.get('chain')||chains.keys().next().value;
  return {ready:!!mol?.rows.length,graph:null,model:mol?.rows,chains,source,mol};
}};
function identity(id){
  const code=String(id||'').toUpperCase();
  if(/^[1-9][A-Z0-9]{3}$/.test(code))return {pdb:code};
  if(/^(?:[OPQ]\d[A-Z0-9]{3}\d|[A-NR-Z]\d(?:[A-Z][A-Z0-9]{2}\d){1,2})$/.test(code))return {acc:code};
  return {};
}
const destinations=new Map([['workspace',{path:'workspace',title:'Workspace'}]]);
for(const a of document.querySelectorAll('.side a[href^="/app/"][title]')){
  const path=a.pathname.split('/').pop();
  if(!/^[a-z-]+$/.test(path))continue;
  destinations.set(path,{path,title:a.title});
}
for(const [key,path,title] of [['lab','protein-research','Protein Lab'],['agent','agent','Research Agent'],['structures','proteins','Protein structures'],['benchmarks','benchmarks','Stability benchmarks'],['workpad','workpad','Workpad']])
  destinations.set(key,{path,title});
for(const [key,title,stage] of [['superposition','3D comparison',0],['traces','DSF traces & experiment files',0],['spectrum','Mass spectrum',1],['papers','Paper evidence',2],['pae','PAE map',3]])
  destinations.set(key,{path:'protein-research',title,stage});
for(let i=0;i<5;i++)destinations.set('stage'+(i+1),{path:'protein-research',title:'Protein Lab stage '+(i+1),stage:i});
destinations.set('accuracy',{path:'benchmarks',title:'Benchmark accuracy'});
function fields(){
  return [...document.querySelectorAll('input[type=search],#questionInput,#userCriteria,#userColumns,#searchInput,#q')].filter(el=>el.id&&!el.disabled&&!el.readOnly&&el.getClientRects().length);
}
function choices(){
  const items=new Map();
  for(const select of document.querySelectorAll('select[id]')){
    if(!select.getClientRects().length||select.disabled||select.multiple||select.closest('#direct, [inert]'))continue;
    if(!/mode|sort|order|filter|view|display|style|colou?r|theme|projection|scale|format|language|density|range/i.test(select.id))continue;
    for(const option of select.options){
      if(option.disabled||option.hidden||!option.label.trim())continue;
      items.set(select.id+'='+option.label.trim(),{select,option});
    }
  }
  return items;
}
function scrollArea(){
  const candidates=[...document.querySelectorAll('main,.app-main,.wp-side,.wp-board,.app-body,section,div')];
  return candidates.filter(e=>e.clientHeight>80&&e.scrollHeight>e.clientHeight+5&&/auto|scroll/.test(getComputedStyle(e).overflowY))
    .sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]||document.scrollingElement;
}
function panels(){
  const controls=[...document.querySelectorAll('details > summary,button[role=tab]')];
  return new Map(controls.filter(el=>el.getClientRects().length&&!el.disabled).map(el=>[el.innerText.trim().toLowerCase(),el]).filter(([label])=>label&&label.length<60));
}
let continuation=null,leaving=false,depth=0;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function navigate(value,c){
  const [key,id,second,extra]=value.trim().split(/\s+/),d=destinations.get(key);
  if(!d||extra||second&&key!=='superposition')fail('Choose a listed destination.');
  const target=id?identity(id):c.source.pdb||c.source.acc?c.source:resume&&pending.source||{};
  if(id&&!target.pdb&&!target.acc||second&&!Object.keys(identity(second)).length)fail('Check the PDB or UniProt identifier.');
  const q=new URLSearchParams();
  if(['protein-research','benchmarks','proteins','workpad','agent'].includes(d.path)){
    for(const k of ['pdb','acc','chain'])if(target[k])q.set(k,target[k]);
    if(d.path==='proteins'&&(target.pdb||target.acc)){q.set('id',target.pdb||target.acc);q.set('source',target.pdb?'pdb':'af')}
    if(d.path==='agent')q.set('question',[target.pdb,target.acc,target.chain&&'chain '+target.chain,$('claim')?.value].filter(Boolean).join(' '));
  }
  if(d.stage!=null){
    q.set('stage',d.stage);
    if(!key.startsWith('stage'))q.set('panel',d.title);
  }
  if(second)q.set('second',second.toUpperCase());
  if(key==='accuracy')q.set('view','accuracy');
  return async()=>{
    if(key==='pae'&&!target.acc){
      if(!target.pdb)fail('Specify a UniProt accession for a PAE map.');
      const r=await fetch('/api/structures/resolve?q='+target.pdb,{signal:controller.signal});
      const acc=r.ok&&identity((await r.json()).uniprot).acc;
      if(!acc)fail('No linked accession found. Specify a UniProt accession.');
      q.set('acc',acc);
    }
    const path=d.path==='workspace'?'/workspace':'/app/'+d.path;
    controller.signal.throwIfAborted();
    if(depth>=10)fail('Stopped after ten page changes.');
    sessionStorage.setItem(resumeKey,JSON.stringify({path,at:Date.now(),mic:listening,
      continuation,depth:depth+1,queue:queue.slice(),source:target}));
    leaving=true;
    location.assign(path+(q.size?'?'+q:''));
  };
}

const field=$('directive'),undo=$('undoDirect'),mic=$('mic'),stack=[];
let controller,hideTimer,voice,listening=false;
const fail=message=>{throw Error(message)};
// Rebuild from the current page so stale elements never become click targets.
const guide=document.createElement('section');
guide.id='voiceGuide';guide.hidden=true;
guide.setAttribute('aria-label','Available actions');
const launch=document.createElement('button');
launch.type='button';launch.title='Explore actions or say “show numbers”';
launch.textContent='?';launch.setAttribute('aria-label','Explore actions');
launch.setAttribute('aria-expanded','false');
field.before(launch);$('direct').append(guide);
let numbered=[];
function available(){
  const list=[],seen=new Set();
  function add(label,command){
    if(!seen.has(label)){list.push({label,command});seen.add(label)}
  }
  for(const [label] of panels())add(label,'panel '+label);
  for(const [key,{select,option}] of choices()){
    const title=select.getAttribute('aria-label')||select.labels?.[0]?.firstChild?.textContent||select.id;
    add(title.trim()+' · '+option.label,'option '+key);
  }
  if(workpad)for(const b of $('viewModes').children)add(b.textContent,b.dataset.mode);
  const c=context();
  if(c.mol){
    for(const name of ['Zoom in','Zoom out','Reset camera','Spin','Stop spinning','Cartoon','Surface','Ball and stick','Color by chain','Color by secondary structure','Color by B-factor','Color by rainbow'])add(name,name);
    if(c.model?.ranges?.some(r=>r.type==='HELIX'))add('First helix','helix 1');
    if(c.model?.ranges?.some(r=>r.type==='SHEET'))add('First strand','strand 1');
    if(c.model?.bonds?.length)add('Disulfides','disulfides');
    if(c.ligands.length)add('Ligands','ligands');
  }
  for(const [key,{title}] of destinations)add(title,'open '+key);
  return list;
}
function closeGuide(){
  guide.hidden=true;launch.setAttribute('aria-expanded','false');numbered=[];
}
function showGuide(){
  numbered=available();guide.replaceChildren();
  const heading=document.createElement('strong');
  heading.textContent='Say a number or select an action';
  guide.append(heading);
  for(const [i,item] of numbered.entries()){
    const b=document.createElement('button'),num=document.createElement('span');
    num.textContent=i+1;b.type='button';b.append(num,item.label);
    b.onclick=()=>run(String(i+1));guide.append(b);
  }
  guide.hidden=false;guide.scrollTop=0;launch.setAttribute('aria-expanded','true');
  $('ticker').parentNode.hidden=true;
}
launch.onclick=()=>guide.hidden?showGuide():closeGuide();
function guideRequest(text){
  if(/^(?:show (?:numbers|actions|commands|options)|help|what can i do here)$/i.test(text)){
    showGuide();field.value='';return true;
  }
  if(guide.hidden)return false;
  if(/^(?:close|hide numbers|dismiss)$/i.test(text)){closeGuide();field.value='';return true}
  if(/^scroll (up|down)$/i.test(text)){guide.scrollBy(0,guide.clientHeight*.75*(/up$/i.test(text)?-1:1));field.value='';return true}
  const number=text.toLowerCase().replace(/^(?:choose|click|select|number|go to) /,'');
  const index=Number(number)||['','one','two','three','four','five','six','seven','eight','nine','ten'].indexOf(number);
  if(index>0){
    const item=numbered[index-1];
    if(!item||!available().some(row=>row.command===item.command&&row.label===item.label)){
      showGuide();tell('Options refreshed. Choose a current number.');return true;
    }
    closeGuide();run(item.command);return true;
  }
  closeGuide();return false;
}
function tell(message,timeout=0){
  clearTimeout(hideTimer);
  $('ticker').textContent=message;
  $('ticker').parentNode.hidden=false;
  if(timeout)hideTimer=setTimeout(()=>$('ticker').parentNode.hidden=true,timeout);
}
$('dismiss').onclick=()=>$('ticker').parentNode.hidden=true;
if(workpad)$('splitPanels').onclick=()=>{
  $('splitPanels').setAttribute('aria-expanded',layout.classList.toggle('showPanels'));
};
function mode(name){
  layout.dataset.view=name;
  for(const b of $('viewModes').children)b.setAttribute('aria-pressed',b.dataset.mode===name);
  layout.scrollTop=0;
}
if(workpad)for(const b of $('viewModes').children)b.onclick=()=>mode(b.dataset.mode);
if(workpad)$('editDiagram').onclick=()=>mode('studio');
if(workpad)$('findModel').onclick=()=>$('structureQuery').focus();
function context(){
  const s=studio.context(),mol=s.mol||s.ready&&$('modelPreview').querySelector('iframe')?.contentWindow.mol;
  return {...s,mol,source:s.source||s.graph?.source||{},chains:s.chains||s.model?.chains||new Map(),ligands:mol?.ligands||[]};
}
function metadata(c){
  return {page:location.pathname,previousViewActions:lastView,selectedTab:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim().slice(0,60),source:c.source,layout:layout?.dataset.view,
    chains:[...c.chains].slice(0,40).map(([chain,rows])=>[chain,rows[0].resi,rows.at(-1).resi,rows.length]),
    elements:c.model?.ranges?.slice(0,100),disulfides:c.model?.bonds?.slice(0,50),
    ligands:c.ligands.slice(0,60).map(r=>[r.resn,r.chain,r.resi])};
}
function resolve(value,c){
  value=selection(value).replace(/^chain ([a-z0-9]) (.+)$/i,'$2 chain $1');
  const suffix=value.match(/(?:^| )chain ([a-z0-9])$/i);
  const requested=suffix?.[1]??c.source.chain??'';
  const key=c.chains.has(requested)?requested:requested.toUpperCase();
  const rows=c.chains.get(key);
  const term=value.slice(0,suffix?.index??value.length).toLowerCase().replace(/^chain [a-z0-9] /,'');
  if(suffix&&!rows)fail('Unknown chain. Available chains: '+[...c.chains.keys()].join(', '));
  let m;
  if(!term&&suffix)return rows;
  if((m=term.match(/^ligands?(?: ([a-z0-9]+))?$/)))
    return c.ligands.filter(r=>(!m[1]||r.resn===m[1].toUpperCase())&&(!suffix||r.chain===key));
  if(!rows)fail('Select an observed chain first.');
  if((m=term.match(/^disulfides?(?: (\d+))?$/))){
    const bonds=c.model.bonds||[];
    const ids=new Set((m[1]?[bonds[+m[1]-1]||[]]:bonds).flat());
    return [...c.chains.values()].flat().filter(r=>ids.has(r.chain+':'+r.resi)&&(!suffix||key===r.chain));
  }
  if((m=term.match(/^(helix|helices|strand|sheet|strands|sheets)(?: (\d+))?$/))){
    const ranges=(c.model.ranges||[]).filter(r=>r.chain===key&&r.type===(m[1][0]==='h'?'HELIX':'SHEET'));
    return (m[2]?ranges.slice(+m[2]-1,+m[2]):ranges).flatMap(ref=>{
      const start=rows.findIndex(r=>r.resi===ref.start),end=rows.findIndex(r=>r.resi===ref.end);
      return start>=0&&end>=start?rows.slice(start,end+1):[];
    });
  }
  const index=id=>rows.findIndex(r=>r.resi.toLowerCase()===id);
  return term.replace(/^residues? /,'').split(/,\s*/).flatMap(part=>{
    const range=part.match(/^(-?\d+[a-z]?)(?:\s*(?:-|to|through)\s*(-?\d+[a-z]?))?$/);
    if(!range)fail('Use a chain, observed residue range, ligand, helix, strand or disulfide.');
    const a=index(range[1]),b=index(range[2]||range[1]);
    if(a<0||b<a)fail('Range unavailable on chain '+key+' ('+rows[0].resi+'–'+rows.at(-1).resi+').');
    return rows.slice(a,b+1);
  });
}
function applyField(id,value){
  const el=$(id);
  el.value=value;el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'));el.dispatchEvent(new Event('blur'));
}
// Each entry validates its argument and returns a deferred operation.
function choice(values,fn){
  return {syntax:values.join('|'),prepare:(v,c)=>{if(!values.includes(v))fail('Expected '+values.join(', '));return ()=>fn(v,c)}};
}
const registry={
  choose:{syntax:'visible option',prepare(v){
    const item=choices().get(v);if(!item)fail('Option unavailable.');
    return ()=>applyField(item.select.id,item.option.value);
  }},
  scroll:choice(['up','down','top','bottom'],v=>{
    const area=scrollArea();
    area.scrollTo({top:v==='top'?0:v==='bottom'?area.scrollHeight:area.scrollTop+(v==='up'?-1:1)*area.clientHeight*.8,behavior:'smooth'});
  }),
  fill:{syntax:'fieldId=exact text',prepare(value){
    const at=value.indexOf('='),el=fields().find(f=>f.id===value.slice(0,at)),text=value.slice(at+1);
    if(!el||at<1||!text||el.maxLength>0&&text.length>el.maxLength)fail('Choose a visible search or research field.');
    return ()=>{applyField(el.id,text);el.scrollIntoView({block:'nearest'})};
  }},
  layout:choice(['hero','split','studio'],mode),
  projection:choice(['linear','spatial'],v=>{$('projectionMode').value=v;$('projectionMode').dispatchEvent(new Event('change'))}),
  style:choice(['cartoon','surface','sticks'],(v,c)=>c.mol.style(v)),
  color:choice(['chain','secondary structure','factor','confidence','rainbow'],(v,c)=>c.mol.colour(v)),
  spin:choice(['on','off'],(v,c)=>c.mol.spin(v==='on')),
  reset:choice(['camera'],async(v,c)=>{studio.pickRows([]);await c.mol.reset()}),
  tool:choice(['select','pen','eraser','text'],v=>{if(layout.dataset.view==='hero')mode('studio');document.querySelector('[data-tool="'+v+'"]').click()}),
  open:{syntax:'destinationKey [PDB-or-UniProt-ID] [second-ID for superposition only]. '+[...destinations].map(([k,d])=>k+'='+d.title).join(', '),prepare:navigate},
  panel:{syntax:'exact visible tab or section name',prepare(value){
    const el=panels().get(value.toLowerCase());if(!el)fail('Section unavailable.');
    return ()=>{if(el.tagName==='SUMMARY')el.parentNode.open=true;else el.click();el.scrollIntoView({block:'nearest'})};
  }},
  zoom:{syntax:'in|out optionally followed by a multiplier 1.1 to 5',prepare(v,c){
    const match=/^(in|out)(?: (\d+(?:\.\d+)?)x?)?$/.exec(v);
    const factor=Number(match?.[2]||1.4);
    if(!match||factor<1.1||factor>5)fail('Use zoom in or out with a multiplier from 1.1 to 5.');
    return ()=>c.mol.zoom(match[1]==='in'?factor:1/factor);
  }},
  opacity:{syntax:'decimal 0 to 1',prepare(v,c){
    if(!/^(?:0?(\.\d+)?|1(?:\.0+)?)$/.test(v)||!v)fail('Opacity must be between 0 and 1.');
    return ()=>c.mol.opacity(+v);
  }},
  focus:{syntax:'chain ID | residues START-END | helix N | strand N | helices | strands | disulfides | ligand [NAME]. Optional suffix chain ID',prepare(v,c){
    const rows=resolve(v,c);
    if(!rows.length)fail(/^ligand/i.test(v)?'No matching non-water ligand in this structure.':'No matching records in this structure.');
    return async()=>{studio.pickRows(rows);await c.mol.mark(rows)};
  }}
};
registry.highlight={syntax:registry.focus.syntax,prepare(v,c){
  const rows=resolve(v,c);if(!rows.length)fail('No matching residues.');
  return async()=>{studio.pickRows(rows);await c.mol.mark(rows,false)};
}};
if(!workpad)for(const key of ['layout','tool','projection'])delete registry[key];
if(workpad)for(const id of ['claim','evidence','target'])registry[id]={syntax:'exact text from instruction',prepare(v){
  if(!v.trim()||v.length>$(id).maxLength||id==='target'&&!/^[a-z0-9]{4,10}$/i.test(v))fail('Invalid '+id);
  return ()=>applyField(id,v);
}};
const counts=['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
const ordinals=['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
function selection(text){
  return text.trim().replace(/^(?:all (?:of )?)?(?:the )?/i,'')
    .replace(/\b(?:alpha|beta)[ -]+/gi,'')
    .replace(/\bdisul(?:f|ph)ide(?: bonds?| bridges?)?s?\b/gi,'disulfides')
    .replace(/\b(?:number|bound) /gi,'').replace(/\b(?:on|in|of) chain /gi,'chain ')
    .replace(/\b([a-z]+|\d+(?:st|nd|rd|th)) (helix|strand|sheet|disulfides?)\b/gi,(m,n,t)=>{
      const i=parseInt(n)||ordinals.indexOf(n.toLowerCase());
      return i>0?t+' '+i:m;
    })
    .replace(/\b[a-z]+\b/gi,w=>counts.includes(w.toLowerCase())?counts.indexOf(w.toLowerCase()):w)
    .replace(/\s+and\s+(?:residue )?(?=\d)/gi,', ')
    .replace(/\s+(?:until|thru)\s+/gi,' to ');
}
function local(text){
  if(text.startsWith('panel ')&&panels().has(text.slice(6)))return ['panel',text.slice(6)];
  if(text.startsWith('option ')&&choices().has(text.slice(7)))return ['choose',text.slice(7)];
  if(text.startsWith('open ')&&destinations.has(text.slice(5)))return ['open',text.slice(5)];
  const str=text.trim().replace(/[.!?]+$/,'').replace(/(?:,? please)$/i,'')
    .replace(/^(?:(?:(?:can|could|would) you|please|switch to|set (?:the )?representation to|show(?: me)?(?: as)?|use|the) )+/i,'')
    .replace(/^(?:bring|move) (.+?) (?:closer|into view)$/i,'focus $1')
    .replace(/^(?:display|render|show|view|make|switch|change|set) (?:it|this|that|the (?:protein|structure|model|view))? *(?:as |to |in )?(?:a |the )?(surface|cartoon|sticks)(?: mode| view)?$/i,'$1')
    .replace(/^(?:it |this |that )?(?:as |in )?(?:a )?(surface|cartoon|sticks)$/i,'$1')
    .replace(/^highlights? /i,'highlight ')
    .replace(/\bresiduous (?=\d)/i,'residues ')
    .replace(/^zoom in (?:on )?(?:the )?(?:protein|structure|model|molecule)$/i,'zoom in')
    .replace(/^zoom (?:in ?to|in on|onto|on|to|in towards?) (?:the )?/i,'focus ')
    .replace(/^zoom in (?=(?:residue|chain|helix|strand|sheet|disulfide|\d+-))/i,'focus ')
    .replace(/^(?:zoom in|move closer|get closer|zoom closer)(?: (?:a bit|more|again))?$/i,'zoom in')
    .replace(/^(?:pull back|move back|zoom out)(?: (?:a bit|more|again))?$/i,'zoom out')
    .replace(/^(?:fit (?:to screen|structure|view)|whole protein|entire structure|reset zoom)$/i,'reset')
    .replace(/^(?:start )?(?:rotate|spin)(?: the)?(?: protein| structure| model| it)?$/i,'spin')
    .replace(/^stop rotat(?:ion|ing)$/i,'spin off')
    .replace(/^(?:3 d|three d) hero$/i,'hero').replace(/^(?:2 d|two d) studio$/i,'studio')
    .replace(/^(linear|spatial|split|cartoon|surface) (?:layout|mode|view|projection|representation)$/i,'$1');
  const s=str.toLowerCase();
  const option=[...choices()].filter(([key,{option}])=>option.label.toLowerCase()===s.replace(/^(?:select|choose|set) /,''));
  if(option.length===1)return ['choose',option[0][0]];
  if(/^scroll (up|down|top|bottom)$/.test(s))return ['scroll',s.split(' ')[1]];
  const fill=str.match(/^(?:search for|find|type|ask) (.+)$/i);
  if(fill&&fields().length===1)return ['fill',fields()[0].id+'='+fill[1]];
  const zoom=s.match(/^zoom (in|out)(?: (?:by )?(\d+(?:\.\d+)?|twice|two|three|four|five)(?:\s*(?:x|times))?)?$/);
  if(zoom){
    const n=zoom[2],factor=n==='twice'?1.96:counts.includes(n)?counts.indexOf(n):n;
    return ['zoom',zoom[1]+(n?' '+factor:'')];
  }
  const loadId=s.match(/^(?:open|load|import) (?:pdb )?(one|two|three|four|five|six|seven|eight|nine|[1-9])\s*([a-z0-9])\s*([a-z0-9])\s*([a-z0-9])$/);
  if(workpad&&loadId){
    const id=(Number(loadId[1])||counts.indexOf(loadId[1]))+loadId.slice(2).join('').toUpperCase();
    if(context().source.pdb===id)return ['reset','camera'];
    if(!context().graph.nodes.length)return ['open','workpad '+id];
  }
  const request=s.replace(/^(?:open|load|go to|check|view|display|show) /,'');
  if(/^(?:load|open|show) /i.test(str)&&Object.keys(identity(request)).length)return ['open','structures '+request];
  if(panels().has(request))return ['panel',request];
  const ids=request.match(/\b[a-z0-9]{4,10}\b/g)?.filter(k=>Object.keys(identity(k)).length)||[];
  const label=request.replace(/\b[a-z0-9]{4,10}\b/g,k=>ids.includes(k)?'':k).replace(/\b(for|on|with|and|to|vs|graph|map|the)\b/g,'').replace(/\s+/g,' ').trim();
  const alias={superimpose:'superposition',superpose:'superposition',align:'superposition',stability:'benchmarks',benchmark:'benchmarks','protein lab':'lab','research agent':'agent','stability benchmarks':'benchmarks'};
  const key=Object.hasOwn(alias,label)?alias[label]:[...destinations].find(([k,d])=>k===label||d.title.toLowerCase()===label)?.[0];
  if(key)return ['open',[key,...ids].join(' ')];
  if(/^(highlight|select) /i.test(str))return ['highlight',selection(str.replace(/^\S+ /,''))];
  if(/^(?:first|second|third) (helix|strand)$/.test(s))return ['focus',s.split(' ')[1]+' '+(['first','second','third'].indexOf(s.split(' ')[0])+1)];
  let m;
  if((m=str.match(/^(claim|evidence|target)\s*[:=]\s*(.+)$/i)))return [m[1].toLowerCase(),m[2]];
  if((m=str.match(/^(?:focus(?: on)?|zoom (?:to|in on)|highlight|select|spotlight) (.+)$/i)))return ['focus',selection(m[1])];
  if(/^(chain |residue|helix|helices|strand|sheet|disulfide|ligand)/i.test(selection(str)))return ['focus',selection(str)];
  if((m=s.match(/^(?:color|colour)(?: by)? (.+)$/)))return ['color',({'b-factor':'factor','b factor':'factor','chains':'chain','plddt':'confidence','secondary':'secondary structure'})[m[1]]||m[1]];
  if((m=s.match(/^(?:dim(?: background)?|opacity|background opacity)(?: to)? ([\d.]+)(%)?$/)))return ['opacity',m[2]?String(+m[1]/100):m[1]];
  if((m=s.match(/^open (?:protein |research |stability )?(lab|agent|structures|benchmarks)$/)))return ['open',m[1]];
  if(/^(stop spin(?:ning)?|spin off)$/.test(s))return ['spin','off'];
  if(/^(spin|start spin(?:ning)?|spin on)$/.test(s))return ['spin','on'];
  if(/^(reset( camera| view)?|clear selection)$/.test(s))return ['reset','camera'];
  if(/^(cartoon|surface|sticks|ball[ -]and[ -]stick)$/.test(s))return ['style',s.startsWith('ball')?'sticks':s];
  if(/^(linear|spatial)$/.test(s))return ['projection',s];
  if(/^(pen|select|eraser|text)$/.test(s))return ['tool',s];
  if(/^(3d hero|hero|split|2d studio|studio)$/.test(s))return ['layout',s.split(' ').at(-1)];
}

async function plan(instruction,c,signal,rejected){
  if(!/^(claim|target|evidence|type|ask|find|search)\b/i.test(instruction)){
    instruction=instruction.replace(/\bball[ -]and[ -]sticks?\b/gi,'sticks')
      .replace(/(\d)\s+and\s+(?:residue )?(?=\d)/gi,'$1, ')
      .replace(/[,;.]\s*(?=(?:zoom|focus|highlight|spin|reset|stop|colou?r|switch|show|select|rotate)\b)/gi,' then ');
  }
  const pair=/^(superimpose|superpose|align) /i.test(instruction);
  const parts=pair?instruction.split(/\s+(?:and )?then\s+/i):/^(claim|target|evidence)\s*[:=]/i.test(instruction)?[instruction]:instruction.split(/\s*(?:;|,?\s+and then\s+|,?\s+then\s+|\s+and\s+)\s*/i);
  // Re-evaluate the remaining request on the destination, where its controls exist.
  for(let i=0;i<parts.length-1;i++){
    const a=local(parts[i]);
    if(a?.[0]==='open'&&parts.slice(0,i).every(p=>local(p))){
      continuation=parts.slice(i+1).join(' then ');
      return {actions:parts.slice(0,i+1).map(p=>{const [type,value]=local(p);return {type,value}})};
    }
  }
  const direct=parts.map(local);
  // Partial matches like “color this by its chains” need the full language planner.
  for(const a of direct){
    if(!a)continue;
    const [type,value]=a;
    if(type==='color'&&!registry.color.syntax.split('|').includes(value))a.length=0;
    if(['highlight','focus'].includes(type)&&!/^(?:chain [a-z0-9]|(?:chain [a-z0-9] )?(?:residues? )?[-0-9a-z, ]+|ligand[s]? [a-z0-9]+)$/i.test(value))a.length=0;
    if(['highlight','focus'].includes(type)&&/\b(?:the|my|this|that|second|first|last|those|same|again|it|please|around)\b/i.test(value))a.length=0;
  }
  if(direct.every(a=>a&&Object.hasOwn(registry,a[0])))return {actions:direct.map(([type,value])=>({type,value}))};
  tell('Planning with AI… Esc to cancel');
  const allowed=Object.fromEntries(Object.entries(registry).map(([key,r])=>[key,r.syntax]));
  if(!c.mol)for(const key of ['focus','highlight','spin','color','style','opacity','reset','zoom'])delete allowed[key];
  allowed.continue='Only immediately after open. Copy the remaining part of the user instruction verbatim for planning on the next page.';
  const editable=fields();
  if(editable.length)allowed.fill='fieldId=exact text, fields '+editable.map(el=>el.id+' '+(el.getAttribute('aria-label')||el.placeholder)).join(', ');
  else delete allowed.fill;
  allowed.choose=[...choices().keys()].slice(0,60).join('|');
  allowed.panel=[...panels().keys()].join("|");
  const slow=setTimeout(()=>tell('Still planning, trying the backup… Esc to cancel'),5000);
  let res,data;
  try{
  res=await fetch('/api/workpad/directives',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
    body:JSON.stringify({instruction,structure:metadata(c),allowed,rejected})});
  if(res.status===401)fail('Sign in for AI planning. Say “show numbers” for local actions.');
  data=await res.json();
  }finally{clearTimeout(slow)}
  if(!res.ok)fail(data.error||'Planner unavailable.');
  const more=data.actions?.at(-1);
  if(more?.type==='continue'){
    if(data.actions.at(-2)?.type!=='open'||!more.value.trim()||more.value.length>=instruction.length||!instruction.toLowerCase().includes(more.value.toLowerCase()))throw Object.assign(Error('Could not verify the remaining instruction.'),{provider:data.provider});
    continuation=more.value;data.actions.pop();
  }
  return data;
}
async function restore(s){
  if(context().model!==s.model)fail('Structure changed. Undo unavailable.');
  if(workpad){mode(s.view);$('projectionMode').value=s.projection;
  studio.restore(s.graph,s.active,s.tool)}
  for(const [id,text] of s.fields||[])if($(id)&&$(id).value!==text)applyField(id,text);
  if(s.camera)await s.mol.restore(s.camera);
}
function busy(on){
  status();
  $('goDirect').textContent=on?'Stop':'Run';
  undo.disabled=on||!stack.length;
}
undo.onclick=async()=>{
  while(stack.length&&stack.at(-1).model!==context().model)stack.pop();
  const s=stack.at(-1);if(!s||controller){busy(!!controller);return}
  if(context().graph!==s.after){tell('Board changed. Use board history for earlier edits.');return}
  controller=new AbortController();busy(true);
  try{await restore(s);stack.pop();tell('Command undone',3000)}
  catch(e){tell(e.message)}
  finally{controller=null;busy(false)}
};
// Checks every action before any of them runs.
function prepare(actions,explanation,instruction,c){
  if(!Array.isArray(actions)||!actions.length||actions.length>10)fail(explanation||'Use 1–10 actions.');
  if(actions.some(a=>a.type==='open'&&a.value.split(/\s+/).slice(1).some(id=>!instruction.toUpperCase().replace(/\s/g,'').includes(id.toUpperCase())&&![c.source.pdb,c.source.acc].includes(id))))fail('Provide the structure ID explicitly.');
  return actions.map((action,i)=>{
    if(!action||Object.keys(action).length!==2||typeof action.type!=='string')fail('Invalid action.');
    const {type,value}=action;
    if(!Object.hasOwn(registry,type)||typeof value!=='string')fail('Unknown action.');
    if(['style','color','zoom','highlight','focus','spin','opacity','reset'].includes(type)&&!c.mol)fail('Load a structure in Molstar first.');
    if(type==='projection'&&!c.model)fail('Import a structure first.');
    if(type==='open'&&i!==actions.length-1)fail('Put navigation last.');
    if(type==='fill'&&!instruction.includes(value.slice(value.indexOf('=')+1)))fail('Supply the exact field text.');
    if(['claim','target','evidence'].includes(type)&&!instruction.includes(value))fail('Supply the exact field text.');
    if(c.isShared&&['claim','target','evidence','projection'].includes(type))fail('Use the shared board controls for published changes.');
    return registry[type].prepare(value,c);
  });
}
async function run(instruction){
  if(controller){stop();return}
  if(!instruction)return;
  instruction=instruction.trim().replace(/[.!?]$/,'');
  if(instruction.toLowerCase()==='undo')return undo.click();
  if(guideRequest(instruction))return;
  controller=new AbortController();busy(true);
  continuation=null;
  const {signal}=controller;
  const needsViewer=/\b(zoom|highlight|select|focus|spin|rotate|reset|cartoon|sticks|surface|colou?r|helix|strand|residue|chain|ligand|disulfide)\b/i.test(instruction);
  const initial=context();
  if(workpad&&needsViewer&&!initial.ready&&(initial.source.pdb||initial.source.acc||new URLSearchParams(location.search).has('pdb'))){
    tell('Waiting for the 3D viewer...');
    for(let i=0;i<150&&!signal.aborted&&!context().ready;i++)await delay(100);
  }
  const c=context();
  let snap,expected=c.graph;
  function check(){
    signal.throwIfAborted();
    const now=context();
    if(now.model!==c.model||now.graph!==expected||now.ready!==c.ready)fail('Workspace changed. Try again.');
  }
  try{
    signal.throwIfAborted();
    let actions,explanation,provider,steps,rejected;
    // A plan this page cannot run has changed nothing yet, so the other provider gets one try.
    while(!steps){
      provider=null;
      try{
        ({actions,explanation,provider}=await plan(instruction,c,signal,rejected));
        check();
        if(Array.isArray(actions)&&!actions.length&&explanation){tell(explanation+(provider?' · via '+provider:''));field.value='';return}
        steps=prepare(actions,explanation,instruction,c);
      }catch(e){
        provider??=e.provider;
        if(rejected||!provider||signal.aborted)throw e;
        check();
        rejected=provider;continuation=null;
      }
    }
    const via=provider?' · via '+provider:'';
    const camera=c.mol?await c.mol.capture():null;
    check();
    snap={...c,camera,fields:[...new Set([...fields(),...[...choices().values()].map(x=>x.select)])].filter(el=>actions.some(a=>['fill','choose'].includes(a.type)&&a.value.startsWith(el.id+'='))).map(el=>[el.id,el.value]),view:layout?.dataset.view,projection:$('projectionMode')?.value};
    const summary=actions.map(a=>a.type+' '+a.value.slice(0,42)).join(' · ')+via;
    for(const [i,step] of steps.entries()){
      check();
      tell((i+1)+' / '+steps.length+' · '+actions[i].type+' '+actions[i].value.slice(0,60));
      await new Promise(requestAnimationFrame);check();
      const result=step();expected=context().graph;await result;check();
    }
    const views=actions.filter(a=>['layout','color','focus','highlight','opacity','style','zoom','spin','projection','reset'].includes(a.type));
    if(views.length)lastView=views.slice(-4);
    if(actions.at(-1).type!=='open')tell(summary,5500);
    if(actions.some(a=>!['open','panel','scroll'].includes(a.type))){
      stack.push({...snap,after:expected});if(stack.length>15)stack.shift();
    }
    field.value='';
  }catch(e){
    const now=context();
    if(snap&&now.graph===expected&&now.model===c.model){
      try{await restore(snap)}catch{return tell('Could not restore the previous view.')}
    }
    tell(signal.aborted?'Stopped':e.message);
  }finally{controller=null;busy(false)}
}
$('direct').onsubmit=e=>{e.preventDefault();run(field.value.trim())};
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
const queue=[];
let restart,utteranceTimer,spoken=[],audioActive=false;
const indicator=document.createElement('span');
indicator.className='listenState';
mic.after(indicator);
function status(){
  mic.setAttribute('aria-pressed',String(listening));
  indicator.textContent=listening?(controller?'Working…':audioActive?'Listening':'Starting mic…'):'';
}
async function drain(){
  if(leaving||controller||!queue.length||!listening)return;
  const text=queue.shift();
  await run(text);
  if(!leaving&&!controller&&listening&&queue.length)drain();
}
function stop(){
  clearTimeout(utteranceTimer);spoken=[];sessionStorage.removeItem(resumeKey);listening=false;queue.length=0;clearTimeout(restart);voice?.abort();controller?.abort();
  status();tell('Stopped',2000);
}
function start(){
  if(!voice)return tell('Speech is unavailable in this browser. Type a request.');
  try{audioActive=false;voice.start();listening=true;status()}
  catch{listening=false;status();tell('Tap the microphone to resume.')}
}
function keys(e){
  if(e.key==='Escape'){closeGuide();if(controller||listening)stop()}
  if(e.altKey&&e.key.toLowerCase()==='m'){e.preventDefault();reveal();listening?stop():start()}
}
window.addEventListener('keydown',keys);
document.addEventListener('load',e=>{
  if(e.target.matches?.('iframe[src^="/structure-viewer.html"]'))e.target.contentWindow?.addEventListener('keydown',keys);
},true);
if(!Recognition)mic.hidden=true;
else{
  voice=new Recognition();voice.maxAlternatives=5;voice.continuous=true;voice.interimResults=true;voice.lang='en-US';
  mic.title='Dictate commands (Alt+M). Your browser may send audio to its speech service.';
  mic.onclick=()=>listening?stop():start();
  voice.onaudiostart=()=>{audioActive=true;status()};
  voice.onaudioend=()=>{audioActive=false;status()};
  // Prefer a recognized viewer command over an ambiguous first transcription.
  // Never use an alternative to navigate, edit a field or submit a request.
  function transcript(result){
    const clean=a=>a.transcript.trim().replace(/[.!?]$/,'').replace(/[,.;]\s*(?=then\b)/gi,' ');
    const first=clean(result[0]);
    // Short isolated camera phrases can be decoded as "you mean" / "you out".
    if(result.isFinal&&context().mol){
      const camera=first.match(/^(?:please )?(you mean|you out|zooming|zoom inn|zoomed in|zoomed out)( twice| again)?$/i);
      if(camera)return 'zoom '+(/out$/i.test(camera[1])?'out':'in')+(camera[2]||'');
    }
    if(result.isFinal&&result.length>1&&/^(?:highlights?|select|focus(?: on)?|zoom in on)\s*$/i.test(first)){
      for(const alt of Array.from(result)){
        const text=clean(alt),action=local(text.replace(/(\d) and (?:residue )?(?=\d)/gi,'$1, '));
        if(!action||!['focus','highlight'].includes(action[0]))continue;
        try{if(resolve(action[1],context()).length)return text}catch{/* incomplete spoken range */}
      }
    }
    if(!result.isFinal||result.length<2||local(first)||/\b(?:and|then|no|not|don't|never|cancel|stop|undo)\b/i.test(first))return first;
    for(const alt of Array.from(result).slice(1)){
      const text=clean(alt),action=local(text);
      if(action&&['zoom','style','color','reset','spin'].includes(action[0]))return text;
    }
    return first;
  }
  voice.onresult=e=>{
    if(!listening)return;
    for(let i=e.resultIndex;i<e.results.length;i++){
      const r=e.results[i],text=transcript(r);
      field.value=[...spoken,text].join(' ');
      if(!r.isFinal)continue;
      if(/^(stop listening|cancel|stop|escape)$/i.test(text))return stop();
      if(text)spoken.push(text);
    }
    clearTimeout(utteranceTimer);
    if(spoken.length)utteranceTimer=setTimeout(()=>{
      const sentence=spoken.reduce((a,b)=>{
        const separate=a&&local(a)&&local(b)&&!/^(?:and |then )/i.test(b);
        return a+(separate?' then ':' ')+b;
      },'').trim().replace(/^(?:and )?then\s+/i,'').trim();
      spoken=[];
      if(sentence&&queue.length<6)queue.push(sentence);
      drain();
    },e.results[e.results.length-1]?.isFinal?380:1400);
  };
  voice.onerror=e=>{
    if(['aborted','no-speech'].includes(e.error))return;
    clearTimeout(utteranceTimer);spoken=[];queue.length=0;
    listening=false;status();tell(e.error==='network'?'Speech service unavailable. Check your connection or use text.':'Microphone unavailable ('+e.error+'). Check permission or use text.');
  };
  voice.onend=()=>{audioActive=false;status();if(listening&&!leaving)restart=setTimeout(start,350)};
}
function reveal(){
  if(!workpad){$('launchVoice').hidden=true;$('direct').hidden=false}
}
if(!workpad){
  $('launchVoice').onclick=()=>{reveal();field.focus({preventScroll:true})};
  $('closeVoice').onclick=()=>{closeGuide();stop();$('direct').hidden=true;$('launchVoice').hidden=false};
}
if(resume){
  reveal();
  depth=pending.depth||0;
  if(pending.mic)start();
  if(Array.isArray(pending.queue))queue.push(...pending.queue);
  if(pending.continuation){
    tell('Continuing… '+pending.continuation);
    const waiting=controller=new AbortController();
    busy(true);
    (async()=>{
      await delay(400);
      for(let i=0;i<80&&!waiting.signal.aborted;i++){
        const c=context();
        const first=local(pending.continuation.split(/ then /i)[0]);
        if(!c.ready&&['style','color','focus','highlight','opacity','reset','spin','zoom'].includes(first?.[0])){await delay(150);continue}
        break;
      }
      controller=null;busy(false);
      if(!waiting.signal.aborted)await run(pending.continuation);
      drain();
    })();
  }else drain();
}
window.addEventListener('pageshow',e=>{if(e.persisted){leaving=false;controller=null;busy(false);queue.length=0}});
window.addEventListener('pagehide',()=>{listening=false;clearTimeout(restart);voice?.abort();status()});
})();
