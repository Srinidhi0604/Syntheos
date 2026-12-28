// Wording and link safety for the Hypothesis Dossier, with no page or network access so node can test it.
const DossierLogic=(()=>{
'use strict';
const STEPS=['workpad','gate','benchmarks','literature','reviewer2'];
const STATUS={done:'Answered',unavailable:'Not available'};
const statusText=s=>STATUS[s]||'Unknown';
// A source link is a path in this app or an https address. Anything else (javascript:, data:, //host) is shown as text, never linked.
const safeHref=h=>typeof h==='string'&&(/^\/(?!\/)/.test(h)||/^https:\/\/[^\s]+$/.test(h))?h:null;
const external=h=>/^https:/.test(h||'');
function stamp(iso){
  const d=new Date(iso);
  return Number.isNaN(d.getTime())?'':d.toISOString().replace('T',' ').replace(/\.\d+Z$/,' UTC');
}
// Steps in the order the chain runs them. A saved dossier is trusted for order; an unexpected step is kept, after the known ones.
function ordered(evidence){
  const rank=e=>{const i=STEPS.indexOf(e.step);return i<0?STEPS.length:i};
  return [...evidence].sort((a,b)=>rank(a)-rank(b));
}
function summary(d){
  const done=d.evidence.filter(e=>e.status==='done').length,n=d.evidence.length;
  return done+' of '+n+' steps answered';
}
function passage(sentence,quote){
  const i=sentence?.indexOf(quote)??-1;
  return i<0?['',quote,'']:[sentence.slice(0,i),quote,sentence.slice(i+quote.length)];
}
function siteLink({accession,residue,letter}){
  if(!accession||!Number.isInteger(residue)||residue<1||!letter)return null;
  return '/app/proteins?'+new URLSearchParams({id:accession,source:'af',model:accession,residue,letter,chain:'A'});
}
return {STEPS,statusText,safeHref,external,stamp,ordered,summary,passage,siteLink};
})();
if(typeof module!=='undefined')module.exports=DossierLogic;
