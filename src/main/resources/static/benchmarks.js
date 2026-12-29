/* Stability benchmarks page: runs the Python benchmark service (main.py) and reads back its 8-benchmark scorecard,
   Agnes AI verdicts and structure highlights. API base comes from the body data-api attribute. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const API=(document.body.dataset.api||'http://localhost:8000').replace(/\/+$/,'');
const {formatFieldValue}=RunReview;
const {fmt,sourceWarning,runStructureNote,reportLabel}=BenchmarksLogic;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined&&text!==null)n.textContent=formatFieldValue(text);return n};

const PRESETS=[
  {pdb:'1LYZ',chain:'A',sites:'35, 52',goal:'Increase thermostability without losing catalytic activity'},
  {pdb:'2LZM',chain:'A',sites:'11, 20',goal:'Improve thermal melting temperature (Tm)'},
  {pdb:'1BNI',chain:'A',sites:'73, 102',goal:'Stabilize hydrophobic core packing'},
  {pdb:'1PGA',chain:'B',sites:'27, 31, 43',goal:'Enhance structural rigidity'},
  {pdb:'1UBQ',chain:'A',sites:'8, 44, 70',goal:'Increase thermal stability while preserving surface recognition patch'}
];

const CARDS=[
  {key:'benchmark_1_active_site_safety_rate',label:'1 · Active-site & interface safety',fields:[['round_1_raw_llm_pct','Raw LLM, round 1','pct'],['total_proposed','Proposals scored','n']],note:'Clearance above the active-site limit with no oligomer interface contacts, over the model\'s round 1 proposals before any gate. Proposals that pass the gate meet both conditions by definition, so no rate is reported for them.'},
  {key:'benchmark_2_qc_pass_rate',label:'2 · Steric clash-free & biophysical QC',fields:[['round_1_pct','Raw LLM, round 1','pct'],['round_2_plus_pct','Closed-loop, round 2+','pct'],['rounds_with_proposals','Proposal rounds','list']],note:'Share clearing every structural and solvent-accessibility check.'},
  {key:'benchmark_3_end_to_end_latency_s',label:'3 · End-to-end triage & design latency',fields:[['seconds','Measured','s'],['target_seconds','Target','s'],['rounds_run','AI rounds','n']],note:'Fetch, AI polling, Biopython/FreeSASA and final ranking.'},
  {key:'benchmark_4_ddG_proxy',label:'4 · Folding free energy ΔΔG proxy',fields:[['stabilizing_count','Stabilizing','n'],['destabilizing_count','Destabilizing','n'],['best_kcal_mol','Best','num']],note:'Negative ΔΔG favours the native fold.'},
  {key:'benchmark_5_delta_tm_C',label:'5 · Thermal stability ΔTm proxy',fields:[['best','Best','num'],['mean','Mean','num'],['rigidification_count','Rigidified','n']],note:'Loop rigidification, cavity filling and crowding penalties.'},
  {key:'benchmark_6_salt_bridge_network',label:'6 · Electrostatic & salt-bridge network',fields:[['gains','Gains','n'],['losses','Losses','n'],['net_delta','Net delta','n']],note:'Ionic pairs formed or broken by each substitution.'},
  {key:'benchmark_7_surface_solubility',label:'7 · Surface aggregation & solubility',fields:[['mean_score','Mean score','num'],['min_score','Lowest','num'],['below_60_count','Below 60','n']],note:'Kyte-Doolittle shift weighted by solvent accessibility.'},
  {key:'benchmark_8_evolution_and_structure',label:'8 · Evolution & secondary structure',fields:[['conservative_count','Conservative','n'],['caution_count','Caution flags','n'],['mean_blosum62','Mean BLOSUM62','num']],note:'BLOSUM62 tolerance and helix/sheet compatibility.'}
];

function setNote(text,isError){
  const node=$('note');node.textContent=text||'';node.className='hint'+(isError?' error':'');
}
/** Shell.result does the fetch and the parse. Status 0 means the request never landed: this service is a
 *  separate process on another port, so "unreachable" is a normal state with its own wording, and FastAPI
 *  reports the reason in detail rather than message. */
async function call(path,options){
  const r=await Shell.result(API+path,options||{signal:AbortSignal.timeout(15000)});
  if(!r.status)throw new Error('The benchmark service is unavailable. Saved reports remain accessible in the workspace.');
  if(!r.ok){
    const detail=r.data&&r.data.detail;
    throw new Error(typeof detail==='string'?detail:(detail?JSON.stringify(detail):'Request failed ('+r.status+')'));
  }
  return r.data;
}

function renderPresets(){
  const list=$('presetList');list.replaceChildren();
  PRESETS.forEach(preset=>{
    const item=el('li'),button=el('button');
    button.type='button';
    button.append(el('span','n',preset.pdb+' · chain '+preset.chain),el('span','m',preset.goal));
    button.onclick=()=>{
      $('pdbId').value=preset.pdb;$('chainId').value=preset.chain;
      $('sites').value=preset.sites;$('goal').value=preset.goal;
      setNote('Loaded '+preset.pdb+'. Adjust the goal, then run the benchmark.',false);
    };
    item.append(button);list.append(item);
  });
}

const query=new URLSearchParams(location.search),ref=RunReview.context(query);
const labStage=/^[0-4]$/.test(query.get('labStage'))?Number(query.get('labStage')):undefined;

let active=null,viewer,run=null,model=null,rows=[],meta=null,local=null,drawn=false,selected=-1;
let token=0,loadSerial=0,records=[],offline=false,reading=true,surface=false,previous=null;
const link=(label,url)=>{const a=el('a','btn',label);a.href=url;return a};
const labLink=c=>link('View run in Protein Lab 3D',RunReview.url('protein-research',c));
const researchLink=c=>link('Search literature',RunReview.url('agent',c));
const pdb=x=>/^[1-9][A-Z0-9]{3}$/i.test(x||'');
const acc=x=>!!RunReview.context(new URLSearchParams({acc:x})).acc;
const num=BenchmarkExplorer.num;
const plot=BenchmarkExplorer.create(pick);
const add=(p,tag,cls,text)=>{const n=el(tag,cls,text);p.append(n);return n};
const buttons=[...document.querySelectorAll('.bench-tabs button')];
let accuracyDrawn=false;
function tab(index){
  buttons.forEach((b,i)=>{
    const on=i===index;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;
    $(b.getAttribute('aria-controls')).hidden=!on;
    // The measurements are fetched the first time their tab opens, so they never compete with the structure viewer.
    if(on&&b.getAttribute('aria-controls')==='accuracyView'&&!accuracyDrawn){accuracyDrawn=true;ChanceLine.mount($('accuracyRoot'))}
  });
  viewer?.resize();
}
buttons.forEach((b,i)=>{
  b.onclick=()=>tab(i);
  b.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();const j=(i+(e.key==='ArrowRight'?1:buttons.length-1))%buttons.length;tab(j);buttons[j].focus();
  };
});
function search(open){
  $('searchCard').hidden=!open;
  $('changeProtein').setAttribute('aria-expanded',String(open));
  $('changeProtein').textContent=open&&active?'Close search':'Change protein';
  if(open&&!local)$('targetQuery').focus({preventScroll:true});
}
function configure(open){
  $('newBenchmark').hidden=!open;$('configure').setAttribute('aria-expanded',String(open));
}
$('configure').onclick=()=>configure($('newBenchmark').hidden);
$('changeProtein').onclick=()=>search(!active||$('searchCard').hidden);
const picker=LabPicker.create({
  read:async path=>{
    const r=await fetch(path,{signal:AbortSignal.timeout(18000)});
    if(!r.ok)throw Error();return r.json();
  },pdb,acc,
  select(id,accession){
    const next=RunReview.context(new URLSearchParams({pdb:pdb(id)?id:'',acc:pdb(id)?accession:id}));
    if(!next.pdb&&!next.acc){setNote('Check this identifier.',true);return false}
    openTarget(next);return true;
  },
  preview(file){
    if(!local)previous={active,run};
    openTarget({},null,file);
  },
  restore(){const saved=previous;previous=null;openTarget(saved?.active||null,saved?.run||null)}
});
function updatePicker(){
  picker.update({pdbId:active?.pdb||'',uniprotAccession:active?.acc||''},meta,local,0);
  $('openLocal').textContent=local?'Choose another file':'Load local .pdb file';
}
function selectReport(record){
  if(!record)return;
  const identity=RunReview.context(new URLSearchParams({pdb:record.protein.pdb_id,chain:record.protein.chain_id||'',runId:record.run_id}));
  if(!identity.pdb||!identity.runId){setNote('Invalid report identifier.',true);return}
  if(active?.pdb===identity.pdb)identity.acc=active.acc;
  else if(ref.pdb===identity.pdb)identity.acc=ref.acc;
  openTarget(identity,record);
}
function navigation(){
  const links=$('runLinks');links.replaceChildren();
  $('openStructures').href='/app/proteins';
  $('sumPdb').textContent=local?'Private file':active?(active.pdb||active.acc)+(active.chain?' / Chain '+active.chain:''):'Choose a protein';
  $('runStamp').textContent=local?'Browser only':run?'Run '+run.run_id.slice(0,8):active?'Structure only':'';
  $('viewerId').textContent=local?'Local PDB':active?.pdb||active?.acc||'No target';
  $('runList').value=run?.run_id||'';
  if(local)return;
  if(!active)return;
  const target=RunReview.url('proteins',active);
  $('openStructures').href=target;
  links.append(run?labLink(active):link('Open in Protein Lab',RunReview.url('protein-research',active)),link('Protein structures',target));
  if(active.pdb)links.append(researchLink(active));
  else if(active.acc)links.append(link('Search literature','/app/agent?'+new URLSearchParams({q:'Find primary literature for UniProt '+active.acc+' and cite the sources.'})));
  history.replaceState(null,'',RunReview.url('benchmarks',{...active,stage:labStage}));
}
function summary(){
  const box=$('structureSummary');box.replaceChildren();
  if(!active){
    add(box,'span','eyebrow','Workspace');add(box,'h2',null,'Start with a structure or saved report');
    add(box,'p','hint','Search by name or identifier to explore recorded coordinates. Open a saved report for its review history, or compare the available records.');
    return;
  }
  add(box,'span','eyebrow',local?'Private preview':active.pdb?'PDB entry':'AlphaFold model');
  add(box,'h2',null,local?.name||meta?.name||active.pdb||active.acc);
  if(meta)add(box,'p','hint',[meta.accession,meta.organism,meta.length&&meta.length+' aa'].filter(Boolean).join(' / '));
  const sw=sourceWarning(active,!!local);if(sw)add(box,'p','hint',sw);
  if(!model||!rows.length){add(box,'p','hint',$('viewerStatus').textContent||'No chain loaded.');return}
  const grid=add(box,'div','measurements');
  const items=[['Chain residues',rows.length],['Chains',model.chains.size],['C\u03b1 positions',rows.filter(r=>r.xyz).length]];
  for(const [title,n] of items){const cell=add(grid,'div');add(cell,'small',null,title);add(cell,'strong',null,n)}
  add(box,'p','hint',[model.method,model.resolution&&model.resolution+' \u00c5',model.ranges.length?model.ranges.length+' secondary structure records':'No HELIX or SHEET records'].filter(Boolean).join(' / '));
  const b=add(box,'button','btn','Explore coordinates');b.onclick=()=>tab(1);
}
function showMatches(){
  $('stage').hidden=!!run;
  if(run)return;
  const box=$('matches');box.replaceChildren();
  const available=local||active&&!active.pdb?[]:records.filter(r=>!active||RunReview.matches(r,active));
  $('stageHint').textContent=local?'Private files are excluded from saved report matching.':active&&!active.pdb?'Choose a listed experimental structure to match a PDB report.':
    reading?'Reading saved reports\u2026':offline?'Report service unavailable. Structure browsing remains available.':
    available.length?'Open a report to inspect the recorded rounds and commentary.':'No saved runs match this structure and chain.';
  for(const item of available.slice(0,5)){
    const b=add(box,'button','saved-row');b.onclick=()=>selectReport(item);
    add(b,'strong',null,item.protein.pdb_id+' / '+item.protein.chain_id);
    add(b,'span',null,item.run_id.slice(0,8));add(b,'span',null,item.generated_at?.slice(0,10)||'Open');
  }
}
function pick(i){
  selected=rows[i]?i:-1;
  const r=rows[selected];
  $('zoomStructure').disabled=!drawn||!r;plot.mark(selected);
  if(drawn){if(r)viewer.highlightRange([r]);else viewer.highlight(null)}
  $('positionInfo').textContent=r?[r.chain+' '+r.aa+r.resi,r.ss,
    r.xyz?'C\u03b1 ('+r.xyz.map(num).join(', ')+') \u00c5':'C\u03b1 missing',
    (active?.acc&&!active.pdb?'pLDDT ':'B column ')+num(r.b)].filter(Boolean).join(' / '):
    rows.length?'Select a residue in 3D or on the coordinate plot.':'';
}
function chainChanged(chain){
  active.chain=chain;$('labChain').value=chain;rows=model.chains.get(chain)||[];
  if(run&&run.protein.chain_id!==chain){run=null;active.runId='';reportPanels()}
  plot.set(rows,local?'local':active.pdb?'pdb':'af');pick(-1);
  navigation();summary();showMatches();
}
$('labChain').onchange=e=>chainChanged(e.target.value);
$('resetStructure').onclick=()=>{viewer?.reset();pick(-1)};
$('zoomStructure').onclick=()=>{if(drawn&&selected>=0)viewer.instance?.transformCls.zoominSelection()};
$('styleStructure').onclick=async()=>{
  if(!drawn)return;
  const mine=token;
  try{
    await viewer.setStyle(surface?'cartoon':'surface');
    if(mine!==token)return;
    surface=!surface;$('styleStructure').textContent=surface?'Cartoon':'Surface';
  }catch{setNote('This style is unavailable for the current file.',true)}
};
function viewerMessage(text){
  $('viewerStatus').textContent=text;$('viewerStatus').hidden=!text;
}
async function openTarget(next,record=null,file=null){
  const mine=++token;
  picker.reset();setNote('');
  active=next?{...next}:null;local=file;run=record;
  if(active&&!local&&ref.project&&(!ref.pdb||ref.pdb===active.pdb)&&(!ref.chain||!active.chain||ref.chain===active.chain))active.project=ref.project;
  meta=active?.acc&&meta?.accession===active.acc?meta:null;
  drawn=surface=false;model=null;rows=[];pick(-1);plot.set([],'');
  $('styleStructure').textContent='Surface';$('labChain').replaceChildren();
  $('resetStructure').disabled=$('styleStructure').disabled=true;
  $('runModel').style.visibility='hidden';
  viewerMessage(active?'Reading coordinates\u2026':'Choose a public structure or a local PDB file.');
  $('configure').hidden=!!local;
  configure(!local&&!run);
  if(active?.pdb&&!run&&!local)fillRunTarget(active);
  $('runList').disabled=!!local||!records.length;
  updatePicker();search(!active||!!file);$('changeProtein').hidden=!active||!!file;
  navigation();reportPanels();summary();showMatches();tab(0);
  if(!active)return;
  const {acc:accession,pdb:id}=active;
  if(accession&&!meta){
    fetch('/api/structures/entry/'+accession,{signal:AbortSignal.timeout(18000)})
      .then(r=>r.ok?r.json():Promise.reject()).then(d=>{
        if(mine!==token)return;meta=d;updatePicker();summary();
      }).catch(()=>{if(mine===token)setNote('UniProt details unavailable. Other views remain accessible.',true)});
  }
  const source=file?'local':id?'pdb':'af';
  try{
    viewer||=StructureViewer.create($('runModel'),{rotate:false,browserOnly:true,onResidue:atom=>{
      if(!drawn)return;
      const c=String(atom.chain).trim();
      if(!model.chains.has(c))return;
      if(c!==active.chain)chainChanged(c);
      pick(rows.findIndex(r=>r.resi===String(atom.resi)));
    }});
    viewer.prepare();
    let text=file?.text;
    if(!file){
      const response=await fetch('/api/structures/file/'+source+'/'+(id||accession)+'.pdb',{signal:AbortSignal.timeout(24000)});
      if(!response.ok)throw Error();
      text=await response.text();
    }
    if(mine!==token)return;
    model=file?.model||LabMath.parse(text);
    if(!model.chains.size)throw Error();
    for(const c of model.chains.keys())$('labChain').add(new Option(c||'Blank',c));
    const preferred=[...model.chains].find(([,rr])=>rr.some(r=>r.aa!=='X'))?.[0]??model.chains.keys().next().value;
    if(active.chain&&!model.chains.has(active.chain)&&run){
      $('labChain').add(new Option(active.chain+' (absent)',active.chain));
      setNote('The saved chain is absent from these coordinates. Choose another chain for an independent view.',true);
      chainChanged(active.chain);
    }else{
      if(active.chain&&!model.chains.has(active.chain))setNote('Requested chain absent. Showing the first available protein chain.',true);
      chainChanged(model.chains.has(active.chain)?active.chain:preferred);
    }
    viewerMessage('Drawing structure\u2026');

    await viewer.load({text,id:file?'FILE':id||accession,source,kind:source==='af'?'predicted':'experimental',colour:'secondary structure'});
    if(mine!==token)return;
    drawn=true;$('runModel').style.visibility='visible';viewerMessage('');
    $('resetStructure').disabled=$('styleStructure').disabled=false;
    viewer.resize();pick(selected);
  }catch{
    if(mine!==token)return;
    viewerMessage(rows.length?'3D view unavailable. Coordinate plots remain accessible.':'Coordinates unavailable. Try another source or file.');
    summary();const retry=add($('viewerStatus'),'button','btn','Retry');
    retry.onclick=()=>openTarget(active,run,local);
  }
}

function runMenus(){
  for(const [name,empty] of [['runList','Choose saved report'],['leftRun','Select first report'],['rightRun','Select second report']]){
    const menu=$(name),prior=menu.value;
    menu.replaceChildren(new Option(records.length?empty:'No saved reports',''));
    records.forEach(r=>menu.add(new Option(reportLabel(r),r.run_id)));
    menu.disabled=!records.length||(name==='runList'&&!!local);
    if(records.some(r=>r.run_id===prior))menu.value=prior;
    else if(name==='leftRun'&&records.length)menu.value=records[0].run_id;
    else if(name==='rightRun'&&records.length>1)menu.value=records[1].run_id;
  }
  $('runList').value=run?.run_id||'';
  compare();suite();
}
function lookup(name){return records.find(r=>r.run_id===$(name).value)}
$('runList').onchange=()=>{const r=lookup('runList');if(r)selectReport(r);else $('runList').value=run?.run_id||''};
async function loadRuns(initial=false){
  const ticket=++loadSerial,started=token;reading=true;
  try{
    const index=await call('/api/v1/design');
    if(ticket!==loadSerial)return;
    $('benchmarkService').textContent='Benchmark service connected.';
    const ids=(index.runs||[]).filter(id=>typeof id==='string'&&/^[a-f0-9-]{8,64}$/i.test(id));
    const wanted=initial&&RunReview.resolve(ids,ref.runId);
    if(wanted)ids.splice(0,0,...ids.splice(ids.indexOf(wanted),1));
    const list=[];
    // Resolve a deep link immediately, then let the rest populate comparison menus.
    if(wanted){
      const saved=await call('/api/v1/design/'+wanted).catch(()=>null);
      if(ticket!==loadSerial)return;
      if(saved?.run_id===wanted&&pdb(saved.protein?.pdb_id)){
        list.push(saved);
        if(started===token&&RunReview.matches(saved,ref)&&(!query.has('pdb')||ref.pdb)&&(!query.has('chain')||ref.chain))selectReport(saved);
      }
    }
    for(let i=wanted?1:0;i<ids.length;i+=4){
      $('benchmarkService').textContent='Reading saved reports · '+i+' of '+ids.length;
      const batch=ids.slice(i,i+4);
      const result=await Promise.all(batch.map(id=>call('/api/v1/design/'+id).catch(()=>null)));
      if(ticket!==loadSerial)return;
      result.forEach((r,j)=>{
        if(r?.run_id===batch[j]&&pdb(r.protein?.pdb_id))list.push(r);
      });
    }
    if(ticket!==loadSerial)return;
    $('benchmarkService').textContent='Benchmark service connected · '+list.length+' saved reports';
    records=list.sort((a,b)=>String(b.generated_at||'').localeCompare(String(a.generated_at||'')));
    offline=false;reading=false;runMenus();
    if(initial&&query.has('runId')&&started===token){
      const record=records.find(r=>r.run_id===wanted);
      if(record&&RunReview.matches(record,ref)&&(!query.has('pdb')||ref.pdb)&&(!query.has('chain')||ref.chain))selectReport(record);
      else{
        openTarget(ref.pdb||ref.acc?{...ref,runId:''}:null);
        setNote('Run unavailable, ambiguous or mismatched. Choose an available report.',true);
      }
    }else if(list.length<ids.length)setNote((ids.length-list.length)+' saved reports could not be read.',true);
    showMatches();
  }catch{
    if(ticket!==loadSerial)return;
    reading=false;offline=true;runMenus();
    $('benchmarkService').textContent='Benchmark service could not be reached. Use Run benchmark to retry the connection.';
    if(initial&&query.has('runId')&&started===token)openTarget(ref.pdb||ref.acc?{...ref,runId:''}:null);
    showMatches();setNote('Saved reports unavailable. Public structure search and private files still work.',true);
  }
}
function table(host,headings){
  host.replaceChildren();const wrap=add(host,'div','bench-tablewrap'),t=add(wrap,'table','bench-table');
  const tr=add(add(t,'thead'),'tr');
  for(const title of headings)add(tr,'th',null,title);
  return add(t,'tbody');
}
function compare(){
  const box=$('comparison'),a=lookup('leftRun'),b=lookup('rightRun');
  if(!a||!b||a===b){box.textContent=records.length<2?'A second saved report is needed to compare two runs.':'Choose two different reports.';return}
  const body=table(box,['Reported field','A','B','B minus A']);
  const left=BenchmarkExplorer.comparison(a),right=BenchmarkExplorer.comparison(b);
  for(const [name,n] of Object.entries(left)){
    const row=add(body,'tr'),m=right[name];
    const delta=Number.isFinite(n)&&Number.isFinite(m)?num(m-n):null;
    for(const col of [name,n,m,delta])add(row,'td',null,col??'\u2014');
  }
}
$('leftRun').onchange=$('rightRun').onchange=compare;
function suite(){
  const body=table($('matrix'),['Structure','Chain','Rounds','Runtime','Report']);
  const latest=new Map();
  for(const item of records){
    const k=item.protein.pdb_id+' / '+item.protein.chain_id;
    if(!latest.has(k))latest.set(k,item);
  }
  const sources=new Set([...PRESETS.map(p=>p.pdb),...records.map(r=>r.protein.pdb_id)]);
  for(const id of sources){
    const group=[...latest.values()].filter(r=>r.protein.pdb_id===id);
    if(!group.length)group.push(null);
    for(const item of group){
      const row=add(body,'tr');add(row,'td',null,id);
      const data=item?BenchmarkExplorer.comparison(item):{};
      for(const name of ['Chain','Recorded rounds','Runtime (s)'])add(row,'td',null,data[name]??'\u2014');
      const cell=add(row,'td');
      if(!item){
        cell.textContent=offline?'Offline':'No report';
        const inspect=add(row.firstElementChild,'button','note-link','View');
        inspect.disabled=!!local;inspect.onclick=()=>openTarget({pdb:id});
      }
      else{
        const b=add(cell,'button','note-link',item.run_id.slice(0,8));
        b.disabled=!!local;b.onclick=()=>selectReport(item);
      }
    }
  }
}
function showHistory(record){
  const box=$('roundReview');box.replaceChildren();
  add(box,'span','eyebrow','Saved report / '+record.run_id.slice(0,8));
  add(box,'h2',null,'3D gate audit trail');
  const groups=record.recorded_rounds||[];
  for(const item of groups){
    const section=add(box,'details','round');
    const label=add(section,'summary');
    add(label,'strong',null,'Round '+item.round);
    add(label,'span',null,item.total+' recorded');
    const graph=add(label,'span','round-bar');
    for(const key of ['passed','rejected']){
      const seg=add(graph,'span',key);seg.style.width=(item.total?item[key]*100/item.total:0)+'%';
    }
    add(label,'span',null,item.passed+' passed / '+item.rejected+' rejected');
    add(section,'p','hint',(item.total?num(100*item.passed/item.total)+'% passed. ':'')+(item.total-item.passed-item.rejected)+' entries with another status. Counts reflect the stored record.');
  }
  if(groups.length<2)add(box,'p','hint',groups.length?'Only one round has recorded entries.':'No recorded round data.');
  const details=record.benchmarks||{},box2=$('baselines');box2.replaceChildren();
  for(const [i,title] of ['Recorded geometry checks','Quality checks','Runtime'].entries()){
    const spec=CARDS[i],data=details[spec.key]||{};
    add(box2,'h3',null,title);
    const fields=spec.fields.slice(0,2);
    const max=i===2?Math.max(1,...fields.map(([k])=>Number.isFinite(data[k])?data[k]:0)):100;
    for(const [key,name,unit] of fields){
      const n=data[key],bar=add(box2,'div','baseline');
      add(bar,'span',null,name);
      const track=add(bar,'span','track');
      if(Number.isFinite(n))add(track,'span').style.width=Math.max(0,Math.min(100,n*100/max))+'%';
      add(bar,'b',null,Number.isFinite(n)?num(n)+(unit==='pct'?'%':' s'):'\u2014');
    }
  }
}
function goToNotes(key){
  const option=[...$('entryList').options].find(o=>o.value===key);
  if(!option){setNote('No matching commentary was recorded.');return}
  $('entryList').value=key;showEntry();tab(2);
  $('entryList').focus();
}
function showEntry(){
  const key=$('entryList').value;
  for(const id of ['verdicts','behavioral']){
    const host=$(id);let visible=0;
    for(const card of host.querySelectorAll('.vcard')){
      card.hidden=card.dataset.record!==key;
      if(!card.hidden)visible++;
    }
    host.hidden=!visible&&!!host.querySelector('.vcard');
  }
}
$('entryList').onchange=showEntry;
function statusKey(){return 'syntheos.report.review.'+run.run_id}
$('reviewStatus').onchange=()=>{
  try{localStorage.setItem(statusKey(),$('reviewStatus').value);$('reviewNotice').textContent='Saved in this browser for this report.'}
  catch{$('reviewNotice').textContent='Browser storage unavailable. Change was not saved.'}
};
function reportPanels(){
  $('result').hidden=$('noteReader').hidden=!run;
  $('noNotes').hidden=!!run;
  $('scoreDetails').open=false;
  suite();
  if(!run)return;
  renderReport(run);
  const menu=$('entryList');menu.replaceChildren();
  for(const name of new Set([...$('noteReader').querySelectorAll('.vcard')].map(n=>n.dataset.record)))menu.add(new Option(name||'Unnamed record',name));
  menu.disabled=!menu.length;
  showEntry();
  $('reviewStatus').selectedIndex=0;$('reviewNotice').textContent='Stored in this browser only. This is a report review status.';
  try{
    const saved=localStorage.getItem(statusKey());
    if([...$('reviewStatus').options].some(o=>o.value===saved))$('reviewStatus').value=saved;
  }catch{$('reviewNotice').textContent='Local storage unavailable.'}
}
function renderCards(benchmarks){
  const box=$('cards');box.replaceChildren();
  CARDS.forEach(spec=>{
    const data=(benchmarks&&benchmarks[spec.key])||{};
    const card=el('details','bcard');
    card.append(el('summary',null,spec.label));
    const list=el('dl');
    spec.fields.forEach(([key,label,kind])=>{
      list.append(el('dt',null,label),el('dd',null,fmt(data[key],kind)));
    });
    card.append(list,el('p','note',spec.note));
    box.append(card);
  });
}

function renderTable(run){
  const body=$('candBody');body.replaceChildren();
  const cards=run.scorecards||[];
  $('candEmpty').hidden=cards.length>0;
  if(run.ranking&&run.ranking.note)$('rankingNote').textContent=run.ranking.note;
  cards.forEach((card,index)=>{
    const m=card.metrics||{};
    const row=el('tr',index===0?'top':null);
    const cells=[
      [String(index+1),''],
      [card.mutation,'mut'],
      [fmt(card.predicted_ddg_kcal_mol,'num')+(card.predicted_ddg_kcal_mol!=null&&card.prediction_model&&card.prediction_model.typical_error_kcal!=null?' \u00b1 '+card.prediction_model.typical_error_kcal:''),card.predicted_ddg_kcal_mol==null?'':(card.predicted_ddg_kcal_mol>=0?'good':'bad')],
      [fmt(m.composite_score_100!==undefined?m.composite_score_100:card.composite_score_100,'n'),''],
      [fmt(m.ddG_kcal_mol,'num'),m.ddG_kcal_mol<=0?'good':'bad'],
      [fmt(m.predicted_dTm_C,'num'),m.predicted_dTm_C>0?'good':(m.predicted_dTm_C<0?'bad':'')],
      [fmt(m.salt_bridge_delta,'n'),m.salt_bridge_delta>0?'good':(m.salt_bridge_delta<0?'bad':'')],
      [fmt(m.solubility_score,'n'),m.solubility_score<60?'bad':''],
      [fmt(m.blosum62_score,'n'),m.blosum62_score<=-2?'bad':(m.blosum62_score>=0?'good':'')],
      [m.secondary_structure_compatible?'Compatible':'Caution',m.secondary_structure_compatible?'':'bad'],
      [fmt(m.active_site_clearance_A,'num'),''],
      [fmt(m.esm_llr,'num'),'']
    ];
    cells.forEach(([text,cls])=>row.append(el('td',cls,text)));
    const notes=el('button','note-link',card.mutation);notes.type='button';
    notes.setAttribute('aria-label','Review saved notes for '+formatFieldValue(card.mutation));
    row.cells[1].replaceChildren(notes);
    row.onclick=e=>{if(!e.target.closest('a'))goToNotes(card.mutation)};
    const report=el('td');
    if(active?.pdb){
      const a=labLink(active);a.textContent='Open report';a.title='Open the saved run in Protein Lab';
      report.append(a);
    }
    row.append(report);
    body.append(row);
  });
}

function renderReferenceEvidence(run){
  const panel=$('referenceEvidence'),body=$('evidenceBody');
  body.replaceChildren();
  const analyses=run.candidate_analyses||[];
  panel.hidden=!run.analysis_schema_version;
  if(panel.hidden)return;
  const totals=run.aggregate_metrics||{};
  const inventory=$('siteInventory');inventory.replaceChildren();
  const sites=run.functional_sites?.sites||[],ligands=run.functional_sites?.ligands||[];
  add(inventory,'h3',null,'Site and ligand inventory');
  add(inventory,'p','hint',sites.length+' protected or annotated sites / '+ligands.length+
      ' observed non-water ligands. Missing annotations or ligands do not establish biological absence.');
  for(const site of sites){
    const button=add(inventory,'button','btn',site.chain_id+' '+(site.resname||'')+site.residue_number+
      (site.insertion_code||'')+' / '+site.annotation_type+' / '+site.evidence_level);
    button.type='button';button.onclick=()=>focusEvidenceResidue(site.chain_id,site.residue_number,site.insertion_code);
  }
  for(const ligand of ligands){
    const button=add(inventory,'button','btn',ligand.chain_id+' '+ligand.resname+' '+ligand.residue_number+
      ' / '+ligand.category+' (observed)');
    button.type='button';button.onclick=()=>focusEvidenceResidue(ligand.chain_id,ligand.residue_number,ligand.insertion_code);
  }
  $('evidenceSummary').textContent=(totals.proposals??analyses.length)+' proposals / '+
    (totals.unique_candidates??analyses.length)+' unique candidates / '+
    (totals.eligible_candidates??0)+' passed the legacy geometry gate. '+
    'The new evidence fields report reference geometry only.';
  for(const item of analyses){
    const identity=item.mutation_identity||{},m=item.metrics||{},row=el('tr');
    const label=[identity.wild_type||'?',identity.author_residue_number||'?',
      identity.insertion_code||'',identity.mutant?'→'+identity.mutant:''].join('');
    const ligand=m.ligand_distance?.value;
    const contacts=m.interface_contacts?.value;
    for(const value of [label,item.decision||'UNKNOWN',item.functional_decision||'UNKNOWN',
      Number.isFinite(ligand)?ligand.toFixed(2)+' Å':'Unavailable',
      Number.isFinite(contacts)?String(contacts):'Unavailable',
      (item.reason_codes||[]).join('; ')||'No gate reason recorded'])row.append(el('td',null,value));
    const button=el('button','note-link',label);button.type='button';
    button.setAttribute('aria-label','Focus residue '+label+' in the structure viewer');
    button.onclick=()=>focusEvidenceResidue(identity.chain_id,identity.author_residue_number,identity.insertion_code);
    row.cells[0].replaceChildren(button);
    body.append(row);
  }
  if(!analyses.length){const row=el('tr');const cell=el('td',null,'No candidates were evaluated.');cell.colSpan=6;row.append(cell);body.append(row)}
}

function focusEvidenceResidue(chain,number,insertionCode){
  if(!active||!model){setNote('Load the report structure to focus this residue.');return}
  if(chain!==active.chain){setNote('Select chain '+chain+' in the structure controls to inspect this residue.');return}
  const key=String(number)+(insertionCode||'').trim();
  const index=rows.findIndex(r=>String(r.resi).trim()===key);
  if(index<0){setNote('This residue is unresolved in the displayed coordinates.');return}
  pick(index);tab(1);
}

function renderVerdicts(run){
  const box=$('verdicts');box.replaceChildren();
  const verdicts=run.ranked_verdicts||[];
  if(!verdicts.length){
    const reason=(run.judge&&run.judge.reason)||'No verdicts were returned for this run.';
    box.append(el('p','hint',reason));
    return;
  }
  verdicts.forEach(verdict=>{
    const card=el('div','vcard'),head=el('div','vhead');
    add(card,'small','eyebrow','Saved verdict');
    head.append(el('span','rank','#'+(verdict.rank||'')));
    head.append(el('span','mut',verdict.mutation||''));
    for(const chip of RunReview.verdictChips(verdict))head.append(el('span',chip.startsWith('confidence')?'conf':'pill',chip));
    card.append(head);
    card.dataset.record=verdict.mutation||'';
    card.append(el('p','hint',runStructureNote(run)));
    if(verdict.biophysical_summary)card.append(el('p',null,verdict.biophysical_summary));
    if(verdict.tradeoff_note)card.append(el('p','trade',verdict.tradeoff_note));

    box.append(card);
  });
}

function renderBehavioral(run){
  const box=$('behavioral');box.replaceChildren();
  const behavioral=run.behavioral_pipeline||{};
  const entries=behavioral.candidates||[];
  if(!entries.length){
    box.append(el('p','hint',behavioral.error?('Behavioral analysis unavailable: '+formatFieldValue(behavioral.error)):'No behavioral analysis was recorded for this run.'));
    return;
  }
  entries.forEach(entry=>{
    const synthesis=entry.stage_b_behavioral_profile||{};
    const triage=entry.stage_a_triage||{};
    const profile=synthesis.operating_behavior_profile||{};
    const card=el('div','vcard'),head=el('div','vhead');
    add(card,'small','eyebrow','Behavioral analysis');
    head.append(el('span','mut',entry.mutation||''));
    card.dataset.record=entry.mutation||'';
    card.append(el('p','hint',runStructureNote(run)));
    // Each stage names the model that answered: a fallback replies in the same voice as the tier the docs name.
    const answered=[['Stage A',triage],['Stage B',synthesis]].filter(([,r])=>r.answered_by).map(([name,r])=>name+': '+r.answered_by);
    if(answered.length)card.append(el('p','hint','Answered by '+answered.join(' · ')));
    if(synthesis.final_disposition)head.append(el('span','pill',formatFieldValue(synthesis.final_disposition).replace(/_/g,' ').toLowerCase()));
    head.append(el('span','pill',formatFieldValue(entry.status||'').replace(/_/g,' ').toLowerCase()));
    if(synthesis.behavioral_confidence_100!==undefined&&synthesis.behavioral_confidence_100!==null)
      head.append(el('span','conf','confidence '+fmt(synthesis.behavioral_confidence_100,'n')));
    card.append(head);
    const section=(title,value)=>{
      if(value==null||value==='')return;
      const details=add(card,'details','comment-section');
      add(details,'summary',null,title);
      add(details,'p','trade',formatFieldValue(value));
    };
    if(Object.keys(triage).length)section('Recorded triage',triage);
    if(typeof profile==='string'||Array.isArray(profile))section('Profile',profile);
    else{
      const {thermal_unfolding_behavior,ph_and_ionic_sensitivity,allosteric_and_catalytic_impact,...other}=profile;
      section('Thermal',thermal_unfolding_behavior);
      section('pH and ionic sensitivity',ph_and_ionic_sensitivity);
      section('Allosteric and catalytic commentary',allosteric_and_catalytic_impact);
      if(Object.keys(other).length)section('Profile',other);
    }
    section('Limitations',synthesis.key_risk_caveat);
    if(synthesis.synthesized_summary)card.append(el('p',null,synthesis.synthesized_summary));
    if(entry.reason)card.append(el('p','trade',entry.reason));
    const micro=entry.micro_environment||{};
    const counts=(micro.radius_10A_neighbors||{}).counts||{};
    const parts=[];
    if(Object.keys(counts).length)parts.push('10 Å neighbours: '+formatFieldValue(counts.negative)+' neg · '+formatFieldValue(counts.positive)+' pos · '+formatFieldValue(counts.hydrophobic)+' hyd · '+formatFieldValue(counts.polar_neutral)+' polar');
    if(micro.site_wt_bfactor_A2!==null&&micro.site_wt_bfactor_A2!==undefined)
      parts.push('site B-factor '+fmt(micro.site_wt_bfactor_A2,'num')+' Å²');
    // The next two are computed from a hand-picked formula and a graph rank, not read from the structure, so they sit apart.
    const estimates=[];
    if(micro.allosteric_centrality_percentile!==undefined&&micro.allosteric_centrality_percentile!==null)
      estimates.push('contact-graph betweenness percentile '+fmt(micro.allosteric_centrality_percentile,'n')+'% (Stage A rejects above 85, a hand-picked cut-off)');
    if(micro.adjacent_strain_propagation!==undefined)estimates.push('strain propagation '+(micro.adjacent_strain_propagation?'yes':'no')+' (hand-picked formula)');

    if(parts.length)section('Recorded from the structure',parts);
    if(estimates.length)section('Estimates, not measurements',estimates);
    box.append(card);
  });
}

function renderHighlights(run){
  const box=$('highlights');box.replaceChildren();
  const highlights=((run.viewer&&run.viewer.viewer_highlights)||[]);
  if(!highlights.length){
    box.append(el('p','hint','No structure highlights were recorded for this run.'));
    return;
  }
  highlights.forEach(highlight=>{
    const chip=el('span','hl'),dot=el('i');
    dot.style.backgroundColor=highlight.color||'#9ca3af';
    chip.append(dot,el('span',null,RunReview.highlightText(highlight)));
    box.append(chip);
  });
}

function renderReport(run){
  showHistory(run);
  const protein=run.protein||{},ai=run.ai||{},judge=run.judge||{};
  $('sumPdb').textContent=formatFieldValue(protein.pdb_id)+' · chain '+(protein.chain_id||'');
  $('sumGoal').textContent=formatFieldValue(protein.goal);
  $('sumMeta').textContent=[
    (protein.total_residues?protein.total_residues+' residues':''),
    ('protected sites '+(protein.catalytic_sites?.length?formatFieldValue(protein.catalytic_sites):'none')),
    ('latency '+fmt(run.latency_s,'s')),
    ('run '+String(run.run_id||'').slice(0,8))
  ].filter(Boolean).join(' · ');
  let structureNote=$('reportStructureWarning');
  if(!structureNote){structureNote=el('p','hint');structureNote.id='reportStructureWarning';$('sumMeta').after(structureNote)}
  structureNote.textContent=runStructureNote(run);
  // What the 6.0 \u00c5 active-site check actually covered in this run. Reports saved before it was recorded show nothing.
  $('sumProtection').textContent=protein.site_protection?formatFieldValue(protein.site_protection):'';
  $('sumProtection').hidden=!protein.site_protection;
  const failureBox=$('reportedFailures');failureBox.replaceChildren();
  const paperFailures=run.reported_failures||[];
  const flagged=(run.evaluated||[]).filter(item=>item.reported_failure);
  if(paperFailures.length||flagged.length){
    const details=el('details'),summary=el('summary');
    summary.textContent='Paper-reported failures: '+paperFailures.length+' · proposals vetoed: '+flagged.length;
    details.append(summary);
    for(const item of paperFailures){
      const pin=el('p','hint');
      const citation=[item.title,item.doi?'doi:'+item.doi:null].filter(Boolean).join(' · ');
      pin.append(el('strong',null,item.variant+' — '+item.failure+' '),document.createTextNode('“'+item.quote+'”'+(citation?' '+citation:'')));
      details.append(pin);
    }
    for(const item of flagged){
      const row=el('p','hint');
      row.append(el('strong',null,'Vetoed proposal: '+(item.mutation||'?')+' '),document.createTextNode((item.reasons||[]).join(' ')));
      details.append(row);
    }
    failureBox.append(details);
  }
  const checks=(run.scorecards||[]).map(c=>[c.mutation,RunReview.functionalCheckText(c.functional_site_assessment)]).filter(([,text])=>text);
  $('funcCheckRows').replaceChildren(...checks.map(([mutation,text])=>el('li',null,formatFieldValue(mutation)+': '+text)));
  $('funcCheck').hidden=!checks.length;
  $('judgeLine').textContent=judge.status==='ok'
    ? ('Ranked by '+formatFieldValue(judge.model)+(ai.rounds_run?' · '+ai.rounds_run+' AI proposal round(s)':''))
    : formatFieldValue(judge.reason||ai.error||'Judge unavailable for this run.');
  const recommendation=run.executive_recommendation||'';
  $('recLine').textContent=recommendation?formatFieldValue(recommendation):'';
  $('recLine').hidden=!recommendation;
  renderCards(run.benchmarks);
  renderTable(run);
  renderReferenceEvidence(run);
  renderVerdicts(run);
  renderBehavioral(run);
  renderHighlights(run);
  $('stage').hidden=true;
  $('result').hidden=false;

}

async function runBenchmark(){
  const button=$('runBtn');button.disabled=true;
  setNote('Running the closed-loop design pipeline… this can take up to a minute.',false);
  try{
    const sites=$('sites').value.trim().split(/[,\s]+/).filter(Boolean);
    if(sites.some(site=>!/^\d+$/.test(site)||!Number.isSafeInteger(Number(site))))
      throw Error('Enter protected sites as residue numbers separated by spaces or commas.');
    const payload={
      pdb_id:$('pdbId').value.trim().toUpperCase(),
      chain_id:$('chainId').value.trim()||'A',
      goal:$('goal').value.trim(),
      protected_sites:sites.map(Number),
      use_judge:$('useJudge').checked
    };
    const sameActiveChain=!active?.chain||active.chain===payload.chain_id;
    const sameActivePdb=active?.pdb?.toUpperCase()===payload.pdb_id;
    const listedByActiveProtein=active?.acc&&meta?.accession===active.acc&&Array.isArray(meta.pdbIds)&&
      meta.pdbIds.some(id=>id.toUpperCase()===payload.pdb_id);
    const accession=!local&&active?.acc&&sameActiveChain&&(sameActivePdb||listedByActiveProtein)?active.acc:null;
    payload.reported_failures=[];
    if(accession){
      setNote('Checking your saved papers for reported failures...',false);
      let details=meta?.accession===accession?meta:null;
      if(!details?.sequence){
        const detailsResponse=await fetch('/api/structures/entry/'+encodeURIComponent(accession),{
          signal:AbortSignal.timeout(18000)
        });
        if(!detailsResponse.ok)throw Error('Could not verify the UniProt sequence for this structure; the design run was not started.');
        details=await detailsResponse.json();
      }
      if(String(details.accession||'').toUpperCase()!==String(accession).toUpperCase()||typeof details.sequence!=='string'||!details.sequence||
        !Array.isArray(details.pdbIds)||!details.pdbIds.some(id=>id.toUpperCase()===payload.pdb_id))
        throw Error('Could not map this PDB entry to the UniProt sequence; the design run was not started.');
      payload.uniprot_sequence=details.sequence;
      const evidenceResponse=await fetch('/api/mutations/'+encodeURIComponent(accession)+'/evidence',{
        signal:AbortSignal.timeout(20000)
      });
      if(!evidenceResponse.ok)throw Error('Could not check saved-paper failures for this protein; the design run was not started.');
      const evidence=await evidenceResponse.json();
      if(String(evidence.accession||'').toUpperCase()!==String(accession).toUpperCase()||!Array.isArray(evidence.pins))
        throw Error('The saved-paper failure response was incomplete; the design run was not started.');
      payload.reported_failures=evidence.pins.filter(pin=>pin&&typeof pin.failure==='string'&&pin.failure.trim()&&
        typeof pin.variant==='string'&&typeof pin.quote==='string'&&pin.quote.trim()).map(pin=>({
          variant:pin.variant,failure:pin.failure,quote:pin.quote,doi:pin.doi||null,title:pin.title||null
        }));
    }
    const created=await call('/api/v1/design',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
    });
    const run=await call('/api/v1/design/'+created.run_id);
    selectReport(run);
    setNote('Completed in '+fmt(run.latency_s,'s')+' · '+((run.scorecards||[]).length)+' candidate(s) scored.',false);
    loadRuns();
  }catch(err){
    setNote(err.message,true);
  }finally{
    button.disabled=false;
  }
}

function fillRunTarget(target){
  const chain=target.chain||'A';
  const changed=$('pdbId').value!==target.pdb||$('chainId').value!==chain;
  if(!changed)return;
  $('pdbId').value=target.pdb;$('chainId').value=chain;
  const preset=PRESETS.find(p=>p.pdb===target.pdb&&p.chain===chain);
  $('goal').value=preset?.goal||'';$('sites').value='';
}

document.addEventListener('DOMContentLoaded',()=>{
  $('runForm').addEventListener('submit',event=>{event.preventDefault();runBenchmark()});
  renderPresets();
  if(ref.pdb||ref.acc||ref.project){
    const back=document.querySelector('a[data-section="protein-research"]');
    if(back)back.href=RunReview.url('protein-research',{...ref,runId:'',stage:labStage??3});
  }
  if(query.has('runId')){
    plot.set([], '');tab(0);$('stageHint').textContent='Opening saved report...';search(false);
  }else{
    openTarget(ref.pdb||ref.acc?ref:null);
  }
  loadRuns(true);
  if(query.get('view')==='accuracy')tab(buttons.findIndex(b=>b.getAttribute('aria-controls')==='accuracyView'));
});
})();
