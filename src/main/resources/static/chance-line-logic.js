// Number wording and bar geometry for the Chance Line page, with no page or network access so node can test it.
const ChanceLineLogic=(()=>{
'use strict';
// Half-width of the 95% interval on a Spearman rho at n=669 (validation/RESULTS.md, power.py). Inside it a score is
// indistinguishable from shuffling the candidates, whichever side of zero it lands on.
const NOISE=0.07;
// One axis for every chart on the page, wide enough for the strata intervals, so bars compare across panels.
const AXIS={min:-0.5,max:0.7};
// RESULTS.md prints strata and curve points to two places and the scoreboard to three; digits says which.
function signed(n,digits=3){
  if(typeof n!=='number'||!Number.isFinite(n))return '\u2014';
  return (n>0?'+':'')+n.toFixed(digits);
}
function verdict(rho){
  if(typeof rho!=='number'||!Number.isFinite(rho))return 'unknown';
  if(Math.abs(rho)<=NOISE)return 'chance';
  return rho>0?'skill':'worse';
}
const pct=v=>(v-AXIS.min)/(AXIS.max-AXIS.min)*100;
const clip=v=>Math.min(Math.max(v,AXIS.min),AXIS.max);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
// A stratum "works" or "fails" only when its interval clears zero. With no interval it falls back to the noise band.
function strataVerdict(rho,ci){
  if(!finite(rho))return 'unknown';
  if(Array.isArray(ci)&&ci.length===2&&ci.every(finite))return ci[0]<=0&&ci[1]>=0?'chance':rho>0?'skill':'worse';
  return verdict(rho);
}
// Left edge and width of the interval lo..hi, clipped to the axis.
function span(lo,hi){
  if(!finite(lo)||!finite(hi))return {left:pct(0),width:0};
  const a=clip(Math.min(lo,hi)),b=clip(Math.max(lo,hi));
  return {left:pct(a),width:pct(b)-pct(a)};
}
const at=v=>pct(clip(v));
// Left edge and width, in percent of the track, of a bar drawn from zero to rho.
function bar(rho){
  if(typeof rho!=='number'||!Number.isFinite(rho))return {left:pct(0),width:0};
  const end=Math.min(Math.max(rho,AXIS.min),AXIS.max);
  return {left:pct(Math.min(0,end)),width:Math.abs(pct(end)-pct(0))};
}
const zero=()=>pct(0);
const noiseBand=()=>({left:pct(-NOISE),width:pct(NOISE)-pct(-NOISE)});
return {NOISE,signed,verdict,strataVerdict,bar,span,at,zero,noiseBand};
})();
if(typeof module!=='undefined')module.exports=ChanceLineLogic;
