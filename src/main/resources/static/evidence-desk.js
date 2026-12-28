window.EvidenceDesk=(()=>{
  'use strict';
  const {add,button,link,cite,disclosure,locationFor}=Intelligence;
  const $=id=>document.getElementById(id),api='/api/scientific-review/',projects='/api/protein-projects/';
  const ACCESSION=/^[A-Z][0-9][A-Z0-9]{3,7}[0-9]$/;
  const CONFLICT_LABEL={'direction':'Opposite direction','effect size':'Different effect size','interpretation':'Opposite reading'};
  const DIFF_LABEL={'new':'New answer',reinforced:'Reinforced',weakened:'Weakened',superseded:'Superseded'};
  let ctx,activeTab=0;
  const topics=[/extract|lysis|lineage|specimen/i,/puri[f t]|batch|chromatograph/i,/antibod|immunoglobulin|specificity/i,/reagent|enzyme|supplier|lot number/i,/detect|measurement|quantif|assay/i];
  const name=r=>r.model+' · '+r.chain+' · '+r.letter+r.residue+(r.end?'–'+r.end:'');
  function group(parent){return add(parent,'div','','intel-links')}
  function field(parent,label,tag='input'){
    const wrap=add(parent,'label',label),control=add(wrap,tag);control.required=true;return control;
  }
  async function request(url,body){
    const res=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
    if(!res.ok)throw Error(({400:'Check your input and choose another reviewer.',401:'Sign in with your review account.',403:'Only the assigned account can decide.',409:'Account exists or the revision or request changed. Refresh and check the history.'})[res.status]||'Could not load review data.');
    return res.text().then(t=>t?JSON.parse(t):null);
  }
  function printable(record){
    const p=record.project,doc=document.implementation.createHTMLDocument(p.title+' · revision '+p.revision);
    const charset=doc.createElement('meta');charset.setAttribute('charset','utf-8');doc.head.prepend(charset);
    add(doc.head,'style',`
      body{font:15px/1.55 system-ui;color:#163439;max-width:860px;margin:5vw auto;padding:0 5vw;overflow-wrap:anywhere}
      h1{font-size:34px;line-height:1.15}h2{border-top:2px solid #207368;padding-top:14px;margin-top:38px}
      h2,h3{break-after:avoid}article{padding:12px 0;border-top:1px solid #c8dada;break-inside:avoid}
      small,a{display:block;color:#16635b}p{white-space:pre-line}blockquote{margin-left:0;padding-left:14px;border-left:3px solid #64a89e}
      img{max-width:100%;max-height:320px}@page{margin:18mm}@media print{body{font-size:10pt;margin:0;padding:0}}`);
    const body=doc.body,section=title=>add(body,'h2',title);
    add(body,'small','SYNTHEOS   /   PRECLINICAL EVIDENCE DOSSIER');
    add(body,'h1',p.title);add(body,'strong',[p.protein,'Revision '+p.revision,record.captured].filter(Boolean).join(' · '));
    add(body,'p',p.question);add(body,'p',record.scope);
    add(body,'small','Project '+p.id+' · saved '+p.updated+' · publication lookup '+record.lookupStatus);
    section('Open questions and limitations');
    for(const g of record.documentationGaps)add(body,'p','• '+g.message);
    if(!record.documentationGaps.length)add(body,'p','No missing documentation detected by the available checks.');
    add(body,'p',record.outstandingRequests.length+' pending review requests for this revision.');
    if(record.benchmark){
      section('Attached benchmark record');
      add(body,'small','Selected at export by the researcher. The project association has not been verified.');
      add(body,'p',record.benchmark.path);
      const raw=add(body,'pre',JSON.stringify(record.benchmark.data,null,2));
      raw.style.whiteSpace='pre-wrap';
    }
    section('Project board');
    if(record.board){
      const b=record.board;
      add(body,'small','Board revision '+b.revision+' · '+b.saved);
      add(body,'p',b.content.text);
      const receipt=b.content.receipt;
      if(Array.isArray(receipt?.records)){
        add(body,'h3','Workpad evidence · '+receipt.state);
        add(body,'small','Processed responses from '+receipt.path+' · '+receipt.started);
        for(const r of receipt.records){
          add(body,'strong',r.title+' · '+r.received);
          add(body,'p',r.raw);
        }
      }
      if(b.content.image?.startsWith('data:image/png;base64,')){const image=add(body,'img');image.src=b.content.image;image.alt='Saved project sketch'}
    }else add(body,'p',record.boardStatus);
    section('Annotations and findings');
    for(const r of p.reviews){
      const row=add(body,'article');
      add(row,'strong',r.kind+' · '+name(r));add(row,'small',[r.recorded,r.source==='af'?'Predicted':'PDB',r.confidence].filter(Boolean).join(' · '));
      add(row,'p',r.note);
      if(r.passage)add(row,'blockquote',r.passage);
      if(r.doi)link(row,'Researcher link · '+r.doi,'https://doi.org/'+r.doi);
      link(row,'Reopen structure',location.origin+locationFor(r,p.id));
      if(r.sketch?.startsWith('data:image/png;base64,')){const img=add(row,'img');img.src=r.sketch;img.alt='Attached Workpad snapshot'}
    }
    section('Stage records');
    for(const stage of record.stages){
      add(body,'h3',stage.title);
      if(!stage.records.length)add(body,'p','No records saved.');
      for(const entry of stage.records){
        const row=add(body,'article');
        stage.fields.forEach((label,i)=>add(row,'p',label+' · '+(entry.fields[i]||'Missing')));
        add(row,'p',entry.note);add(row,'small','Source · '+(entry.source||'Missing'));
        add(row,'small',[entry.recorded,entry.filename,entry.digest].filter(Boolean).join(' · '));
      }
      for(const run of stage.researchRuns)add(body,'p',run.question+' · '+run.phase);
    }
    section('Possible disagreements');
    add(body,'p','Directional wording is a screening cue. Check study conditions and methods. '+record.possibleDisagreements.length+' pairs found.');
    for(const pair of record.possibleDisagreements){add(body,'h3',pair.id);cite(body,pair.left);cite(body,pair.right)}
    section('Review history');
    if(!record.reviewHistory.length)add(body,'p','No decisions or comments recorded.');
    for(const e of record.reviewHistory){
      const row=add(body,'article');add(row,'strong','r'+e.revision+' · '+e.type+' · '+e.author+(e.reviewer?' → '+e.reviewer:''));
      add(row,'small',e.time);add(row,'p',e.text);
      if(e.request)add(row,'small','Request · '+record.reviewHistory.find(x=>x.id===e.request)?.text);
    }
    section('References and literature captured at export');
    for(const report of record.linkedLiterature){
      add(body,'h3',report.question||report.id);
      if(report.unavailable)add(body,'p','Report unavailable at export.');
      for(const source of report.sources||[])cite(body,source);
    }
    for(const paper of record.savedLiterature?.publications||[])cite(body,paper);
    for(const u of record.savedLiterature?.unmatched||[])add(cite(body,u),'small','Uncertain · '+u.written+' · '+u.why);
    return '<!doctype html>'+doc.documentElement.outerHTML;
  }
  function download(file,data){
    const a=document.createElement('a');a.download=file;
    const html=file.endsWith('.html');
    a.href=URL.createObjectURL(new Blob([html?printable(data):JSON.stringify(data,null,2)],{type:html?'text/html':'application/json'}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  }

  // Deliberately narrow, inspectable language cues. Only compare different papers
  // on the same named variant and endpoint. A cue is never a scientific verdict.
  function pairs(pins){
    const groups=new Map(),out=[];
    for(const p of pins){
      if(!p.quote||!p.variant||!p.doi||!p.quote.toLowerCase().includes(p.variant.toLowerCase()))continue;
      const text=p.quote.toLowerCase();
      for(const endpoint of ['activity','binding','expression','stability','abundance','affinity','solubility']){
        const matches=[...text.matchAll(new RegExp('\\b(increased?|higher|enhanced?|decreased?|lower|reduced?|unchanged|no (?:significant )?change in)\\s+(?:\\w+\\s+){0,2}'+endpoint+'\\b','g'))];
        if(matches.length!==1||/\b(not|neither|never|without|might|may|could)\b/.test(text))continue;
        if(/\b(no|without)\s+$/.test(text.slice(0,matches[0].index)))continue;
        const cue=matches[0][1],direction=/^no |^unchanged/.test(cue)?'unchanged':/^(increas|higher|enhanc)/.test(cue)?'higher':'lower';
        const id=p.variant+' · '+endpoint,prior=groups.get(id)||[];
        const item={...p,direction,cue};
        if(prior.some(x=>x.doi.toLowerCase()===p.doi.toLowerCase()&&x.direction===direction))continue;
        for(const x of prior){
          if(x.direction!==direction&&x.doi.toLowerCase()!==p.doi.toLowerCase())out.push({id,left:x,right:item});
        }
        prior.push(item);groups.set(id,prior);
      }
    }
    return out;
  }
  function conflicts(host,pins){
    const found=pairs(pins);
    const d=disclosure(host,'Possible disagreements ('+found.length+')',found.length>0);
    add(d,'p','Compares directional language about the same variant and outcome across different DOIs. Check the study populations, methods and conditions. This screen can miss disagreements.');
    for(const pair of found){
      add(d,'strong',pair.id);
      const row=add(d,'div','','desk-pair');
      for(const p of [pair.left,pair.right]){
        const col=add(row,'div');add(col,'small','Language cue · '+p.cue);cite(col,p);
      }
    }
    return found;
  }
  /* The contradiction radar reads the server's claim graph, which indexes every corroborated change passage by entity
     and residue. pairs()/conflicts() above stay as the local screen: the radar falls back to them when the graph is
     unavailable or the project has no accession. */
  /** The two labels go in the grid's first row and the two quotes in its second, so the sentences start on one line. */
  function claimLabel(parent,claim){
    const facts=[claim.direction&&claim.direction+' '+claim.endpoint,claim.magnitude,
      claim.stance&&'reads as '+claim.stance,claim.cue&&'cue · '+claim.cue].filter(Boolean);
    return add(parent,'small',facts.length?facts.join(' · '):'No directional wording in this sentence');
  }
  function claimQuote(parent,claim){
    return Intelligence.linkResidue(cite(parent,claim),claim.position);
  }
  function picker(parent,label,value,options,fn){
    const wrap=add(parent,'label',label),select=add(wrap,'select');
    for(const [v,text] of options)select.add(new Option(text,v));
    select.value=value||'';select.onchange=()=>fn(select.value);
    return select;
  }
  /** The radar owns one element and redraws only that, so filters and live events never rebuild the rest of the tab
      (the manual source comparison below it holds the researcher's own two picks). */
  function radar(parent,c){
    const host=add(parent,'div');
    c.redrawRadar=()=>drawRadar(host,c);
    return c.redrawRadar();
  }
  async function drawRadar(host,c){
    if(ctx!==c)return;
    host.replaceChildren();
    const id=(c.p.protein||'').trim().toUpperCase();
    if(!ACCESSION.test(id)){
      add(host,'p','Link a UniProt accession to this project to build its claim graph.');
      conflicts(host,c.data?.pins||[]);return;
    }
    c.radar=c.radar||{conflictsOnly:'true',node:'',stance:'',kind:''};
    add(host,'p','Loading the claim graph…');
    const mine=c.radarRun=(c.radarRun||0)+1;
    let g;
    try{g=await Intelligence.claims(id,c.radar)}
    catch{
      if(ctx!==c||mine!==c.radarRun)return;
      host.replaceChildren();
      add(host,'p','The claim graph is unavailable. Showing the local language screen instead.');
      conflicts(host,c.data?.pins||[]);return;
    }
    if(ctx!==c||mine!==c.radarRun)return;
    host.replaceChildren();
    const t=g.totals;
    add(host,'h3','Contradiction radar · '+t.conflicts+' conflicting pair'+(t.conflicts===1?'':'s')
      +' across '+t.conflictedNodes+' of '+t.nodes+' indexed changes');
    add(host,'p',g.note);
    add(host,'small',t.claims+' claims and '+t.mentions+' further residue mentions from '+g.papersRead
      +' saved papers · built '+new Date(g.builtAt).toLocaleString());
    const filters=add(host,'div','','claim-filters');
    const again=patch=>{Object.assign(c.radar,patch);drawRadar(host,c)};
    picker(filters,'Changes',c.radar.conflictsOnly,[['true','Conflicting only'],['','All indexed changes']],v=>again({conflictsOnly:v}));
    // From the unfiltered list: a picker that forgot its other options once one was chosen would be a trap.
    picker(filters,'Change',c.radar.node,[['','Every change'],
      ...(g.allNodes||[]).map(n=>[n.variant,n.variant+' · '+n.claims+' claims'+(n.conflicts?' · '+n.conflicts+' conflicts':'')])],v=>again({node:v}));
    picker(filters,'Stance',c.radar.stance,[['','Any stance'],...g.stances.map(s=>[s,s])],v=>again({stance:v}));
    picker(filters,'Conflict kind',c.radar.kind,[['','Any kind'],...g.kinds.map(k=>[k,CONFLICT_LABEL[k]||k])],v=>again({kind:v}));
    const status=add(host,'p');status.setAttribute('role','status');
    button(filters,'Rebuild now',async()=>{
      status.textContent='Rebuilding from the saved papers…';
      try{
        const res=await fetch('/api/claims/'+encodeURIComponent(id)+'/refresh',{method:'POST'});
        if(!res.ok)throw Error();
        if(ctx===c)drawRadar(host,c);
      }catch{status.textContent='The rebuild failed. Try again.'}
    });
    if(!g.nodes.length)add(host,'p','No sequence-matched change passages for this protein yet.');
    else{
      const list=disclosure(host,'Indexed changes ('+g.nodes.length+')',!g.conflicts.length);
      for(const n of g.nodes){
        const row=add(list,'article');
        add(row,'strong',n.variant+(n.conflicts?' · '+n.conflicts+' conflict'+(n.conflicts===1?'':'s'):''));
        add(row,'small',['position '+n.position,n.claims+' claims',n.papers.length+' papers',
          n.stances.join(' / ')||'no clear reading'].join(' · '));
        button(row,'Only this change',()=>again({node:n.variant,conflictsOnly:''}));
        Intelligence.linkResidue(row,n.position);
      }
    }
    if(!g.conflicts.length)add(host,'p','No conflicting pairs match these filters.');
    for(const e of g.conflicts){
      const block=add(host,'article');
      add(block,'strong',e.variant+(e.endpoint?' · '+e.endpoint:''));
      add(block,'span',CONFLICT_LABEL[e.kind]||e.kind,'claim-kind');
      add(block,'p',e.reason);
      const row=add(block,'div','','claim-pair');
      for(const side of [e.left,e.right])claimLabel(row,side);
      for(const side of [e.left,e.right])claimQuote(row,side);
    }
  }
  async function reviewDiffs(parent,c){
    const id=(c.p.protein||'').trim().toUpperCase();
    add(parent,'h3','Living review diffs');
    add(parent,'p','Each build compares the saved papers against the state at the previous build. An entry records what the sources now say about one change and one outcome, with the papers that moved it. A diff is not a finding.');
    if(!ACCESSION.test(id)){add(parent,'p','Link a UniProt accession to this project to follow its answers over time.');return}
    const host=add(parent,'div');
    c.redrawDiffs=()=>drawDiffs(host,c,id);
    return c.redrawDiffs();
  }
  async function drawDiffs(host,c,id){
    if(ctx!==c)return;
    host.replaceChildren();add(host,'p','Reading the diff history…');
    let data;
    try{data=await Intelligence.diffs(id)}
    catch{if(ctx===c){host.replaceChildren();add(host,'p','The diff history is unavailable.')}return}
    if(ctx!==c)return;
    host.replaceChildren();
    const counts=Object.entries(data.counts||{});
    if(counts.length){
      const metrics=add(host,'div','','intel-metrics');
      for(const [kind,n] of counts){const cell=add(metrics,'div');add(cell,'b',String(n));add(cell,'small',DIFF_LABEL[kind]||kind)}
    }
    if(!data.batches.length){
      add(host,'p','No answer has moved yet. Ingest a paper that reports a direction for an indexed change and this list fills in.');return;
    }
    for(const b of data.batches){
      const group=disclosure(host,new Date(b.at).toLocaleString()+' · '+b.diffs.length+' change'
        +(b.diffs.length===1?'':'s')+' · '+b.papersRead+' papers',b===data.batches[0]);
      add(group,'small','Build trigger · '+b.trigger);
      for(const d of b.diffs){
        const row=add(group,'article','','diff-entry diff-'+String(d.kind).replace(/\s+/g,'-'));
        add(row,'span',DIFF_LABEL[d.kind]||d.kind,'claim-kind');
        add(row,'strong',d.statement);
        add(row,'p',d.rationale);
        for(const doi of d.citations||[]){
          if(/^10\.\d+\//.test(doi))link(row,doi,'https://doi.org/'+doi);
          else add(row,'small','Citation · '+doi);
        }
        Intelligence.linkResidue(row,d.position);
      }
    }
  }
  function gapList(c){
    const {p,config,data}=c,items=[];
    const push=(message,stage,review)=>items.push({message,stage,review});
    if(!p.protein)push('Missing structure identifier');
    if(!p.question)push('Project question is blank');
    if(p.protein&&p.reviews.some(r=>r.protein!==p.protein.toUpperCase()))push('Review annotations refer to more than one protein or structure identifier. Verify the project scope.');
    if(!p.report&&!p.entries.some(e=>e.report)&&!p.reviews.some(r=>r.doi)&&!config.stages.some((_,i)=>config.linkedRuns(i).length))push('No linked literature or DOI');
    config.stages.forEach(([label],i)=>{
      const rows=p.entries.filter(e=>e.stage===i);
      if(!rows.length)push(label+' · no record',i);
      for(const e of rows){
        const missing=config.issue(e);
        if(missing.length)push(e.fields[0]+' · missing '+missing.join(', '),i);
      }
    });
    p.reviews.forEach((r,index)=>{
      if(r.kind==='Question')push(name(r)+' · question recorded for review',r.stage,index);
      if(!r.doi)push(name(r)+' · no linked paper',r.stage,index);
      else if(!r.passage)push(name(r)+' · DOI without a supporting passage',r.stage,index);
      else if(!data?.pins.some(x=>x.doi?.toLowerCase()===r.doi.toLowerCase()&&x.quote===r.passage))
        push(name(r)+' · passage not verified against the current saved literature',r.stage,index);
    });
    if(c.unavailable)push('Publication lookup unavailable. Evidence coverage is unknown.');
    if(data&&(data.pins.length>=200||data.unmatched.length>=30))push('The literature scan reached a display limit. Inspect the original papers for further mentions.');
    if(data&&!data.pins.length)push('No sequence-matched passages in the saved collection');
    return items;
  }
  function portfolio(list){
    const root=$('portfolio');
    root.querySelector('div')?.remove();
    const host=add(root,'div','','desk-pair');
    if(!list.length)add(host,'p','Saved projects will appear here.');
    root.ontoggle=async()=>{
      if(!root.open)return;
      host.replaceChildren();
      for(const item of list){
        const col=add(host,'article');
        link(col,item.title,'/app/protein-research?project='+item.id);
        try{
          const [p,r]=await Promise.all([request(projects+item.id),request(api+item.id)]);
          const pending=r.events.filter(e=>e.type==='Request'&&e.revision===p.revision&&!r.events.some(x=>x.request===e.id));
          add(col,'small',[p.protein||'No structure','r'+p.revision,new Set(p.entries.map(e=>e.stage)).size+'/5 stages recorded',p.reviews.length+' notes',pending.length+' pending'].join(' · '));
          if(pending.length)add(col,'p','Assigned to '+pending.map(e=>e.reviewer).join(', '));
        }catch{add(col,'p','Summary unavailable')}
      }
    };
  }
  function stage(i){
    const host=$('stageEvidence');host.replaceChildren();
    if(!ctx)return;
    const c=ctx;c.stage=i;
    const notes=c.p.reviews.filter(r=>r.stage===i);
    const papers=(c.data?.publications||[]).filter(p=>topics[i].test(p.title+' '+p.excerpt));
    const d=disclosure(host,'Stage evidence · '+notes.length+' annotations · '+papers.length+' related papers',!!notes.length);
    for(const r of notes){
      link(d,name(r),locationFor(r,c.p.id));add(d,'p',r.note);
      if(r.doi)link(d,r.doi,'https://doi.org/'+r.doi);
    }
    if(papers.length)add(d,'small','Suggested by words in the title or excerpt. Verify relevance before citing.');
    papers.forEach(p=>cite(d,p));
    if(!papers.length&&!notes.length)add(d,'p','Link a research run or assign an annotation to this stage in the viewer.');
  }
  function history(parent,c){
    const events=c.room?.events||[];
    if(!events.length)add(parent,'p','No review activity recorded.');
    for(const event of [...events].reverse()){
      const item=add(parent,'article');
      add(item,'small','r'+event.revision+' · '+new Date(event.time).toLocaleString()+' · '+event.author);
      add(item,'strong',event.type+(event.reviewer?' → '+event.reviewer:''));
      add(item,'p',event.text);
      if(event.request)add(item,'small','In response to '+events.find(x=>x.id===event.request)?.text);
      if(event.revision<c.p.revision){
        link(item,'View reviewed revision',projects+c.p.id+'/revisions/'+event.revision);
      }
    }
  }
  function room(parent,c){
    const room=c.room;
    add(parent,'h3','Scientific review · r'+c.p.revision);
    add(parent,'p','Use separate local accounts. Only the assigned reviewer can decide on a request. Project records and review history remain visible to this shared workspace.');
    if(!room){add(parent,'p','Review history unavailable.');return}
    const status=add(parent,'p');status.setAttribute('role','status');
    async function send(url,body){
      status.textContent='Saving…';
      try{
        await request(url,body);
        c.room=await request(api+c.p.id);
        if(ctx===c)render(c);
      }catch(e){status.textContent=e.message}
    }
    const controls=group(parent);
    button(controls,'Refresh history',async()=>{
      try{c.room=await request(api+c.p.id);if(ctx===c)render(c)}catch(e){status.textContent=e.message}
    });
    if(!room.user){
      const f=add(parent,'form');
      const user=field(f,'Review username · 3–32 lowercase letters, numbers, _ or -');
      user.pattern='[a-z][a-z0-9_-]{2,31}';user.autocomplete='username';
      const pass=field(f,'Passphrase · at least 12 characters');pass.type='password';pass.minLength=12;pass.maxLength=200;pass.autocomplete='current-password';
      const act=mode=>{if(f.reportValidity())send(api+'account/'+mode,{name:user.value,password:pass.value})};
      f.onsubmit=e=>{e.preventDefault();act('login')};
      const b=group(f);button(b,'Sign in',()=>act('login'));button(b,'Create local account',()=>act('register'));
    }else{
      add(controls,'strong','Signed in as '+room.user);button(controls,'Sign out',()=>send(api+'account/logout',{}));
      const f=add(parent,'form'),mode=field(f,'Action','select');
      mode.add(new Option('Comment','Comment'));mode.add(new Option('Request independent review','Request'));
      const reviewer=field(f,'Assign to','select');
      for(const u of room.users)if(u!==room.user)reviewer.add(new Option(u,u));
      const pending=room.events.filter(e=>e.type==='Request'&&e.reviewer===room.user&&e.revision===c.p.revision&&!room.events.some(x=>x.request===e.id));
      const task=field(f,'Review request','select');
      if(pending.length){
        for(const t of pending)task.add(new Option(t.author+' · '+t.text,t.id));
        for(const type of ['Accept','Changes requested','Inconclusive'])mode.add(new Option(type,type));
      }
      const text=field(f,'Evidence, question or rationale','textarea');text.maxLength=3000;text.rows=3;
      const submit=add(f,'button','Record action','primary');submit.type='submit';
      mode.onchange=()=>{
        reviewer.parentElement.hidden=reviewer.disabled=mode.value!=='Request';
        task.parentElement.hidden=task.disabled=['Comment','Request'].includes(mode.value);
        status.textContent=mode.value==='Request'&&!reviewer.length?'Another researcher must create their account first.':'';
      };mode.onchange();
      f.onsubmit=e=>{
        e.preventDefault();
        if(c.config.dirty()){status.textContent='Finish edits before recording a review.';return}
        send(api+c.p.id,{revision:c.p.revision,type:mode.value,reviewer:reviewer.value,request:task.disabled?null:task.value,text:text.value});
      };
    }
    history(parent,c);
  }
  function dossier(parent,c){
    add(parent,'h3','Preclinical evidence dossier · revision '+c.p.revision);
    add(parent,'p','Export the saved project, five-stage records, references, annotation snapshots, potential disagreements, documentation gaps and review history. Literature is captured at export time. No clinical readiness determination.');
    const status=add(parent,'p');status.setAttribute('role','status');
    const attachments=disclosure(parent,'Attach a saved benchmark');
    add(attachments,'p','Choose a run only if it belongs with this project. The complete record, including any inputs, will appear in both exports.');
    const selector=field(attachments,'Saved run','select');
    selector.required=false;
    selector.setAttribute('aria-label','Saved run');
    selector.add(new Option('No attachment',''));
    const hint=add(attachments,'small','Loading saved runs…');
    request('/api/v1/design').then(({runs})=>{
      for(const id of runs)if(/^[0-9a-f]{32}$/i.test(id))selector.add(new Option(id,id));
      hint.textContent=selector.length>1?'Selection applies to this export only.':'No saved runs available.';
    }).catch(()=>{hint.textContent='Benchmark history unavailable. Export without an attachment.'});
    link(attachments,'View benchmark history','/app/benchmarks?view=history&project='+c.p.id);
    const choices=group(parent);
    button(choices,'Printable dossier ↓',()=>save('html'));
    button(choices,'Download evidence package ↓',()=>save('json'));
    async function save(format){
      if(c.config.dirty()){status.textContent='Finish edits before exporting.';return}
      choices.querySelectorAll('button').forEach(b=>b.disabled=true);
      selector.disabled=true;
      try{
        let benchmark=null;
        if(selector.value){
          const path='/api/v1/design/'+selector.value;
          const data=await request(path).catch(()=>null);
          if(data?.run_id!==selector.value)throw Error('Selected run unavailable. Choose another run or remove the attachment.');
          benchmark={path,data};
        }
        const [live,room]=await Promise.all([request(projects+c.p.id),request(api+c.p.id)]);
        if(live.revision!==c.p.revision||ctx!==c)throw Error('Project changed. Reload before exporting.');
        const refs=c.config.stages.map(([title,,,fields],i)=>({title,fields,records:live.entries.filter(r=>r.stage===i),
          researchRuns:c.config.linkedRuns(i).map(r=>({id:r.id,question:r.question,phase:r.phase}))}));
        const ids=new Set([live.report,...live.entries.map(e=>e.report),...refs.flatMap(s=>s.researchRuns.map(r=>r.id))].filter(Boolean));
        const reports=[];
        for(const id of ids){
          try{
            const session=await request('/api/agent/sessions/'+encodeURIComponent(id));
            reports.push({id,question:session.question,sources:(session.sources||[]).map(p=>({title:p.title,doi:p.doi,year:p.year,url:p.url}))});
          }catch{reports.push({id,unavailable:true})}
        }
        const prior=await request(projects+c.p.id+'/revisions');
        let board=null,boardStatus='No board saved';
        try{
          const response=await fetch('/api/boards/'+live.id);
          if(response.ok){board=await response.json();boardStatus='Included'}
          else if(response.status!==404)boardStatus='Board unavailable';
        }catch{boardStatus='Board unavailable'}
        const record={benchmark,board,boardStatus,schema:'syntheos.evidence.v1',captured:new Date().toISOString(),
          scope:'For expert assessment only. Text matches, model estimates and reviewer decisions do not establish clinical readiness.',
          project:live,previousRevisions:prior,stages:refs,linkedLiterature:reports,
          savedLiterature:c.data||null,lookupStatus:c.unavailable?'unavailable':c.data?'available':'no UniProt accession',
          possibleDisagreements:pairs(c.data?.pins||[]),documentationGaps:gapList(c),reviewHistory:room.events,
          outstandingRequests:room.events.filter(e=>e.revision===live.revision&&e.type==='Request'&&!room.events.some(x=>x.request===e.id))};
        download('syntheos-'+live.id+'-r'+live.revision+'-'+Date.now()+'.'+format,record);
        status.textContent='Exported revision '+live.revision+'. '+reports.filter(r=>r.unavailable).length+' linked reports unavailable.';
      }catch(e){status.textContent=e.message}finally{selector.disabled=false;choices.querySelectorAll('button').forEach(b=>b.disabled=false)}
    }
    const log=disclosure(parent,'Review timeline');history(log,c);
    const findings=disclosure(parent,'Saved annotations and source passages',true);
    for(const r of c.p.reviews){
      link(findings,name(r),locationFor(r,c.p.id));add(findings,'p',r.note);
      if(r.passage)add(findings,'blockquote',r.passage);
      if(r.doi)link(findings,r.doi,'https://doi.org/'+r.doi);
    }
  }
  function compare(parent,c){
    if(!c.data)add(parent,'p',c.unavailable?'Literature unavailable.':'Link a UniProt accession to search the library.');
    const pins=c.data?.pins||[];
    radar(parent,c);
    const sources=[...pins,...c.p.reviews.filter(x=>x.passage).map(r=>({title:name(r)+' · researcher link',quote:r.passage,doi:r.doi})),...(c.data?.publications||[])];
    if(sources.length<2){add(parent,'p','At least two source passages are needed for manual comparison.');return}
    add(parent,'h3','Compare sources manually');
    const grid=add(parent,'div','','desk-pair');
    for(let i=0;i<2;i++){
      const col=add(grid,'div'),pick=field(col,'Source '+(i+1),'select'),detail=add(col,'div');
      sources.forEach((p,k)=>pick.add(new Option((p.variant||'')+' '+(p.title||p.doi||'Source '+(k+1)),k)));
      pick.selectedIndex=i;pick.onchange=()=>{detail.replaceChildren();cite(detail,sources[pick.selectedIndex])};pick.onchange();
    }
  }
  function render(c){
    if(ctx!==c)return;
    const root=$('desk');root.replaceChildren();
    const nav=add(root,'div','','desk-nav'),panel=add(root,'div'),gaps=gapList(c);
    const tabs=['Overview','Disagreements','Evidence gaps ('+gaps.length+')','Review room','Dossier','Review diffs'];
    tabs.forEach((label,i)=>button(nav,label,()=>{activeTab=i;render(c)}).setAttribute('aria-pressed',String(i===activeTab)));
    link(nav,'Workpad ↗','/app/workpad#'+new URLSearchParams({project:c.p.id,title:c.p.title,protein:c.p.protein||''})).target='_blank';
    if(c.loading){add(panel,'p','Reading project evidence…');return}
    if(activeTab===1)return compare(panel,c);
    if(activeTab===2){
      add(panel,'p','These checks look for missing documentation. A citation alone does not establish that a claim is true.');
      if(!gaps.length)add(panel,'p','No gaps found by these checks.');
      for(const gap of gaps){
        const row=group(panel);add(row,'span',gap.message);
        if(gap.stage!=null)button(row,'Open stage',()=>{c.config.go(gap.stage);$('path').scrollIntoView()});
        if(gap.review!=null)link(row,'Inspect evidence',locationFor(c.p.reviews[gap.review],c.p.id));
      }
      return;
    }
    if(activeTab===3)return room(panel,c);
    if(activeTab===4)return dossier(panel,c);
    if(activeTab===5)return reviewDiffs(panel,c);
    const metrics=add(panel,'div','','intel-metrics');
    for(const [value,label] of [[c.p.entries.length,'Stage records'],[c.p.reviews.length,'Structure annotations'],
      [c.data?.publications.length??'—','Related publications'],[c.room?.events.filter(x=>x.revision===c.p.revision).length??'—','Review events this revision']]){
      const cell=add(metrics,'div');add(cell,'b',String(value));add(cell,'small',label);
    }
    if(c.unavailable)add(panel,'p','Publication lookup unavailable. Saved notes and records are still available.');
    if(!c.room)add(panel,'p','Review history unavailable.');
    const refs=disclosure(panel,'Literature and source links');
    for(const r of c.p.reviews)if(r.doi)link(refs,r.doi,'https://doi.org/'+r.doi);
    for(const p of c.data?.publications||[])cite(refs,p);
    if(!refs.querySelector('a,article'))add(refs,'p','No linked sources found.');
    button(panel,'Refresh evidence',()=>open(c.p,c.config,true));
  }
  // A newly ingested paper redraws only the view that reads the claim graph, leaving the rest of the tab alone:
  // every other tab holds a saved record or a form the researcher is filling in. The stream opens on the first
  // project opened, not on page load, so a page that never opens the desk holds no connection.
  let watching=false;
  function watch(){
    if(watching)return;
    watching=true;
    Intelligence.onLibraryChange?.(()=>{
      if(!ctx||ctx.loading)return;
      if(activeTab===1)ctx.redrawRadar?.();
      else if(activeTab===5)ctx.redrawDiffs?.();
    });
  }
  async function open(p,config,refresh=false){
    const host=$('desk');host.hidden=!p.revision;host.replaceChildren();
    if(p.revision)watch();
    const stage=ctx?.stage??0;
    if(ctx?.p.id!==p.id)activeTab=0;
    ctx=null;if(!p.revision)return;
    const c=ctx={p,config,loading:true,stage};render(c);
    const id=(p.protein||'').trim().toUpperCase();
    const hasAcc=/^[A-Z][0-9][A-Z0-9]{3,7}[0-9]$/.test(id);
    const [roomData,source]=await Promise.allSettled([request(api+p.id),hasAcc?Intelligence.read(id,refresh):null]);
    if(ctx!==c)return;
    c.room=roomData.value;c.data=source.value;c.unavailable=source.status==='rejected';c.loading=false;
    render(c);EvidenceDesk.stage(c.stage);
  }
  return {open,portfolio,stage,conflicts,pairs,radar,reviewDiffs};
})();