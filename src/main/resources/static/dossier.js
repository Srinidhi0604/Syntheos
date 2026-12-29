/* The live stream and the saved dossier share a renderer. */
(function(){
'use strict';
const {statusText,safeHref,external,stamp,ordered,summary}=DossierLogic;
const el=Shell.el;
const out=document.getElementById('dosOut'),note=document.getElementById('dosNote');
const $=id=>document.getElementById(id);
const count=(n,noun)=>n+' '+noun+(n===1?'':'s');
let context={};

function margin(o,claims){
  const row=el('article','dos-margin'),paper=el('div'),aside=el('div','dos-comment');
  const [before,quote,after]=DossierLogic.passage(o.sentence,o.quote);
  const passage=el('blockquote');
  passage.append(before,el('mark',null,quote),after);
  const links=el('div','dos-links'),doi=el('a',null,o.doi);
  doi.href='https://doi.org/'+o.doi.split('/').map(encodeURIComponent).join('/');
  doi.target='_blank';doi.rel='noopener noreferrer';
  links.append(el('strong',null,'✓ Quote verified'),doi);
  const site=DossierLogic.siteLink(o);
  if(site){
    const a=el('a',null,'Show in 3D · '+o.letter+o.residue);a.href=site;links.append(a);
  }
  paper.append(passage,links);
  if(o.self_critique)aside.append(el('strong',null,'Supporting paper · self-critique'));
  if(o.objection){
    const heading=el('div','dos-links');
    heading.append(el('span','dos-severity',o.severity),el('strong',null,o.stance));
    aside.append(heading,el('small',null,claims[Number(o.subclaim_id)-1]||'Claim '+o.subclaim_id),
      el('h3',null,o.objection),el('p',null,o.why_it_matters),el('b',null,'What would resolve it'),el('p',null,o.resolving_experiment));
  }else aside.append(el('h3',null,'Cue-word excerpt'),el('p',null,'No model interpretation. Check the passage in context.'));
  row.append(paper,aside);return row;
}
function review(li,e){
  const r=e.report;
  li.classList.add('dos-review');
  li.append(el('p','dos-warning','Reviewer 2 is a draft for researcher review, not a finding. A verified quote proves the text exists. Its interpretation may still be wrong.'));
  if(!r)return;
  const banner=el('div','dos-banner');
  banner.append(count(r.objections.length,'objection')+', ',el('strong',null,r.dropped_count+' dropped for failing the quote check'),', '+count(r.papers_screened,'paper')+' searched');
  li.append(banner);
  if(r.subclaims.length&&e.status==='done'){
    const claims=el('div','dos-claims');
    claims.append(el('h3',null,'What the review covered'));
    r.subclaims.forEach((claim,i)=>{
      const findings=r.objections.filter(o=>o.objection&&Number(o.subclaim_id)===i+1);
      const line=el('p');
      line.append(el('strong',null,claim),' ');
      if(findings.length){
        const top=findings[0],a=el('a',null,'See passage');
        a.href='#dos-passage-'+r.objections.indexOf(top);
        line.append(top.objection,' ',a);
      }else line.append(el('span','hint','No verified objection reported for this claim.'));
      claims.append(line);
    });
    li.append(claims);
  }
  for(const s of r.coverage_notes)li.append(el('p','hint',s));
  const details=el('details');
  details.append(el('summary',null,'Review stages & search log · '+count(r.papers_used,'paper')+' used'));
  for(const [name,result] of Object.entries(r.stages)){
    const line=el('p');line.append(el('b',null,name+' · '),result);details.append(line);
  }
  if(e.status!=='done')for(const claim of r.subclaims)details.append(el('p',null,claim));
  const queries=el('ul');
  for(const q of r.queries_run)queries.append(el('li',null,q));
  details.append(queries);li.append(details);
  r.objections.forEach((o,i)=>{
    const row=margin(o,r.subclaims);row.id='dos-passage-'+i;row.tabIndex=-1;li.append(row);
  });
}

function source(s){
  const p=el('p','dos-src');p.append(el('b',null,'Source: '));
  const href=safeHref(s&&s.href);
  if(href){const a=el('a',null,s.label);a.href=href;if(external(href)){a.target='_blank';a.rel='noopener noreferrer'}p.append(a)}
  else p.append(document.createTextNode(s?s.label:'none recorded'));
  return p;
}
function step(e){
  const li=el('li','dos-step '+e.status),head=el('div','dos-head');
  head.append(el('h2',null,e.title),el('span','dos-chip',statusText(e.status)));
  const t=stamp(e.finished);if(t)head.append(el('span','dos-time',t));
  li.append(head,el('p','dos-line',e.evidenceLine));
  if(e.source)li.append(source(e.source));
  for(const s of e.more||[])li.append(source(s));
  for(const q of e.quotes||[])li.append(el('blockquote','dos-quote',q));
  if(e.step==='reviewer2')review(li,e);
  return li;
}
async function show(id){
  let res;
  try{res=await fetch('/api/dossier/'+encodeURIComponent(id))}catch{note.textContent='The server could not be reached.';return}
  if(res.status===404||res.status===400){note.textContent='There is no saved dossier with that id.';return}
  if(!res.ok){note.textContent='The dossier could not be loaded.';return}
  const d=await res.json();
  context=d.context||{};
  for(const key of ['hypothesis','proteins','variants','chain','protectedSites','doi','scope']){
    const value=context[key];$(key).value=Array.isArray(value)?value.join(', '):value||'';
  }
  const list=el('ol','dos-steps');for(const e of ordered(d.evidence))list.append(step(e));
  out.append(list);
  saved(d);
}
function saved(d){
  const id=d.id;
  note.textContent='';
  $('dosBack').hidden=false;
  document.title='Hypothesis Dossier · '+d.id.slice(0,8)+' · Syntheos';
  const json=document.getElementById('dosJson');json.href='/api/dossier/'+encodeURIComponent(id);json.download='dossier-'+d.id.slice(0,8)+'.json';json.hidden=false;
  const print=document.getElementById('dosPrint');print.hidden=false;print.onclick=()=>window.print();
  const h=d.context&&d.context.hypothesis;
  out.prepend(el('p','dos-meta',(h?'\u201c'+h+'\u201d \u00b7 ':'')+'run '+stamp(d.created)+' \u00b7 '+summary(d)));
  const review=d.evidence.find(e=>e.step==='reviewer2');
  if(review?.report){
    const a=el('a','btn','Download reviewer2.md');a.href=json.href+'/reviewer2.md';a.download='reviewer2.md';
    out.querySelector('.dos-review .dos-head').append(a);
  }
}
async function listAll(){
  let res;
  try{res=await fetch('/api/dossier')}catch{note.textContent='The server could not be reached.';return}
  if(!res.ok){note.textContent='The saved dossiers could not be listed.';return}
  const data=await res.json();
  if(!data.dossiers.length){note.textContent='No saved dossiers yet. Enter a hypothesis above or start from the Workpad.';return}
  note.textContent='Newest first. Only the latest '+data.kept+' are kept.';
  const ul=el('ul','dos-list');
  for(const d of data.dossiers){
    const li=el('li'),a=el('a',null,d.hypothesis||'(no hypothesis written)');a.href='/app/dossier?id='+encodeURIComponent(d.id);
    a.append(el('small',null,stamp(d.created)+' \u00b7 '+d.answered+' answered, '+d.unavailable+' not available'));
    li.append(a);ul.append(li);
  }
  out.append(ul);
}
function options(){
  $('reviewOptions').hidden=!$('reviewer2').checked;
  $('estimate').textContent='Reviewer 2 · up to '+($('deep').checked?8:5)+' model calls before retries';
}
$('reviewer2').onchange=$('deep').onchange=options;
const items=id=>$(id).value.split(',').map(s=>s.trim()).filter(Boolean);
$('dosForm').onsubmit=async event=>{
  event.preventDefault();
  const hypothesis=$('hypothesis').value.trim(),reviewer2=$('reviewer2').checked;
  if(!hypothesis){note.textContent='Enter a hypothesis.';$('hypothesis').focus();return}
  context={...context,hypothesis,reviewer2,deep:reviewer2&&$('deep').checked,proteins:items('proteins'),variants:items('variants'),
    chain:$('chain').value.trim(),protectedSites:items('protectedSites').map(Number).filter(Number.isInteger),
    doi:reviewer2?$('doi').value.trim():'',scope:reviewer2?$('scope').value.trim():''};
  $('dosFields').disabled=$('dosPrint').hidden=$('dosJson').hidden=true;
  $('dosBack').hidden=false;
  history.replaceState(null,'','/app/dossier');
  const list=el('ol','dos-steps'),evidence=[],created=new Date().toISOString();
  out.replaceChildren(list);note.textContent='Building dossier…';
  try{
    const res=await fetch('/api/dossier',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(context)});
    if(!res.ok||!res.body)throw Error();
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending='';
    while(true){
      const {value,done}=await reader.read();
      const lines=(pending+(value||'')).split('\n');
      pending=done?'':lines.pop();
      for(const line of lines){
        if(!line.trim())continue;
        const entry=JSON.parse(line);
        if(entry.dossier){
          saved({id:entry.dossier,context,created,evidence});
          history.replaceState(null,'','/app/dossier?id='+encodeURIComponent(entry.dossier));return;
        }
        if(!entry.step)throw Error();
        evidence.push(entry);list.append(step(entry));
        note.textContent=evidence.length===4&&reviewer2?'Reviewer 2 is checking sources…':count(evidence.length,'step')+' returned…';
      }
      if(done)throw Error();
    }
  }catch{note.textContent='The run was interrupted. Completed steps are shown below. Check saved dossiers before retrying.'}
  finally{$('dosFields').disabled=false}
};
const id=new URLSearchParams(location.search).get('id');
return (id?show(id):listAll()).catch(()=>{note.textContent='The dossier could not be shown.'}).finally(()=>{$('dosFields').disabled=false;options()});
})();
