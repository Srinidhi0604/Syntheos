(()=>{
'use strict';
const stages=[
 ['Target & samples','Sample lineage','Connect existing sample records to their parent specimens and custody documents. Use coded IDs only.',
 ['Sample ID','Parent specimen ID','Custody record ID'],'M4 17a14 14 0 1 0 28 0a14 14 0 1 0 -28 0 M12 17a6 6 0 1 0 12 0a6 6 0 1 0 -12 0 M34 8h9m-4 8h7m-12 9h9'],
 ['Sequence & purification','Batch history','Trace a batch back to its sample. Compare the reported purity values from existing records without ranking the batches.',
 ['Batch ID','Sample ID','Reported purity (%)'],'M4 3h27L21 16v10l-7 5V16Z M9 10h17 M30 22h14m-10 6h6'],
 ['Regions & antibodies','Antibody evidence matrix','Group validation references by antibody and documented application. Check where the same antibody has different evidence.',
 ['Antibody ID or RRID','Application in the record','Validation document ID'],'M6 3l13 14v14m0-14L32 3M2 7l10 10m14 0L36 7 M35 24h10m-5-5v10'],
 ['Structure & reagents','Lot register','Match materials to lot numbers and see which supplier dates have passed. Dates are taken from your records.',
 ['Material name','Lot ID','Expiry date'],'M8 3h15v5H8zM11 8v5l-6 6v12h21V19l-6-6V8M6 21h19M32 10h12m-12 6h9m-9 6h12'],
 ['Detection & review','Result trace','Link each recorded observation to a batch and its evidence file. Check which observations have a traceable sample history.',
 ['Observation ID','Batch ID','Reported result with units'],'M3 3v27h42 M10 8h7m-7 6h7m-7 10h7m5-14h7m-7 8h7m5-11h7m-7 8h7m-7 9h7']
];
const $=id=>document.getElementById(id),form=$('projectForm'),entry=$('entry'),api='/api/protein-projects';
const params=new URLSearchParams(location.search),uuid=()=>crypto.randomUUID();
const labLocationKey='syntheos.protein-lab.location';
if(!params.size){
 try{for(const [key,value] of new URLSearchParams(sessionStorage.getItem(labLocationKey)||''))params.set(key,value)}catch{}
}
let stage=Number(params.get('stage')),project,reports=[],papers=[],editing=null,busy=false,dirty=false,briefDirty=false;
if(!stages[stage])stage=0;
// Run permalinks use the visible stage number. Legacy project URLs use zero-based indices.
const requestedRun=RunReview.context(params);
if(requestedRun.runId)stage=3;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const action=(label,fn)=>{const b=node('button',label,'text-action');b.type='button';b.onclick=fn;return b};
const link=(label,url)=>{const a=node('a',label);a.href=url;return a};
let noticeTimer;
const warn=msg=>{
 clearTimeout(noticeTimer);
 $('notice').textContent=msg;
 if(msg?.startsWith('Saved revision '))noticeTimer=setTimeout(()=>{$('notice').textContent=''},3500);
};
const reportUrl=id=>'/app/'+({report:'reports',review:'reviews'}[reports.find(r=>r.id===id)?.kind]||'agent')+'?session='+encodeURIComponent(id);
const topics=[
 'Which published studies document sample provenance and limitations of extraction evidence?',
 'How do published studies report batch identity, purity measurements and uncertainty?',
 'What evidence supports reported antibody specificity and what limitations do the authors describe?',
 'Which publications disclose material identifiers, lot traceability and reproducibility limitations?',
 'What evidence supports reported detection claims and which measurement limitations are documented?'
];
let citedReport='',shelfVersion=0;
function linkedRuns(i){return reports.filter(r=>r.labLinks?.includes(project.id+'/'+i))}
async function readShelf(){
 const id=$('paperSet').value,version=++shelfVersion;
 papers=[];shelf();if(!id)return;
 try{
   const data=await Shell.reportRead('/api/agent/sessions/'+encodeURIComponent(id));
   if(version===shelfVersion){papers=data.sources||[];shelf()}
 }catch{if(version===shelfVersion)warn('Linked review unavailable. Saved citations are preserved.')}
}
$('paperSet').onchange=readShelf;
function agentPanel(){
 const target=$('stageAgent'),runs=$('runs'),pick=$('savedRuns'),sources=$('paperSet');
 target.hidden=!project.revision;const linked=linkedRuns(stage);
 const question=[project.protein,project.question||project.title,stages[stage][0],topics[stage],'Cite the original studies and separate evidence from interpretation.'].filter(Boolean).join(' · ');
 $('askStage').href='/app/agent?'+new URLSearchParams({q:question,project:project.id,stage});
 $('focus').textContent=topics[stage];runs.replaceChildren();pick.replaceChildren(new Option('Choose a saved run…',''));
 const options=[...linked.map(r=>r.id),project.report].filter(Boolean);
 sources.replaceChildren(...[...new Set(options)].map(id=>new Option(reports.find(r=>r.id===id)?.question||'Project review',id)));
 sources.hidden=!options.length;
 for(const r of reports)if(!linked.includes(r))pick.add(new Option(r.question,r.id));
 for(const r of linked){
   const row=node('div',null,'line');
   row.append(link(r.question,reportUrl(r.id)),node('small',r.phase+' · '+r.sourceCount+' sources'),action('Unlink',()=>changeRun(r,false)));runs.append(row);
 }
 readShelf();
}
async function changeRun(run,attach){
 if(!run||busy)return;
 const key=project.id+'/'+stage;
 busy=true;
 try{
   await request('/api/agent/sessions/'+run.id+'/lab?'+new URLSearchParams({project:project.id,stage,attach}),{method:'POST'});
   run.labLinks=(run.labLinks||[]).filter(k=>k!==key);if(attach)run.labLinks.push(key);
   agentPanel();LabViz.refreshReview();LabExplorer.refreshSources();EvidenceDesk.open(project,{stages,go,issue,linkedRuns,reportUrl,dirty:()=>dirty||briefDirty||LabViz.dirty()||busy});warn('');
 }catch(e){warn(e.message)}finally{busy=false}
}
$('attachRun').onclick=()=>{if(!$('savedRuns').value)warn('Select a saved run first.');else changeRun(reports.find(r=>r.id===$('savedRuns').value),true)};

const structureUrl=p=>'/app/proteins?'+new URLSearchParams({id:p.protein,source:p.source||(/^[0-9].{3}$/.test(p.protein)?'pdb':'af')});
const rows=i=>project.entries.filter(e=>e.stage===i);
const clean=s=>String(s||'').trim().toLowerCase();
const documented=e=>Boolean(e.source||e.digest);
const discard=()=>!busy&&(!(dirty||briefDirty||LabViz.dirty())||confirm('Discard unsaved edits?'));
window.onbeforeunload=e=>{if(dirty||briefDirty||LabViz.dirty()||busy){e.preventDefault();e.returnValue=''}};
/** Shell.result does the fetch and the parse; this keeps the wording this page needs for a stale save. */
async function request(url,options){
 const r=await Shell.result(url,options);
 if(!r.ok)throw Error(r.status===409?'Another tab saved a newer version. Copy your edits and reload.':'Could not access the saved record. Check the local server and retry.');
 return r.data;
}
function blank(){return {id:uuid(),revision:0,title:'',protein:'',source:'',report:'',question:'',entries:[]}}
function locationFor(i){
 const q=new URLSearchParams({stage:i});if(project.revision)q.set('project',project.id);
 const saved=RunReview.context(new URLSearchParams(location.search));
 if(saved.project===(project.revision?project.id:''))
   for(const key of ['pdb','acc','chain'])if(saved[key])q.set(key,saved[key]);
 if(!project.revision){
   const incoming=new URLSearchParams(location.search);
   for(const key of ['report','protein','source'])if(incoming.get(key))q.set(key,incoming.get(key));
 }
 return '/app/protein-research?'+q;
}
function rememberLocation(){
 try{sessionStorage.setItem(labLocationKey,location.search)}catch{}
}
function syncTarget(target){
 const url=new URL(locationFor(stage),location.href);
 const current=new URL(location.href);
 if(current.searchParams.has('runId')){
   url.searchParams.set('runId',current.searchParams.get('runId'));
   url.searchParams.set('stage','4');
 }
 for(const key of ['pdb','acc','chain']){
   if(target[key])url.searchParams.set(key,target[key]);else url.searchParams.delete(key);
 }
 history.replaceState(null,'',url);rememberLocation();
}
function go(i){
 if(busy||dirty&&!confirm('Discard this unsaved record?'))return;
 stage=i;renderStage();$('path').scrollIntoView({block:'nearest'});
}
function renderPath(){
 const path=$('path');path.replaceChildren();
 document.querySelectorAll('.side-nav a[data-stage]').forEach(a=>{
   const i=Number(a.dataset.stage);a.href=locationFor(i);a.classList.toggle('active',i===stage);
   if(i===stage)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
   a.onclick=e=>{if(!e.ctrlKey&&!e.metaKey){e.preventDefault();go(i)}};
 });
 stages.forEach(([title,,,,d],i)=>{
   const b=node('button'),icon=document.createElementNS('http://www.w3.org/2000/svg','svg');b.type='button';
   icon.setAttribute('viewBox','0 0 48 34');icon.setAttribute('aria-hidden','true');
   icon.innerHTML='<path d="'+d+'" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>';
   b.append(icon,node('strong',title));b.onclick=()=>go(i);
   if(stage===i)b.setAttribute('aria-current','step');path.append(b);
 });
 const active=path.children[stage];path.scrollLeft=active.offsetLeft-path.children[0].offsetLeft;
 const url=new URL(locationFor(stage),location.href);
 if(stage===3&&requestedRun.runId&&(!project.revision||!requestedRun.project||requestedRun.project===project.id)){
   url.searchParams.set('stage','4');url.searchParams.set('runId',requestedRun.runId);
   for(const key of ['pdb','chain','acc'])if(requestedRun[key])url.searchParams.set(key,requestedRun[key]);
 }
 history.replaceState(null,'',url);
 rememberLocation();
}
function issue(e){
 const f=e.fields,missing=[];
 if(!documented(e))missing.push('source');
 if(!f[1])missing.push(stages[e.stage][3][1]);
 if(!f[2])missing.push(stages[e.stage][3][2]);
 if(e.stage===1&&f[1]&&!rows(0).some(x=>clean(x.fields[0])===clean(f[1])))missing.push('sample link');
 if(e.stage===4&&f[1]){
   const batch=rows(1).find(x=>clean(x.fields[0])===clean(f[1]));
   if(!batch)missing.push('batch link');
   else if(!rows(0).some(x=>clean(x.fields[0])===clean(batch.fields[1])))missing.push('sample link');
 }
 return missing;
}
function review(){
 const gaps=$('gaps');gaps.replaceChildren();let count=0;
 stages.forEach(([title],i)=>{
   const list=rows(i),missing=list.filter(e=>issue(e).length).length;
   if(list.length&&!missing)count++;
   else gaps.append(action(title+' · '+(list.length?missing+' incomplete':'no records'),()=>go(i)));
 });
 const alerts=$('alerts');alerts.replaceChildren();
 const dated=rows(3).filter(e=>e.fields[2]&&new Date(e.fields[2]+'T23:59:59')<new Date());
 if(dated.length)alerts.append(action(dated.length+' lot date(s) have passed',()=>go(3)));
 $('coverage').textContent=count+' of 5 stages documented';
 if(count===5)gaps.append(node('p','All fields have entries. Source accuracy still needs review.'));
}
function related(record){
 const batch=rows(1).find(v=>clean(v.fields[0])===clean(record.fields[1]));
 const sample=rows(0).find(v=>clean(v.fields[0])===clean(batch?.fields[1]));
 const materials=project.entries.filter(v=>record.links?.includes(v.id));
 return [[sample],[batch],materials.filter(v=>v.stage===2),materials.filter(v=>v.stage===3),[record]];
}
function trace(){
 const results=rows(4),select=$('observation'),previous=select.value;
 $('trace').hidden=!results.length||stage!==4;
 if($('trace').hidden)return;
 select.replaceChildren(...results.map(v=>new Option(v.fields[0],v.id)));
 if(results.some(v=>v.id===previous))select.value=previous;
 const paint=()=>{
   const record=results.find(v=>v.id===select.value),chain=$('chain'),detail=$('detail');
   chain.replaceChildren();detail.replaceChildren();
   const showEntry=(e,b)=>{
     for(const item of chain.querySelectorAll('button'))item.setAttribute('aria-pressed',String(item===b));
     detail.replaceChildren(node('strong',e.fields.filter(Boolean).join(' · ')),
        node('p',e.note||'No evidence note recorded.'),node('div',e.source||e.filename||'Source missing'));
     const issues=issue(e);
     if(issues.length)detail.append(node('small','Missing '+issues.join(', ')));
     if(e.report)detail.append(link('Review',reportUrl(e.report)));
     detail.append(action('View record ↗',()=>{
       if(dirty||busy){warn('Finish editing before switching stages.');return}
       go(e.stage);$('rawLab').open=true;$('ledger').open=true;$(e.id).scrollIntoView({block:'center'});
     }));
   };
   related(record).forEach((values,i)=>{
     const group=node('div');group.append(node('small',['Sample','Batch','Antibody','Lot','Observation'][i]));
     if(!values.filter(Boolean).length)group.append(node('span',i===2||i===3?'Unlinked':'Missing'));
     for(const e of values.filter(Boolean)){
       const b=node('button',e.fields[i===3?1:0]||e.fields[0]);b.onclick=()=>showEntry(e,b);group.append(b);
       if(i===4)showEntry(e,b);
     }
     chain.append(group);
   });
   chain.lastChild.lastChild.setAttribute('aria-pressed','true');
 };
 select.onchange=paint;paint();
}
function fillLinks(e){
 $('links').hidden=stage!==4;const host=$('materials');host.replaceChildren();
 if(stage!==4)return;
 const options=[...rows(2),...rows(3)];
 if(!options.length)host.append(node('p','Add antibody or lot records to link them here.'));
 for(const x of options){
   const label=node('label'),check=node('input');check.type='checkbox';check.value=x.id;check.name='material';
   check.checked=!!e?.links?.includes(x.id);label.append(check,node('span',(x.stage===2?'Antibody':'Lot')+' · '+x.fields.join(' / ')));
   host.append(label);
 }
}
function historyPanel(){
 const panel=$('history'),versions=$('versions'),changes=$('changes');
 panel.hidden=project.revision<2;panel.open=false;
 panel.ontoggle=async()=>{
   if(!panel.open)return;
   const id=project.id;
   changes.replaceChildren();versions.replaceChildren(new Option('Choose revision',''));
   try{
     const items=await request(api+'/'+id+'/revisions');if(project.id!==id)return;
     for(const n of items)versions.add(new Option('Revision '+n,n));
     if(!items.length)changes.append(node('p','Earlier snapshots will appear after the next save.'));
   }catch(e){warn(e.message)}
 };
 versions.onchange=async()=>{
   changes.replaceChildren();if(!versions.value)return;
   try{
     const id=project.id,revision=versions.value,old=await request(api+'/'+id+'/revisions/'+revision);
     if(project.id!==id||versions.value!==revision)return;
     changes.append(node('p','Saved '+new Date(old.updated).toLocaleString()+' · comparing with revision '+project.revision));
     let n=0;
     const diff=(label,before,after)=>{
       if(before===after)return;n++;
       const row=node('div');row.append(node('strong',label),node('p',(before||'—')+' → '+(after||'—')));changes.append(row);
     };
     for(const k of ['title','question','protein','report'])diff(k,old[k],project[k]);
     LabReview.compare(old,project,stages,diff);
     const prior=new Map(old.entries.map(e=>[e.id,e]));
     for(const e of project.entries){
       const was=prior.get(e.id),label=stages[e.stage][0]+' · '+e.fields[0];
       if(!was){diff(label,'',e.fields.join(' / '));continue}
       e.fields.forEach((f,i)=>diff(label+' · '+stages[e.stage][3][i],was.fields[i],f));
       for(const k of ['source','note','filename','digest','report'])diff(label+' · '+k,was[k],e[k]);
       const names=(x,all)=>all.filter(v=>x.links?.includes(v.id)).map(v=>v.fields.slice(0,2).join(' / ')).join(', ');
       diff(label+' · linked records',names(was,old.entries),names(e,project.entries));prior.delete(e.id);
     }
     for(const removed of prior.values())diff('Removed',removed.fields.join(' / '),'');
     if(!n)changes.append(node('p','No changes to the brief or evidence fields.'));
   }catch(e){warn(e.message)}
 };
}
async function fingerprint(file){
 if(file.size>64*1024*1024)throw Error('Choose a file under 64 MB.');
 const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
function verifyFile(item,e){
 const label=node('label','Verify against original file'),input=node('input'),result=node('span');
 input.type='file';result.role='status';
 input.onchange=async()=>{
   if(!input.files.length)return;
   try{
     result.textContent=await fingerprint(input.files[0])===e.digest?'File matches the recorded hash.':'Different contents. The hash does not match.';
   }catch(err){result.textContent=err.message}
 };
 label.append(input,result);item.append(label);
}
function editRecord(e){
 editing=e;citedReport='';entry.reset();dirty=false;fillLinks(e);
 $('cancelRecord').hidden=false;$('saveRecord').textContent=e?'Save changes':'Add record';
 $('formTitle').textContent=e?'Edit record':'Add record';
 if(e){
   e.fields.forEach((v,i)=>entry.elements['f'+i].value=v);
   for(const key of ['source','note'])entry.elements[key].value=e[key];
   entry.scrollIntoView({block:'center'});
 }
}
function renderStage(){
 $('rawLab').open=false;
 renderPath();review();trace();agentPanel();
 LabViz.render({stage,project,stages,go,related,linkedRuns,reportUrl,syncTarget,
   updateRun(id){
     Object.assign(requestedRun,{runId:id,project:project.id});
   },
   blocked:()=>busy||dirty||briefDirty,
   targetBlocked:()=>busy||dirty||(briefDirty&&!!project.revision),
   commit:stamp=>{
     if(busy||dirty||briefDirty||!project.revision){warn('Save your brief and finish any pending edits first.');if(!project.revision)brief();$('setup').scrollIntoView({block:'center'});return}
     save({...project},stamp);
   },
   inspect:e=>{
     if(dirty||busy)return warn('Finish your current edit first.');
     if(e.stage!==stage)go(e.stage);
     $('rawLab').open=true;$('ledger').open=true;$(e.id)?.scrollIntoView({block:'center'});
   }
 });
 $('ledger').open=false;
 $('ledgerTitle').textContent='Source records ('+rows(stage).length+') · view or edit';
 LabExplorer.render({project,stage,stages,go,reports,reportUrl,linkedRuns,
   blocked:()=>busy||dirty||briefDirty,
   importRows:async items=>{
     if(busy||dirty||briefDirty||!project.revision){warn('Save the brief and any pending edits before importing.');return}
     await save({...project,entries:project.entries.concat(items)});
   },
   inspect:e=>{
     if(dirty||busy){warn('Finish your edits first.');return}
     if(e.stage!==stage)go(e.stage);
     $('rawLab').open=true;$('ledger').open=true;$(e.id).scrollIntoView({block:'center'});
     $(e.id).focus({preventScroll:true});
   },
   add:()=>{
     if(!project.revision||!form.hidden){$('labProject').open=$('setup').open=true;form.elements.title.focus();warn('Save your project brief first.');return}
     $('rawLab').open=true;$('ledger').open=true;entry.scrollIntoView({block:'center'});
   }
 });
 EvidenceDesk.stage(stage);
 const [title,heading,desc,fields]=stages[stage];
 $('number').textContent='0'+(stage+1)+'   /   '+title.toUpperCase();
 $('stageTitle').textContent='Literature & documentation';$('description').textContent=desc;
 const inputs=$('inputs');inputs.replaceChildren();
 fields.forEach((name,i)=>{
   const label=node('label',name),input=node('input');input.name='f'+i;input.maxLength=300;input.required=i===0;
   if(i===2&&stage===1)Object.assign(input,{type:'number',min:0,max:100,step:'any'});
   if(i===2&&stage===3)input.type='date';
   if(i===1&&[1,4].includes(stage)){
     const list=node('datalist');list.id='parents';input.setAttribute('list',list.id);
     rows(stage===1?0:1).forEach(x=>list.append(new Option(x.fields[0],x.fields[0])));label.append(list);
   }
   label.append(input);inputs.append(label);
 });
 editRecord(null);
 const records=$('records');records.replaceChildren();
 for(const e of rows(stage)){
   const item=node('article'),line=node('div',null,'line');
   line.append(node('strong',e.fields[0]),action('Edit',()=>{if(!dirty||confirm('Discard unsaved changes?'))editRecord(e)}));
   item.id=e.id;item.tabIndex=-1;
   item.append(line,node('p',e.fields.slice(1).filter(Boolean).join(' · ')),node('p',e.note));
   if(e.source)item.append(node('div',e.source));
   if(e.report)item.append(link('Open linked review',reportUrl(e.report)));
   if(e.source?.match(/^doi:10[.]/i))item.append(link('Open DOI','https://doi.org/'+encodeURI(e.source.slice(4))));
   if(e.digest)item.append(node('div',e.filename+' · SHA-256 '+e.digest));
   if(e.digest)verifyFile(item,e);
   if(e.stage===4)item.append(action('Trace links',()=>{
      $('observation').value=e.id;$('observation').onchange();$('trace').scrollIntoView({block:'center'});
   }));
   const gaps=issue(e);item.append(node('small',gaps.length?'Missing '+gaps.join(', '):'Fields recorded'));
   records.append(item);
 }
}
function shelf(){
 const host=$('papers'),filter=clean($('search').value);host.replaceChildren();
 const matches=papers.filter(p=>clean(p.title+' '+p.abstractText).includes(filter));
 if(!matches.length)host.append(node('p',$('paperSet').value?'No matching sources.':'Link a saved run or open the Research agent for this stage.'));
 for(const paper of matches){
   const d=node('details'),src=paper.doi?'doi:'+paper.doi:paper.title;
   d.append(node('summary',paper.title),node('p',paper.abstractText||'No abstract available.'),action('Cite this paper',()=>{
     if(entry.hidden){warn('Save your brief before citing papers.');return}$('rawLab').open=true;$('ledger').open=true;citedReport=$('paperSet').value;entry.elements.source.value=src;dirty=true;entry.elements.source.focus();
   }));host.append(d);
 }
}
function brief(expand=true){
 if(expand)$('labProject').open=true;
 $('setup').hidden=false;$('setup').open=true;
 form.hidden=false;entry.hidden=true;$('edit').hidden=true;$('cancelBrief').hidden=!project.revision;
 for(const k of ['title','protein','question','report'])form.elements[k].value=project[k]||'';
}
function reviewUrl(r){
 return '/app/proteins?'+new URLSearchParams({id:r.protein,model:r.model,source:r.source,pdb:r.model,
   chain:r.chain,residue:r.residue,letter:r.letter,end:r.end||"",project:project.id});
}
function reviewTitle(r){
 return [r.kind,r.source==='af'?'Predicted':'PDB',r.model,'Chain '+(r.chain||'—'),r.letter+r.residue+(r.end?"–"+r.end:""),r.confidence].filter(Boolean).join(' · ');
}
async function show(){
 briefDirty=false;warn('');$('summary').replaceChildren();$('export').disabled=!project.revision;
 $('handoff').hidden=!!project.revision||!project.report;
 $('handoff').textContent='Saving creates a project with this report in every literature shelf and links this stage back to the Research Agent.';
 $('revision').textContent=project.revision?'PROJECT BRIEF   /   REVISION '+project.revision:'PROJECT BRIEF';
 const reportMenu=form.elements.report;
 if(project.report&&![...reportMenu.options].some(o=>o.value===project.report))reportMenu.add(new Option('Linked review (unavailable)',project.report));
 $('projectName').textContent=project.title||'Start a protein project';
 $('setup').hidden=!!project.revision;
 if(!project.revision){brief(!!project.report);$('setup').open=!!project.report}
 else{
   form.hidden=true;$('edit').hidden=false;
   const s=$('summary');s.append(node('p',project.question));
   if(project.structure){
     const st=project.structure;
     const q=st.source==='pdb'?{id:st.model,source:'pdb'}:{id:st.accession||st.model,source:'af'};
     if(st.source==='af'&&st.internalId)q.model=st.internalId;
     const line=node('p',null,'Structure reference: '+(st.source==='af'?'AlphaFold DB - predicted':'RCSB PDB - experimental')+' · '+st.model
       +(st.modelVersion?' · model v'+st.modelVersion:'')+(st.kind?' · '+st.kind:'')+(st.chain&&st.residue?' · chain '+st.chain+' '+st.letter+st.residue:''));
     line.append(' ',link('View',structureUrl({protein:st.source==='pdb'?st.model:(st.accession||st.model),source:st.source})+'&'+new URLSearchParams(q).toString()+'&project='+project.id));
     s.append(line);
   }else if(project.protein)s.append(link('View '+project.protein,structureUrl(project)+'&project='+project.id));
   if(project.structure){
     const st=project.structure;
     s.append(node('small','Structure saved '+(st.selectedAt?new Date(st.selectedAt).toLocaleString():'')+' · provider '+(st.provider||'not recorded')));
   }
   if(project.report)s.append(link('Open review',reportUrl(project.report)));
   if(project.reviews?.length){
     const list=node('details'),reviews=[...project.reviews].reverse();
     list.append(node('summary','Structure annotations ('+reviews.length+')'));
     for(const r of reviews){
       const item=node('article');
       item.append(link(reviewTitle(r),reviewUrl(r)),node('p',r.note));
       if(r.sketch?.startsWith('data:image/png;base64,')){
         const img=node('img');img.src=r.sketch;img.alt='Workpad snapshot';img.style.maxWidth='100%';item.append(img);
       }
       if(r.passage)item.append(node('blockquote',r.passage));
       if(r.doi)item.append(link('Researcher link · '+r.doi,'https://doi.org/'+r.doi));
       item.append(node('small','Saved '+new Date(r.recorded).toLocaleString()));
       list.append(item);
     }
     s.append(list);
   }
 }
 EvidenceDesk.open(project,{stages,go,issue,linkedRuns,reportUrl,dirty:()=>dirty||briefDirty||LabViz.dirty()||busy});
 renderStage();historyPanel();entry.hidden=!project.revision;
}
function choices(list){
 const select=$('projects');select.replaceChildren(new Option('Open project…',''));
 list.forEach(p=>select.add(new Option(p.title,p.id)));select.value=project.revision?project.id:'';
}
async function save(next,stamp){
 if(busy)return;
 if(LabViz.previewing()){warn('Return to the project before saving. Local previews stay in this tab.');return}
 next.workspaceView=LabViz.snapshot(next,stamp);
 if(new Blob([JSON.stringify(next)]).size>3999000){warn('Project exceeds 4 MB. Detach the PDB reference or choose a smaller file before saving.');return}
 $('labSplit').inert=true;
 busy=true;warn('');
 document.querySelectorAll('#bench form :is(input,textarea,select,button)').forEach(n=>n.disabled=true);
 try{
   project=await request(api+'/'+next.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
   const list=[...$('projects').options].filter(x=>x.value&&x.value!==project.id).map(x=>({title:x.text,id:x.value}));
   const origin=reports.find(r=>r.id===project.report);
   let linkFailed=false;
   if(!next.revision&&origin&&origin.phase==='complete'){
     const key=project.id+'/'+stage;
     try{
       await request('/api/agent/sessions/'+encodeURIComponent(origin.id)+'/lab?'+new URLSearchParams({project:project.id,stage}),{method:'POST'});
       origin.labLinks=[...new Set([...(origin.labLinks||[]),key])];
     }catch{linkFailed=true}
   }
   choices([project,...list]);EvidenceDesk.portfolio([project,...list]);await show();
   if(linkFailed)warn('Project saved with the report. Use Phase Literature to retry the stage link.');
   else warn('Saved revision '+project.revision+'.');
 }catch(e){warn(e.message)}
 finally{busy=false;$('labSplit').inert=false;document.querySelectorAll('#bench form :is(input,textarea,select,button)').forEach(n=>n.disabled=false)}
}
entry.elements.source.oninput=()=>citedReport='';form.oninput=()=>briefDirty=true;entry.oninput=()=>dirty=true;
form.onsubmit=e=>{
 e.preventDefault();if(busy)return;
 if(dirty&&project.revision){warn('Save or cancel your record before changing the brief.');return}
 const next={...project};for(const k of ['title','protein','question','report'])next[k]=form.elements[k].value.trim();
 if(next.protein!==project.protein)next.source='';
 if(!next.title){warn('Enter a project name.');return}
 save(next);
};
entry.onsubmit=async ev=>{
 ev.preventDefault();if(busy)return;
 if(!project.revision||briefDirty){warn('Save the project brief first.');return}
 const fields=[0,1,2].map(i=>entry.elements['f'+i].value.trim());
 if(!fields[0]){warn('Enter an identifier.');return}
 const same=rows(stage).filter(e=>e.id!==editing?.id&&clean(e.fields[0])===clean(fields[0]));
 if(same.length&&[0,1,4].includes(stage)){warn('This ID is already recorded. Edit the existing entry.');return}
 if(editing&&fields[0]!==editing.fields[0]&&[0,1].includes(stage)&&rows(stage===0?1:4).some(e=>clean(e.fields[1])===clean(editing.fields[0]))){
   warn('This ID is referenced by another stage. Update its links before renaming.');return;
 }
 const record={id:editing?.id||uuid(),stage,fields,source:entry.elements.source.value.trim(),note:entry.elements.note.value.trim(),
   links:[...entry.querySelectorAll('input[name=material]:checked')].map(x=>x.value),
   report:citedReport||'',filename:editing?.filename||'',digest:editing?.digest||'',recorded:new Date().toISOString()};
 if(!citedReport&&editing&&editing.source===record.source)record.report=editing.report;
 const file=entry.elements.document.files[0];
 if(file){
   if(file.size>64*1024*1024){warn('Choose a file under 64 MB.');return}
   busy=true;
   try{
     record.filename=file.name;
     record.digest=await fingerprint(file);
   }catch{warn('Could not read the document.');return}finally{busy=false}
 }
 const entries=editing?project.entries.map(e=>e.id===record.id?record:e):[...project.entries,record];
 await save({...project,entries});
};
$('search').oninput=shelf;
$('edit').onclick=()=>{if(!dirty&&!busy)brief();else warn('Finish your current record first.')};
$('cancelBrief').onclick=()=>{$('setup').hidden=true;form.hidden=true;entry.hidden=false;briefDirty=false;$('edit').hidden=false;warn('')};
$('cancelRecord').onclick=()=>{editRecord(null);warn('')};
$('newProject').onclick=()=>{if(discard()){project=blank();stage=0;$('projects').value='';history.replaceState(null,'','/app/protein-research?stage=0');show();brief();form.elements.title.focus()}};
$('projects').onchange=async e=>{
 const id=e.target.value;if(!id||!discard()){e.target.value=project.revision?project.id:'';return}
 try{project=await request(api+'/'+id);stage=stages[project.workspaceView?.lastStage]?Number(project.workspaceView.lastStage):0;await show()}catch(ex){warn(ex.message)}
};
const joinDialog=$('joinProjectDialog'),joinForm=$('joinProjectForm'),joinStatus=$('joinProjectStatus');
const joinSubmit=joinForm.querySelector('[type="submit"]');
let joining;
$('openJoinProject').onclick=()=>{joinForm.reset();joinStatus.textContent='';joinDialog.showModal()};
function closeJoin(){
 joining?.abort();
 joining=null;
 joinSubmit.disabled=false;
 joinForm.reset();
 joinDialog.close();
}
$('cancelJoinProject').onclick=closeJoin;
joinDialog.addEventListener('cancel',e=>{e.preventDefault();closeJoin()});
joinForm.onsubmit=async e=>{
 e.preventDefault();
 if(joining||!discard())return;
 const attempt=joining=new AbortController();
 const fields=new FormData(joinForm);
 joinSubmit.disabled=true;
 joinStatus.textContent='Joining project…';
 try{
   const response=await fetch('/api/projects/join',{
     method:'POST',headers:{'Content-Type':'application/json'},signal:attempt.signal,
     body:JSON.stringify({projectCode:fields.get('projectCode'),password:fields.get('password')})
   });
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Could not join the project.');
   const options={signal:attempt.signal};
   const [joined,list]=await Promise.all([request(api+'/'+encodeURIComponent(result.projectId),options),request(api,options)]);
   if(joining!==attempt)return;
   project=joined;stage=stages[project.workspaceView?.lastStage]?Number(project.workspaceView.lastStage):0;
   history.replaceState(null,'',locationFor(stage));
   choices(list);EvidenceDesk.portfolio(list);
   closeJoin();
   await show().catch(error=>warn(error.message));
 }catch(error){
   if(joining===attempt)joinStatus.textContent=error.message;
 }finally{
   if(joining===attempt){
     joining=null;joinSubmit.disabled=false;
     joinForm.elements.password.value='';
   }
 }
};
// G9: the dossier is the page a lab keeps, so it carries the Workpad checks and the benchmark run behind
// the numbers, one line per step with the source that answered it. A service that cannot answer says so,
// because a silent gap reads as "nothing to report".
async function evidenceSections(p){
 const out=['## Workpad checks'];
 const history=await request('/api/boards/'+p.id+'/history').catch(()=>null);
 if(!history)out.push('Board storage unavailable, so the Workpad checks are not included here.');
 else if(!history.length)out.push('No board saved for this project.');
 else{
  const saved=await request('/api/boards/'+p.id+'/'+history[0].revision).catch(()=>null);
  const receipt=saved&&saved.content&&saved.content.receipt;
  out.push('Board r'+history[0].revision+' · saved '+history[0].saved+' · '
   +location.origin+'/app/workpad?project='+p.id);
  if(!receipt||!(receipt.records||[]).length)
   out.push('No evidence receipt saved with this board. Run the full analysis on the Workpad, then save.');
  else{
   out.push('Receipt from '+receipt.path+' · started '+receipt.started+' · '+receipt.state);
   for(const record of receipt.records){
    let step={};
    try{step=JSON.parse(record.raw)}catch{}
    const sources=(step.sourcesSincePreviousStep||[]).map(s=>
     s.url+' · '+(s.cached?'cached':'fetched')+' '+s.fetched+' · SHA-256 '+s.sha256);
    out.push('- '+(step.title||record.title)+' — '+(step.status||'unknown')+' — '
     +(step.evidence||step.detail||'No evidence recorded')
     +' — Source: '+(sources.join(' ; ')||'none retrieved for this step'));
   }
  }
 }
 out.push('## Benchmark run');
 const target={pdb:/^[1-9][A-Z0-9]{3}$/i.test(p.protein||'')?String(p.protein).toUpperCase():'',chain:''};
 if(!target.pdb)out.push('No experimental structure on this project, so there is no benchmark run to link.');
 else{
  const index=await request('/api/v1/design').catch(()=>null);
  if(!index)out.push('Benchmark service unavailable, so no run is linked here.');
  else{
   const ids=(index.runs||[]).filter(id=>typeof id==='string'&&/^[a-f0-9-]{8,64}$/i.test(id));
   const run=(await Promise.all(ids.map(id=>request('/api/v1/design/'+id).catch(()=>null))))
    .filter(r=>RunReview.matches(r,target))
    .sort((a,b)=>String(b.generated_at||'').localeCompare(String(a.generated_at||'')))[0];
   if(!run)out.push('No saved benchmark run matches '+target.pdb+'.');
   else{
    out.push('Run '+run.run_id+' · '+run.generated_at+' · '+location.origin
     +RunReview.url('benchmarks',{project:p.id,pdb:run.protein.pdb_id,chain:run.protein.chain_id,runId:run.run_id}));
    out.push('Goal — '+(run.protein.goal||'Unrecorded'),
     'Active-site gate — '+(run.protein.site_protection||'Not reported by this run'),
     'Proposals by — '+RunReview.formatFieldValue(run.ai).replace(/\n/g,' · '),
     (run.ranking&&run.ranking.note?run.ranking.note:'No ranking note was recorded for this run.')+' See validation/RESULTS.md.');
    for(const [key,value] of Object.entries(run.benchmarks||{}))
     out.push('- '+key.replace(/_/g,' ')+' — '+RunReview.formatFieldValue(value).replace(/\n/g,' · '));
    for(const c of (run.ranked_candidates||[]).slice(0,5))
     out.push('- Rank '+c.rank+' · '+c.mutation+' · '+(c.predicted_ddg_kcal_mol==null?'no fitted-model prediction':'predicted \u0394\u0394G '+c.predicted_ddg_kcal_mol+' kcal/mol (fitted model)')+' · composite '+c.composite_score_100+' (unvalidated)');
   }
  }
 }
 return out;
}
$('export').onclick=async()=>{
 if(LabViz.previewing()){warn('Return to the project before exporting.');return}
 if(dirty||briefDirty||LabViz.dirty()||busy){warn('Finish your edits before exporting.');return}
 const p=project,lines=['# '+p.title,'Revision '+p.revision+' · '+p.updated,p.question,
   'Research documentation only. No determination of clinical readiness.',
   p.structure?('Structure reference: '+(p.structure.source==='af'?'AlphaFold DB - predicted':'RCSB PDB - experimental')+' / '+p.structure.model+(p.structure.modelVersion?' / model version '+p.structure.modelVersion:' / model version not recorded')+(p.structure.provider?' / '+p.structure.provider:'')+(p.structure.internalId?' / internal '+p.structure.internalId:'')+(p.structure.chain&&p.structure.residue?' / chain '+p.structure.chain+' '+p.structure.letter+p.structure.residue:'')+' / source and version are recorded; no mutant structure was predicted'):'',
   p.structure?('Structure link: '+location.origin+structureUrl({protein:p.structure.source==='pdb'?p.structure.model:(p.structure.accession||p.structure.model),source:p.structure.source})):(p.protein?'Structure '+p.protein+' · '+location.origin+structureUrl(p):'Structure unlinked'),
   p.report?'Review '+location.origin+reportUrl(p.report):'Review unlinked',$('coverage').textContent];
 for(const r of p.reviews||[])lines.push('## '+reviewTitle(r),r.recorded,r.note,r.passage||'',
   r.doi?'Researcher link · https://doi.org/'+r.doi:'',location.origin+reviewUrl(r));
 stages.forEach(([title,,,fields],i)=>{
   lines.push('## '+(i+1)+'. '+title);
   for(const run of linkedRuns(i))lines.push('Research agent · '+run.question+' · '+run.phase+' · '+location.origin+reportUrl(run.id));
   if(!rows(i).length)lines.push('No records');
   for(const e of rows(i)){
     lines.push('### '+e.fields[0],...fields.map((f,j)=>f+' — '+(e.fields[j]||'Unrecorded')),
       'Source — '+(e.source||'Unrecorded'),e.note,'Recorded '+e.recorded);
     if(e.report)lines.push(location.origin+reportUrl(e.report));
     if(e.digest)lines.push(e.filename+' · SHA-256 '+e.digest);
     if(e.stage===4)lines.push('Trace — '+related(e).map((group,i)=>['Sample','Batch','Antibody','Lot','Observation'][i]+' '+(group.filter(Boolean).map(x=>x.fields[i===3?1:0]).join(', ')||'unlinked')).join(' · '));
     if(e.stage===3&&e.fields[2]&&new Date(e.fields[2]+'T23:59:59')<new Date())lines.push('Past recorded expiry date at export');
     if(issue(e).length)lines.push('Missing — '+issue(e).join(', '));
   }
 });
 lines.push(...LabViz.markdown());
 busy=true;warn('Collecting the Workpad and benchmark evidence\u2026');
 try{lines.push(...await evidenceSections(p))}
 catch{lines.push('## Evidence','The Workpad and benchmark evidence could not be read for this export.')}
 finally{busy=false;warn('')}
 const a=node('a');a.download='protein-'+p.id+'-r'+p.revision+'.md';
 a.href=URL.createObjectURL(new Blob([lines.join('\n\n')],{type:'text/markdown'}));a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1500);
};
async function init(){
 if(!location.search&&params.size)history.replaceState(null,'','?'+params);
 const [list,sessions]=await Promise.all([request(api),Shell.reportRead('/api/agent/sessions').catch(()=>[])]);
 EvidenceDesk.portfolio(list);
 reports=sessions;
 const select=form.elements.report;
 reports.filter(r=>r.phase==='complete').forEach(r=>select.add(new Option(r.question,r.id)));
 const from=(!params.has('project')||requestedRun.runId&&!list.some(x=>x.id===requestedRun.project))&&['protein','report','pdb','acc'].some(k=>params.has(k));
 const id=params.get('project');
 project=id&&list.some(x=>x.id===id)?await request(api+'/'+id):blank();
 if(!requestedRun.runId&&!params.has('stage')&&stages[project.workspaceView?.lastStage])stage=Number(project.workspaceView.lastStage);
 if(from){
   project.protein=(params.get('pdb')||params.get('protein')||params.get('acc')||'').slice(0,64);project.source=params.get('pdb')?'pdb':params.get('source')||'';
   project.report=params.get('report')||'';project.question=reports.find(r=>r.id===project.report)?.question||'';
   project.title=(project.protein||project.question).slice(0,160);
 }
 choices(list);await show();
 if(requestedRun.runId&&id&&!project.revision)warn('Project unavailable. Showing the public structure separately.');
}
init().catch(e=>warn(e.message));
})();
