const app=document.getElementById('agentApp');
const FEATURE=app.dataset.feature||'research';
const PAGE=location.pathname;
const labParams=new URLSearchParams(location.search);
const labTarget=labParams.get('project')&&/^[0-4]$/.test(labParams.get('stage'))?new URLSearchParams({project:labParams.get('project'),stage:labParams.get('stage')}):null;
const labStages=['Cell lysis & extraction','Protein purification','Antibodies','Enzymes & reagents','Protein labels & detection'];
function showLabContext(session){
 const host=$('labContext');host.replaceChildren();
 const links=session?[...(session.labLinks||[])]:labTarget&&new URLSearchParams(location.search).has("project")?[labTarget.get('project')+'/'+labTarget.get('stage')]:[];
 host.hidden=!links.length;
 const archive=RunReview.context(new URLSearchParams(location.search));
 if(!session&&archive.runId&&archive.pdb){
   const back=make('a',null,'Back to saved benchmark');
   back.href=RunReview.url('benchmarks',archive);host.append(back);host.hidden=false;
   if(!links.length){
     const lab=make('a',null,'View in Protein Lab');
     lab.href=RunReview.url('protein-research',archive);host.append(lab);
   }
 }
 if(session&&phaseOf(session)==='complete'){
   const start=make('a','lab-start',links.length?'New lab project':'Start Protein Lab project');
   start.href='/app/protein-research?'+new URLSearchParams({report:session.id,stage:0});
   start.prepend(Shell.icon('protein'));host.append(start);host.hidden=false;
 }
 if(session?.notes){const notes=make(session.noteId?'a':'span','notes-attached','Notes attached');if(session.noteId)notes.href='/app/notes?note='+encodeURIComponent(session.noteId);notes.prepend(icon('attach'));host.prepend(notes);host.hidden=false}
 for(const key of links){
   const [project,stage]=key.split('/');
   const a=make('a',null,'Protein Lab · '+labStages[stage]+' ↗');
   a.href=!session&&archive.runId&&archive.pdb?RunReview.url('protein-research',archive):'/app/protein-research?'+new URLSearchParams({project,stage});host.append(a);
 }
}
const STRUCTURED=['review','pharma'];
const $=id=>document.getElementById(id);
const state={sessions:[],allSessions:[],session:null,artifacts:[],selectedArtifact:null,files:[],sort:'title',descending:false,filter:''};
const make=Shell.el;
const clean=value=>String(value??'').trim();
const icon=Shell.icon;
const ARTIFACT_ICON={report:'report',table:'table',chart:'chart',analysis:'chart',gaps:'search',gather:'search',screen:'review',extract:'table'};
const titleOf=session=>clean(session?.question).replace(/\s+/g,' ').slice(0,72)||'Research agent';
const isDone=session=>phaseOf(session)==='complete';
function phaseOf(session){if(!session)return 'queued';if(clean(session.response).startsWith('Research failed:'))return 'failed';if(session.phase==='queued'&&session.response&&!session.response.startsWith('Queued'))return 'complete';return session.phase||'queued'}
function sourceFor(doi){return state.session?.sources?.find(source=>keyOf(source).toLowerCase()===clean(doi).toLowerCase())}
function selectedId(){return new URLSearchParams(location.search).get('session')}
const requestJson=Shell.request;
let indexVersion=0,sessionRequest;
async function refreshSessions(listOnly=false){
  const version=++indexVersion;
  try{
    const sessions=await requestJson('/api/agent/sessions');
    if(version!==indexVersion)return;
    state.allSessions=sessions;
  }catch(error){if(version!==indexVersion)return;Shell.recentsFailed();throw error}state.sessions=state.allSessions.filter(session=>(session.kind==='pharma'?'research':session.kind||'research')===FEATURE);renderSidebar();if(listOnly)return;let id=selectedId();if(id&&!state.sessions.some(session=>session.id===id)){history.replaceState({},'', PAGE);id=null}if(id)await loadSession(id);else{state.session=null;renderEmpty()}}
async function loadSession(id,poll=false){
  if(id!==selectedId()||(poll&&sessionRequest))return;
  sessionRequest?.abort();
  const controller=sessionRequest=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  let session;
  try{
    session=await requestJson('/api/agent/sessions/'+encodeURIComponent(id),{signal:controller.signal});
  }catch(error){
    if(sessionRequest!==controller||id!==selectedId())return;
    throw error;
  }finally{
    clearTimeout(timer);
    if(sessionRequest===controller)sessionRequest=null;
  }
  if(id!==selectedId()||controller.signal.aborted)return;
  const oldId=state.session?.id;const oldResponse=state.session?.response;const oldPhase=state.session?.phase;const oldGap=state.session?.gapStatus;const oldSteps=stepsKey(state.session);state.session=session;if(oldId!==id||oldResponse!==session.response||oldPhase!==session.phase||oldGap!==session.gapStatus||oldSteps!==stepsKey(session)){showLabContext(session);state.artifacts=buildArtifacts(session);if(oldId!==id||(oldPhase!==session.phase&&session.phase==='complete'))state.selectedArtifact=null;renderThread(oldId===id&&!['complete','failed'].includes(phaseOf(session)));renderArtifactPicker();if(!state.selectedArtifact||!state.artifacts.some(a=>a.id===state.selectedArtifact)){state.selectedArtifact=(session.steps?.length?state.artifacts.find(a=>a.id==='report'):state.artifacts.find(a=>a.id==='chart-forest'))?.id||state.artifacts[0]?.id||null}renderCanvas();renderSidebar()}}
function selectSession(id){
  sessionRequest?.abort();sessionRequest=null;
  history.pushState({},'',id?PAGE+'?session='+encodeURIComponent(id):PAGE);state.session=null;state.selectedArtifact=null;if(id){
    $('threadContent').replaceChildren(make('p','prompt-time','Opening saved research…'));
    $('canvasBody').replaceChildren();$('artifactCount').hidden=true;
    loadSession(id).catch(showThreadError);
  }else{renderSidebar();renderEmpty()}}
function renderSidebar(){const mine=session=>(session.kind==='pharma'?'research':session.kind||'research')===FEATURE;Shell.recents(state.allSessions,{activeId:state.session?.id,
  open:session=>{if(!mine(session))return false;selectSession(session.id);return true},
  onRemove:session=>{state.allSessions=state.allSessions.filter(item=>item.id!==session.id);state.sessions=state.sessions.filter(item=>item.id!==session.id);if(state.session?.id===session.id)selectSession(null)}})}
function renderEmpty(){showLabContext(null);state.artifacts=[];$('sessionTitle').textContent=app.dataset.title;$('artifactCount').hidden=true;$('jumpLatest').hidden=true;app.classList.remove('report-mode');$('questionInput').placeholder=app.dataset.placeholder;$('threadContent').replaceChildren();const blank=$('emptyState').content.cloneNode(true);for(const example of blank.querySelectorAll('.example'))example.addEventListener('click',()=>{$('questionInput').value=example.textContent;$('questionInput').focus()});const sample=make('button','example','Open example library');sample.type='button';sample.onclick=window.openSampleLibrary;blank.querySelector('.empty-thread').append(sample);$('threadContent').append(blank);$('canvasTitle').textContent='Artifacts';$('canvasBody').replaceChildren();const canvas=make('div','canvas-empty');const inner=make('div');inner.append(icon('report'),make('h2',null,'Your work appears here'),make('p',null,'Select a saved session or start a new research question.'));canvas.append(inner);$('canvasBody').append(canvas);$('canvasFootnote').textContent='No artifact selected';$('composerNotice').hidden=true;$('questionInput').disabled=false;$('agentForm').classList.remove('view-only');app.classList.toggle('canvas-closed',window.innerWidth<760)}
function renderThread(scrollToLatest=false){const session=state.session;if(!session)return renderEmpty();$('sessionTitle').textContent=titleOf(session);const root=$('threadContent');root.replaceChildren();const railed=!!session.steps?.length;app.classList.toggle('report-mode',railed);if(railed){app.classList.remove('canvas-closed');return renderRail(root,session)}root.append(make('div','prompt-bubble',session.question));const date=new Date(session.created);root.append(make('div','prompt-time',Number.isNaN(date.getTime())?'':date.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})));
  const timeline=make('div','timeline');const phase=phaseOf(session);const count=session.sources?.length||0;const candidates=session.candidatesRetrieved||0;const screened=session.sourcesScreened||0;const searchLabel=phase==='queued'?'Planning the research strategy':phase==='searching'?'Searching semantic and text indexes':`Ranked ${candidates} candidate${candidates===1?'':'s'}; selected ${count} source${count===1?'':'s'}`;timeline.append(step('search',searchLabel,phase==='queued'||phase==='searching'));
  const readLabel=phase==='queued'||phase==='searching'?`Preparing to screen up to 1,000 search candidates`:`Screened ${screened} candidates; ${count} passed to the report`;timeline.append(step('review',readLabel,phase==='queued'||phase==='searching'));
  const draft=make('div','timeline-step'+(phase==='drafting'?'':' '+(phase==='queued'||phase==='searching'||phase==='reading'?'pending':'')));draft.append(timelineIcon('report'));const details=make('details');if(phase==='drafting')details.open=true;const summary=make('summary');summary.append(make('strong',null,phase==='complete'?(session.mode==='fast'?'Assembled the evidence brief':'Drafted the source-linked research brief'):phase==='failed'?'The research run needs attention':phase==='drafting'?'Drafting the report':'Preparing the report'));details.append(summary);const info=make('div','timeline-detail');info.textContent=phase==='failed'?clean(session.response):`${session.mode==='fast'?'Fast evidence excerpts':'AI research'} · ${count} selected sources · ${clean(session.retrievalSummary)||'Searching scholarly sources'} · DOI citations and source cards retained`;details.append(info);draft.append(details);timeline.append(draft);root.append(timeline);
  if(phase==='failed'){root.append(make('div','run-error',session.response))}else if(isDone(session)){for(const artifact of state.artifacts){const card=make('button','artifact-card');card.type='button';const thumb=make('span','artifact-thumb '+artifact.type,artifact.type==='report'?titleOf(session)+'\n'+clean(session.response).slice(0,90):'');if(artifact.type!=='report')thumb.append(icon(ARTIFACT_ICON[artifact.type]||'report'));const details=make('span');details.append(make('b',null,artifact.title),make('small',null,artifact.label));card.append(thumb,details);card.addEventListener('click',()=>selectArtifact(artifact.id));root.append(card)}root.append(make('p','delivery-note',`${count} source${count===1?'':'s'} linked to this run. Open an artifact to inspect its evidence and download it.`));root.append(gapControl(session))}else{root.append(make('p','delivery-note','This run is in progress. The timeline and artifacts update as results arrive.'))}
  if(session.viewOnly){$('composerNotice').hidden=false;$('composerNotice').replaceChildren(document.createTextNode('This session is view only.'));const clone=make('button',null,'Clone & continue');clone.type='button';clone.addEventListener('click',()=>{$('questionInput').disabled=false;$('questionInput').value=session.question;selectSession(null);$('questionInput').focus()});$('composerNotice').append(clone);$('questionInput').disabled=true}else{$('composerNotice').hidden=true;$('questionInput').disabled=false}
  setTimeout(()=>{$('threadScroll').scrollTop=scrollToLatest?$('threadScroll').scrollHeight:0;updateJump()},40)}
function timelineIcon(name){const box=make('span','timeline-icon');box.append(icon(name));return box}
function step(name,label,pending){const row=make('div','timeline-step'+(pending?' pending':''));row.append(timelineIcon(name),make('strong',null,label));return row}
function buildArtifacts(session){const stages=stageArtifacts(session);if(!isDone(session)||clean(session.response).startsWith('Research failed:'))return stages;const items=[{id:'report',type:'report',label:'Report',title:titleOf(session)+(session.mode==='fast'?' · Evidence brief':' · Research brief')}];if(session.sources?.length){items.push({id:'table',type:'table',label:'Table',title:'Source comparison and extracted evidence'});items.push(...chartArtifacts(session))}if(session.grid)items.push({id:'grid',type:'chart',label:'Grid chart',title:session.grid.title||'Findings by kind and effect direction'});if(session.analysis)items.push({id:'analysis',type:'analysis',label:'Analysis',title:'Analysis across sources'});if(session.gaps?.length)items.push({id:'gaps',type:'gaps',label:'Gaps',title:'Research gaps and proposal drafts'});return items.concat(stages)}
function renderArtifactPicker(){const count=$('artifactCount'),menu=$('artifactMenu');count.hidden=!state.artifacts.length;$('artifactCountNumber').textContent=String(state.artifacts.length);menu.replaceChildren();for(const artifact of state.artifacts){const button=make('button',null,`${artifact.label} · ${artifact.title}`);button.type='button';button.addEventListener('click',()=>{selectArtifact(artifact.id);menu.hidden=true;count.setAttribute('aria-expanded','false')});menu.append(button)}}
function selectArtifact(id){state.selectedArtifact=id;app.classList.remove('canvas-closed');renderCanvas()}
function renderCanvas(){const artifact=state.artifacts.find(item=>item.id===state.selectedArtifact);const body=$('canvasBody');body.replaceChildren();if(!artifact){$('canvasTitle').textContent='Artifacts';$('canvasIcon').replaceChildren(icon('report'));$('canvasFootnote').textContent='Select an artifact from the thread';const blank=make('div','canvas-empty');const inner=make('div');inner.append(icon('report'),make('h2',null,'No artifact yet'),make('p',null,'Run a question to produce a cited report and source artifacts.'));blank.append(inner);body.append(blank);return}$('canvasTitle').textContent=artifact.title;$('canvasIcon').replaceChildren(icon(ARTIFACT_ICON[artifact.type]||'report'));$('canvasFootnote').textContent=artifact.type==='chart'?'Derived only from values present in retrieved source text':`${state.session.sources.length} source${state.session.sources.length===1?'':'s'} · citations open exact evidence`;
  if(artifact.type==='gather')renderGather(body);else if(artifact.type==='screen')renderScreen(body);else if(artifact.type==='extract')renderExtract(body);else if(artifact.type==='report')renderReport(body);else if(artifact.type==='table')renderTable(body);else if(artifact.type==='analysis')renderAnalysis(body);else if(artifact.type==='gaps')renderGaps(body);else renderChart(body,artifact);renderMoreMenu(artifact);studio.mount(body,state.session,artifact.type)}
function renderReport(body){const session=state.session;if(session.report)return renderWritten(body,session);const view=make('article','report-view');view.append(make('div','report-kicker','Syntheos · Research agent'),make('h1',null,titleOf(session)),make('div','report-source-count',`${session.sources.length} source${session.sources.length===1?'':'s'} · ${session.mode||'balanced'} mode · Review all AI interpretations against the sources`));let list=null;for(const rawLine of clean(session.response).split(/\r?\n/)){const line=rawLine.trim();if(!line){list=null;continue}const heading=line.match(/^(#{1,3})\s+(.+)/),bullet=line.match(/^[-•]\s+(.+)/);let node;if(heading){list=null;node=make('h'+Math.min(heading[1].length+1,3));appendCited(node,heading[2]);view.append(node)}else if(bullet){if(!list){list=make('ul');view.append(list)}node=make('li');appendCited(node,bullet[1]);list.append(node)}else{list=null;node=make('p');appendCited(node,line);view.append(node)}}if(session.verdict)view.append(verdictNode(session.verdict));body.append(view)}
const stepsKey=session=>(session?.steps||[]).map(s=>s.status+s.detail).join('|');
const openPdf=()=>window.open('/app/agent/'+encodeURIComponent(state.session.id)+'/report?print=1','_blank','noopener');
function stageArtifacts(session){const done=key=>session.steps?.some(s=>s.key===key&&s.status==='done');const items=[];if(done('gather'))items.push({id:'gather',type:'gather',label:'Sources',title:'Gathered sources'});if(done('screen')&&session.decisions?.length)items.push({id:'screen',type:'screen',label:'Screening',title:'Screening decisions'});if(done('extract')&&session.columns?.length)items.push({id:'extract',type:'extract',label:'Data',title:'Extracted data'});return items}
function renderRail(root,session){$('sessionTitle').textContent='Report';const list=make('ol','status-list');for(const item of session.steps){const row=make('li','status-step '+item.status);const text=make('div');text.append(make('b',null,item.label),make('small',null,item.detail));row.append(make('span','status-dot',item.status==='done'?'✓':item.status==='failed'?'!':''),text);if(item.status==='done'){if(item.key==='report'&&session.report){const save=make('button','save-pdf','Save PDF');save.type='button';save.addEventListener('click',openPdf);row.append(save)}else{const target=item.key;if(target==='verdict'&&session.verdict&&state.artifacts.some(a=>a.id==='report')){const open=make('button','details-button',session.verdict.label);open.type='button';open.title='Go to the verdict';open.addEventListener('click',()=>{selectArtifact('report');$('verdict')?.scrollIntoView()});row.append(open)}else if(state.artifacts.some(a=>a.id===target)){const open=make('button','details-button','Details ↗');open.type='button';open.addEventListener('click',()=>selectArtifact(target));row.append(open)}}}list.append(row)}root.append(make('div','status-label','Status'),list);
  if(phaseOf(session)==='failed')root.append(make('div','run-error',session.response));
  if(isDone(session)){const links=make('div','rail-links');for(const artifact of state.artifacts.filter(a=>!['gather','screen','extract'].includes(a.id))){const button=make('button',null,artifact.label+' · '+artifact.title);button.type='button';button.addEventListener('click',()=>selectArtifact(artifact.id));links.append(button)}root.append(links,gapControl(session))}
  $('composerNotice').hidden=!session.viewOnly;$('composerNotice').textContent=session.viewOnly?'Chat is unavailable while this session is paused':'';$('questionInput').disabled=!!session.viewOnly;$('questionInput').placeholder='Ask a follow-up (starts a new research run)'}
function renderGather(body){const session=state.session;const view=make('article','report-view');view.append(make('h1',null,session.question));if(!isDone(session))view.append(make('p',null,'Syntheos is gathering and checking the research. Your report appears here once every step is complete.'));view.append(make('div','report-source-count',`Relevant sources identified: ${session.candidates.length} (from ${session.candidatesRetrieved} search results)`));for(const paper of session.candidates){const card=make('section','source-card');card.append(make('b',null,paper.title),make('small',null,paper.authors),make('small',null,[paper.venue,paper.year,paper.citedBy?paper.citedBy+' citations':''].filter(Boolean).join(' · ')),make('p',null,paper.abstractText||'No abstract available.'));if(paper.doi){const link=make('a',null,'https://doi.org/'+paper.doi);link.href='https://doi.org/'+encodeURI(paper.doi);link.target='_blank';link.rel='noopener noreferrer';card.append(link)}view.append(card)}body.append(view)}
function dataTable(headings){const scroll=make('div','table-scroll');const table=make('table','evidence-table');const tr=make('tr');for(const heading of headings)tr.append(make('th',null,heading));const head=make('thead');head.append(tr);const tbody=make('tbody');table.append(head,tbody);scroll.append(table);return {scroll,tbody}}
function renderScreen(body){const session=state.session;const view=make('div');const list=make('ul','criteria-list');for(const criterion of session.criteria){const li=make('li');li.append(make('b',null,criterion.name+': '),document.createTextNode(criterion.question));list.append(li)}const {scroll,tbody}=dataTable(['Paper','Decision',...session.criteria.map(c=>c.name)]);for(const decision of session.decisions){const tr=make('tr');tr.append(make('td',null,decision.title),make('td',null,decision.excludedBy?'Excluded: '+decision.excludedBy:decision.missed?'Included (missed: '+decision.missed+')':'Included'),...decision.verdicts.map(v=>make('td','verdict-'+v,v)));tbody.append(tr)}view.append(list,scroll);body.append(view)}
function renderExtract(body){const session=state.session;const {scroll,tbody}=dataTable(['Paper',...session.columns.map(c=>c.name)]);for(const paper of session.sources){const tr=make('tr');tr.append(make('td',null,paper.title));for(const column of session.columns){const insight=(paper.insights||[]).find(i=>i.field===column.name);const td=make('td');if(insight?.evidence){const button=make('button','evidence-cell',insight.value);button.type='button';button.addEventListener('click',()=>inspect(paper,insight.evidence,column.name));td.append(button)}else td.append(make('span','empty-value',insight?.value||'Not reported'));tr.append(td)}tbody.append(tr)}body.append(make('p','table-caption',`${session.dataPoints} data points · click a cell for its quote`),scroll)}
function renderGrid(body,artifact){const grid=state.session.grid;const left=190,col=200,line=23,width=left+grid.columns.length*col;const classes=['risk','protect','unclear'];const used=[0,1,2].filter(r=>grid.items.some(i=>i.row===r));const heights=used.map(r=>Math.max(...grid.columns.map((_,c)=>grid.items.filter(i=>i.row===r&&i.column===c).length))*line+28);const height=70+heights.reduce((a,b)=>a+b,0)+50;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('class','chart-svg');svg.setAttribute('role','img');svg.setAttribute('aria-label',artifact.title);const add=(tag,attrs,text)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));if(text!==undefined)node.textContent=text;svg.append(node);return node};const clip=(text,max)=>text.length>max?text.slice(0,max-1)+'…':text;
  add('text',{x:0,y:16,'font-weight':'bold'},`${grid.items.length} items, grouped by kind × effect direction`);grid.columns.forEach((name,c)=>add('text',{x:left+c*col+14,y:46,'font-weight':'bold'},clip(name,30)));let top=62;
  used.forEach((r,index)=>{add('text',{x:left-24,y:top+heights[index]/2,'text-anchor':'end'},clip(grid.rows[r],30));grid.columns.forEach((_,c)=>grid.items.filter(i=>i.row===r&&i.column===c).forEach((item,n)=>{const x=left+c*col+20,y=top+22+n*line;const dot=add('circle',{cx:x,cy:y-4,r:6,class:classes[r]+' data-point',tabindex:0});const label=add('text',{x:x+14,y,class:'data-point'},clip(item.name,26));const open=()=>inspect(sourceFor(item.doi),item.quote,item.name);dot.addEventListener('click',open);label.addEventListener('click',open);dot.addEventListener('keydown',event=>{if(event.key==='Enter')open()})}));top+=heights[index];if(index<used.length-1)add('line',{x1:0,x2:width,y1:top,y2:top,class:'grid'})});
  let x=0;used.forEach(r=>{add('circle',{cx:x+6,cy:top+30,r:5,class:classes[r]});add('text',{x:x+16,y:top+34},clip(grid.rows[r],30));x+=40+clip(grid.rows[r],30).length*7});
  const wrap=make('div','chart-wrap');wrap.append(svg);body.append(wrap,make('p','chart-note','AI grouping of items found in the sources. Click an item to read the quote and check its direction.'))}
function appendMarks(parent,cites){for(const number of cites){const reference=state.session.report.references.find(r=>r.number===number);const button=make('button','citation-pill',String(number));button.type='button';button.title=reference?.title||'';button.addEventListener('click',()=>inspect(sourceFor(reference?.doi),'','Source '+number));parent.append(button)}}
function renderWritten(body,session){const report=session.report;const view=make('article','report-view');const paragraph=block=>{const p=make('p',null,block.text+' ');appendMarks(p,block.cites);return p};view.append(make('div','report-kicker','Syntheos · Research report'),make('h1',null,session.question),make('div','gap-notice','AI draft. Check every claim against the cited sources before use.'),paragraph(report.headline),make('h2',null,'Abstract'),...report.abstractBlocks.map(paragraph));if(STRUCTURED.includes(session.kind))view.append(...methodNodes(session));for(const section of report.sections){view.append(make('h2',null,section.heading));for(const block of section.blocks){if(!block.columns.length){view.append(paragraph(block));continue}if(block.text)view.append(make('h3',null,block.text));const {scroll,tbody}=dataTable([...block.columns,'Source']);for(const row of block.rows){const tr=make('tr');tr.append(...row.cells.map(cell=>make('td',null,cell)));const td=make('td');appendMarks(td,row.cites);tr.append(td);tbody.append(tr)}view.append(scroll)}}view.append(make('h2',null,'References'));const list=make('ol');for(const r of report.references){const li=make('li',null,`${r.authors} (${r.year}). ${r.title}. ${r.venue} `);const local=r.doi.startsWith('lib:')&&!r.url;const safe=Shell.webLink(r.url);const plain=local||(r.url&&!safe);const link=make(plain?'span':'a',null,local?'(from your library)':r.url||'https://doi.org/'+r.doi);if(!plain){link.href=safe||'https://doi.org/'+encodeURI(r.doi);link.target='_blank';link.rel='noopener noreferrer'}li.append(link);list.append(li)}view.append(list);if(session.verdict)view.append(verdictNode(session.verdict));body.append(view);window.StructurePane?.attach(view)}
/** The verdict on the hypothesis, last in the report. Only runs with notes have one. */
function verdictNode(verdict){
  const box=make('section','verdict '+verdict.result),papers=verdict.papers||[],of=stance=>papers.filter(paper=>paper.stance===stance);
  box.id='verdict';box.setAttribute('aria-label','Verdict on the hypothesis');
  const head=make('div','verdict-head'),title=make('h3','verdict-title',verdict.label);// not h2: studio.js finds the report's sections by counting its h2s
  title.prepend(icon({supported:'check',contradicted:'close',mixed:'sort'}[verdict.result]||'info'));
  head.append(make('span','report-kicker','Verdict on the hypothesis'),make('span','evidence-badge','For researcher review'));
  box.append(head,title,make('p','verdict-claim',verdict.hypothesis),make('p',null,verdict.reason));
  const counts=make('ul','verdict-counts');
  for(const [n,label] of [[verdict.supports,'support'],[verdict.contradicts,'contradict'],[verdict.silent,'do not address it'],[verdict.unverified,'not counted, quote not found'],[of('unread').length,'could not be judged']])
    if(n||label==='support'||label==='contradict'){const li=make('li');li.append(make('b',null,String(n)),' '+label);counts.append(li)}
  if(papers.length)box.append(counts);
  const cite=paper=>{const line=make('span','verdict-paper'),href=Shell.webLink(paper.url)||(/^10\./.test(paper.doi||'')?'https://doi.org/'+encodeURI(paper.doi):''),name=make(href?'a':'span',null,paper.title);if(href){name.href=href;name.target='_blank';name.rel='noopener noreferrer'}line.append(name,[paper.study&&' · '+paper.study,paper.reference&&` [${paper.reference}]`].filter(Boolean).join(''));return line};
  for(const [stance,label] of [['supports','Supports it'],['contradicts','Contradicts it']]){
    if(!of(stance).length)continue;
    box.append(make('h4',null,label));
    for(const paper of of(stance)){const quote=make('blockquote',null,`“${paper.quote}”`);quote.append(cite(paper));box.append(quote)}
  }
  for(const [stance,label] of [['silent','Does not address it'],['unverified','Not counted, because the quote was not found word for word in the paper'],['unread','Could not be judged']]){
    if(!of(stance).length)continue;
    const list=make('ul','verdict-rest');list.append(...of(stance).map(paper=>{const li=make('li');li.append(cite(paper));return li}));
    box.append(make('h4',null,label),list);
  }
  box.append(make('p','chart-note',(verdict.judgedBy?'Each paper was judged by '+verdict.judgedBy+'; fixed rules then picked the verdict. ':'')+'It judges the papers found, not whether the hypothesis is true.'));
  return box}
function methodNodes(session){
  const list=items=>{const ul=make('ul');for(const [name,text] of items){const li=make('li');li.append(make('b',null,name+': '),document.createTextNode(text));ul.append(li)}return ul};
  const nodes=[make('h2',null,'Paper search'),make('p',null,session.useLibrary?`We screened the ${session.sourcesScreened} papers in your library.`:`We searched with these queries: ${session.queries.join(' | ')}. ${session.candidatesRetrieved} records were found, ${session.sourcesScreened} were screened and ${session.sourcesSelected} included.`),make('p','table-caption','Source status: '+session.retrievalSummary)];
  if(session.criteria?.length)nodes.push(make('h2',null,'Screening'),make('p',null,'The screening table records each assessment and any researcher changes.'),list(session.criteria.map(c=>[c.name,c.question])));
  nodes.push(make('h2',null,'Data extraction'),make('p',null,'A language model extracted each column below. A value is kept only when its supporting quote was found in the source.'),list(session.columns.map(c=>[c.name,c.instruction])));
  return nodes}
function appendCited(parent,text){const pattern=/\*\*([^*]+)\*\*|(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+|nct:NCT\d{8}|pmid:\d+|lib:[0-9a-f]{8})/g;let last=0,match;while((match=pattern.exec(text))){parent.append(document.createTextNode(text.slice(last,match.index)));if(match[1])parent.append(make('strong',null,match[1]));else{const doi=match[2].replace(/[.,;:)]+$/,'');const source=sourceFor(doi);if(source){const button=make('button','citation-pill',doi);button.type='button';button.title='Inspect source and quoted passage';button.addEventListener('click',()=>{const sourceText=clean(source.abstractText)+' '+clean(source.conclusionText)+' '+(source.insights||[]).map(item=>clean(item.evidence)).join(' ');const quoted=[...text.matchAll(/[“"]([^”"]{25,})[”"]/g)].map(m=>m[1]).find(quote=>sourceText.includes(quote));inspect(source,quoted||'',quoted?'Quoted passage':'Source record')});parent.append(button)}else parent.append(document.createTextNode(match[0]))}last=pattern.lastIndex}parent.append(document.createTextNode(text.slice(last)))}
const gapsPending=session=>['queued','running'].includes(session?.gapStatus);
function gapControl(session){const box=make('div','gap-control');if(session.mode==='fast'){box.append(make('p',null,'Gap finding needs a Balanced or Deep run, because Fast mode makes no model calls.'));return box}
  if(gapsPending(session)){box.append(make('p','gap-progress','Finding research gaps and drafting proposals…'));return box}
  if(session.gapStatus==='done'){const open=make('button','gap-button','Open research gaps');open.type='button';open.addEventListener('click',()=>selectArtifact('gaps'));box.append(open,make('p',null,clean(session.gapNote)));return box}
  if(session.gapStatus==='failed')box.append(make('p','gap-error',clean(session.gapNote)||'Gap finding failed.'));
  const button=make('button','gap-button',session.gapStatus==='failed'?'Try finding gaps again':'Find research gaps');button.type='button';
  button.addEventListener('click',async()=>{button.disabled=true;try{await requestJson('/api/agent/sessions/'+encodeURIComponent(session.id)+'/gaps',{method:'POST'});await loadSession(session.id)}catch(error){button.disabled=false;box.append(make('p','gap-error',error.message))}});
  box.append(button,make('p',null,'Looks across the sources for open questions and drafts a mini research proposal and paper outline for each. Uses one model request.'));return box}
function renderAnalysis(body){const a=state.session.analysis;const view=make('article','report-view');view.append(make('div','report-kicker','Syntheos · Analysis'),make('h1',null,titleOf(state.session)),make('div','report-source-count',`${clean(a.note)} · ${a.papersAnalysed||0} paper${a.papersAnalysed===1?'':'s'} newly analysed in this run`));
  for(const [key,label] of [['abstractFocus','Abstract focus'],['conclusion','Conclusion'],['contributions','Key contributions'],['gaps','Gaps'],['futureWork','Future work']]){view.append(make('h2',null,label));const points=a[key]||[];if(!points.length){view.append(make('p','empty-value','Nothing the sources support was found for this part.'));continue}const list=make('ul');for(const point of points){const li=make('li');appendCited(li,clean(point.text)+' '+(point.dois||[]).join(' '));list.append(li)}view.append(list)}body.append(view)}
function renderGaps(body){const session=state.session;const view=make('article','report-view gaps-view');view.append(make('div','report-kicker','Syntheos · Research gaps'),make('h1',null,titleOf(session)),make('div','gap-notice','Draft for human research. Check every claim against the cited sources before use.'),make('div','report-source-count',clean(session.gapNote)));
  const field=(parent,label,text)=>{if(!clean(text))return;parent.append(make('h4',null,label));const p=make('p');appendCited(p,clean(text));parent.append(p)};
  (session.gaps||[]).forEach((gap,index)=>{const card=make('section','gap-card');card.append(make('div','gap-origin',gap.origin),make('h2',null,`${index+1}. ${clean(gap.title)}`),make('p',null,clean(gap.statement)));field(card,'Why it matters',gap.whyItMatters);
    card.append(make('h4',null,'Evidence'));for(const item of gap.evidence||[]){const button=make('button','evidence-cell gap-quote',`“${item.quote}”`);button.type='button';button.title='Inspect the source passage';button.addEventListener('click',()=>inspect(sourceFor(item.doi),item.quote,'Gap evidence'));const row=make('div','gap-evidence');row.append(button);appendCited(row,' '+item.doi);card.append(row)}
    const proposal=make('details','gap-section');proposal.open=true;proposal.append(make('summary',null,'Mini research proposal'));const p=gap.proposal||{};for(const [k,l] of [['researchQuestion','Research question'],['hypothesis','Hypothesis'],['method','Method'],['dataNeeded','Data needed'],['expectedContribution','Expected contribution'],['risks','Risks']])field(proposal,l,p[k]);card.append(proposal);
    const outline=make('details','gap-section');outline.append(make('summary',null,'Paper outline'));const o=gap.outline||{};for(const [k,l] of [['workingTitle','Working title'],['abstractText','Abstract'],['introduction','1. Introduction'],['relatedWork','2. Related work'],['method','3. Method'],['evaluation','4. Evaluation'],['expectedResults','5. Expected results'],['limitations','6. Limitations']])field(outline,l,o[k]);card.append(outline);view.append(card)});body.append(view)}
function inspect(source,quote,section){if(!source)return;const body=$('evidenceBody');body.replaceChildren();$('evidenceTitle').textContent=section||'Supporting passage';const badge=make('span','evidence-badge',!source.doi?'Registry or database record':source.metadataVerified?'Verified DOI metadata':'DOI not verified');body.append(make('div','evidence-meta',`${source.title} · ${source.authors} · ${source.year}`),badge);const passage=clean(quote)||clean(source.insights?.find(item=>item.evidence)?.evidence)||clean(source.abstractText).slice(0,850)||clean(source.conclusionText).slice(0,850);body.append(make('blockquote',null,passage||'No exact passage is stored for this source.'));if(!source.doi&&source.sourceUrl){const href=Shell.webLink(source.sourceUrl);const link=make(href?'a':'span',null,source.sourceUrl);if(href){link.href=href;link.target='_blank';link.rel='noopener noreferrer'}body.append(link)}if(source.doi){const link=make('a',null,'https://doi.org/'+source.doi);link.href='https://doi.org/'+encodeURI(source.doi);link.target='_blank';link.rel='noopener noreferrer';body.append(link)}$('evidenceBackdrop').hidden=false}
function renderMoreMenu(artifact){const menu=$('moreMenu');menu.replaceChildren();const items=[['Download report (.md)',()=>download('/api/agent/sessions/'+state.session.id+'/report.md')],['Download source table (.csv)',()=>download(tableCsvUrl())],['Download citations (.bib)',()=>download('/api/agent/sessions/'+state.session.id+'/references.bib')],['Print / save as PDF',()=>state.session.report?openPdf():window.print()]];if(state.session.gaps?.length)items.splice(1,0,['Download research gaps (.md)',()=>download('/api/agent/sessions/'+state.session.id+'/gaps.md')]);if(artifact.type==='chart')items.unshift(['Download chart (.png)',downloadChart]);for(const [label,action] of items){const item=make('button',null,label);item.type='button';item.addEventListener('click',()=>{menu.hidden=true;action()});menu.append(item)}}
function download(path){const link=make('a');link.href=path;link.download='';document.body.append(link);link.click();link.remove()}
function downloadChart(){if(chartView){chartView.toImageURL('png',2).then(url=>{const a=document.createElement('a');a.href=url;a.download='evidence-chart.png';a.click()});return}const svg=$('canvasBody').querySelector('svg.chart-svg');if(!svg)return;const clone=svg.cloneNode(true);clone.setAttribute('xmlns','http://www.w3.org/2000/svg');const style=document.createElementNS('http://www.w3.org/2000/svg','style');style.textContent='.axis{stroke:#aab6c4}.grid{stroke:#d6dfe4;stroke-dasharray:4 5}.risk{stroke:#b4533c;fill:#b4533c}.protect{stroke:#3b8a90;fill:#3b8a90}.unclear{stroke:#a3adb8;fill:#a3adb8}text{font-family:Arial,sans-serif;fill:#5a6879;font-size:11px}';clone.insertBefore(style,clone.firstChild);const image=new Image();const blob=new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml'});const url=URL.createObjectURL(blob);image.onload=()=>{const canvas=document.createElement('canvas');canvas.width=1560;canvas.height=Math.ceil(1560*(svg.viewBox.baseVal.height/svg.viewBox.baseVal.width));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);canvas.toBlob(file=>{if(file){const link=make('a');link.href=URL.createObjectURL(file);link.download='research-chart.png';document.body.append(link);link.click();setTimeout(()=>{URL.revokeObjectURL(link.href);link.remove()},1000)}URL.revokeObjectURL(url)},'image/png')};image.onerror=()=>URL.revokeObjectURL(url);image.src=url}
function showThreadError(error){const root=$('threadContent');root.replaceChildren(make('div','run-error',error.message||String(error)))}
$('newSessionLink').addEventListener('click',event=>{event.preventDefault();selectSession(null);$('questionInput').focus()});
$('artifactCount').addEventListener('click',()=>{const menu=$('artifactMenu');menu.hidden=!menu.hidden;$('artifactCount').setAttribute('aria-expanded',String(!menu.hidden))});$('moreButton').addEventListener('click',()=>{$('moreMenu').hidden=!$('moreMenu').hidden});$('closeCanvas').addEventListener('click',()=>app.classList.add('canvas-closed'));$('expandCanvas').addEventListener('click',()=>{$('canvasPane').classList.toggle('canvas-expanded');$('expandCanvas').title=$('expandCanvas').ariaLabel=$('canvasPane').classList.contains('canvas-expanded')?'Collapse canvas':'Expand canvas'});$('downloadArtifact').addEventListener('click',()=>{if(!state.session)return;const a=state.artifacts.find(item=>item.id===state.selectedArtifact);if(a?.type==='chart')downloadChart();else download('/api/agent/sessions/'+state.session.id+'/'+(a?.type==='table'?'table.csv':a?.type==='gaps'?'gaps.md':'report.md'))});$('closeEvidence').addEventListener('click',()=>{$('evidenceBackdrop').hidden=true});$('evidenceBackdrop').addEventListener('click',event=>{if(event.target===$('evidenceBackdrop'))$('evidenceBackdrop').hidden=true});document.addEventListener('keydown',event=>{if(event.key==='Escape'){$('evidenceBackdrop').hidden=true;$('artifactMenu').hidden=true;$('moreMenu').hidden=true}});
$('attachButton').addEventListener('click',()=>$('fileInput').click());$('fileInput').addEventListener('change',()=>{const picked=Array.from($('fileInput').files),notes=picked.filter(file=>/\.md$/i.test(file.name));state.files=picked.filter(file=>!notes.slice(1).includes(file));if(notes.length>1){$('composerNotice').hidden=false;$('composerNotice').textContent='Only one notes file (.md) can go with a question, so only '+notes[0].name+' was attached.'}$('attachments').hidden=!state.files.length;$('attachments').replaceChildren(...state.files.map(file=>make('span','attachment-chip',file.name)))});
// Compare a known local fixture before starting another research run.
if(FEATURE==='research'&&$('agentCompareButton')){// this file is served live, so the page can come from an older build
  const button=$('agentCompareButton'), dialog=$('agentCompareDialog');
  let timer, check, comparison;
  const checksums=new WeakMap();
  function refreshComparison(){
    clearTimeout(timer);
    check?.abort();
    comparison=null;
    button.hidden=true;
    const question=clean($('questionInput').value), file=state.files[0];
    if(!question||state.files.length!==1||!/\.pdf$/i.test(file.name)||!crypto.subtle)return;
    const current=new AbortController();
    check=current;
    timer=setTimeout(async()=>{
      try{
        if(!checksums.has(file)){
          checksums.set(file,file.arrayBuffer().then(bytes=>crypto.subtle.digest('SHA-256',bytes))
            .then(bytes=>Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')));
        }
        const sha256=await checksums.get(file);
        if(current.signal.aborted)return;
        const response=await fetch('/api/agent/local-comparison',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({question,sha256}),signal:current.signal
        });
        if(!response.ok)return;
        const result=await response.json();
        if(current.signal.aborted)return;
        comparison=result;
        button.hidden=false;
      }catch(error){
        if(error.name!=='AbortError')checksums.delete(file);
      }
    },300);
  }
  $('questionInput').addEventListener('input',refreshComparison);
  $('fileInput').addEventListener('change',refreshComparison);
  button.addEventListener('click',()=>{
    if(!comparison)return;
    $('agentCompareResearch').textContent=comparison.research;
    $('agentCompareClaude').textContent=comparison.claude;
    $('agentCompareChatGPT').textContent=comparison.chatgpt;
    dialog.showModal();
  });
}

const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(SpeechRecognition){$('micButton').addEventListener('click',()=>{const recognition=new SpeechRecognition();recognition.lang=navigator.language||'en-US';recognition.onresult=event=>{$('questionInput').value+=($('questionInput').value?' ':'')+event.results[0][0].transcript};recognition.start()})}else{$('micButton').disabled=true;$('micButton').title='Dictation is unavailable in this browser'}
let asking=false;
$('agentForm').addEventListener('submit',async event=>{event.preventDefault();const question=clean($('questionInput').value);if(!question||asking)return;asking=true;// a second submit while the first is in flight started a second run
const data=new FormData();data.append('question',question);data.append('mode',$('modeSelect').value);data.append('kind',FEATURE);if($('useLibrary'))data.append('useLibrary',$('useLibrary').checked);if($('userCriteria'))data.append('criteria',$('userCriteria').value);if($('userColumns'))data.append('columns',$('userColumns').value);for(const file of state.files)data.append('files',file);const button=$('agentForm').querySelector('.submit-button');button.disabled=true;try{const result=await requestJson('/api/agent/ask',{method:'POST',body:data});
let connectionError=false;
if(labTarget&&!selectedId()&&new URLSearchParams(location.search).has("project")){
 try{await requestJson('/api/agent/sessions/'+result.id+'/lab?'+labTarget,{method:'POST'})}
 catch{connectionError=true}
}
$('questionInput').value='';$('fileInput').value='';state.files=[];$('questionInput').dispatchEvent(new Event('input'));$('attachments').hidden=true;$('attachments').replaceChildren();selectSession(result.id);refreshSessions(true).catch(()=>{});
if(connectionError){$('composerNotice').hidden=false;$('composerNotice').textContent='Run saved. Use Protein Lab to reconnect it.'}
}catch(error){$('composerNotice').hidden=false;$('composerNotice').textContent=error.message}finally{asking=false;button.disabled=false}});
function updateJump(){const pane=$('threadScroll');$('jumpLatest').hidden=pane.scrollTop+pane.clientHeight>=pane.scrollHeight-140}
$('threadScroll').addEventListener('scroll',updateJump);$('jumpLatest').addEventListener('click',()=>{$('threadScroll').scrollTo({top:$('threadScroll').scrollHeight,behavior:'smooth'})});window.addEventListener('popstate',()=>refreshSessions().catch(showThreadError));
function pollProgress(){
  if(!document.hidden&&state.session&&(!['complete','failed'].includes(phaseOf(state.session))||gapsPending(state.session)))
    loadSession(state.session.id,true).catch(()=>{});
}
document.addEventListener('visibilitychange',pollProgress);
setInterval(pollProgress,2500);
refreshSessions().then(()=>{const suggested=new URLSearchParams(location.search).get('q');if(suggested&&!selectedId()){$('questionInput').value=suggested;$('questionInput').focus()}}).catch(showThreadError);

/* A question sent from the landing page arrives as ?question=…&mode=…: fill the composer, leave sending to the user */
{const p=new URLSearchParams(location.search),q=p.get('question'),m=p.get('mode');if(q&&!p.get('session')){$('questionInput').value=q;if(m&&[...$('modeSelect').options].some(o=>o.value===m))$('modeSelect').value=m;history.replaceState({},'',PAGE);$('questionInput').focus()}}
