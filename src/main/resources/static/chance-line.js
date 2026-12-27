/* The Chance Line page: draws /data/chance-line.json, which validation/scoreboard.py builds from validation/RESULTS.md.
   Nothing here holds a number; every figure on screen comes from that file. */
(function(){
'use strict';
const {signed,verdict,bar,zero,noiseBand,NOISE}=ChanceLineLogic;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
const panel=(title,sub)=>{const s=el('section','cl-card');s.append(el('h2',null,title));if(sub)s.append(el('p','hint',sub));return s};
const SEPARATE='Its own benchmark. Never averaged with another tier.';
const VERDICT_TEXT={chance:'within noise of chance',skill:'above chance',worse:'worse than chance',unknown:'no value'};

function chart(table){
  const wrap=el('div','cl-chart');wrap.setAttribute('role','img');
  wrap.setAttribute('aria-label','Spearman rho of each predictor on S669, with a rule at zero and a shaded band of noise around it');
  const nb=noiseBand();
  for(const row of table.rows){
    const v=verdict(row.rho),b=bar(row.rho);
    const line=el('div','cl-row'+(row.ours?' ours':''));
    line.append(el('span','cl-name',row.cells[0]));
    const track=el('span','cl-track');
    const band=el('i','cl-band');band.style.left=nb.left+'%';band.style.width=nb.width+'%';
    const rule=el('i','cl-zero');rule.style.left=zero()+'%';
    const fill=el('i','cl-bar '+v);fill.style.left=b.left+'%';fill.style.width=b.width+'%';
    track.append(band,rule,fill);
    line.append(track,el('span','cl-val',signed(row.rho)+'  AUC '+row.auc.toFixed(3)));
    line.title=row.cells[0]+': '+VERDICT_TEXT[v];
    wrap.append(line);
  }
  const key=el('p','hint cl-key','Rule at zero: shuffling the candidates. Shaded band: \u00b1'+NOISE+', the 95% interval on rho at this sample size. Our rows are outlined.');
  return [wrap,key];
}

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

function render(d){
  $stamp.textContent='Measured '+d.measured.join(' and ')+'. Read from '+d.source+'; nothing on this page is typed in by hand.';
  const out=document.getElementById('clPanels');
  const tb=d.tables;

  const main=panel(tb.s669.title,'Spearman rho against measured ddG, higher is better.');
  main.append(...chart(tb.s669));
  main.append(el('p','cl-note',d.notes.verdict));
  out.append(main);

  const gate=panel('What the geometry gate actually claims');
  gate.append(el('p','cl-note',d.notes.gate));
  out.append(gate);

  const ssym=panel(tb.ssym.title,SEPARATE+' A sound predictor gives s(A to B) = -s(B to A).');
  ssym.append(grid(tb.ssym));out.append(ssym);

  const tsu=panel(tb.tsuboyama.title,SEPARATE+' Spearman rho by structure confidence.');
  tsu.append(grid(tb.tsuboyama));out.append(tsu);

  const af=panel(tb.af_vs_crystal.title,SEPARATE+' Spearman rho on the same variants.');
  af.append(grid(tb.af_vs_crystal));out.append(af);

  const train=panel(tb.training.title,SEPARATE);
  train.append(grid(tb.training),el('p','cl-note',d.notes.more_data));out.append(train);
}

const $stamp=document.getElementById('clStamp');
fetch('/data/chance-line.json').then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()})
  .then(render)
  .catch(e=>{$stamp.textContent='The measurements could not be loaded ('+e.message+'). Nothing is shown rather than a guess.'});
})();
