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
  const sb=d.scoreboard,rows=sb.rows,theirs=rows.filter(r=>r.kind==='published');
  const role=k=>rows.find(r=>r.role===k);
  const cold=role('cold'),composite=role('composite');
  const top=theirs.reduce((a,b)=>b.rho>a.rho?b:a);
  const gap=d.paired.tools.find(t=>t.tool===top.name),tally=d.paired.tally;
  const out=card(sb.title,'Spearman rho against measured ddG, higher is better. Whiskers are 95% intervals from resampling whole protein clusters.');
  const trio=el('div','cl-stats');
  trio.append(stat('Syntheos, trained off-S669',cold.rho,'never saw S669; the like-for-like row',verdict(cold.rho)),
    stat('Best published tool',top.rho,top.name,verdict(top.rho)));
  if(composite)trio.append(stat('Shipped composite score',composite.rho,'unvalidated; the score the fitted model replaced',verdict(composite.rho)));
  out.append(trio);
  out.append(el('p','cl-note','Trained on '+d.cold.trained_on.variants.toLocaleString()+' variants from another assay, with every chain related to S669 removed, Syntheos scores '
    +signed(cold.rho)+'. The best published tool, '+top.name+', scores '+signed(top.rho)+'. That gap is '+Math.abs(gap.gap).toFixed(3)
    +', with an interval of '+signed(gap.lo)+' to '+signed(gap.hi)+': '+sb.n_variants+' variants cannot resolve it.'));
  out.append(el('p','cl-note','Of '+d.paired.tools.length+' published tools, distinguishably better than Syntheos: '+tally.syntheos_worse
    +'. Cannot be told apart from it: '+tally.indistinguishable+'. Distinguishably worse: '+tally.syntheos_better+'. Read the order below as noise, not a ranking.'));
  const ORDER={rho:(a,b)=>b.rho-a.rho,auc:(a,b)=>b.auc-a.auc,name:(a,b)=>a.name.localeCompare(b.name)};
  const params=new URLSearchParams(location.search);
  const state={sort:params.get('sort') in ORDER?params.get('sort'):'rho',full:params.get('coverage')==='full'};
  const bars=()=>{
    const shown=rows.filter(r=>!state.full||r.complete).sort(ORDER[state.sort]);
    const c=chart(shown.map(r=>{
      const sub=[r.kind==='syntheos'?r.note:'',r.complete?'':'n '+r.n+': did not predict every variant'].filter(Boolean).join(' \u00b7 ');
      return line({name:r.name,sub,rho:r.rho,v:verdict(r.rho),ours:r.kind==='syntheos',ci:[r.lo,r.hi],tail:signed(r.rho)+'  AUC '+r.auc.toFixed(3)});
    }),'Spearman rho of '+shown.length+' predictors against measured ddG, with a rule at zero, a shaded band of noise around it and a whisker for each 95% interval. Every value is listed beside its row.');
    return c;
  };
  let current=bars();
  const ctl=el('div','cl-controls');
  const pick=el('select');pick.id='clSort';
  for(const [k,t] of [['rho','Rho, best first'],['auc','AUC, best first'],['name','Name']]){const o=el('option',null,t);o.value=k;pick.append(o)}
  pick.value=state.sort;
  const lab=el('label',null,'Sort by ');lab.htmlFor='clSort';
  const box=el('input');box.type='checkbox';box.id='clFull';box.checked=state.full;
  const boxLab=el('label','cl-check');boxLab.append(box,' Only tools that predicted every variant');
  const sync=()=>{
    state.sort=pick.value;state.full=box.checked;
    const q=new URLSearchParams(location.search);
    if(state.sort==='rho')q.delete('sort');else q.set('sort',state.sort);
    if(state.full)q.set('coverage','full');else q.delete('coverage');
    history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:'')+location.hash);
    const next=bars();current.replaceWith(next);current=next;
  };
  pick.addEventListener('change',sync);box.addEventListener('change',sync);
  ctl.append(lab,pick,boxLab);
  out.append(ctl,current);
  out.append(keyLine('Rule at zero: shuffling the candidates. Shaded band: \u00b1'+NOISE+', the 95% interval on rho at this sample size. Syntheos rows are outlined.'));
  out.append(el('p','hint cl-key','Indistinguishable is not "as good as": the point estimate is still below the best tool, and an interval on a difference at this size is wide. '
    +'Syntheos is fit to a different kind of measurement than S669 holds, and what the published tools were trained on is not known here. '
    +'The cross-validated row answers a different question: how a model fit on S669 generalises to S669 clusters it has not seen.'));
  out.append(el('p','cl-note',d.notes.verdict));
  return out;
}

function pairedTable(d){
  const sec=el('section','cl-sub-card');
  sec.append(el('h3',null,'Syntheos against each published tool, paired'),
    el('p','hint',d.paired.versus+'. The gap is Syntheos minus the tool, scored on the variants both predicted, resampling the same protein clusters for both.'));
  const VERDICTS={syntheos_better:'Syntheos is better',syntheos_worse:'the tool is better',indistinguishable:'cannot be told apart'};
  sec.append(grid({header:['Tool','n','Gap','95% interval','Verdict'],
    rows:d.paired.tools.map(t=>({ours:false,cells:[t.tool,String(t.n),signed(t.gap),signed(t.lo)+' to '+signed(t.hi),VERDICTS[t.verdict]]}))}));
  return sec;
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

function measures(d){
  const out=card('How far off the numbers are, and what carries them','Each panel is written by a script in validation/ and read here unchanged.');
  const c=d.calibration.cold,money=x=>x.toFixed(2);
  const cal=el('section','cl-sub-card');
  cal.append(el('h3',null,'Calibration: is a predicted kcal/mol a kcal/mol?'),
    el('p','cl-note','Predictions span a standard deviation of '+money(c.sd_predicted)+' against '+money(c.sd_measured)+' measured. Typical error is '
      +money(c.recalibrated_heldout.mae)+' kcal/mol after rescaling, held out by cluster; always guessing the average is off by '+money(c.always_the_average_heldout.mae)
      +'. Stretching the predictions to the measured spread makes them worse, at '+money(c.stretched_to_measured_spread.mae)+'. Use the value to order candidates, not to predict a number.'),
    grid({header:['Predicted decile','n','Mean predicted','Mean rescaled','Mean measured'],
      rows:c.deciles.map(r=>({ours:false,cells:[String(r.decile),String(r.n),signed(r.predicted,2),signed(r.recalibrated,2),signed(r.measured,2)]}))}));
  const ab=el('section','cl-sub-card'),A=d.ablation;
  ab.append(el('h3',null,'Ablation: what each feature adds'),
    el('p','hint','Drop one feature, refit, score under the same cluster-grouped cross-validation. '+A.note),
    grid({header:['Feature dropped','rho without it','Change','95% interval','Interval excludes zero'],
      rows:A.features.map(r=>({ours:false,cells:[r.feature,signed(r.rho_without),signed(r.change),signed(r.lo)+' to '+signed(r.hi),r.resolved?'yes':'no']}))}));
  const pp=el('section','cl-sub-card'),P=d.per_protein;
  pp.append(el('h3',null,'Per protein: broad skill or a few chains?'),
    el('p','cl-note',P.chains_shown+' of '+P.chains_total+' chains have at least '+P.min_variants+' variants, covering '+P.variants_shown+' of '+P.variants_total
      +'. The other chains are too small for a correlation to mean anything. Median chain rho is '+signed(P.median_rho)+'; '+P.positive+' of '+P.chains_shown+' are above zero.'),
    chart(P.chains.map(r=>line({name:r.protein,sub:'n '+r.n,rho:r.rho,v:verdict(r.rho),ours:false})),
      'Spearman rho of the cold model within each of '+P.chains_shown+' chains, with a rule at zero. Every value is listed beside its row.','all-ours'));
  out.append(cal,ab,pp);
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
  box.append(pairedTable(d));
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

const TIERS=['strata','ssym','tsuboyama','af_vs_crystal','training','folds'];
const NOTES=['verdict','gate','strata','more_data','power'];
// A data file with a hole in it is named, rather than failing later as a property access on undefined.
function check(d){
  const gone=[
    ...TIERS.filter(k=>!d?.tables?.[k]?.rows?.length).map(k=>'tables.'+k),
    ...(Array.isArray(d?.curve)&&d.curve.length?[]:['curve']),
    ...(d?.scoreboard?.rows?.length?[]:['scoreboard']),
    ...(d?.paired?.tools?.length?[]:['paired']),
    ...(d?.cold?.cold&&d?.cold?.trained_on?[]:['cold']),
    ...(d?.calibration?.cold?.deciles?.length?[]:['calibration']),
    ...(d?.ablation?.features?.length?[]:['ablation']),
    ...(d?.per_protein?.chains?.length?[]:['per_protein']),
    ...NOTES.filter(k=>typeof d?.notes?.[k]!=='string').map(k=>'notes.'+k),
    ...(Array.isArray(d?.measured)&&d?.source?[]:['measured and source'])];
  if(gone.length)throw Error('the data file is missing '+gone.join(', '));
}

function render(root,d){
  check(d);
  root.replaceChildren(
    el('p','hint cl-stamp','Measured '+d.measured.join(' and ')+'. Read from '+d.source+'; nothing on this page is typed in by hand.'),
    hero(d),failures(d),measures(d),curve(d),gate(d),others(d));
}

// Fetched once, on first call; a later call redraws from the same response.
function mount(root){
  root.replaceChildren(el('p','hint','Loading the measurements...'));
  return load().then(d=>render(root,d))
    .catch(e=>{loaded=null;root.replaceChildren(el('p','hint','The measurements could not be loaded ('+e.message+'). Nothing is shown rather than a guess.'))});
}

return {mount,render};
})();
