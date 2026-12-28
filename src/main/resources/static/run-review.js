// Shared conventions for opening an existing report. Never submit a design from a URL.
const RunReview=(()=>{
  'use strict';
  const idPattern=/^[a-f0-9-]{8,64}$/i;
  function formatFieldValue(value,depth=0){
    if(value==null||value==='')return '\u2014';
    if(typeof value!=='object')return String(value).replace(/\[object Object\]/g,'\u2014');
    if(depth>=8)return '\u2026';
    const nested=v=>formatFieldValue(v,depth+1);
    if(Array.isArray(value))return value.map(nested).join(' \u00b7 ')||'\u2014';
    const entries=Object.entries(value).filter(([,x])=>x!=null&&x!=='');
    if(entries.length===1&&['summary','effect','details'].includes(entries[0][0]))return nested(entries[0][1]);
    return entries.map(([key,x])=>key.replace(/_/g,' ')+' \u2014 '+nested(x)).join('\n')||'\u2014';
  }
  function context(params){
    const project=params.get('project')||params.get('projectId')||'';
    const pdb=(params.get('pdb')||'').toUpperCase();
    const acc=(params.get('acc')||'').toUpperCase();
    const chain=params.get('chain')||'';
    const runId=params.get('runId')||'';
    return {project:/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(project)?project:'',
      pdb:/^[1-9][A-Z0-9]{3}$/.test(pdb)?pdb:'',
      acc:/^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/.test(acc)?acc:'',
      chain:/^[a-z0-9]{1,2}$/i.test(chain)?chain:'',runId:idPattern.test(runId)?runId:''};
  }
  function resolve(ids,key){
    if(!idPattern.test(key||''))return '';
    const valid=ids.filter(id=>typeof id==='string'&&idPattern.test(id));
    if(valid.includes(key))return key;
    const matches=valid.filter(id=>id.startsWith(key));
    return matches.length===1?matches[0]:'';
  }
  function matches(run,c){
    return !!run?.protein&&(!c.pdb||String(run.protein.pdb_id).toUpperCase()===c.pdb)&&
      (!c.chain||run.protein.chain_id===c.chain);
  }
  function url(page,c){
    const p=new URLSearchParams();
    for(const key of ['project','pdb','chain','acc','runId'])if(c[key])p.set(key,c[key]);
    if(page==='protein-research')p.set('stage',c.runId?'4':String(c.stage??0));
    if(page==='benchmarks'&&c.runId)p.set('view','history');
    if(page==='benchmarks'&&Number.isInteger(c.stage)&&c.stage>=0&&c.stage<5)p.set('labStage',c.stage);
    if(page==='agent'){
      if(c.project)p.set('stage','3');
      p.set('q','Find published sources for the original structure of PDB '+c.pdb+(c.chain?', chain '+c.chain:'')+'. Cite the primary paper and describe the reported experimental limitations.');
    }
    if(page==='proteins'){
      p.set('id',c.acc||c.pdb);p.set('source',c.pdb?'pdb':'af');
    }
    return '/app/'+page+'?'+p;
  }
  /** The text of one structure-highlight chip. A highlight with a label but no residue (the run that protected nothing) names no residue. */
  function highlightText(h){
    const residue=h.res_num!=null&&h.res_num!=='';
    if(h.label)return formatFieldValue(h.label)+(residue?' \u00b7 residue '+formatFieldValue(h.res_num):'');
    return (h.mutation||('residue '+formatFieldValue(h.res_num)))+(h.status?' \u00b7 '+formatFieldValue(h.status).toLowerCase():'');
  }
  /** One line for a functional-site assessment: its decision, what it found and the nearest ligand. Empty when there is none. */
  function functionalCheckText(a){
    if(!a||typeof a!=='object')return '';
    if(a.error)return 'not assessed \u00b7 '+a.error;
    const parts=[String(a.decision||'unknown').replace(/_/g,' ').toLowerCase()];
    for(const f of a.findings||[])if(f.type!=='NO_DETECTED_FUNCTIONAL_RISK'&&f.reason)parts.push(f.reason);
    if(a.nearest_ligand_distance_A!=null)parts.push('nearest ligand '+a.nearest_ligand_distance_A+' \u00c5');
    return parts.join(' \u00b7 ');
  }
  /** The tier and confidence chips of a verdict: only what the model gave, with no stand-in for what it left out. */
  function verdictChips(v){
    const chips=[];
    if(v.tier)chips.push(formatFieldValue(v.tier).replace(/_/g,' ').toLowerCase());
    if(v.composite_confidence!=null)chips.push('confidence '+v.composite_confidence);
    return chips;
  }
  return {context,resolve,matches,url,formatFieldValue,highlightText,functionalCheckText,verdictChips};
})();
if(typeof module!=='undefined')module.exports=RunReview;
