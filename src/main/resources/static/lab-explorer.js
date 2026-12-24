/* Analysis of existing documentation only. Example rows never enter an editable project. */
window.LabExplorer=(()=>{
  'use strict';
  const $=id=>document.getElementById(id),key=s=>String(s??'').trim().toLowerCase();
  const names=['Sample lineage','Batch comparison','Antibody coverage','Lot timeline','Observation audit'];
  const questions=['Where did this sample go?','How do the recorded batches differ?','Which applications have supporting documents?','Which results reference a dated lot?','Can each result be traced back to its sources?'];
  const hints=['Select a sample to follow every recorded batch and observation.','Compare reported purity and source coverage side by side.','Select a cell to inspect the underlying references and linked observations.','Choose a reference date to inspect declarations and follow linked results.','Filter the evidence chain and compare records without combining unlike units.'];
  const aliases=[
    [['sample id','sample'],['parent specimen id','parent','specimen id'],['custody record id','custody','custody id']],
    [['batch id','batch'],['sample id','sample'],['purity','purity %','reported purity (%)']],
    [['antibody id','antibody','rrid','antibody id or rrid'],['application','application in the record'],['validation document id','reference','validation']],
    [['material name','material','reagent'],['lot','lot id','lot number'],['expiry','expiry date','expiration date']],
    [['observation id','observation','result id'],['batch id','batch'],['reported result with units','result','value']]
  ];
  const topics=[/\b(lys(?:is|ate)|extraction|specimens?|sample provenance|custody)\b/i,/\b(purification|purity|chromatography|batch(?:es)?)\b/i,/\b(antibod(?:y|ies)|immunoglobulin|specificity|cross-reactivity)\b/i,/\b(reagents?|enzymes?|lot numbers?|supplier|expiry)\b/i,/\b(detection|quantification|measurements?|assays?|readout)\b/i];
  function add(p,t,v='',cls=''){
    const n=document.createElement(t);n.textContent=v;n.className=cls;p.append(n);return n;
  }
  function btn(p,text,fn,cls='btn'){
    const b=add(p,'button',text,cls);b.type='button';b.onclick=fn;return b;
  }
  function link(p,text,url){
    const a=add(p,'a',text);a.href=url;a.target='_blank';a.rel='noopener';return a;
  }
  function controls(p){return add(p,'div','','lab-tools')}
  function pick(p,label,items,selected){
    const n=add(add(p,'label',label),'select');
    items.forEach(([value,text])=>n.add(new Option(text,String(value))));
    if(selected!=null)n.value=String(selected);return n;
  }
  function table(p,heads){
    const t=add(add(p,'div','','lab-table'),'table'),h=add(add(t,'thead'),'tr');
    heads.forEach(x=>add(h,'th',x));return add(t,'tbody');
  }
  function row(t,values){
    const tr=add(t,'tr');
    for(const v of values){
      const cell=add(tr,'td');
      if(typeof v==='function')v(cell);else cell.textContent=v==null||v===''?'—':String(v);
    }
  }
  function metrics(p,items){
    const m=add(p,'div','','lab-stats');
    for(const [n,label] of items){
      const x=add(m,'div');add(x,'b',n);add(x,'span',label);
    }
  }
  function dateISO(d=new Date()){
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  function classify(expiry,asOf){
    if(!expiry)return 'No date';
    const days=(Date.parse(expiry)-Date.parse(asOf))/86400000;
    return days<0?'Past date':days===0?'Due today':days<=30?'Within 30 days':'Later';
  }
  function exampleRows(){
    const when=n=>{const d=new Date();d.setDate(d.getDate()+n);return dateISO(d)};
    return [
      [0,'S-01','P-10','COC-01'],[0,'S-02','P-10','COC-02'],[0,'S-03','P-12',''],
      [1,'B-01','S-01','91.2'],[1,'B-02','S-01','92.5'],[1,'B-03','S-02',''],[1,'B-04','S-09','89'],
      [2,'AB-1','Study A','DOC-1'],[2,'AB-1','Study B',''],[2,'AB-2','Study A','DOC-2'],
      [3,'Material A','L-30',when(-7)],[3,'Material A','L-31',when(15)],[3,'Material B','L-48',when(89)],
      [4,'R-01','B-01','12 AU',[7,10]],[4,'R-02','B-02','17 AU',[8,11]],[4,'R-03','B-04','Reported only',[9]],[4,'R-04','B-11','',[10]]
    ].map(([stage,a,b,c,links=[]],i)=>({id:'demo-'+i,stage,fields:[a,b,c],links:links.map(j=>'demo-'+j),source:c?'Example file '+(i+1):''}));
  }
  function index(records){
    const lists=Array.from({length:5},()=>[]),ids=new Map(),children=new Map(),uses=new Map();
    const push=(map,k,e)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(e)};
    for(const e of records){
      lists[e.stage].push(e);ids.set(e.stage+'-'+key(e.fields[0]),e);
      if([1,4].includes(e.stage))push(children,e.stage+'-'+key(e.fields[1]),e);
      for(const id of e.links||[])push(uses,id,e);
    }
    const downstream=e=>!e?[]:e.stage===0||e.stage===1?children.get((e.stage===0?1:4)+'-'+key(e.fields[0]))||[]:uses.get(e.id)||[];
    const parent=e=>e?ids.get((e.stage===4?1:0)+'-'+key(e.fields[1])):undefined;
    return {lists,downstream,parent};
  }
  function parseCSV(input){
    const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'),sep=text.split('\n')[0].includes('\t')?'\t':',';
    const rows=[];let fields=[],value='',quoted=false,closed=false;
    for(let i=0;i<=text.length;i++){
      const ch=i===text.length?'\n':text[i];
      if(quoted){
        if(ch!=='"')value+=ch;
        else if(text[i+1]==='"'){value+='"';i++}
        else{quoted=false;closed=true}
      }else if(ch===sep||ch==='\n'){
        fields.push(value.trim());value='';closed=false;
        if(ch==='\n'){if(fields.some(Boolean))rows.push(fields);fields=[]}
      }else if(ch==='"'&&!value&&!closed)quoted=true;
      else if(closed||ch==='"')throw Error('Unexpected quote near record '+(rows.length+1));
      else value+=ch;
    }
    if(quoted)throw Error('Unclosed quoted field.');
    if(rows.length<2||rows.some(r=>r.length!==rows[0].length))throw Error('Include a header and rows with the same number of columns.');
    if(rows[0].length>100||rows.length>2001)throw Error('Limit imports to 100 columns and 2,000 records.');
    return rows;
  }
  function prepare(rows,columns,stage,existing){
    const seen=new Set(),errors=[],items=[],warnings=[];
    const identity=f=>[2,3].includes(stage)?JSON.stringify(f.map(key)):key(f[0]);
    const used=columns.filter(x=>x>=0);
    if(columns[0]<0||new Set(used).size!==used.length)throw Error('Map an identifier and choose a different column for each field.');
    if(rows.length+existing.length>2000)throw Error('This would exceed the 2,000 record project limit.');
    for(const e of existing)if(e.stage===stage)seen.add(identity(e.fields));
    const db=index(existing);
    rows.forEach((r,i)=>{
      const [a,b,c,source,note,antibody='',lot='']=columns.map(j=>j<0?'':r[j]);
      const fields=[a,b,stage===1?c.replace(/%$/,'').trim():c];
      const id=identity(fields),msg='Row '+(i+2)+' · ';
      if(!a)errors.push(msg+'identifier missing');
      else if(seen.has(id))errors.push(msg+'duplicate '+a);
      seen.add(id);
      if(fields.some(x=>x.length>300)||source.length>1000||note.length>5000)errors.push(msg+'field too long');
      if(stage===1&&c&&(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(fields[2])||Number(fields[2])>100))errors.push(msg+'expected a percentage from 0 to 100');
      if(stage===3&&c&&(!/^\d{4}-\d\d-\d\d$/.test(c)||!Number.isFinite(Date.parse(c))||new Date(c).toISOString().slice(0,10)!==c))errors.push(msg+'use a valid YYYY-MM-DD date');
      const item={id:crypto.randomUUID(),stage,fields,source,note,links:[],report:'',filename:'',digest:'',recorded:new Date().toISOString()};
      if(stage===4)for(const [type,raw] of [[2,antibody],[3,lot]]){
        for(const label of raw.split(';').map(key).filter(Boolean)){
          const hits=db.lists[type].filter(x=>key(x.fields[type===2?0:1])===label);
          if(hits.length!==1)errors.push(msg+label+' · '+(hits.length?'ambiguous':'unknown')+' material link. Resolve or skip the column.');
          else if(!item.links.includes(hits[0].id))item.links.push(hits[0].id);
        }
      }
      if([1,4].includes(stage)&&!db.parent(item))warnings.push(msg+'unresolved '+(stage===1?'sample':'batch')+' link');
      if(!source)warnings.push(msg+'missing source');
      items.push(item);
    });
    return {items,errors,warnings};
  }
  let current,demo=false,context,scan=null;
  const source=e=>Boolean(e?.source||e?.digest);
  function record(p,e,label){
    if(!e)return add(p,'span','Missing link','lab-alert');
    const b=btn(p,label||e.fields[0],()=>{
      const inspect=$('labInspector');inspect.hidden=false;inspect.replaceChildren();
      add(inspect,'small',names[e.stage]);add(inspect,'h3',e.fields.filter(Boolean).join(' · '));
      add(inspect,'p',e.note||'No commentary supplied.');
      add(inspect,'p',e.source||e.filename||'No source attached.');
      if(e.report)link(inspect,'Linked report',current.reportUrl(e.report));
      if(/^doi:10\./i.test(e.source))link(inspect,'Open DOI','https://doi.org/'+e.source.slice(4));
      if(!demo)btn(inspect,'View original record',()=>current.inspect(e));
      btn(inspect,'Close',()=>inspect.hidden=true);
      inspect.scrollIntoView({block:'nearest'});
    },'lab-ref');
    return b;
  }
  function refs(p,items){
    if(!items.length)add(p,'span','None linked','lab-muted');
    for(const e of items)record(p,e);
  }
  function lineage(p,db){
    const {lists:[samples,batches],downstream,parent}=db;
    const orphans=batches.filter(e=>!parent(e));
    metrics(p,[[new Set(samples.map(e=>key(e.fields[1])).filter(Boolean)).size,'Parent specimens'],[samples.filter(e=>e.fields[2]&&source(e)).length+'/'+samples.length,'Custody ID and source'],[orphans.length,'Unmatched batches']]);
    const tools=controls(p),filter=pick(tools,'Show',[['all','All samples'],['open','Missing documentation'],['unused','No linked batches']]);
    const parentFilter=pick(tools,'Parent specimen',[['','Any parent'],...[...new Set(samples.map(e=>e.fields[1]).filter(Boolean))].map(x=>[x,x])]);
    const result=add(p,'div');
    function draw(){
      result.replaceChildren();
      const t=table(result,['Parent','Sample','Custody record','Batches','Observations']);
      for(const e of samples){
        const children=downstream(e);
        if(parentFilter.value&&parentFilter.value!==e.fields[1])continue;
        if(filter.value==='open'&&e.fields.every(Boolean)&&source(e)||filter.value==='unused'&&children.length)continue;
        row(t,[e.fields[1],c=>record(c,e),e.fields[2]||'Missing',c=>refs(c,children),c=>refs(c,children.flatMap(downstream))]);
      }
      if(!t.children.length)add(result,'p','No samples match these filters.');
    }
    filter.onchange=parentFilter.onchange=draw;draw();
    if(orphans.length){add(p,'h3','Batches without a matching sample');refs(p,orphans)}
  }
  function compare(p,db){
    const {lists:[,batches],parent,downstream}=db;
    const reported=batches.filter(e=>e.fields[2]!=='');
    metrics(p,[[reported.length+'/'+batches.length,'Purity reported'],[batches.filter(parent).length,'Linked to samples'],[batches.filter(source).length,'Source supplied']]);
    const choices=batches.map(e=>[e.id,e.fields[0]]);
    const tools=controls(p),left=pick(tools,'Batch A',choices),right=pick(tools,'Batch B',choices,choices[1]?.[0]);
    const area=add(p,'div');
    function draw(){
      area.replaceChildren();
      const a=batches[left.selectedIndex],b=batches[right.selectedIndex];
      const both=a!==b;
      if(!both)add(area,'p','Choose two distinct batches for a comparison.');
      const delta=both&&a.fields[2]!==''&&b.fields[2]!==''?Number(b.fields[2])-Number(a.fields[2]):null;
      if(delta!==null)add(area,'strong','B − A   '+(delta>0?'+':'')+Number(delta.toFixed(4))+' percentage points','lab-delta');
      if(both)add(area,'p',parent(a)&&parent(a)===parent(b)?'Same recorded sample. Check that measurement methods match.':'Different or unresolved samples. Values may not be comparable.');
      const t=table(area,['Batch','Reported purity','Sample','Observations','Evidence']);
      for(const e of both?[a,b]:[a])row(t,[c=>record(c,e),c=>{
        if(e.fields[2]===''){c.textContent='Not reported';return}
        add(c,'b',e.fields[2]+'%');const bar=add(c,'meter');bar.min=0;bar.max=100;bar.value=Number(e.fields[2]);bar.setAttribute('aria-label','Reported purity');
      },c=>record(c,parent(e)),c=>refs(c,downstream(e)),e.source||e.filename]);
    }
    left.onchange=right.onchange=draw;draw();
  }
  function matrix(p,db){
    const entries=db.lists[2],ids=new Map(),apps=new Map(),cells=new Map();
    for(const e of entries){
      const [id,app]=e.fields,k=JSON.stringify([key(id),key(app)]);
      ids.set(key(id),id);apps.set(key(app),app||'Unspecified');
      if(!cells.has(k))cells.set(k,[]);cells.get(k).push(e);
    }
    metrics(p,[[ids.size,'Antibodies'],[apps.size,'Application labels'],[entries.filter(e=>!e.fields[2]).length,'No validation document']]);
    add(p,'p','Cells count distinct document IDs. A document count says nothing about specificity.');
    const filter=pick(controls(p),'Application',[['*','All applications'],...apps]);
    const area=add(p,'div'),detail=add(p,'div');
    function draw(){
      area.replaceChildren();detail.replaceChildren();
      const selected=[...apps].filter(([k])=>filter.value==='*'||filter.value===k);
      const t=table(area,['Antibody',...selected.map(x=>x[1])]);
      for(const [id,label] of ids)row(t,[label,...selected.map(([app,title])=>c=>{
        const matches=cells.get(JSON.stringify([id,app]));
        if(!matches){c.textContent='—';return}
        const n=new Set(matches.map(e=>key(e.fields[2])).filter(Boolean)).size;
        const b=btn(c,n?n+' doc'+(n===1?'':'s'):'No doc',()=>{
          detail.replaceChildren();add(detail,'h3',label+' · '+title);
          const rows=table(detail,['Document','Source','Linked observations']);
          matches.forEach(e=>row(rows,[cell=>record(cell,e,e.fields[2]||'Missing'),e.source||e.filename,cell=>refs(cell,db.downstream(e))]));
        },'lab-cell'+(n?'':' missing'));b.setAttribute('aria-label',label+' · '+title+' · '+b.textContent);
      })]);
      t.querySelector('button')?.click();
    }
    filter.onchange=draw;draw();
  }
  function lots(p,db){
    const items=db.lists[3].slice().sort((a,b)=>(a.fields[2]||'z').localeCompare(b.fields[2]||'z'));
    const tools=controls(p),date=add(add(tools,'label','As of'),'input');date.type='date';date.value=dateISO();
    const select=pick(tools,'Date status',['All','Past date','Due today','Within 30 days','Later','No date'].map(x=>[x,x]));
    const area=add(p,'div');
    function draw(){
      area.replaceChildren();if(!date.value){add(area,'p','Choose a reference date.');return}
      const status=e=>classify(e.fields[2],date.value);
      const past=items.filter(e=>status(e)==='Past date');
      metrics(area,[[past.length,'Past date'],[items.filter(e=>['Due today','Within 30 days'].includes(status(e))).length,'Due in 0–30 days'],[new Set(past.flatMap(db.downstream)).size,'Results linked to past dates']]);
      const t=table(area,['Recorded date','Status','Material','Lot','Referenced by']);
      for(const e of items)if(select.value==='All'||select.value===status(e))row(t,[e.fields[2],c=>add(c,'span',status(e),status(e)==='Past date'?'lab-alert':'lab-tag'),e.fields[0],c=>record(c,e,e.fields[1]||'Unspecified'),c=>refs(c,db.downstream(e))]);
      if(!t.children.length)add(area,'p','No lots match this date filter.');
      add(area,'p','Dates describe the register only. An observation link does not establish when a lot was used.','lab-muted');
    }
    select.onchange=date.onchange=draw;draw();
  }
  function observations(p,db){
    const items=db.lists[4],materials=new Map([...db.lists[2],...db.lists[3]].map(e=>[e.id,e]));
    const chain=e=>[db.parent(db.parent(e)),db.parent(e)];
    const gaps=e=>!chain(e).every(Boolean)||!e.fields[2]||!source(e);
    const values=new Map(items.map(e=>[e,e.fields[2].trim().match(/^([-+]?(?:\d+(?:\.\d+)?|\.\d+))\s+(.+)$/)]));
    const units=[...new Set([...values.values()].filter(Boolean).map(x=>x[2]))];
    metrics(p,[[items.filter(e=>chain(e).every(Boolean)).length+'/'+items.length,'Sample and batch linked'],[items.filter(source).length,'Source supplied'],[units.length,'Distinct unit labels']]);
    const tools=controls(p),show=pick(tools,'Trace',[['all','All observations'],['gap','Missing link, source or result'],['material','No linked materials']]);
    const unit=pick(tools,'Unit label',[['','All results'],...units.map(u=>[u,u])]);
    const area=add(p,'div');
    function draw(){
      area.replaceChildren();
      const selected=items.filter(e=>(!unit.value||values.get(e)?.[2]===unit.value)&&(show.value==='all'||(show.value==='gap'?gaps(e):!e.links?.length)));
      add(area,'p',selected.length+' observations shown. Unit labels are matched exactly. No values are pooled or converted.');
      const t=table(area,['Observation','Result','Sample → batch','Materials','Source']);
      for(const e of selected)row(t,[c=>record(c,e),e.fields[2],c=>chain(e).forEach(x=>record(c,x)),c=>refs(c,(e.links||[]).map(id=>materials.get(id))),e.source||e.filename||'Missing']);
    }
    unit.onchange=show.onchange=draw;draw();
  }
  function importer(){
    const host=$('importer'),c=current,i=c.stage;
    host.replaceChildren();host.hidden=false;
    add(host,'h3','Import · '+names[i]);
    add(host,'p','Choose a CSV or tab-separated file with headers. Map the columns, inspect the preview and save one project revision. Use coded IDs only.');
    const fields=[...c.stages[i][3],'Source','Note'];
    if(i===4)fields.push('Antibody IDs','Lot IDs');
    const controlsBar=controls(host);
    const input=add(controlsBar,'input');input.type='file';input.accept='.csv,.tsv,.txt';input.setAttribute('aria-label','Select table');
    btn(controlsBar,'Download template',()=>{
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([fields.join(',')+'\r\n'],{type:'text/csv'}));
      a.download='phase-'+(i+1)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
    });
    btn(controlsBar,'Close',()=>{host.hidden=true;host.replaceChildren()});
    const panel=add(host,'div');panel.setAttribute('aria-live','polite');
    let version=0;
    input.onchange=async()=>{
      const file=input.files[0],mine=++version;panel.replaceChildren();if(!file)return;
      try{
        if(file.size>2000000)throw Error('File exceeds 2 MB.');
        const [headers,...data]=parseCSV(await file.text());
        if(mine!==version||current!==c)return;
        const match=[...aliases[i],['source','supporting source','doi'],['note','notes','evidence note']];
        if(i===4)match.push(['antibody ids','antibody id','rrid'],['lot ids','lot id','lot']);
        const choices=[[-1,'Skip'],...headers.map((h,j)=>[j,(j+1)+' · '+h])];
        const map=add(panel,'div','','lab-mapping');
        const selects=fields.map((label,j)=>pick(map,label,choices,headers.findIndex(h=>match[j].includes(key(h).replace(/_/g,' ')))));
        const result=add(panel,'div');
        function preview(){
          result.replaceChildren();
          try{
            const {items,errors,warnings}=prepare(data,selects.map(n=>Number(n.value)),i,c.project.entries);
            add(result,'h3',items.length+' rows · '+errors.length+' errors · '+warnings.length+' warnings');
            if(errors.length||warnings.length){
              const details=add(result,'details');details.open=true;add(details,'summary','Review import checks');
              const messages=add(details,'div','','lab-messages');
              for(const m of [...errors,...warnings])add(messages,'div',m);
            }
            const t=table(result,fields);
            items.forEach((e,k)=>row(t,[...e.fields,e.source,e.note,...selects.slice(5).map(s=>data[k][Number(s.value)]||'')]));
            if(i===4)add(result,'p','Separate multiple IDs with semicolons. Each ID must match exactly one antibody or lot in the project.');
            if(!errors.length){
              const apply=btn(result,'Save '+items.length+' records to '+c.project.title,async()=>{
                if(c!==current||c.blocked()){$('notice').textContent='Save pending edits before importing.';return}
                apply.disabled=true;await c.importRows(items);apply.disabled=false;
              },'primary');
            }
          }catch(err){add(result,'p',err.message,'lab-alert')}
        }
        selects.forEach(s=>s.onchange=preview);preview();
      }catch(err){add(panel,'p',err.message,'lab-alert')}
    };
  }
  function matching(paper,i){
    for(const text of [paper.abstractText,paper.conclusionText,paper.title]){
      if(!text)continue;
      const sentence=text.split(/(?<=[.!?])\s+/).find(part=>topics[i].test(part));
      if(sentence)return sentence;
    }
    return '';
  }
  function reportPicker(c){
    const host=$('reportScan');host.replaceChildren();
    const available=c.reports.filter(r=>r.sourceCount>0||r.phase==='complete');
    if(!available.length||demo)return;
    const select=pick(host,'Analyze a saved report',[['','Choose a report to scan across all five phases'],...available.map(r=>[r.id,r.question||r.id])],scan?.id);
    if(scan){
      btn(host,'Back to records',()=>{scan=null;paint()});
      if(!c.project.revision)link(host,'Start project from report ↗','/app/protein-research?'+new URLSearchParams({report:scan.id,stage:c.stage}));
    }
    select.onchange=async()=>{
      const id=select.value;
      if(!id){scan=null;paint();return}
      select.disabled=true;
      try{
        const response=await fetch('/api/agent/sessions/'+encodeURIComponent(id));
        if(!response.ok)throw Error();
        const data=await response.json();
        if(c!==current||!select.isConnected)return;
        const seen=new Set(),sets=topics.map(()=>[]);
        for(const paper of data.sources||[]){
          const identity=key(paper.doi||paper.title);
          if(!identity||seen.has(identity))continue;
          seen.add(identity);
          sets.forEach((list,i)=>{
            const quote=matching(paper,i);
            if(quote)list.push({paper,quote});
          });
        }
        scan={id,sets,count:seen.size};paint();
      }catch{if(select.isConnected){select.value=scan?.id||'';$('notice').textContent='Could not read the selected report. Try another source.'}}
      finally{select.disabled=false}
    };
  }
  function reportView(p,c){
    const matches=scan.sets[c.stage];
    add(p,'h2',names[c.stage]+' · literature');
    add(p,'p',scan.count+' distinct sources checked. Counts show keyword mentions in titles, abstracts and conclusions. Verify each passage in context.');
    const nav=add(p,'div','','lab-distribution');
    scan.sets.forEach((list,i)=>{
      const b=btn(nav,'',()=>c.go(i),'lab-distribution-item');
      b.setAttribute('aria-pressed',String(i===c.stage));
      add(b,'span',names[i]);add(b,'strong',String(list.length));
      const track=add(b,'div');add(track,'i').style.width=(list.length/Math.max(1,scan.count)*100)+'%';
    });
    const tools=controls(p),search=add(tools,'input');search.type='search';search.placeholder='Filter passages or paper titles';search.setAttribute('aria-label',search.placeholder);
    link(tools,'Open full report ↗',c.reportUrl(scan.id));
    const results=add(p,'div','','lab-passages');
    search.oninput=()=>{
      results.replaceChildren();
      for(const {paper,quote} of matches){
        if(!key([quote,paper.title,paper.doi].join(' ')).includes(key(search.value)))continue;
        const a=add(results,'article');add(a,'strong',paper.title||paper.doi);add(a,'blockquote',quote);
        if(paper.doi)link(a,'DOI · '+paper.doi,'https://doi.org/'+paper.doi);
        if(paper.doi)link(a,'Pin to Workpad ↗','/app/workpad#'+new URLSearchParams({project:c.project.revision?c.project.id:scan.id,title:c.project.revision?c.project.title:'Report board',doi:paper.doi||'',protein:c.project.protein||''}));
      }
      if(!results.children.length)add(results,'p','No matching passages. Check another phase or open the report to inspect the full source list.');
    };
    search.oninput();
  }
  async function refreshSources(){
    const c=current,host=$('labSources');if(!host||demo||!c)return;
    const token=context=Symbol(),id=c.project.protein||'';
    const ids=[...new Set([c.project.report,...c.linkedRuns(c.stage).map(x=>x.id),...c.project.entries.filter(e=>e.stage===c.stage).map(e=>e.report)].filter(Boolean))];
    host.replaceChildren();
    add(host,'h3','Literature for this phase');
    const results=add(host,'div');add(results,'p','Reading linked reports…');
    const q=[id,c.project.question,c.stages[c.stage][0],'Review published evidence, documentation gaps and limitations. Cite sources.'].filter(Boolean).join(' · ');
    const url=new URLSearchParams({q});if(c.project.revision){url.set('project',c.project.id);url.set('stage',c.stage)}
    link(host,'Review literature in Research agent ↗','/app/agent?'+url);
    const settled=await Promise.allSettled(ids.map(async id=>{
      const response=await fetch('/api/agent/sessions/'+encodeURIComponent(id));
      if(!response.ok)throw Error();return response.json();
    }));
    if(current!==c||context!==token||demo)return;
    const seen=new Set(),matches=[];results.replaceChildren();
    settled.forEach((r,j)=>{
      for(const paper of r.value?.sources||[]){
        const k=key(paper.doi||paper.title);if(!k||seen.has(k))continue;
        const quote=matching(paper,c.stage);if(!quote)continue;
        seen.add(k);matches.push({quote,paper,id:ids[j]});
      }
    });
    const failed=settled.filter(r=>r.status==='rejected').length;
    add(results,'p',ids.length?matches.length+' keyword matches across '+(ids.length-failed)+' reports. Verify the excerpt in context.':'Link a saved research report to see relevant excerpts automatically.');
    if(failed)add(results,'p',failed+' reports unavailable.','lab-alert');
    for(const m of matches){
      const d=add(results,'details');add(d,'summary',m.paper.title||m.paper.doi);
      add(d,'blockquote',m.quote);link(d,'Source report ↗',c.reportUrl(m.id));
      if(m.paper.doi)link(d,'DOI ↗','https://doi.org/'+m.paper.doi);
    }
  }
  function paint(){
    const c=current,i=c.stage,p=$('analysis'),db=index(demo?exampleRows():c.project.entries);
    const anchor=$('stageEvidence');if(anchor)$('stageAgent').after(anchor);
    reportPicker(c);
    $('bench').classList.toggle('lab-preview',demo);
    p.replaceChildren();$('demo').textContent=demo?'Return to project':'Explore example';
    $('importOpen').hidden=$('addRecord').hidden=demo;
    if(scan&&!demo){reportView(p,c);return}
    if(demo)add(p,'div','EXAMPLE DATA   /   Read-only preview. Nothing here changes your project.','lab-example');
    add(p,'h2',questions[i]);add(p,'p',hints[i]);
    const grid=add(p,'div','','lab-grid'),main=add(grid,'div','','lab-main'),side=add(grid,'aside','','lab-side');
    if(db.lists[i].length||(i===0&&db.lists[1].length)){
      [lineage,compare,matrix,lots,observations][i](main,db);
      add(main,'small','Select an ID to inspect its source.');
    }else{
      const empty=add(main,'div','','lab-empty');
      add(empty,'h3',names[i]);
      const guide=add(empty,'div','','lab-flow');
      for(const label of c.stages[i][3])add(guide,'span',label);
      add(empty,'p','Bring in an existing table or explore how this phase works with sample data.');
      btn(empty,'Preview '+names[i].toLowerCase(),()=>$('demo').click(),'primary');
    }
    const inspector=add(side,'div','','lab-inspector');inspector.id='labInspector';inspector.hidden=true;
    if(!demo){
      add(side,'div').id='labSources';refreshSources();
      const live=$('stageEvidence');if(live)side.append(live);
    }else{
      add(side,'h3','Try this view');
      add(side,'p',['Select S-01 and follow the two batches. Filter for missing documentation to isolate S-03.','Compare B-01 and B-02, then switch to B-03 to see how unavailable values are handled.','Select the missing document cell. Check which observations refer to that entry.','Change the reference date and inspect which result links remain.','Filter for missing links, then inspect a referenced batch or material.'][i]);
    }
    if(c.project.revision&&!demo){
      const tools=controls(side);
      btn(tools,'Scientific review',()=>{LabViz.tab('labPapers');$('desk').scrollIntoView({block:'nearest'})});
      btn(tools,'Source records',()=>{$('ledger').open=true;$('ledger').scrollIntoView({block:'start'})});
    }
  }
  function render(c){
    if(current?.project!==c.project){demo=false;scan=null}
    current=c;
    $('importer').hidden=true;$('importer').replaceChildren();
    const stageHost=$('stageEvidence');
    if(stageHost)$('stageAgent').after(stageHost);
    $('demo').onclick=()=>{

      $('importer').hidden=true;demo=!demo;paint();
    };
    $('addRecord').onclick=()=>{if(scan){scan=null;paint()}c.add()};
    $('importOpen').onclick=()=>{
      if(!c.project.revision||c.blocked()){c.add();$('notice').textContent='Save your project and pending edits before importing.';return}
      if(scan){scan=null;paint()}importer();
    };
    paint();
  }
  return {render,refreshSources,index,prepare,parseCSV,matching,classify,exampleRows};
})();