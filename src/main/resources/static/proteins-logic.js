// Link and confidence-list rules for the Protein structures page, with no page access so node can test them.
const ProteinsLogic=(()=>{
'use strict';
function checkIdSafe(href){return /^https:\/\/(alphafold\.ebi\.ac\.uk|www\.uniprot\.org|www\.ebi\.ac\.uk)\//.test(href)}
function confidenceResidues(state){
  const meta=state.modelMeta;
  if(state.source==='af'&&meta&&Array.isArray(meta.residues)&&meta.residues.length)
    return meta.residues.map(r=>({letter:r.aa||'X',resi:String(r.resi),plddt:r.plddt,sequenceIndex:r.sequenceIndex,chain:r.chain}));
  return (state.stripItems||[]).map(x=>({letter:x.letter,resi:x.resi,plddt:x.plddt??x.b,sequenceIndex:x.sequenceIndex,chain:x.chain}));
}
return {checkIdSafe,confidenceResidues};
})();
if(typeof module!=='undefined')module.exports=ProteinsLogic;
