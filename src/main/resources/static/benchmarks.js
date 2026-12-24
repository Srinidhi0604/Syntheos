/* Stability benchmarks page: runs the Python benchmark service (main.py) and reads back its 8-benchmark scorecard,
   Agnes AI verdicts and structure highlights. API base comes from the body data-api attribute. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const API=(document.body.dataset.api||'http://localhost:8000').replace(/\/+$/,'');
const {formatFieldValue}=RunReview;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined&&text!==null)n.textContent=formatFieldValue(text);return n};

const PRESETS=[
  {pdb:'1LYZ',chain:'A',sites:'35, 52',goal:'Increase thermostability without losing catalytic activity'},
  {pdb:'2LZM',chain:'A',sites:'11, 20',goal:'Improve thermal melting temperature (Tm)'},
  {pdb:'1BNI',chain:'A',sites:'73, 102',goal:'Stabilize hydrophobic core packing'},
  {pdb:'1PGA',chain:'B',sites:'27, 31, 43',goal:'Enhance structural rigidity'},
  {pdb:'1UBQ',chain:'A',sites:'8, 44, 70',goal:'Increase thermal stability while preserving surface recognition patch'}
];

const CARDS=[
  {key:'benchmark_1_active_site_safety_rate',label:'1 · Active-site & interface safety',fields:[['round_1_raw_llm_pct','Raw LLM, round 1','pct'],['final_syntheos_pct','Syntheos, final','pct'],['total_proposed','Proposals scored','n']],note:'Clearance above 6.0 Å with no oligomer interface contacts.'},
  {key:'benchmark_2_qc_pass_rate',label:'2 · Steric clash-free & biophysical QC',fields:[['round_1_pct','Raw LLM, round 1','pct'],['round_2_plus_pct','Closed-loop, round 2+','pct'],['rounds_with_proposals','Proposal rounds','list']],note:'Share clearing every structural and solvent-accessibility check.'},
  {key:'benchmark_3_end_to_end_latency_s',label:'3 · End-to-end triage & design latency',fields:[['seconds','Measured','s'],['target_seconds','Target','s'],['rounds_run','AI rounds','n']],note:'Fetch, AI polling, Biopython/FreeSASA and final ranking.'},
  {key:'benchmark_4_ddG_proxy',label:'4 · Folding free energy ΔΔG proxy',fields:[['stabilizing_count','Stabilizing','n'],['destabilizing_count','Destabilizing','n'],['best_kcal_mol','Best','num']],note:'Negative ΔΔG favours the native fold.'},
  {key:'benchmark_5_delta_tm_C',label:'5 · Thermal stability ΔTm proxy',fields:[['best','Best','num'],['mean','Mean','num'],['rigidification_count','Rigidified','n']],note:'Loop rigidification, cavity filling and crowding penalties.'},
  {key:'benchmark_6_salt_bridge_network',label:'6 · Electrostatic & salt-bridge network',fields:[['gains','Gains','n'],['losses','Losses','n'],['net_delta','Net delta','n']],note:'Ionic pairs formed or broken by each substitution.'},
  {key:'benchmark_7_surface_solubility',label:'7 · Surface aggregation & solubility',fields:[['mean_score','Mean score','num'],['min_score','Lowest','num'],['below_60_count','Below 60','n']],note:'Kyte-Doolittle shift weighted by solvent accessibility.'},
  {key:'benchmark_8_evolution_and_structure',label:'8 · Evolution & secondary structure',fields:[['conservative_count','Conservative','n'],['caution_count','Caution flags','n'],['mean_blosum62','Mean BLOSUM62','num']],note:'BLOSUM62 tolerance and helix/sheet compatibility.'}
];

function fmt(value,kind){
  if(value!=null&&typeof value==='object')return formatFieldValue(value);
  if(value===null||value===undefined||value==='')return '—';
  if(kind==='pct')return value+'%';
  if(kind==='s')return value+' s';
  if(kind==='list')return Array.isArray(value)?(value.join(', ')||'—'):String(value);
  if(kind==='n')return String(value);
  return typeof value==='number'?String(Math.round(value*100)/100):String(value);
}
function setNote(text,isError){
  const node=$('note');node.textContent=text||'';node.className='hint'+(isError?' error':'');
}
async function call(path,options){
  let response;
  try{response=await fetch(API+path,options||{signal:AbortSignal.timeout(15000)})}catch{
    throw new Error('The benchmark service is unavailable. Saved reports remain accessible in the workspace.');
  }
  let data=null;try{data=await response.json()}catch{}
  if(!response.ok){
    const detail=data&&data.detail;
    throw new Error(typeof detail==='string'?detail:(detail?JSON.stringify(detail):'Request failed ('+response.status+')'));
  }
  return data;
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

const query=new URLSearchParams(location.search);
const ref=RunReview.context(query);
const archive=query.get('view')==='history'||query.has('runId')||!!ref.pdb;
let active=null,viewer,viewSerial=0,loadSerial=0;
const link=(label,url)=>{const a=el('a','btn',label);a.href=url;return a};
const labLink=c=>link('View run in Protein Lab 3D',RunReview.url('protein-research',c));
function researchLink(c){
  const a=link('Search literature',RunReview.url('agent',c));
  a.title='Find the primary publication for this structure';return a;
}
const bound=c=>ref.pdb&&c.pdb===ref.pdb&&(!ref.chain||ref.chain===c.chain);
function setupReview(){
  if(ref.project){
    const back=document.querySelector('a[data-section="protein-research"]');
    if(back)back.href=RunReview.url('protein-research',{project:ref.project,stage:3});
  }
  if(!archive)return;
  $('newBenchmark').hidden=true;
  const context=$('historyContext');context.hidden=false;
  const target=[ref.pdb,ref.chain?'Chain '+ref.chain:''].filter(Boolean).join(' / ');
  context.append(el('span','eyebrow','Saved reports'),el('h2',null,target||'Benchmark archive'),
    link('Back to Protein Lab',RunReview.url('protein-research',{...ref,runId:'',stage:3})));
  $('stage').firstElementChild.replaceChildren(el('h2',null,'Benchmark history'),el('p','hint','Loading saved reports\u2026'));
}
async function loadRuns(){
  const head=$('runsHead'),list=$('runList'),ticket=++loadSerial;
  const empty=text=>{if(archive)$('stage').querySelector('p').textContent=text};
  try{
    const data=await call('/api/v1/design');
    const ids=(data.runs||[]).filter(id=>/^[a-f0-9-]{8,64}$/i.test(id)).reverse();
    if(ticket!==loadSerial)return false;
    const wanted=RunReview.resolve(ids,ref.runId);
    head.hidden=false;head.textContent=archive?'Saved runs':'Recent runs';
    list.hidden=false;list.replaceChildren();
    let shown=0,skipped=0;
    const itemFor=(id,run)=>{
      const li=el('li'),button=el('button');
      button.type='button';button.dataset.run=id;
      const stamp=run?.generated_at?.slice(0,10);
      button.append(el('span','n',id.slice(0,8)),el('span','m',stamp||'Open saved run'));
      button.onclick=async()=>{
        const mine=++viewSerial;
        setNote('Loading saved report\u2026');
        try{
          const record=run||await call('/api/v1/design/'+id);
          if(mine!==viewSerial)return;
          if(record?.run_id!==id||!RunReview.matches(record,ref))throw Error('The requested record does not match this view.');
          render(record);setNote('Opened saved run '+id.slice(0,8)+'.');
        }catch(err){if(mine===viewSerial)setNote(err.message,true)}
      };
      li.append(button);list.append(li);shown++;
      if(wanted===id&&!active)button.click();
    };
    if(archive){
      if(query.has('pdb')&&!ref.pdb||query.has('chain')&&!ref.chain){
        head.hidden=list.hidden=true;empty('Invalid structure identifier or chain.');return false;
      }
      if(wanted)ids.splice(0,0,...ids.splice(ids.indexOf(wanted),1));
      for(let i=0;i<ids.length;i+=3){
        const group=ids.slice(i,i+3);
        const batch=await Promise.all(group.map(id=>call('/api/v1/design/'+id).catch(()=>null)));
        if(ticket!==loadSerial)return;
        batch.forEach((run,j)=>{
          if(!run?.protein||run.run_id!==group[j]){skipped++;return}
          if(RunReview.matches(run,ref))itemFor(run.run_id,run);
        });
      }
      empty(query.has('runId')&&!active?'This run is unavailable, ambiguous or belongs to another structure.':
        shown?'Select a saved report to review.':'No saved runs match this structure and chain.');
      if(skipped)setNote(skipped+' saved report(s) could not be read.',true);
    }else ids.forEach(id=>itemFor(id));
    list.hidden=head.hidden=!shown;
    return true;
  }catch(err){
    head.hidden=list.hidden=true;
    if(archive)empty(err.message);else $('stageHint').textContent=err.message;
    return false;
  }
}
function showHistory(run){
  const section=$('roundReview');section.replaceChildren(el('h3','bench-h','3D gate audit trail'));
  const groups=run.recorded_rounds||[];
  if(!groups.length){section.append(el('p','hint','No round history was recorded.'));return}
  const grid=el('ol','rounds');section.append(grid);
  for(const item of groups){
    const row=el('li');
    row.append(el('strong',null,'Round '+item.round),el('span',null,item.total+' recorded'),
      el('span',null,item.passed+' passed'),el('span',null,item.rejected+' rejected'));
    const unknown=item.total-item.passed-item.rejected;
    if(unknown)row.append(el('span',null,unknown+' other'));
    grid.append(row);
  }
  if(groups.length===1)section.append(el('p','hint','Only one round has recorded entries.'));
}
let viewToken=0,loadedPdb='';
async function showModel(){
  if(!$('runStructure').open||!active?.pdb)return;
  const pdb=active.pdb,token=++viewToken,host=$('runModel');
  if(pdb===loadedPdb){viewer.resize();return}
  host.hidden=false;host.style.visibility='hidden';
  $('viewerStatus').textContent='Loading public coordinates\u2026';
  try{
    const response=await fetch('/api/structures/file/pdb/'+pdb+'.pdb',{signal:AbortSignal.timeout(24000)});
    if(!response.ok)throw Error();
    const text=await response.text();
    if(token!==viewToken)return;
    viewer||=StructureViewer.create(host,{rotate:false,browserOnly:true});
    await viewer.load({id:pdb,text,source:'pdb',kind:'experimental',colour:'secondary structure'});
    if(token!==viewToken)return;
    host.style.visibility='visible';viewer.resize();loadedPdb=pdb;
    $('viewerStatus').textContent='Original PDB coordinates. All chains shown.';
  }catch{
    if(token!==viewToken)return;
    host.hidden=true;$('viewerStatus').textContent='3D view unavailable. Reopen to retry. The report is still available.';
  }
}
$('runStructure').ontoggle=showModel;
$('resetStructure').onclick=()=>viewer?.reset();
function reportNavigation(run){
  const identity=RunReview.context(new URLSearchParams({pdb:run.protein?.pdb_id||'',chain:run.protein?.chain_id||'',runId:run.run_id}));
  active={...identity,project:bound(identity)||!ref.pdb?ref.project:'',acc:bound(identity)?ref.acc:''};
  const links=$('runLinks');links.replaceChildren();
  if(active.pdb){
    links.append(labLink(active),link('Protein structures',RunReview.url('proteins',active)),researchLink(active));
    const url=RunReview.url('benchmarks',active);
    if(archive)history.replaceState(null,'',url);
    else links.append(link('Report permalink',url));
  }
  $('runStructure').hidden=!active.pdb;
  $('viewerId').textContent=active.pdb;
  ++viewToken;
  loadedPdb='';showModel();
  for(const btn of $('runList').querySelectorAll('button'))btn.setAttribute('aria-current',String(btn.dataset.run===active.runId));
}
function goToNotes(key){
  const matches=[];
  for(const card of document.querySelectorAll('.vcard')){
    const found=key&&card.dataset.record===key;
    card.classList.toggle('linked-note',!!found);
    if(found)matches.push(card);
  }
  if(!matches.length){setNote('No matching notes were recorded.');return}
  document.querySelectorAll('.note-jump').forEach(button=>button.remove());
  if(matches.length>1)matches.forEach((card,i)=>{
    const next=matches[(i+1)%matches.length];
    const jump=el('button','btn note-jump',next.parentElement.id==='behavioral'?'View behavioral notes':'View verdict');
    jump.type='button';
    jump.onclick=()=>{next.tabIndex=-1;next.focus({preventScroll:true});next.scrollIntoView({block:'center'})};
    card.append(jump);
  });
  const first=matches[0];
  first.tabIndex=-1;first.focus({preventScroll:true});
  first.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
}
function renderCards(benchmarks){
  const box=$('cards');box.replaceChildren();
  CARDS.forEach(spec=>{
    const data=(benchmarks&&benchmarks[spec.key])||{};
    const card=el('div','bcard');
    card.append(el('h4',null,spec.label));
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
  cards.forEach((card,index)=>{
    const m=card.metrics||{};
    const row=el('tr',index===0?'top':null);
    const cells=[
      [String(index+1),''],
      [card.mutation,'mut'],
      [fmt(m.composite_score_100!==undefined?m.composite_score_100:card.composite_score_100,'n'),''],
      [fmt(m.ddG_kcal_mol,'num'),m.ddG_kcal_mol<=0?'good':'bad'],
      [fmt(m.predicted_dTm_C,'num'),m.predicted_dTm_C>0?'good':(m.predicted_dTm_C<0?'bad':'')],
      [fmt(m.salt_bridge_delta,'n'),m.salt_bridge_delta>0?'good':(m.salt_bridge_delta<0?'bad':'')],
      [fmt(m.solubility_score,'n'),m.solubility_score<60?'bad':''],
      [fmt(m.blosum62_score,'n'),m.blosum62_score<=-2?'bad':(m.blosum62_score>=0?'good':'')],
      [m.secondary_structure_compatible?'Compatible':'Caution',m.secondary_structure_compatible?'':'bad'],
      [fmt(m.active_site_clearance_A,'num'),'']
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
    head.append(el('span','rank','#'+(verdict.rank||'')));
    head.append(el('span','mut',verdict.mutation||''));
    head.append(el('span','pill',formatFieldValue(verdict.tier||'').replace(/_/g,' ').toLowerCase()));
    head.append(el('span','conf','confidence '+fmt(verdict.composite_confidence,'n')));
    card.append(head);
    card.dataset.record=verdict.mutation||'';
    if(verdict.biophysical_summary)card.append(el('p',null,verdict.biophysical_summary));
    if(verdict.tradeoff_note)card.append(el('p','trade',verdict.tradeoff_note));
    if(active?.pdb)card.append(researchLink(active));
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
    head.append(el('span','mut',entry.mutation||''));
    card.dataset.record=entry.mutation||'';
    if(synthesis.final_disposition)head.append(el('span','pill',formatFieldValue(synthesis.final_disposition).replace(/_/g,' ').toLowerCase()));
    head.append(el('span','pill',formatFieldValue(entry.status||'').replace(/_/g,' ').toLowerCase()));
    if(synthesis.behavioral_confidence_100!==undefined&&synthesis.behavioral_confidence_100!==null)
      head.append(el('span','conf','confidence '+fmt(synthesis.behavioral_confidence_100,'n')));
    card.append(head);
    if(triage.stress_scenario)
      card.append(el('p','trade','Stage A · '+formatFieldValue(triage.stress_scenario)+(triage.target_stress_temp_C?' at '+formatFieldValue(triage.target_stress_temp_C)+' °C':'')+(triage.triage_reason?' — '+formatFieldValue(triage.triage_reason):'')));
    else if(triage.triage_reason)
      card.append(el('p','trade','Stage A · '+formatFieldValue(triage.triage_reason)));
    if(typeof profile==='string'||Array.isArray(profile)||profile.summary||profile.details||profile.effect)card.append(el('p','trade',profile));
    if(profile.thermal_unfolding_behavior)card.append(el('p','trade','Thermal — '+formatFieldValue(profile.thermal_unfolding_behavior)));
    if(profile.ph_and_ionic_sensitivity)card.append(el('p','trade','pH & ionic — '+formatFieldValue(profile.ph_and_ionic_sensitivity)));
    if(profile.allosteric_and_catalytic_impact)card.append(el('p','trade','Allosteric & catalytic — '+formatFieldValue(profile.allosteric_and_catalytic_impact)));
    if(synthesis.key_risk_caveat)card.append(el('p','trade','Risk — '+formatFieldValue(synthesis.key_risk_caveat)));
    if(synthesis.synthesized_summary)card.append(el('p',null,synthesis.synthesized_summary));
    if(entry.reason)card.append(el('p','trade',entry.reason));
    const micro=entry.micro_environment||{};
    const counts=(micro.radius_10A_neighbors||{}).counts||{};
    const parts=[];
    if(Object.keys(counts).length)parts.push('10 Å neighbours: '+formatFieldValue(counts.negative)+' neg · '+formatFieldValue(counts.positive)+' pos · '+formatFieldValue(counts.hydrophobic)+' hyd · '+formatFieldValue(counts.polar_neutral)+' polar');
    if(micro.allosteric_centrality_percentile!==undefined&&micro.allosteric_centrality_percentile!==null)
      parts.push('hinge centrality '+fmt(micro.allosteric_centrality_percentile,'n')+'%');
    if(micro.site_wt_bfactor_A2!==null&&micro.site_wt_bfactor_A2!==undefined)
      parts.push('site B-factor '+fmt(micro.site_wt_bfactor_A2,'num')+' Å²');
    if(micro.adjacent_strain_propagation!==undefined)parts.push('strain propagation '+(micro.adjacent_strain_propagation?'yes':'no'));
    if(active?.pdb)card.append(researchLink(active));
    if(parts.length)card.append(el('p','trade',parts.join(' · ')));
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
    let text;
    if(highlight.label)text=formatFieldValue(highlight.label)+' · residue '+formatFieldValue(highlight.res_num);
    else text=(highlight.mutation||('residue '+formatFieldValue(highlight.res_num)))+(highlight.status?' · '+formatFieldValue(highlight.status).toLowerCase():'');
    chip.append(dot,el('span',null,text));
    box.append(chip);
  });
}

function render(run){
  reportNavigation(run);showHistory(run);
  const protein=run.protein||{},ai=run.ai||{},judge=run.judge||{};
  $('sumPdb').textContent=formatFieldValue(protein.pdb_id)+' · chain '+(protein.chain_id||'');
  $('sumGoal').textContent=formatFieldValue(protein.goal);
  $('sumMeta').textContent=[
    (protein.total_residues?protein.total_residues+' residues':''),
    ('protected sites '+(protein.catalytic_sites?.length?formatFieldValue(protein.catalytic_sites):'none')),
    ('latency '+fmt(run.latency_s,'s')),
    ('run '+String(run.run_id||'').slice(0,8))
  ].filter(Boolean).join(' · ');
  $('judgeLine').textContent=judge.status==='ok'
    ? ('Ranked by '+formatFieldValue(judge.model)+(ai.rounds_run?' · '+ai.rounds_run+' AI proposal round(s)':''))
    : formatFieldValue(judge.reason||ai.error||'Judge unavailable for this run.');
  const recommendation=run.executive_recommendation||'';
  $('recLine').textContent=recommendation?formatFieldValue(recommendation):'';
  $('recLine').hidden=!recommendation;
  renderCards(run.benchmarks);
  renderTable(run);
  renderVerdicts(run);
  renderBehavioral(run);
  renderHighlights(run);
  $('stage').hidden=true;
  $('result').hidden=false;
  document.querySelector('.bench-main').scrollTop=0;
}

async function runBenchmark(){
  const button=$('runBtn');button.disabled=true;
  setNote('Running the closed-loop design pipeline… this can take up to a minute.',false);
  try{
    const payload={
      pdb_id:$('pdbId').value.trim().toUpperCase(),
      chain_id:$('chainId').value.trim()||'A',
      goal:$('goal').value.trim(),
      protected_sites:$('sites').value.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite),
      use_judge:$('useJudge').checked
    };
    const created=await call('/api/v1/design',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
    });
    const run=await call('/api/v1/design/'+created.run_id);
    render(run);
    setNote('Completed in '+fmt(run.latency_s,'s')+' · '+((run.scorecards||[]).length)+' candidate(s) scored.',false);
    loadRuns();
  }catch(err){
    setNote(err.message,true);
  }finally{
    button.disabled=false;
  }
}

document.addEventListener('DOMContentLoaded',()=>{
  $('runForm').addEventListener('submit',event=>{event.preventDefault();runBenchmark()});
  setupReview();renderPresets();
  loadRuns();
});
})();
