/* Stability benchmarks page: runs the Python benchmark service (main.py) and reads back its 8-benchmark scorecard,
   Agnes AI verdicts and structure highlights. API base comes from the body data-api attribute. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const API=(document.body.dataset.api||'http://localhost:8000').replace(/\/+$/,'');
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined&&text!==null)n.textContent=text;return n};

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
  try{response=await fetch(API+path,options)}catch{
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

const linkedProject=new URLSearchParams(location.search).get('project');
if(linkedProject&&/^[0-9a-f-]{36}$/i.test(linkedProject)){
  const back=document.querySelector('a[data-section="protein-research"]');
  if(back)back.href='/app/protein-research?project='+linkedProject;
}

async function loadRuns(){
  const head=$('runsHead'),list=$('runList');
  try{
    const data=await call('/api/v1/design');
    const ids=(data.runs||[]).slice().reverse();
    head.hidden=!ids.length;list.hidden=!ids.length;
    list.replaceChildren();
    ids.forEach(id=>{
      const item=el('li'),button=el('button');
      button.type='button';
      button.append(el('span','n',id.slice(0,8)),el('span','m','Open saved run'));
      button.onclick=async()=>{
        setNote('Loading run '+id.slice(0,8)+'…',false);
        try{render(await call('/api/v1/design/'+id));setNote('Loaded saved run '+id.slice(0,8)+'.',false)}
        catch(err){setNote(err.message,true)}
      };
      item.append(button);list.append(item);
    });
    return true;
  }catch(err){
    head.hidden=true;list.hidden=true;
    $('stageHint').textContent=err.message;
    return false;
  }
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
    head.append(el('span','pill',String(verdict.tier||'').replace(/_/g,' ').toLowerCase()));
    head.append(el('span','conf','confidence '+fmt(verdict.composite_confidence,'n')));
    card.append(head);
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
    box.append(el('p','hint',behavioral.error?('Behavioral analysis unavailable: '+behavioral.error):'No behavioral analysis was recorded for this run.'));
    return;
  }
  entries.forEach(entry=>{
    const synthesis=entry.stage_b_behavioral_profile||{};
    const triage=entry.stage_a_triage||{};
    const profile=synthesis.operating_behavior_profile||{};
    const card=el('div','vcard'),head=el('div','vhead');
    head.append(el('span','mut',entry.mutation||''));
    if(synthesis.final_disposition)head.append(el('span','pill',String(synthesis.final_disposition).replace(/_/g,' ').toLowerCase()));
    head.append(el('span','pill',String(entry.status||'').replace(/_/g,' ').toLowerCase()));
    if(synthesis.behavioral_confidence_100!==undefined&&synthesis.behavioral_confidence_100!==null)
      head.append(el('span','conf','confidence '+fmt(synthesis.behavioral_confidence_100,'n')));
    card.append(head);
    if(triage.stress_scenario)
      card.append(el('p','trade','Stage A · '+triage.stress_scenario+(triage.target_stress_temp_C?' at '+triage.target_stress_temp_C+' °C':'')+(triage.triage_reason?' — '+triage.triage_reason:'')));
    else if(triage.triage_reason)
      card.append(el('p','trade','Stage A · '+triage.triage_reason));
    if(profile.thermal_unfolding_behavior)card.append(el('p','trade','Thermal — '+profile.thermal_unfolding_behavior));
    if(profile.ph_and_ionic_sensitivity)card.append(el('p','trade','pH & ionic — '+profile.ph_and_ionic_sensitivity));
    if(profile.allosteric_and_catalytic_impact)card.append(el('p','trade','Allosteric & catalytic — '+profile.allosteric_and_catalytic_impact));
    if(synthesis.key_risk_caveat)card.append(el('p','trade','Risk — '+synthesis.key_risk_caveat));
    if(synthesis.synthesized_summary)card.append(el('p',null,synthesis.synthesized_summary));
    if(entry.reason)card.append(el('p','trade',entry.reason));
    const micro=entry.micro_environment||{};
    const counts=(micro.radius_10A_neighbors||{}).counts||{};
    const parts=[];
    if(Object.keys(counts).length)parts.push('10 Å neighbours: '+counts.negative+' neg · '+counts.positive+' pos · '+counts.hydrophobic+' hyd · '+counts.polar_neutral+' polar');
    if(micro.allosteric_centrality_percentile!==undefined&&micro.allosteric_centrality_percentile!==null)
      parts.push('hinge centrality '+fmt(micro.allosteric_centrality_percentile,'n')+'%');
    if(micro.site_wt_bfactor_A2!==null&&micro.site_wt_bfactor_A2!==undefined)
      parts.push('site B-factor '+fmt(micro.site_wt_bfactor_A2,'num')+' Å²');
    if(micro.adjacent_strain_propagation!==undefined)parts.push('strain propagation '+(micro.adjacent_strain_propagation?'yes':'no'));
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
    dot.style.background=highlight.color||'#9ca3af';
    let text;
    if(highlight.label)text=highlight.label+' · residue '+highlight.res_num;
    else text=(highlight.mutation||('residue '+highlight.res_num))+(highlight.status?' · '+highlight.status.toLowerCase():'');
    chip.append(dot,el('span',null,text));
    box.append(chip);
  });
}

function render(run){
  const protein=run.protein||{},ai=run.ai||{},judge=run.judge||{};
  $('sumPdb').textContent=(protein.pdb_id||'')+' · chain '+(protein.chain_id||'');
  $('sumGoal').textContent=protein.goal||'';
  $('sumMeta').textContent=[
    (protein.total_residues?protein.total_residues+' residues':''),
    ('protected sites '+(protein.catalytic_sites&&protein.catalytic_sites.length?protein.catalytic_sites.join(', '):'none')),
    ('latency '+fmt(run.latency_s,'s')),
    ('run '+String(run.run_id||'').slice(0,8))
  ].filter(Boolean).join(' · ');
  $('judgeLine').textContent=judge.status==='ok'
    ? ('Ranked by '+judge.model+(ai.rounds_run?' · '+ai.rounds_run+' AI proposal round(s)':''))
    : (judge.reason||ai.error||'Judge unavailable for this run.');
  const recommendation=run.executive_recommendation||'';
  $('recLine').textContent=recommendation;
  $('recLine').hidden=!recommendation;
  renderCards(run.benchmarks);
  renderTable(run);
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
  renderPresets();
  loadRuns();
});
})();
