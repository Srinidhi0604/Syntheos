const LabViz=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const add=(parent,tag,text,cls)=>{const n=Shell.el(tag,cls,text);parent.append(n);return n};
  const button=(parent,label,fn)=>{const b=add(parent,'button',label,'btn');b.type='button';b.onclick=fn;return b};
  const row=p=>add(p,'div',null,'v-row');
  const msg=(p,text)=>add(p,'p',text,'v-help');
  const block=(p,title)=>{const box=add(p,'section',null,'v-block');add(box,'h3',title);return box};
  const link=(p,text,url)=>{const a=add(p,'a',text);a.href=url;return a};
  const stageTitles=['Target and sample lineage','Sequence and batch comparison','Regions and paper evidence','Structure records and lot timeline','Trace and review'];
  const tabs=[...$('labTabs').children],host=$('labCanvas');
  const pdb=x=>/^[1-9][a-z0-9]{3}$/i.test(x||'');
  const acc=x=>/^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/i.test(x||'');
  let ctx,v,model,rows=[],meta,stats,token=0,loaded='',changed=false,selection=[],surface=false,drawn=false;
  let paperPins=[],selectedPaper=null,anchor=0,drawToken=0,comparison=[],first=true;
  const status=text=>$('labStatus').textContent=text;
  const target=()=>v.pdbId||v.uniprotAccession||'';
  let local=null,retargeted=false,referenceText='';
  const picker=LabPicker.create({read,pdb,acc,select:selectTarget,preview,restore});
  function preview(file){
    local={...file,previous:local?.previous||v};
    v={pdbId:'',uniprotAccession:'',chainId:'',ph:7,pins:[],notes:''};
    tab('labModel');refreshReview();load();
  }
  function restore(){
    if(!local)return;
    v=local.previous;local=null;
    picker.reset();tab('labModel');refreshReview();load();
  }
  const targetKey=()=>local?'local':[ctx.project.id,target(),v.uniprotAccession].join('/');
  const byChain=()=>v.pins.filter(p=>p.target===target()&&p.chain===v.chainId);
  const viewer=StructureViewer.create($('modelHost'),{rotate:false,browserOnly:true,onResidue:(atom,shift)=>{
    if(!model)return;
    const chain=String(atom.chain).trim();
    if(!model.chains.has(chain)||!drawn)return;
    if(chain!==v.chainId)setChain(chain);
    const i=rows.findIndex(r=>r.resi===String(atom.resi));
    if(i>=0)choose(i,shift);
  }});
  function tab(id){
    for(const t of tabs){
      const name=t.getAttribute('aria-controls'),on=id===name;
      t.setAttribute('aria-selected',String(on));t.tabIndex=on?0:-1;$(name).hidden=!on;
    }
    if(id==='labModel')requestAnimationFrame(()=>viewer.resize());
    if(id==='labFile'&&v)LabReview.showFile(v,touch);
    $('labSide').scrollTop=0;
  }
  tabs.forEach((t,i)=>{
    t.onclick=()=>tab(t.getAttribute('aria-controls'));
    t.onkeydown=e=>{
      if(!['ArrowRight','ArrowLeft'].includes(e.key))return;
      e.preventDefault();const other=tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];other.click();other.focus();
    };
  });
  tab('labModel');
  $('rawLab').append($('trace'),$('ledger'));
  $('labPapers').prepend($('stageEvidence'),$('stageAgent'));
  const shortcuts=row($('labPapers'));
  button(shortcuts,'Scientific review',()=>$('desk').scrollIntoView({block:'nearest'}));
  button(shortcuts,'Source records',()=>{$('rawLab').open=true;$('ledger').open=true;$('ledger').scrollIntoView({block:'center'})});
  $('labPapers').prepend(shortcuts);
  $('labAsk').prepend(Shell.icon('agent'));
  $('resetModel').onclick=()=>{viewer.reset();pick([])};
  $('focusModel').onclick=()=>{if(selection.length&&drawn)viewer.instance?.transformCls.zoominSelection()};
  $('toggleStyle').onclick=async()=>{
    if(!drawn)return;
    surface=!surface;
    try{await viewer.setStyle(surface?'surface':'cartoon');$('toggleStyle').textContent=surface?'Cartoon':'Surface'}
    catch{status('Style unavailable for this structure.')}
  };
  function touch(){
    if(local)return;
    changed=true;v.reviewedAt=null;$('saveView').textContent='Save changes';
    $('stageReview').update?.();
    if($('ack'))$('ack').checked=false;
    if($('ackTime'))$('ackTime').textContent='Review pending';
  }
  $('saveView').onclick=()=>ctx.commit();
  function defaults(p){
    const q=new URLSearchParams(location.search);
    const id=(p.protein||'').trim().toUpperCase();
    const w=p.workspaceView||{};
    const init=first&&(!p.revision||q.get('project')===p.id);
    first=false;
    const incoming=init?RunReview.context(q):{};
    const hasTarget=incoming.pdb||incoming.acc;
    return {...w,pdbId:hasTarget?incoming.pdb:w.pdbId??(pdb(id)?id:''),uniprotAccession:hasTarget?incoming.acc:w.uniprotAccession??(acc(id)?id:''),
      chainId:incoming.chain||(hasTarget?'':w.chainId||''),ph:Number.isFinite(w.ph)?w.ph:7.4,
      pins:Array.isArray(w.pins)?w.pins.filter(x=>x&&typeof x.label==='string'):[],notes:w.notes||''};
  }
  function refreshReview(){
    $('stageReview').hidden=!!local;
    $('saveView').disabled=!!local;
    if(!local)LabReview.render(ctx,v,touch);
    else $('stageReview').update=null;
  }
  function render(c){
    const reset=c.project!==ctx?.project;
    if(ctx&&c.stage!==ctx.stage){
      picker.reset();
      if([0,3,4].includes(ctx.stage)&&v.display?.[ctx.stage])selection=[];
    }
    ctx=c;
    if(reset){
      local=null;retargeted=false;picker.reset();
      v=defaults(c.project);changed=false;$('saveView').textContent='Save view';
      comparison=[];selectedPaper=null;
      LabReview.reset();
      if(!$('labFile').hidden)LabReview.showFile(v,touch);
    }
    const agent=new URL($('askStage').href,location.href);
    const subject=target()||c.project.protein||c.project.title;
    if(subject&&subject!==c.project.protein)agent.searchParams.set('q',subject+' / '+c.stages[c.stage][0]+' / Review the published evidence and cite sources.');
    if(!c.project.revision){agent.searchParams.delete('project');agent.searchParams.delete('stage')}
    $('labAsk').href=agent.href;
    $('askStage').href=agent.href;
    $('labAsk').title=c.project.revision?'Start a stage-linked review':'Save a brief to link new research';
    $('labHeading').textContent=stageTitles[c.stage];
    refreshReview();
    if(loaded!==targetKey())load();
    else {picker.update(v,meta,local,ctx.stage);paint()}
  }
  async function read(url){
    const res=await fetch(url,{signal:AbortSignal.timeout(14000)});
    if(!res.ok)throw Error('HTTP '+res.status);
    return res.json();
  }
  let onPick,highlightFrame=0;
  function overlay(items){
    cancelAnimationFrame(highlightFrame);
    if(!drawn)return;
    highlightFrame=requestAnimationFrame(()=>{
      if(!drawn)return;
      if(items.length)viewer.highlightRange(items);else viewer.highlight(null);
    });
  }
  function pick(items){
    selection=items;
    cancelAnimationFrame(highlightFrame);
    if(onPick)onPick(items);
    else if(drawn){if(items.length)viewer.highlightRange(items);else viewer.highlight(null)}
    $('selectedLabel').textContent=items.length?items.length+' selected / '+items.slice(0,6).map(r=>r.chain+' '+r.aa+r.resi).join(', ')+(items.length>6?' ...':''):'Select a point or residue to inspect it in 3D.';
    const selected=new Set(items);
    for(const b of host.querySelectorAll('[data-index]'))b.setAttribute('aria-pressed',String(selected.has(rows[+b.dataset.index])));
    $('focusModel').disabled=!items.length||!drawn;
    if($('regionChoice'))$('regionChoice').textContent=$('selectedLabel').textContent;
  }
  function choose(i,extend=false){
    if(!rows[i])return;
    if(!extend)anchor=i;
    pick(rows.slice(Math.min(i,anchor),Math.max(i,anchor)+1));
    if(ctx.stage===2){$('regionChoice').textContent=$('selectedLabel').textContent;host.querySelector('[data-index="'+i+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'})}
    tab('labModel');
  }
  function setChain(chain,manual=true){
    if(!model?.chains.has(chain))return;
    onPick=null;
    if(manual||v.chainId&&v.chainId!==chain)delete v.display;
    v.chainId=chain;$('labChain').value=chain;
    rows=model.chains.get(chain);stats=LabMath.stats(rows.map(r=>r.aa).join(''));
    if(!local&&v.pdbId){
      const ids=[...model.accessions.get(chain)||[]].filter(acc);
      // The bundled 1UBQ file retains the older P62988 cross-reference.
      const current=v.pdbId==='1UBQ'&&chain==='A'?'P0CG48':
        ids.includes(v.uniprotAccession)?v.uniprotAccession:ids.length===1?ids[0]:!manual&&!ids.length?v.uniprotAccession:'';
      if(v.uniprotAccession!==current){v.uniprotAccession=current;meta=null;paperPins=[]}
    }
    anchor=0;pick([]);selectedPaper=null;
    $('stageReview').update?.();
    if(manual){v.runId=null;if(!local)clearRunLink();touch()}
    if(!local){
      loaded=targetKey();ctx.syncTarget(reportContext());picker.update(v,meta,local,ctx.stage);
      loadMetadata();
    }
    paint();
  }
  async function loadMetadata(){
    const accession=v.uniprotAccession,mine=token;
    if(!accession||meta?.accession===accession)return;
    const data=await read('/api/structures/entry/'+encodeURIComponent(accession)).catch(()=>null);
    if(mine!==token||accession!==v.uniprotAccession)return;
    meta=data;picker.update(v,meta,local,ctx.stage);
    if(data)paint();
  }
  $('labChain').onchange=e=>setChain(e.target.value);
  async function load(){
    const mine=++token,id=local?'FILE':target(),source=local?'local':v.pdbId?'pdb':'af';
    const known=meta?.accession===v.uniprotAccession?meta:null;
    onPick=null;loaded=targetKey();meta=known;model=stats=selectedPaper=null;drawn=surface=false;paperPins=[];rows=[];pick([]);
    $('toggleStyle').textContent='Surface';$('labChain').replaceChildren();
    $('modelHost').classList.remove('v-ready');
    picker.update(v,meta,local,ctx.stage);
    $('modelLabel').textContent=local?'Local preview':id?(source==='pdb'?'PDB ':'AlphaFold ')+id:'No structure linked';
    const info=$('modelStatus');info.textContent=id?'Loading coordinates...':'Choose a target in stage 01 or edit the project brief.';
    paint();
    if(!id)return;
    if(!local&&!(source==='pdb'?pdb(id):acc(id))){info.textContent='Check the structure identifier.';return}
    viewer.prepare();
    const file='/api/structures/file/'+source+'/'+encodeURIComponent(id)+'.pdb';
    if(source==='af')loadMetadata();
    try{
      let text=local?.text;
      if(!local){
        const res=await fetch(file,{signal:AbortSignal.timeout(24000)});
        if(!res.ok)throw Error();
        text=await res.text();
      }
      if(mine!==token)return;
      referenceText=text;
      model=local?.model||LabMath.parse(text);if(!model.chains.size)throw Error();
      for(const chain of model.chains.keys())$('labChain').add(new Option(chain||'Blank',chain));
      const protein=[...model.chains].find(([,residues])=>residues.some(r=>r.aa!=='X'));
      const chain=model.chains.has(v.chainId)?v.chainId:protein?.[0]??model.chains.keys().next().value;
      const missing=v.chainId&&chain!==v.chainId;
      setChain(chain,false);
      info.textContent='Drawing structure...';
      const result=await viewer.load({text,id,source,kind:source==='af'?'predicted':'experimental',colour:'secondary structure'});
      if(mine!==token||!result)return;
      drawn=true;$('modelHost').classList.add('v-ready');viewer.resize();pick(selection);
      info.textContent=missing?'Requested chain absent. Showing '+chain+'.':'';
    }catch{
      if(mine!==token)return;
      info.textContent=rows.length?'3D unavailable. Coordinate charts remain accessible.':source==='af'?'AlphaFold coordinates unavailable. Try a listed PDB structure or retry.':'Coordinates unavailable. Check the identifier or retry.';
      button(info,'Retry',load);
    }
  }
  function selectTarget(id,accession=''){
    id=id.trim().toUpperCase();accession=accession.trim().toUpperCase();
    if(!(pdb(id)||acc(id))||accession&&!acc(accession)){status('Enter a four-character PDB ID or UniProt accession.');return}
    if(ctx.targetBlocked()||local){status('Finish the current edit first.');return}
    retargeted=true;delete v.display;clearRunLink();
    v.pdbId=pdb(id)?id:'';v.uniprotAccession=pdb(id)?accession:id;v.chainId='';v.runId=null;
    ctx.syncTarget(reportContext());
    if(!ctx.project.revision){
      const f=$('projectForm').elements;
      if(!f.title.value||f.title.value===f.protein.value+' evidence review')f.title.value=id+' evidence review';
      f.protein.value=id;
    }
    touch();tab('labModel');load();
    const ask=new URL($('labAsk').href);
    ask.searchParams.set('q',id+' / '+ctx.stages[ctx.stage][0]+' / Review the published evidence and cite sources.');
    $('labAsk').href=ask.href;
    $('askStage').href=ask.href;
    return true;
  }
  function metrics(box,pairs){
    const grid=add(box,'div',null,'v-metrics');
    for(const [label,value] of pairs){
      const cell=add(grid,'div');add(cell,'small',label);add(cell,'strong',value??'Unavailable');
    }
  }
  const sourceKind=()=>local?'local':v.pdbId?'pdb':'af';
  const pinnedRows=()=>new Set(byChain().flatMap(pinRange));
  function controls(){
    if(!rows.length)return;
    onPick=LabDisplay.create({host,stage:ctx.stage,v,rows,stats,kind:sourceKind(),pinned:pinnedRows(),
      multi:model.chains.size>1,chart,add,block,button,msg,touch,choose,overlay,
      reset(){
        if(v.display)delete v.display[ctx.stage];
        if(ctx.stage===1)v.ph=7;
        pick([]);touch();paint();
        host.querySelector('.live-heading button')?.focus({preventScroll:true});
      },
      select(items,reveal=false){
        if(reveal){pick(items);tab('labModel');return}
        selection=items;
        cancelAnimationFrame(highlightFrame);
        highlightFrame=requestAnimationFrame(()=>pick(items));
      }
    });
  }
  function displaySummary(){
    return LabDisplay.summary(v,rows,sourceKind(),stats,pinnedRows());
  }
  function explorer(){
    if(model){
      metrics(host,[['Chain residues',rows.length],['Chains in file',model.chains.size],['Method',model.method||'Unspecified'],['Resolution',model.resolution?model.resolution+' \u00c5':null],
        ['Helices / sheets',model.ranges.length?['HELIX','SHEET'].map(t=>model.ranges.filter(x=>x.type===t).length).join(' / '):null],['SSBOND records',model.bonds.length]]);
      if(!model.ranges.length)msg(host,'No HELIX/SHEET records in this file. Secondary structure is unassigned.');
      if(model.bonds.length)button(host,'Show recorded disulfides',()=>{pick(rows.filter(r=>r.bond));tab('labModel')});
      controls();
    }
    if(v.pdbId)link(host,'Open PDB record','https://www.rcsb.org/structure/'+encodeURIComponent(v.pdbId));
    if(v.uniprotAccession){
      const links=row(host);
      link(links,'UniProt record','https://www.uniprot.org/uniprotkb/'+encodeURIComponent(v.uniprotAccession)+'/entry');
      link(links,'AlphaFold DB prediction','https://alphafold.ebi.ac.uk/entry/'+encodeURIComponent(v.uniprotAccession));
      msg(host,'Predicted structure confidence describes local coordinates. Synthesis outcomes require independent experimental records.');
    }
    if(meta){
      if(v.pdbId&&!meta.pdbIds?.includes(v.pdbId))msg(host,'This PDB ID is not listed for this accession. Check the source association.');
      msg(host,meta.accession+' / '+meta.organism+' / UniProt length '+meta.length+' / '+meta.name);
      const seq=rows.map(r=>r.aa).join(''),offset=meta.sequence?.indexOf(seq)??-1;
      if(rows.length)msg(host,offset>=0&&offset===meta.sequence.lastIndexOf(seq)?
        'Observed chain maps to UniProt positions '+(offset+1)+' through '+(offset+rows.length)+'.':
        'The linked sequence has no unique exact match for this chain. Paper positions remain unplaced.');
    }
    traceGraph(false);
  }

  function chart(title,values,label,select,note,marker,{parent,threshold,below}={}){
    const box=parent||block(host,title),valid=values.filter(Number.isFinite);
    if(parent)add(box,'h4',title);
    if(!valid.length){msg(box,'No values available for this chain.');return}
    const svg=(tag,attrs,parent)=>{
      const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
      for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
      parent.append(n);return n;
    };
    const g=svg('svg',{viewBox:'0 0 600 180',class:'v-chart',tabindex:0,role:'group','aria-label':title+' / arrow keys to inspect, Enter to select'},box);
    const cut=Number.isFinite(threshold)?threshold:0;
    const lo=Math.min(0,cut,...valid),hi=Math.max(0,cut,...valid),last=values.length-1;
    const x=i=>50+532*i/Math.max(1,last),y=n=>142-120*(n-lo)/(hi-lo||1);
    if(Number.isFinite(threshold)){
      const boundary=y(threshold);
      svg('rect',{x:50,y:below?boundary:22,width:532,height:Math.max(0,below?142-boundary:boundary-22),fill:'light-dark(#e1f4eb,#1a3a33)'},g);
      svg('line',{x1:50,x2:582,y1:boundary,y2:boundary,stroke:'light-dark(#965608,#efc266)','stroke-dasharray':'5 4',class:'live-cut'},g);
    }
    if(Number.isFinite(marker)){
      const left=x(Math.max(0,marker-10)),right=x(Math.min(last,marker+10));
      if(right>left)svg('rect',{x:left,y:18,width:right-left,height:124,fill:'light-dark(#7c3ead,#c39bf0)',opacity:0.09,class:'pi-band'},g);
    }
    for(const n of new Set([lo,0,hi])){
      svg('path',{d:'M50 '+y(n)+'H582',stroke:'light-dark(#d5e4de,#29433c)'},g);
      svg('text',{x:1,y:y(n)+4},g).textContent=n.toFixed(1);
    }
    let d='',start=true;
    values.forEach((n,i)=>{if(!Number.isFinite(n)){start=true;return}d+=(start?'M':'L')+x(i)+' '+y(n);start=false});
    svg('path',{d,stroke:'light-dark(#007664,#70d2c2)','stroke-width':2.5,fill:'none'},g);
    for(const i of [0,last])svg('text',{x:x(i),y:169,'text-anchor':i?'end':'start'},g).textContent=label(i);
    if(Number.isFinite(marker)&&marker>=0&&marker<=last){
      svg('path',{d:'M'+x(marker)+' 14V144',stroke:'light-dark(#7c3ead,#c39bf0)','stroke-dasharray':'4 3'},g);
      svg('text',{x:x(marker)-5,y:12},g).textContent='pI';
    }
    const line=svg('line',{y1:15,y2:144,stroke:'#c67320'},g),dot=svg('circle',{r:5,fill:'#c67320'},g);
    const readout=add(box,'output');msg(box,note);
    let i;
    const move=idx=>{
      i=Math.min(last,Math.max(0,Math.round(idx)));
      for(const a of ['x1','x2'])line.setAttribute(a,x(i));
      dot.setAttribute('cx',x(i));dot.setAttribute('cy',y(values[i]));
      dot.style.display=Number.isFinite(values[i])?'':'none';
      readout.textContent=label(i)+' / '+(Number.isFinite(values[i])?values[i].toFixed(3):'Unavailable');
    };
    const pointer=e=>move((new DOMPoint(e.clientX,e.clientY).matrixTransform(g.getScreenCTM().inverse()).x-50)*last/532);
    g.onpointermove=pointer;
    g.onclick=e=>{pointer(e);if(Number.isFinite(values[i]))select(i)};
    g.onkeydown=e=>{
      if(e.key==='Enter'&&Number.isFinite(values[i]))select(i);
      if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();move(i+(e.key==='ArrowRight'?1:-1))}
    };
    if(Number.isFinite(marker)){
      const reference=svg('line',{y1:20,y2:142,stroke:'light-dark(#35566c,#a9c7da)','stroke-width':2,'stroke-dasharray':'6 4'},g);
      const point=svg('circle',{r:4,fill:'light-dark(#35566c,#a9c7da)'},g);
      move.compare=idx=>{
        const j=Math.round(idx);
        for(const a of ['x1','x2'])reference.setAttribute(a,x(j));
        point.setAttribute('cx',x(j));point.setAttribute('cy',y(values[j]));
      };
    }
    move(values.findIndex(Number.isFinite));return move;
  }
  function summary(){
    return stats?'Observed chain '+(v.chainId||'(blank)')+' / '+rows.length+' residues / MW '+(stats.mw/1000).toFixed(3)+' kDa / pI '+stats.pi.toFixed(3)+' / GRAVY '+stats.gravy.toFixed(3)+' / pH '+v.ph.toFixed(1)+' / net charge '+stats.charge(v.ph).toFixed(3):'';
  }
  function sequence(){
    if(stats){
      const bonds=model.bonds.filter(pair=>pair.every(id=>rows.some(r=>r.chain+':'+r.resi===id&&r.aa==='C'))).length;
      metrics(host,[['MW, kDa',(stats.mw/1000).toFixed(3)],['Theoretical pI',stats.pi.toFixed(3)],['GRAVY',stats.gravy.toFixed(3)],
        ['W / Y / F',[stats.W,stats.Y,stats.F].join(' / ')],['Reduced \u03b5280',stats.epsilon+' M\u207b\u00b9 cm\u207b\u00b9'],
        ...(bonds?[['Oxidized \u03b5280',(stats.epsilon+125*bonds)+' M\u207b\u00b9 cm\u207b\u00b9']]:[])]);
      msg(host,'Estimates use the observed chain. Mass uses average residue masses plus water.'+(bonds?' Oxidized extinction includes '+bonds+' recorded intrachain disulfides.':''));
      button(host,'Highlight W/Y',()=>{pick(rows.filter(r=>'WY'.includes(r.aa)));tab('labModel')});
      controls();
    }else msg(host,'Sequence estimates need a loaded chain containing only standard amino acid codes.');
    const box=block(host,'Reported batch purity'),items=ctx.project.entries.filter(r=>r.stage===1);
    if(!items.length)msg(box,'No batch records. Add a record or import CSV below.');
    const panel=add(box,'div',null,'v-metrics');
    function compare(){
      panel.replaceChildren();
      for(const id of comparison){
        const e=items.find(x=>x.id===id);if(e)record(panel,e);
      }
    }
    for(const e of items){
      const [id,sample,value]=e.fields;
      const b=button(box,id+' / '+(sample||'No sample')+' / '+(value.trim()?value+'%':'Not recorded')+' / '+[e.source,e.digest].filter(Boolean).length+' source references',()=>{
        comparison=comparison.includes(e.id)?comparison.filter(i=>i!==e.id):[...comparison,e.id].slice(-2);
        compare();
      });
      b.classList.add('v-batch');
      if(value.trim())add(b,'span').style.width=Number(value)+'%';
    }
    compare();
  }
  function record(parent,e){
    const box=add(parent,'div',null,'v-record');
    add(box,'strong',e.fields.filter(Boolean).join(' / '));
    msg(box,[e.source,e.filename,e.note].filter(Boolean).join(' / ')||'No attached evidence');
    if(e.report)link(box,'Literature review',ctx.reportUrl(e.report));
    button(box,'Source record',()=>ctx.inspect(e));
  }
  function traceGraph(full){
    const box=block(host,full?'Observation trace':'Recorded sample lineage');
    const entries=ctx.project.entries,items=i=>entries.filter(r=>r.stage===i);
    const detail=add(box,'div'),graph=add(box,'div',null,'v-graph');
    const key=x=>String(x||'').trim().toLowerCase();
    const branch=(parent,groups)=>{
      const line=add(parent,'div',null,'v-flow');
      groups.forEach(([i,list])=>{
        const node=add(line,'div');
        add(node,'small',['Sample','Batch','Antibody','Lot','Observation'][i]);
        if(!list.length)button(node,'Missing link',()=>ctx.go(i)).classList.add('v-gap');
        for(const e of list)button(node,e.fields[i===3?1:0]||e.fields[0],()=>{
          detail.replaceChildren();record(detail,e);
        });
      });
    };
    if(full){
      for(const e of items(4))branch(graph,ctx.related(e).map((group,i)=>[i,group.filter(Boolean)]));
      if(!items(4).length)msg(graph,'No saved observations yet. Link records in the drawer below.');
      msg(box,'Antibodies and lots are independent references on the observation. Missing links indicate documentation gaps.');
    }else{
      for(const e of items(0)){
        const batches=items(1).filter(b=>key(b.fields[1])===key(e.fields[0]));
        msg(graph,'Parent '+(e.fields[1]||'unrecorded')+' / Custody '+(e.fields[2]||'unrecorded'));
        branch(graph,[[0,[e]],[1,batches],[4,items(4).filter(o=>batches.some(b=>key(b.fields[0])===key(o.fields[1])))]]);
      }
      if(!items(0).length)msg(graph,'No saved samples. Open the drawer for CSV import or a separate example.');
    }
  }
  function pinRange(pin){
    const a=rows.findIndex(r=>r.resi===pin.start),b=rows.findIndex(r=>r.resi===pin.end);
    return a>=0&&b>=a?rows.slice(a,b+1):[];
  }
  function pins(){
    const list=$('labPins');list.replaceChildren();
    if(!v.pins.length)msg(list,'Select residues in stage 03 and add an annotation.');
    for(const p of v.pins){
      const entry=block(list,p.kind+' / '+p.target+' '+(p.chain||'-')+' '+p.start+'-'+p.end);
      add(entry,'p',p.label);
      if(p.quote)add(entry,'blockquote',p.quote);
      if(/^10\.\d+\//.test(p.doi))link(entry,p.doi,'https://doi.org/'+p.doi);
      const e=ctx.project.entries.find(e=>e.id===p.recordId);
      if(e)button(entry,e.fields[0],()=>ctx.inspect(e));
      if(p.target===target()&&model?.chains.has(p.chain))button(entry,'Show in 3D',()=>{
        if(v.chainId!==p.chain)setChain(p.chain);
        if(ctx.stage!==2)ctx.go(2);
        pick(pinRange(p));tab('labModel');
        if($('regionChoice'))$('regionChoice').textContent=$('selectedLabel').textContent;
      });
      else msg(entry,'Open this structure to inspect its coordinates.');
      button(entry,'Remove pin',()=>{v.pins=v.pins.filter(x=>x!==p);touch();paint()});
    }
    for(const e of ctx.project.entries)button(list,'0'+(e.stage+1)+' / '+e.fields[0],()=>ctx.inspect(e));
  }
  function ribbon(){
    if(!rows.length)return;
    const marked=new Set(byChain().flatMap(pinRange));
    const paperMap=new Map();
    const chainSeq=rows.map(r=>r.aa).join('');
    const offset=meta?.sequence?.indexOf(chainSeq)??-1;
    const aligned=offset>=0&&meta.sequence.lastIndexOf(chainSeq)===offset;
    for(const p of paperPins){
      const i=Number(p.position)-offset-1;
      if(aligned&&rows[i]&&(!p.variant||p.variant[0]===rows[i].aa)){
        if(!paperMap.has(i))paperMap.set(i,[]);paperMap.get(i).push(p);
      }
    }
    const tools=row(host);
    if(!local)button(tools,'Load Paper Pins',async()=>{
      if(!v.uniprotAccession){status('Link a UniProt accession in stage 01.');return}
      const mine=token;
      try{
        const evidence=await read('/api/mutations/'+encodeURIComponent(v.uniprotAccession)+'/evidence');
        if(token!==mine||ctx.stage!==2)return;
        paperPins=(evidence.pins||[]).filter(p=>p.quote);paint();
        status(paperPins.length+' quotes returned. Only unambiguous sequence matches are placed on the ribbon.');
      }catch{status('Paper evidence unavailable. Existing annotations are retained.')}
    });
    const strip=add(host,'div',null,'v-strip');
    strip.addEventListener('mousedown',e=>{if(e.shiftKey)e.preventDefault()});
    const detail=add(host,'div');
    function showQuote(p){
      selectedPaper=p;detail.replaceChildren();add(detail,'blockquote',p.quote);
      if(/^10\.\d+\//.test(p.doi))link(detail,'DOI '+p.doi,'https://doi.org/'+p.doi);
    }
    rows.forEach((r,i)=>{
      const b=button(strip,r.aa,e=>{
        if(e.shiftKey)e.preventDefault();
        selectedPaper=null;detail.replaceChildren();choose(i,e.shiftKey);
        const matches=paperMap.get(i)||[];
        if(matches.length){
          showQuote(matches[0]);
          if(matches.length>1){
            const select=add(detail,'select');select.setAttribute('aria-label','Choose a quote');
            matches.forEach((p,n)=>select.add(new Option(p.title||p.doi||String(n+1),n)));
            select.onchange=()=>{showQuote(matches[select.value]);detail.append(select)};
          }
        }
      });
      b.dataset.index=i;b.tabIndex=i? -1:0;
      b.title=[r.aa+r.resi,r.ss,r.bond?'SSBOND':'',marked.has(r)?'Annotation':'',paperMap.has(i)?'Paper quote':''].filter(Boolean).join(' / ');
      b.setAttribute('aria-label',b.title);
      b.classList.add(r.ss||'other');if(r.bond)b.classList.add('bond');
      if(marked.has(r))b.classList.add('marked');
      if(paperMap.has(i))b.classList.add('quoted');
      add(b,'small',r.resi);
      b.onkeydown=e=>{
        if(!['ArrowRight','ArrowLeft'].includes(e.key))return;
        e.preventDefault();const next=i+(e.key==='ArrowRight'?1:-1),other=strip.children[next];
        if(other){b.tabIndex=-1;other.tabIndex=0;other.focus();if(e.shiftKey)choose(next,true)}
      };
    });
    msg(host,'Coral helix / teal sheet / gold SSBOND / underline annotation / diamond paper. Shift-select to extend.');
    controls();
    const mapped=new Set([...paperMap.values()].flat());
    if(paperPins.length>mapped.size){
      const list=add(host,'details');add(list,'summary','Unplaced quotes ('+(paperPins.length-mapped.size)+')');
      msg(list,'These quotes could not be mapped uniquely to the observed residues.');
      for(const p of paperPins.filter(p=>!mapped.has(p))){
        add(list,'blockquote',p.quote);
        if(/^10[.][0-9]+\//.test(p.doi))link(list,p.doi,'https://doi.org/'+p.doi);
      }
    }
    const form=block(host,'Annotate region');
    add(form,'p',selection.length?$('selectedLabel').textContent:'Choose a residue or range.').id='regionChoice';
    const label=add(form,'input');label.placeholder='Annotation label';label.maxLength=240;label.setAttribute('aria-label',label.placeholder);
    const fields=row(form),kind=add(fields,'select'),recordId=add(fields,'select');
    kind.setAttribute('aria-label','Annotation category');recordId.setAttribute('aria-label','Link antibody');
    for(const type of ['Note','Binding Site','Epitope','Active Site','Interface'])kind.add(new Option(type,type));
    recordId.add(new Option('No antibody linked',''));
    const antibodies=ctx.project.entries.filter(e=>e.stage===2);
    for(const e of antibodies)recordId.add(new Option(e.fields[0],e.id));
    button(form,'Pin annotation',()=>{
      if(!selection.length||!label.value.trim()){status('Select residues and enter a label.');return}
      const a=selection[0],b=selection.at(-1);
      if(b.index-a.index+1!==selection.length){status('Select a continuous range on the ribbon.');return}
      const p=selection.length===1&&paperMap.get(a.index)?.includes(selectedPaper)?selectedPaper:null;
      v.pins.push({target:target(),chain:v.chainId,start:a.resi,end:b.resi,label:label.value.trim(),kind:kind.value,recordId:recordId.value,quote:p?.quote||'',doi:p?.doi||'',stage:2});
      touch();paint();tab('labPins');
    });
    const markedPins=byChain(),linked=markedPins.filter(p=>antibodies.some(e=>e.id===p.recordId&&(e.fields[2]||e.digest)));
    msg(form,linked.length+' of '+markedPins.length+' annotated regions have linked antibody documents. This measures documentation only.');
    const bar=add(form,'progress');bar.max=markedPins.length||1;bar.value=linked.length;
    pick(selection);
  }

  let initialRun=true;
  function clearRunLink(){
    initialRun=false;ctx.updateRun('');
    const url=new URL(location.href);
    if(!url.searchParams.has('runId'))return;
    for(const key of ['runId','pdb','chain','acc'])url.searchParams.delete(key);
    url.searchParams.set('stage',String(ctx.stage));
    window.history.replaceState(null,'',url);
  }
  function reportContext(){
    return {project:ctx.project.revision?ctx.project.id:'',pdb:v.pdbId,acc:v.uniprotAccession,chain:v.chainId};
  }
  function history(){
    const box=block(host,'Saved analysis records');
    const base=($('bench').dataset.api||'/').replace(/\/$/,'')+'/api/v1/design';
    const note=msg(box,'Checking the saved run index...');
    const select=add(box,'select');select.setAttribute('aria-label','Saved analysis');
    const panel=add(box,'div');
    const current=drawToken;
    const archiveRef=RunReview.context(new URLSearchParams(location.search));
    const request=initialRun&&archiveRef.runId&&(!archiveRef.project||!ctx.project.revision||archiveRef.project===ctx.project.id)?archiveRef:null;
    select.add(new Option('Choose a recorded run',''));
    const runs=new Map();
    function display(run){
      panel.replaceChildren();if(!run)return;
      link(panel,'Open full report in Benchmarks',RunReview.url('benchmarks',{...reportContext(),runId:run.run_id})).className='btn';
      msg(panel,'Saved output only. Heuristic proxies are unvalidated estimates. Reported S669 ranking performance was near chance. Model commentary requires review.');
      msg(panel,'Run '+run.run_id+' / '+(run.generated_at||'Date unavailable'));
      for(const card of run.scorecards||[]){
        const m=card.metrics||{},label=RunReview.formatFieldValue(card.mutation||'Recorded row');
        const entry=add(panel,'details');
        add(entry,'summary',label);
        const pos=label.match(/^([A-Z])(-?\d+)[A-Z]$/);
        const r=pos&&rows.find(x=>x.resi===pos[2]&&x.aa===pos[1]);
        entry.ontoggle=()=>{if(entry.open&&r){pick([r]);tab('labModel')}};
        if(!r)msg(entry,'No unambiguous coordinate match.');
        for(const [title,names] of [['Recorded geometry',['active_site_clearance_A','steric_clash','disulfide_safe','oligomer_safe']],['Heuristic estimates',['ddG_kcal_mol','predicted_dTm_C','composite_score_100']]]){
          add(entry,'strong',title);
          const values=names.filter(k=>m[k]!=null||card[k]!=null).map(k=>k+' = '+RunReview.formatFieldValue(m[k]??card[k]));
          msg(entry,values.join(' / ')||'Not recorded');
        }
      }
      if(!run.scorecards?.length)msg(panel,'No scorecards recorded.');
    }
    select.disabled=true;
    select.onchange=()=>{
      v.runId=select.value;initialRun=false;ctx.updateRun(select.value);touch();display(runs.get(select.value));
      const url=new URL(location.href);
      if(v.runId){url.searchParams.set('runId',v.runId);url.searchParams.set('stage','4')}
      else{url.searchParams.delete('runId');url.searchParams.set('stage','3')}
      window.history.replaceState(null,'',url);
    };
    (async()=>{
      const result=await read(base);
      const ids=(result.runs||[]).filter(id=>/^[a-f0-9-]{1,64}$/i.test(id));
      let skipped=0;
      if(ids.length&&!v.pdbId){note.textContent='Select an experimental PDB ID to match saved records.';return}
      // The index contains IDs only. Read details in small batches, and stop on navigation.
      for(let i=0;i<ids.length&&current===drawToken;i+=3){
        const batch=await Promise.all(ids.slice(i,i+3).map(id=>read(base+'/'+id).catch(()=>null)));
        if(current!==drawToken)return;
        for(const r of batch){
          if(!r){skipped++;continue}
          if(!ids.includes(r.run_id)||String(r.protein?.pdb_id).toUpperCase()!==v.pdbId||String(r.protein?.chain_id)!==v.chainId)continue;
          runs.set(r.run_id,r);select.add(new Option(r.run_id,r.run_id));
        }
      }
      if(current!==drawToken)return;
      select.disabled=false;
      if(request){
        initialRun=false;
        const key=RunReview.resolve(ids,request.runId),record=runs.get(key);
        if(!record||!RunReview.matches(record,request)){
          note.textContent='Run unavailable, ambiguous or mismatched with this project and chain. No changes made.';
          return;
        }
        if(v.runId!==key){
          v.runId=key;v.reviewedAt=null;
          $('stageReview').update?.();
        }
        tab('labModel');
      }
      note.textContent=runs.size+' matching saved runs.'+(skipped?' '+skipped+' unavailable.':'');
      if(v.runId&&runs.has(v.runId)){select.value=v.runId;display(runs.get(v.runId))}
      else if(v.runId)note.textContent+=' Linked run unavailable: '+v.runId;
    })().catch(()=>{note.textContent='Saved analysis service offline. Local charts and records remain available.'});
  }
  function lots(){
    controls();
    const box=block(host,'Reagent timeline');
    const lots=ctx.project.entries.filter(e=>e.stage===3).sort((a,b)=>(a.fields[2]||a.recorded||'').localeCompare(b.fields[2]||b.recorded||''));
    if(!lots.length)msg(box,'No saved lots. Add a record in the drawer below.');
    const detail=add(box,'div'),timeline=add(box,'div',null,'v-timeline');
    for(const e of lots){
      const expiry=e.fields[2],days=expiry?Math.ceil((Date.parse(expiry+'T23:59:59')-Date.now())/86400000):null;
      const state=days===null?'Expiry unknown':days<=0?'Expired':days<=30?'Within 30 days':'Recorded expiry';
      const b=button(timeline,[expiry||e.recorded?.slice(0,10),e.fields[0],e.fields[1],state].join(' / '),()=>{detail.replaceChildren();record(detail,e)});
      if(days!==null&&days<=30)b.classList.add('v-gap');
    }
    if(v.pdbId&&rows.length)history();
  }
  function review(){
    controls();
    const box=block(host,'Residue locations'),tools=row(box);
    if(rows.length)button(tools,'Observed ends',()=>{pick([...new Set([rows[0],rows.at(-1)])]);tab('labModel')});
    traceGraph(true);
    const media=block(host,'Report visuals');
    const ids=new Set([ctx.project.report,...ctx.stages.flatMap((_,i)=>ctx.linkedRuns(i).map(x=>x.id))].filter(Boolean));
    for(const id of ids){
      const group=add(media,'details');
      add(group,'summary','Illustrations, storyboards and video / '+id.slice(0,8));
      link(group,'Open report visual studio',ctx.reportUrl(id));
      const gallery=add(group,'div');
      group.ontoggle=async()=>{
        if(!group.open||gallery.childNodes.length)return;
        gallery.textContent='Reading saved media...';
        try{
          const report=await Shell.reportRead('/api/agent/sessions/'+encodeURIComponent(id));
          gallery.replaceChildren();
          for(const artifact of report.visuals||[]){
            const item=add(gallery,'p',artifact.kind+' / '+(artifact.finding||'Saved visual')+' ');
            if(typeof artifact.url==='string'&&/^\/api\/agent\/sessions\/[a-f0-9-]+\/visuals\/[a-f0-9-]+\/(image|film)$/i.test(artifact.url)){
              const a=link(item,'View artifact',artifact.url);a.target='_blank';a.rel='noopener noreferrer';
            }
          }
          if(!gallery.childNodes.length)msg(gallery,'No saved visuals on this report.');
        }catch{gallery.textContent='Report unavailable. Other records remain visible.'}
      };
    }
    msg(media,ids.size?'Conceptual media do not establish scientific validity.':'Link a saved report in the project brief to view its media.');
    if(local)return;
    LabReview.overview(host,ctx,v);
    const sign=block(host,'Human review');
    const input=add(sign,'textarea');input.rows=3;input.placeholder='Reviewer notes';input.setAttribute('aria-label',input.placeholder);input.value=v.notes;input.maxLength=4000;
    input.oninput=()=>{v.notes=input.value;touch()};
    const line=row(sign),ack=add(line,'input');ack.type='checkbox';ack.id='ack';
    add(line,'label','I reviewed this view and its linked records.').htmlFor='ack';
    msg(sign,v.reviewedAt?'Acknowledged '+v.reviewedAt:'Review pending').id='ackTime';
    button(sign,'Save reviewed revision',()=>{
      if(!ack.checked||!v.notes.trim()){status('Add reviewer notes and check the acknowledgement first.');return}
      if(!ctx.project.revision||ctx.blocked()){status('Save the brief and finish pending edits first.');return}
      ctx.commit(new Date().toISOString());
    });
    button(sign,'Export dossier (Markdown)',()=>$('export').click());
    msg(sign,'This records a review acknowledgement only. For an assigned reviewer decision use Scientific review.');
  }
  function paint(){
    drawToken++;onPick=null;host.replaceChildren();status('');
    LabAnalysis.mount({rows,local:!!local,project:ctx.project.id,id:target(),pdb:v.pdbId,acc:v.uniprotAccession,chain:v.chainId,
      name:v.pdbId==='1UBQ'?'Ubiquitin':v.pdbId==='1LYZ'?'Lysozyme':meta?.name||model?.names.get(v.chainId),mass:stats?.mw,
      text:referenceText,stage:ctx.stage,needsBrief:()=>!ctx.project.revision,
      preview,second:local?.second,localName:local?.name,
      selection:()=>selection,focus:items=>{tab('labModel');pick(items)},
      pin:pin=>{v.pins.push({...pin,target:target(),chain:v.chainId,stage:ctx.stage});touch();pins()}});
    if(drawn)pick(selection);
    if(ctx.stage&&!rows.length){
      msg(host,'No coordinate data loaded. Saved records remain accessible.');
      button(host,'Choose a structure',()=>ctx.go(0));
    }
    if(!local&&target()&&rows.length&&[2,3].includes(ctx.stage)){
      const target=row(host);
      const bench=link(target,v.pdbId?'Stability benchmarks':'Open benchmark viewer',RunReview.url('benchmarks',{...reportContext(),stage:ctx.stage}));
      bench.className='btn primary';
      link(target,'Protein structures',RunReview.url('proteins',reportContext())).className='btn';
    }
    [explorer,sequence,ribbon,lots,review][ctx.stage]();
    pins();
  }
  function snapshot(next,stamp){
    if(local)throw Error('Close the local preview before saving.');
    const view=structuredClone(v);
    if(retargeted&&next.protein===ctx.project.protein)next.protein=target();
    if(retargeted&&next.protein===target())next.source=v.pdbId?'pdb':'af';
    if(next.protein!==ctx.project.protein){
      const id=next.protein.trim().toUpperCase();
      if(id!==target()){
        view.pdbId=pdb(id)?id:'';view.uniprotAccession=acc(id)?id:'';
        view.chainId='';view.runId=null;delete view.display;
      }
    }
    LabReview.capture(ctx,next,view);
    view.reviewedAt=stamp||null;
    return view;
  }
  return {render,snapshot,refreshReview,previewing:()=>!!local,dirty:()=>changed,markdown:()=>[...LabMath.markdown(v,summary()),
    ...(rows.length?['## Interactive views','Display settings and observed data only. No experimental outcomes are inferred.',
      ...displaySummary().map((line,i)=>'0'+(i+1)+' / '+line)]:[]),...LabReview.markdown(v,ctx.stages,ctx)],tab};
})();
