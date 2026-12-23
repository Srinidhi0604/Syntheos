/* Read-only model inspection. Only an explicit researcher save writes to Protein Lab. */
window.ResidueReview=(()=>{
  'use strict';
  const $=id=>document.getElementById(id), form=$('annotation'), fields=form.elements;
  const params=new URLSearchParams(location.search), projects='/api/protein-projects';
  const drafts=new Map();
  let active, tab=0, target=params.get('project'), initial=true;
  function add(parent,tag,text){
    const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
  }
  function link(parent,label,url){
    const a=add(parent,'a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
  }
  function action(parent,label,fn){
    const b=add(parent,'button',label);b.className='btn';b.type='button';b.onclick=fn;
  }
  async function json(path,opts){
    const response=await fetch(path,opts);
    if(!response.ok)throw Error(response.status===409?'Project changed. Review the latest revision and retry.':
      response.status===400?'Check the fields and project size.':'Could not load or save this record. Try again.');
    return response.json();
  }
  function show(n){
    tab=n;
    if(n===1&&active?.compare){active.compare();active.compare=null}
    [...$('reviewTabs').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)));
    ['papers','comparison','annotation'].forEach((id,i)=>$(id).hidden=i!==n);
  }
  [...$('reviewTabs').children].forEach((b,i)=>b.onclick=()=>show(i));
  let channel;
  function sketch(png){
    $('reviewSketch').hidden=$('removeSketch').hidden=!png;
    if(png)$('reviewSketch').src=png;
    else $('reviewSketch').removeAttribute('src');
  }
  $('removeSketch').onclick=()=>sketch('');
  function connect(c){
    if(!window.BroadcastChannel||!c.model)return;
    const id=crypto.randomUUID();
    const updateLink=()=>$('sketchLink').href='/app/workpad#'+new URLSearchParams({review:id,site:c.model+' · '+c.chain+' · '+c.letter+c.residue+(c.end?'–'+c.end:''),protein:c.protein,source:c.source,model:c.model,chain:c.chain,residue:c.residue,letter:c.letter,end:c.end||'',doi:fields.doi.value});
    updateLink();$('sketchLink').onclick=updateLink;
    channel=new BroadcastChannel('review-'+id);
    channel.onmessage=({data})=>{
      if(active===c&&typeof data?.png==='string'&&data.png.startsWith('data:image/png;base64,')&&data.png.length<=400000){
        const text=[fields.note.value,data.transcript,...(data.sources||[])].filter(Boolean).join('\n');
        if(text.length>3000){$('reviewStatus').textContent='Attachment text exceeds 3000 characters. Shorten the transcript or note.';return}
        fields.note.value=text;sketch(data.png);channel.postMessage('attached');
      }
    };
  }
  function close(){
    channel?.close();
    if(active)drafts.set(active.key,{stage:fields.stage.value,sketch:$('reviewSketch').getAttribute('src'),note:fields.note.value,doi:fields.doi.value,kind:fields.kind.value,
      passage:$('excerpt').textContent,title:fields.title.value});
    active=null;
    $('inspect').hidden=true;$('searchTools').hidden=false;
  }
  function restore(s){
    if(!initial)return -1;
    initial=false;
    if(!params.has('residue'))return -1;
    const i=s.stripItems.findIndex(x=>String(x.resi)===params.get('residue')&&x.chain===params.get('chain')&&
      x.letter===params.get('letter')&&s.source===params.get('source')&&
      (s.pdbId||s.accession)===params.get('model'));
    if(i<0)$('readout').textContent='Saved location unavailable on this model. Check the structure ID and numbering.';
    return i;
  }
  function endIndex(s,start){
    if(!params.get('end'))return start;
    const i=s.stripItems.findIndex((x,k)=>k>=start&&x.chain===s.stripItems[start].chain&&String(x.resi)===params.get('end'));
    if(i<0)$('readout').textContent='Saved range end unavailable. Showing the start only.';
    return i<0?start:i;
  }
  function passage(text){
    $('excerpt').textContent=text||'';$('excerpt').hidden=!text;
  }
  fields.doi.oninput=()=>passage('');
  function paper(box,p){
    const item=add(box,'article','');
    add(item,'strong',p.title||'Untitled paper');
    add(item,'small',[p.variant||p.written,p.year,p.source,p.field,p.why].filter(Boolean).join(' · '));
    if(p.quote)add(item,'blockquote',p.quote);
    if(/^10\.\d{4,9}\/\S+$/.test(p.doi)){
      link(item,p.doi,'https://doi.org/'+p.doi);
      action(item,'Attach to annotation',()=>{
        fields.kind.value='Paper';fields.doi.value=p.doi;passage(p.quote);show(2);fields.note.focus();
      });
    }
  }
  async function papers(c){
    const box=$('papers');box.replaceChildren();
    if(!c.positions.size&&!c.accession){
      add(box,'p','No verified UniProt position here. Link a paper manually in Annotate.');return;
    }
    add(box,'p','Reading saved papers…');
    const id=c.protein;
    try{
      const data=await Intelligence.read(id);
      if(active!==c)return;
      box.replaceChildren();
      if(!c.positions.size)add(box,'p','Experimental numbering is unmapped. Related papers below require manual review.');
      const pins=data.pins.filter(p=>c.positions.has(p.position)&&p.variant.startsWith(c.positions.get(p.position)));
      add(box,'h2',pins.length+' sequence matches · '+data.papersRead+' papers read');
      add(box,'p',pins.length?'Check each passage for protein identity and context. A matching position alone cannot establish a finding.':'No matching variant passages in saved papers.');
      pins.forEach(p=>paper(box,p));
      EvidenceDesk.conflicts(box,pins);
      const related=data.publications.filter(p=>!pins.some(x=>x.doi&&p.doi===x.doi));
      if(related.length){
        const group=Intelligence.disclosure(box,'Other protein mentions ('+related.length+')');
        add(group,'p','These papers mention the protein. Linking a passage records your interpretation.');
        related.forEach(p=>paper(group,{...p,quote:p.excerpt,field:'Unverified region'}));
      }
      const uncertain=data.unmatched.filter(p=>c.positions.has(Number((p.written.match(/\d+/)||[])[0])));
      if(uncertain.length){
        const list=add(box,'details','');add(list,'summary','Uncertain mentions ('+uncertain.length+')');
        uncertain.forEach(p=>paper(list,p));
      }
    }catch(e){
      if(active===c){box.replaceChildren();add(box,'p',e.message);action(box,'Retry',()=>papers(c))}
    }
  }
  function compare(c,s){
    const box=$('comparison');box.replaceChildren();
    if(!s.accession){
      add(box,'p','Open a UniProt accession to compare its linked structures.');
      if(s.pdbId)link(box,'View '+s.pdbId+' on RCSB','https://www.rcsb.org/structure/'+s.pdbId);
      return;
    }
    const d=s.details;
    add(box,'h2','Predicted structure');
    if(d.alphaFold){
      link(box,s.accession,'https://alphafold.ebi.ac.uk/entry/'+s.accession);
      if(s.source!=='af')action(box,'View prediction',()=>$('srcAf').click());
      else add(box,'p',c.confidence+' · local model confidence');
    }else add(box,'p','No linked prediction.');
    add(box,'h2','Experimental · '+d.pdbIds.length+' PDB entries');
    if(!d.pdbIds.length)return;
    const select=add(box,'select','');select.setAttribute('aria-label','Compare PDB entry');
    d.pdbIds.forEach(id=>select.add(new Option(id,id)));
    select.value=s.pdbId||d.pdbIds[0];
    const result=add(box,'article','');
    select.onchange=async()=>{
      const id=select.value;result.replaceChildren();
      link(result,'RCSB · '+id,'https://www.rcsb.org/structure/'+id);
      if(id!==s.pdbId)action(result,'Open in 3D',()=>{
        const menu=$('pdbSelect');menu.value=id;menu.dispatchEvent(new Event('change'));
      });
      const info=add(result,'p','Reading experimental metadata…');
      try{
        const m=await json('/api/structures/pdb/'+id);
        info.textContent=[m.method,m.resolution?m.resolution+' Å resolution':'',m.title].filter(Boolean).join(' · ')||'Metadata unavailable.';
      }catch{info.textContent='Metadata unavailable. Check the source entry.'}
    };
    // Prefer an available local reference for the first comparison.
    StructureViewer.catalog().catch(()=>[]).then(list=>{
      if(active!==c||result.childElementCount)return;
      const local=list.find(entry=>entry.source==='pdb'&&d.pdbIds.includes(entry.id));
      if(!s.pdbId&&local)select.value=local.id;
      select.onchange();
    });
    add(box,'p','Entries may cover different regions or chains. Switching models clears the selection. Resolution and prediction confidence measure different things.');
  }
  fields.target.onchange=()=>{
    target=fields.target.value;$('newTitle').hidden=!!target;fields.title.required=!target;
  };
  async function choices(c){
    fields.target.replaceChildren(new Option('New project',''));$('saveReview').disabled=true;
    try{
      const list=await json(projects);
      if(active!==c)return;
      list.forEach(p=>fields.target.add(new Option(p.title,p.id)));
      fields.target.value=list.some(p=>p.id===target)?target:'';
      fields.target.onchange();$('saveReview').disabled=false;
    }catch(e){if(active===c){$('reviewStatus').textContent=e.message;action($('reviewStatus'),'Retry',()=>choices(c))}}
  }
  function open(s,it,dismiss,range){
    close();
    const {chain,letter}=it,residue=String(it.resi),model=s.pdbId||s.accession,protein=s.accession||model;
    const end=range.length>1?String(range.at(-1).resi):null;
    const key=JSON.stringify([protein,model,chain,residue,letter,end]);
    const positions=new Map();
    if(s.source==='af')for(const x of range){
      if(x.letter!=='X'&&s.details.sequence?.[Number(x.resi)-1]===x.letter)positions.set(Number(x.resi),x.letter);
    }
    const scores=range.filter(x=>s.predicted&&x.b!=null).map(x=>Number(x.b));
    const confidence=scores.length?(range.length>1?'Mean pLDDT ':'pLDDT ')+(scores.reduce((a,b)=>a+b,0)/scores.length).toFixed(1):'';
    const c=active={key,protein,model,chain,letter,residue,confidence,source:s.source,positions,end,accession:s.accession};
    $('searchTools').hidden=true;$('inspect').hidden=false;$('inspect').parentNode.scrollTop=0;
    $('dismissReview').onclick=dismiss;
    $('modelRef').textContent=({af:'Predicted',pdb:'PDB',fold:'ESMFold'})[s.source]+' / '+(model||'Temporary model');
    $('siteName').textContent=letter+residue+(end?'–'+range.at(-1).letter+end:'')+' · Chain '+(chain||'—');
    $('siteMetric').textContent=confidence||'Structure numbering';
    const d=drafts.get(key)||{};
    fields.stage.value=d.stage||'';
    const prior=$('priorNotes');prior.replaceChildren();
    const loadHistory=()=>{
    prior.replaceChildren();
    if(model)json(projects+'/overview/'+protein).then(list=>{
      if(active!==c)return;
      const keys=new Set(range.map(x=>String(x.resi)));
      const group=Intelligence.disclosure(prior,'Annotation history');
      let count=0;
      for(const p of list)for(const r of p.annotations){
        if(r.chain!==chain||r.model!==model||(!keys.has(r.residue)&&!(r.end&&Number(r.residue)<=Number(residue)&&Number(r.end)>=Number(residue))))continue;
        count++;link(group,p.title+' · '+r.kind,'/app/protein-research?project='+p.id);
        add(group,'p',r.note);add(group,'small',r.recorded);
      }
      group.querySelector('summary').textContent='Annotation history ('+count+')';
    }).catch(()=>{if(active===c)prior.textContent='History unavailable.'});
    };
    c.loadHistory=loadHistory;loadHistory();
    sketch(d.sketch);connect(c);
    fields.note.value=d.note||'';fields.kind.value=d.kind||'Note';fields.doi.value=d.doi||'';
    fields.title.value=d.title||protein+' review';passage(d.passage);
    $('reviewStatus').textContent='';
    $('sketchLink').hidden=!model||!window.BroadcastChannel;
    if(model)choices(c);
    else{$('saveReview').disabled=true;$('reviewStatus').textContent='Temporary folds have no durable ID. Open a saved structure to annotate.'}
    papers(c);c.compare=()=>compare(c,s);show(tab);
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    const c=active,status=$('reviewStatus'),id=target||crypto.randomUUID();
    if(!c?.model||$('saveReview').disabled)return;
    const review={end:c.end,stage:fields.stage.value===''?null:Number(fields.stage.value),protein:c.protein,source:c.source,model:c.model,chain:c.chain,residue:c.residue,letter:c.letter,
      sketch:$('reviewSketch').getAttribute('src'),confidence:c.confidence,kind:fields.kind.value,note:fields.note.value.trim(),passage:$('excerpt').textContent,
      doi:fields.doi.value.trim().replace(/^https?:\/\/doi\.org\//i,'')};
    if(!review.note||((review.kind==='Paper'||review.doi)&&!/^10\.\d{4,9}\/\S+$/.test(review.doi))){
      status.textContent='Enter an annotation and a valid DOI for paper links.';return;
    }
    $('saveReview').disabled=true;status.textContent='Saving…';
    try{
      const path=projects+'/'+id;
      const p=target?await json(path):{id,revision:0,title:fields.title.value.trim(),protein:c.protein,
        source:c.source,question:'',report:'',entries:[]};
      p.reviews=[...(p.reviews||[]),review];
      const saved=await json(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
      drafts.delete(c.key);
      if(active!==c)return;
      Intelligence.refresh();c.loadHistory();target=id;sketch('');fields.note.value='';fields.doi.value='';passage('');
      status.textContent='Saved to revision '+saved.revision+'. ';
      link(status,'Open Protein Lab','/app/protein-research?project='+id);
      await choices(c);
    }catch(err){if(active===c)status.textContent=err.message}
    finally{if(active===c)$('saveReview').disabled=false}
  };
  return {open,close,restore,endIndex};
})();