// Local documentation and display only. Never send reference coordinates to model providers.
const LabReview=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const el=(parent,tag,text,cls)=>{
    const n=Shell.el(tag,cls,text);parent.append(n);return n;
  };
  function basis(ctx,p,v,i){
    return JSON.stringify({
      target:[p.protein,v.pdbId,v.uniprotAccession,v.chainId,v.reference?.sha256],
      reports:[p.report,...ctx.linkedRuns(i).map(r=>r.id).sort()],
      records:p.entries.filter(e=>e.stage===i).map(e=>[e.id,e.recorded]),
      ph:i===1?v.ph:null,pins:i===2?v.pins:null,run:i===3?v.runId:null
    });
  }
  function state(ctx,v,i){
    const review=v.stageReviews?.[i];
    if(!review?.revision)return review?.note?'Draft':'Open';
    if(review.basis!==basis(ctx,ctx.project,v,i))return 'Recheck';
    return 'Reviewed';
  }
  function capture(ctx,next,view){
    const i=ctx.stage;
    for(const [key,r] of Object.entries(view.stageReviews||{})){
      if(!r?.pending)continue;
      if(key===String(i)&&r.pending==='review'&&r.note?.trim()){
        r.revision=next.revision+1;
        r.basis=basis(ctx,next,view,i);
        r.date=new Date().toISOString();
      }
      delete r.pending;
    }
    view.lastStage=i;
  }
  function render(ctx,v,touch){
    if(!v.stageReviews||typeof v.stageReviews!=='object'||Array.isArray(v.stageReviews))v.stageReviews={};
    const panel=$('stageReview'),i=ctx.stage;
    panel.replaceChildren();
    const heading=el(panel,'div',null,'v-row');
    el(heading,'h3','Review this stage');
    const badge=el(heading,'span','','review-badge');
    const saved=v.stageReviews[i]||{};
    const runs=new Set([ctx.project.report,...ctx.linkedRuns(i).map(r=>r.id)].filter(Boolean));
    const entries=ctx.project.entries.filter(e=>e.stage===i);
    const supported=entries.filter(e=>e.source||e.digest).length;
    el(panel,'p',runs.size+' linked reviews / '+entries.length+' records / '+supported+' with a source or file digest','v-help');
    const label=el(panel,'label','Findings and open questions');
    const note=el(label,'textarea');note.maxLength=3000;note.rows=3;note.value=saved.note||'';
    note.placeholder='Record what the evidence shows and what needs another review.';
    const row=el(panel,'div',null,'v-row');
    const review=el(row,'button','Save stage review','primary');
    review.type='button';
    const next=el(row,'button',i===4?'Back to stage 01':'Next stage','btn');
    next.type='button';next.onclick=()=>ctx.go((i+1)%5);
    const info=el(panel,'p','','v-help');
    const update=()=>{
      badge.textContent=state(ctx,v,i);
      document.querySelectorAll('#path button').forEach((step,index)=>{
        const status=state(ctx,v,index);
        step.dataset.review=status;
        step.title=ctx.stages[index][0]+' / '+status;
      });
      for(const badge of document.querySelectorAll('[data-review-step]'))badge.textContent=state(ctx,v,Number(badge.dataset.reviewStep));
      const r=v.stageReviews[i];
      info.textContent=r?.revision?'Reviewed in revision '+r.revision+' on '+String(r.date).slice(0,10)+'. Earlier notes remain in Revision history.':
        'Save view keeps drafts. Saving a stage review records your assessment against this revision.';
      if(badge.textContent==='Recheck')info.textContent+=' The review context changed. Check revision history before signing again.';
      review.disabled=!note.value.trim();
      review.textContent=r?.revision?'Save re-review':'Save stage review';
    };
    note.oninput=()=>{
      v.stageReviews[i]={note:note.value};touch();update();
    };
    review.onclick=()=>{
      if(!ctx.project.revision||ctx.blocked()){ctx.commit();return}
      if(!note.value.trim())return;
      const r=v.stageReviews[i]={note:note.value,pending:'review'};
      touch();ctx.commit();delete r.pending;
    };
    update();
    panel.update=update;
  }
  function overview(host,ctx,v){
    const box=el(host,'section',null,'v-block');
    el(box,'h3','Five-stage review');
    el(box,'p','These are documentation checks. Only recorded observations count as experimental results.','v-help');
    const observations=ctx.project.entries.filter(e=>e.stage===4);
    if(observations.length){
      const results=el(box,'details');
      el(results,'summary',observations.length+' recorded observations');
      for(const entry of observations){
        const item=el(results,'div',null,'v-record');
        el(item,'strong',entry.fields[0]+' / '+(entry.fields[2]||'No result recorded'));
        el(item,'p','Batch '+(entry.fields[1]||'unknown')+' / '+(entry.source||entry.filename||'No source attached'));
        const open=el(item,'button','Inspect original record','btn');open.type='button';open.onclick=()=>ctx.inspect(entry);
      }
    }else el(box,'p','No experimental outcomes recorded. Use the records drawer to import observations.','v-help');
    for(const [i,stage] of ctx.stages.entries()){
      const item=el(box,'div',null,'review-step');
      const jump=el(item,'button','0'+(i+1)+' / '+stage[0],'btn');jump.type='button';
      jump.onclick=()=>ctx.go(i);
      el(item,'span',state(ctx,v,i),'review-badge').dataset.reviewStep=i;
      const review=v.stageReviews?.[i];
      if(review?.note)el(item,'p',review.note);
    }
  }
  function compare(old,current,stages,diff){
    const a=old.workspaceView||{},b=current.workspaceView||{};
    const fields={pdbId:'PDB',chainId:'Chain',uniprotAccession:'UniProt',ph:'Display pH',runId:'Saved analysis',notes:'Reviewer notes',reviewedAt:'Acknowledged'};
    for(const [key,label] of Object.entries(fields))diff(label,String(a[key]??''),String(b[key]??''));
    const file=v=>v.reference?[v.reference.name,v.reference.sha256].join(' / '):'';
    diff('PDB reference',file(a),file(b));
    const annotations=v=>(v.pins||[]).map(p=>[p.target,p.chain,p.start,p.end,p.kind,p.label,p.recordId,p.quote,p.doi].filter(Boolean).join(' / ')).join('\n');
    diff('Annotations',annotations(a),annotations(b));
    stages.forEach(([title],i)=>{
      const describe=r=>r?[r.revision?'Revision '+r.revision:'Draft',r.note].join(' / '):'';
      diff(title+' review',describe(a.stageReviews?.[i]),describe(b.stageReviews?.[i]));
    });
  }
  function markdown(v,stages,ctx){
    const lines=['## Stage review notes','Recheck means the linked context has changed since the saved review. Display settings are not experimental measurements.'];
    if(v.reference)lines.push('PDB reference: '+v.reference.name+' / Original SHA-256 '+v.reference.sha256);
    stages.forEach(([title],i)=>{
      const r=v.stageReviews?.[i];
      if(r?.note)lines.push('### '+title,ctx?'Current status: '+state(ctx,v,i):'',r.revision?'Reviewed at revision '+r.revision+' / '+r.date:'Draft',r.note);
    });
    return lines;
  }
  // Retain a strict subset of a first-model PDB for rendering. Ignore comments, commands and links.
  function coordinates(raw){
    if(typeof raw!=='string'||raw.length>2000000)throw Error('Choose a PDB file under 2 MB.');
    const out=[];let ca=false;
    for(const line of raw.split(/\r?\n/)){
      if(line.startsWith('ENDMDL'))break;
      if(!line.startsWith('ATOM  '))continue;
      const record=line.slice(0,80);
      if(!/^[ A-Za-z0-9.*'+-]+$/.test(record)||!/^ *\d+$/.test(record.slice(6,11))||
         !/^ *-?\d+$/.test(record.slice(22,26))||!/^[ A-Za-z0-9]{3}$/.test(record.slice(17,20))||
         ![30,38,46].every(i=>/^ *-?\d+(?:\.\d+)? *$/.test(record.slice(i,i+8))&&record.length>=i+8))
        throw Error('Invalid PDB ATOM record. Use a standard fixed-column PDB file.');
      if(record.slice(12,16).trim()==='CA')ca=true;
      out.push(record);
    }
    if(!ca)throw Error('No protein alpha carbons found in the first model.');
    return out.join('\n')+'\nEND\n';
  }
  let viewer,owner,rendered,generation=0;
  function reset(){
    ++generation;owner=rendered=null;
    $('labUpload').value='';$('fileStatus').textContent='';$('fileViewer').hidden=true;
  }
  function showFile(v,touch){
    const upload=$('labUpload'),info=$('fileStatus'),host=$('fileViewer');
    owner=v;
    async function draw(){
      const ref=v.reference;
      $('fileRemove').hidden=$('fileReset').hidden=!ref;
      host.hidden=!ref;
      if(!ref){info.textContent='No reference attached.';return}
      const ticket=++generation;
      try{
        const text=coordinates(ref.text);
        info.textContent=ref.name+' / SHA-256 '+ref.sha256;
        viewer||=StructureViewer.create(host,{rotate:false});
        if(rendered!==ref){
          await viewer.load({id:'FILE',text,kind:'experimental',colour:'chain'});
          if(ticket!==generation)return;
          rendered=ref;
        }
        viewer.resize();
      }catch{
        if(ticket===generation){
          host.hidden=true;
          info.textContent='Could not display this reference. Check the file format and WebGL support.';
        }
      }
    }
    upload.onchange=async()=>{
      const file=upload.files[0];if(!file)return;
      const ticket=++generation;
      try{
        if(file.size>2000000||!/\.(pdb|ent)$/i.test(file.name))throw Error('Choose a .pdb or .ent file up to 2 MB.');
        const bytes=await file.arrayBuffer(),text=coordinates(new TextDecoder().decode(bytes));
        const digest=await crypto.subtle.digest('SHA-256',bytes);
        if(ticket!==generation||owner!==v)return;
        const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
        v.reference={name:file.name.slice(0,200),sha256,text};
        touch();draw();
      }catch(e){if(ticket===generation)info.textContent=e.message}
      finally{upload.value=''}
    };
    $('fileReset').onclick=()=>viewer?.reset();
    $('fileRemove').onclick=()=>{
      ++generation;delete v.reference;rendered=null;touch();draw();
    };
    draw();
  }
  return {capture,render,overview,compare,markdown,showFile,reset,coordinates,state};
})();
if(typeof module!=='undefined')module.exports=LabReview;
