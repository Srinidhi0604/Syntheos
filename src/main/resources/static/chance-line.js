/* The Measured accuracy panel of the benchmarks page. It draws /data/chance-line.json, which validation/scoreboard.py builds from
   validation/RESULTS.md. Nothing here holds a number; every figure on screen comes from that file. */
const ChanceLine=(()=>{
'use strict';
const {signed,verdict,strataVerdict,bar,span,at,zero,noiseBand,NOISE}=ChanceLineLogic;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
const card=(title,sub)=>{const s=el('section','cl-card');s.append(el('h2',null,title));if(sub)s.append(el('p','hint',sub));return s};
const SEPARATE='Its own benchmark. Never averaged with another tier.';
const VERDICT_TEXT={chance:'within noise of chance',skill:'above chance',worse:'worse than chance',unknown:'no value'};
const STRATUM_TEXT={chance:'no measurable skill',skill:'ranks',worse:'ranks backwards',unknown:'no value'};

let loaded=null;
const load=()=>loaded||(loaded=fetch('/data/chance-line.json').then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()}));

// One bar on the shared axis: rule at zero, shaded noise band, optional interval whisker and reference tick.
function line({name,sub,rho,tail,v,ours,ci,ref,label,dp}){
  const row=el('div','cl-row'+(ours?' ours':''));
  const who=el('span','cl-name',name);
  if(sub)who.append(el('small','cl-sub',sub));
  const track=el('span','cl-track');
  const nb=noiseBand(),b=bar(rho);
  const band=el('i','cl-band');band.style.left=nb.left+'%';band.style.width=nb.width+'%';
  const rule=el('i','cl-zero');rule.style.left=zero()+'%';
  const fill=el('i','cl-bar '+v);fill.style.left=b.left+'%';fill.style.width=b.width+'%';
  track.append(band,rule,fill);
  if(ci){const s=span(ci[0],ci[1]),w=el('i','cl-ci');w.style.left=s.left+'%';w.style.width=s.width+'%';track.append(w)}
  if(typeof ref==='number'){const t=el('i','cl-ref');t.style.left=at(ref)+'%';track.append(t)}
  row.append(who,track,el('span','cl-val',tail||signed(rho,dp)));
  row.title=name+': '+(label||VERDICT_TEXT[v]);
  return row;
}
const chart=(rows,label,cls)=>{const w=el('div','cl-chart'+(cls?' '+cls:''));w.setAttribute('role','img');w.setAttribute('aria-label',label);w.append(...rows);return w};
const keyLine=text=>el('p','hint cl-key',text);

function grid(table){
  const t=el('table','cl-table');
  const head=el('tr');for(const h of table.header)head.append(el('th',null,h));
  const thead=el('thead');thead.append(head);t.append(thead);
  const body=el('tbody');
  for(const row of table.rows){
    const tr=el('tr',row.ours?'ours':'');
    row.cells.forEach((c,i)=>tr.append(el(i?'td':'th',null,c)));
    body.append(tr);
  }
  t.append(body);
  const scroll=el('div','cl-scroll');scroll.append(t);return scroll;
}

function stat(label,rho,name,v){
  const s=el('div','cl-stat '+v);
  s.append(el('small',null,label),el('strong',null,signed(rho)),el('span','hint',name));
  return s;
}

function hero(d){
  const rows=d.tables.s669.rows;
  const theirs=rows.filter(r=>!r.ours),mine=rows.filter(r=>r.ours);
  const best=mine.reduce((a,b)=>b.rho>a.rho?b:a);
  const top=theirs.reduce((a,b)=>b.rho>a.rho?b:a);
  const composite=mine.find(r=>/composite/i.test(r.cells[0]));
  const beaten=theirs.filter(r=>r.rho<best.rho).length;
  const out=card(d.tables.s669.title,'Spearman rho against measured ddG, higher is better.');
  const trio=el('div','cl-stats');
  trio.append(stat('Best Syntheos model',best.rho,best.cells[0],verdict(best.rho)),
    stat('Best published tool',top.rho,top.cells[0],verdict(top.rho)));
  if(composite)trio.append(stat('Shipped composite score',composite.rho,'unvalidated; the score the fitted model replaced',verdict(composite.rho)));
  out.append(trio);
  out.append(el('p','cl-note','The best Syntheos model ranks ahead of '+beaten+' of '+theirs.length+' published tools in this table and '
    +signed(top.rho-best.rho).replace('+','')+' behind the best one.'
    +(composite?' The composite score sits '+VERDICT_TEXT[verdict(composite.rho)]+'.':'')));
  out.append(chart(rows.map(r=>line({name:r.cells[0],rho:r.rho,v:verdict(r.rho),ours:r.ours,tail:signed(r.rho)+'  AUC '+r.auc.toFixed(3)})),
    'Spearman rho of each predictor against measured ddG, with a rule at zero and a shaded band of noise around it. Every value is listed in the text below.'));
  out.append(keyLine('Rule at zero: shuffling the candidates. Shaded band: \u00b1'+NOISE+', the 95% interval on rho at this sample size. Syntheos rows are outlined.'));
  out.append(el('p','cl-note',d.notes.verdict));
  return out;
}

function failures(d){
  const out=card('Where it works and where it fails','The geometry + ESM-2 linear model, cluster-grouped cross-validation. Bars start at zero; the whisker is the 95% interval, the tick is MAESTRO on the same variants.');
  const rows=d.tables.strata.rows.map(r=>{
    const v=strataVerdict(r.rho,r.ci);
    const bits=[STRATUM_TEXT[v],'n '+r.n];
    if(r.ci)bits.push('interval '+signed(r.ci[0],2)+' to '+signed(r.ci[1],2));
    if(typeof r.reference==='number')bits.push('MAESTRO '+signed(r.reference,2));
    return line({name:r.cells[0],sub:bits.join(' \u00b7 '),rho:r.rho,v,ci:r.ci,ref:r.reference,label:STRATUM_TEXT[v],dp:2});
  });
  out.append(chart(rows,'Spearman rho per stratum, with a rule at zero, the 95% interval as a whisker and MAESTRO as a tick. Every value is listed beside its stratum.','all-ours'));
  out.append(el('p','cl-note',d.notes.strata));
  out.append(el('p','hint cl-key',d.notes.power));
  return out;
}

function curve(d){
  const out=card('Learning curve','Mean rho on held-out clusters by number of training clusters. Shuffled labels stay near zero.');
  out.append(chart(d.curve.map(p=>line({name:p.k+' training clusters',rho:p.rho,v:strataVerdict(p.rho,null),ours:false,dp:2})),
    'Mean rho on held-out clusters against the number of training clusters. Every value is listed beside its row.','all-ours'));
  return out;
}

function others(d){
  const t=d.tables;
  const box=el('details','cl-card cl-more');
  box.append(el('summary',null,'Other benchmarks, each scored on its own'));
  for(const [key,title,sub] of [
    ['ssym',t.ssym.title,SEPARATE+' A sound predictor gives s(A to B) = -s(B to A).'],
    ['tsuboyama',t.tsuboyama.title,SEPARATE+' Spearman rho by structure confidence.'],
    ['af_vs_crystal',t.af_vs_crystal.title,SEPARATE+' Spearman rho on the same variants.'],
    ['training',t.training.title,SEPARATE],
    ['folds',t.folds.title,'S669 only. Whole sequence clusters go to one fold.']]){
    const sec=el('section','cl-sub-card');sec.append(el('h3',null,title),el('p','hint',sub),grid(t[key]));
    if(key==='training')sec.append(el('p','cl-note',d.notes.more_data));
    box.append(sec);
  }
  return box;
}

function gate(d){
  const out=card('What the geometry gate actually claims');
  out.append(el('p','cl-note',d.notes.gate));
  return out;
}

const TIERS=['s669','strata','ssym','tsuboyama','af_vs_crystal','training','folds'];
const NOTES=['verdict','gate','strata','more_data','power'];
// A data file with a hole in it is named, rather than failing later as a property access on undefined.
function check(d){
  const gone=[
    ...TIERS.filter(k=>!d?.tables?.[k]?.rows?.length).map(k=>'tables.'+k),
    ...(Array.isArray(d?.curve)&&d.curve.length?[]:['curve']),
    ...NOTES.filter(k=>typeof d?.notes?.[k]!=='string').map(k=>'notes.'+k),
    ...(Array.isArray(d?.measured)&&d?.source?[]:['measured and source'])];
  if(gone.length)throw Error('the data file is missing '+gone.join(', '));
}

function render(root,d){
  check(d);
  root.replaceChildren(
    el('p','hint cl-stamp','Measured '+d.measured.join(' and ')+'. Read from '+d.source+'; nothing on this page is typed in by hand.'),
    hero(d),failures(d),curve(d),gate(d),others(d));
}

// Fetched once, on first call; a later call redraws from the same response.
function mount(root){
  root.replaceChildren(el('p','hint','Loading the measurements...'));
  return load().then(d=>render(root,d))
    .catch(e=>{loaded=null;root.replaceChildren(el('p','hint','The measurements could not be loaded ('+e.message+'). Nothing is shown rather than a guess.'))});
}

return {mount,render};
})();
