// Number wording and bar geometry for the Chance Line page, with no page or network access so node can test it.
const ChanceLineLogic=(()=>{
'use strict';
// Half-width of the 95% interval on a Spearman rho at n=669 (validation/RESULTS.md, power.py). Inside it a score is
// indistinguishable from shuffling the candidates, whichever side of zero it lands on.
const NOISE=0.07;
const AXIS={min:-0.1,max:0.5};
function signed(n){
  if(typeof n!=='number'||!Number.isFinite(n))return '\u2014';
  return (n>0?'+':'')+n.toFixed(3);
}
function verdict(rho){
  if(typeof rho!=='number'||!Number.isFinite(rho))return 'unknown';
  if(Math.abs(rho)<=NOISE)return 'chance';
  return rho>0?'skill':'worse';
}
const pct=v=>(v-AXIS.min)/(AXIS.max-AXIS.min)*100;
// Left edge and width, in percent of the track, of a bar drawn from zero to rho.
function bar(rho){
  if(typeof rho!=='number'||!Number.isFinite(rho))return {left:pct(0),width:0};
  const end=Math.min(Math.max(rho,AXIS.min),AXIS.max);
  return {left:pct(Math.min(0,end)),width:Math.abs(pct(end)-pct(0))};
}
const zero=()=>pct(0);
const noiseBand=()=>({left:pct(-NOISE),width:pct(NOISE)-pct(-NOISE)});
return {NOISE,signed,verdict,bar,zero,noiseBand};
})();
if(typeof module!=='undefined')module.exports=ChanceLineLogic;
