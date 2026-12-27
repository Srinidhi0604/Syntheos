// Formatting and wording for the stability benchmarks page, with no page or network access so node can test it.
const BenchmarksLogic=(()=>{
'use strict';
const {formatFieldValue}=typeof RunReview!=='undefined'?RunReview:require('./run-review.js');
function fmt(value,kind){
  if(value!=null&&typeof value==='object')return formatFieldValue(value);
  if(value===null||value===undefined||value==='')return '—';
  if(kind==='pct')return value+'%';
  if(kind==='s')return value+' s';
  if(kind==='list')return Array.isArray(value)?(value.join(', ')||'—'):String(value);
  if(kind==='n')return String(value);
  return typeof value==='number'?String(Math.round(value*100)/100):String(value);
}
function sourceWarning(context,local){
  if(local)return 'Local preview: structure source, model version and coordinate provenance are not verified. B-factor values have no confirmed confidence meaning.';
  if(!context)return '';
  if(context.pdb)return 'RCSB PDB experimental structure '+context.pdb+'. B-factors are not pLDDT, and alignment/structure highlights are not experimental validation or stability measurements.';
  if(context.acc)return 'AlphaFold DB predicted model for '+context.acc+'. pLDDT is prediction confidence, not experimental accuracy, stability or proof that a mutation changes structure.';
  return '';
}
function runStructureNote(run){
  const p=run?.protein||{},s=run?.structure||{};
  const version=p.model_version||p.structure_version||s.modelVersion||s.model_version;
  if(p.pdb_id||p.structure_source==='pdb'||p.source==='pdb'){
    return 'Structure: RCSB PDB - experimental, PDB '+(p.pdb_id||p.model||'not recorded')+' (model version not applicable). This is an experimental reference, not a predicted mutant; scores remain computational screening results.';
  }
  if(p.structure_source==='af'||p.structure_source==='alphafold'||p.source==='af'||p.uniprot_accession){
    return 'Structure: AlphaFold DB - predicted, '+(p.uniprot_accession||p.accession||p.model||'accession not recorded')+' (model version '+(version||'not recorded')+'). pLDDT/PAE are prediction confidence, not experimental accuracy or stability; no mutant structure was predicted.';
  }
  return 'Structure source and model version were not recorded in this saved run'+(version?'; recorded version '+version:'')+'. Do not infer pLDDT or stability from unlabelled B-factors.';
}
function reportLabel(r){return [r.protein.pdb_id,r.protein.chain_id,r.run_id.slice(0,8),r.generated_at?.slice(0,10)].filter(Boolean).join(' / ')}
return {fmt,sourceWarning,runStructureNote,reportLabel};
})();
if(typeof module!=='undefined')module.exports=BenchmarksLogic;
