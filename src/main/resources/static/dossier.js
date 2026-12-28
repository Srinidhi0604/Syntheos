/* Hypothesis Dossier page: shows one saved dossier (?id=) or the list of saved ones. Every figure comes from the saved record. */
(function(){
'use strict';
const {statusText,safeHref,external,stamp,ordered,summary}=DossierLogic;
const el=Shell.el;
const out=document.getElementById('dosOut'),note=document.getElementById('dosNote');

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
  return li;
}
async function show(id){
  let res;
  try{res=await fetch('/api/dossier/'+encodeURIComponent(id))}catch{note.textContent='The server could not be reached.';return}
  if(res.status===404||res.status===400){note.textContent='There is no saved dossier with that id.';return}
  if(!res.ok){note.textContent='The dossier could not be loaded.';return}
  const d=await res.json();
  note.textContent='';
  document.title='Hypothesis Dossier · '+d.id.slice(0,8)+' · Syntheos';
  const json=document.getElementById('dosJson');json.href='/api/dossier/'+encodeURIComponent(id);json.download='dossier-'+d.id.slice(0,8)+'.json';json.hidden=false;
  const print=document.getElementById('dosPrint');print.hidden=false;print.onclick=()=>window.print();
  const h=d.context&&d.context.hypothesis;
  out.append(el('p','dos-meta',(h?'\u201c'+h+'\u201d \u00b7 ':'')+'run '+stamp(d.created)+' \u00b7 '+summary(d)));
  const list=el('ol','dos-steps');for(const e of ordered(d.evidence))list.append(step(e));
  out.append(list);
}
async function listAll(){
  let res;
  try{res=await fetch('/api/dossier')}catch{note.textContent='The server could not be reached.';return}
  if(!res.ok){note.textContent='The saved dossiers could not be listed.';return}
  const data=await res.json();
  if(!data.dossiers.length){note.textContent='No dossier saved yet. Open the Workpad and choose \u201cBuild hypothesis dossier\u201d.';return}
  note.textContent='Newest first. Only the latest '+data.kept+' are kept.';
  const ul=el('ul','dos-list');
  for(const d of data.dossiers){
    const li=el('li'),a=el('a',null,d.hypothesis||'(no hypothesis written)');a.href='/app/dossier?id='+encodeURIComponent(d.id);
    a.append(el('small',null,stamp(d.created)+' \u00b7 '+d.answered+' answered, '+d.unavailable+' not available'));
    li.append(a);ul.append(li);
  }
  out.append(ul);
}
const id=new URLSearchParams(location.search).get('id');
(id?show(id):listAll()).catch(()=>{note.textContent='The dossier could not be shown.'});
})();
