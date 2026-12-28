/* Read-only model inspection. Only an explicit researcher save writes to Protein Lab. */
window.ResidueReview=(()=>{
  'use strict';
  const $=id=>document.getElementById(id), form=$('annotation'), fields=form.elements;
  const params=new URLSearchParams(location.search), projects='/api/protein-projects';
  const drafts=new Map();
  let active, tab=0, target=params.get('project'), initial=true, compareSession=0, compareCleanup=null;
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
    compareSession++;
    if(compareCleanup){try{compareCleanup()}catch{} compareCleanup=null}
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
    if(p.position)Intelligence.linkResidue(item,p.position); // hovering the sentence shows its residue in 3D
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
  /** 3D → text: every sentence the server has indexed for this canonical sequence position, and where that position
      sits in the open structure. A position the file does not hold is shown as a stated gap, never as a failure. */
  async function indexed(box,c){
    if(!c.accession||!(c.seqPosition>0))return;
    const host=add(box,'div','');
    add(host,'p','Reading the residue index…');
    let data;
    try{data=await Intelligence.residue(c.accession,c.seqPosition,c.modelId)}
    catch{if(active===c){host.replaceChildren();add(host,'p','The residue index is unavailable.')}return}
    if(active!==c)return;
    host.replaceChildren();
    const total=data.claims.length+data.mentions.length;
    const group=Intelligence.disclosure(host,'Indexed sentences for position '+c.seqPosition+' ('+total+')',total>0);
    const m=data.mapping;
    add(group,'small',(m.mapped?'Structure residue '+(m.chain?m.chain+' ':'')+m.pdbResidue:'Not located in this structure')+' · '+m.note);
    if(!total)add(group,'p','No saved paper refers to this position by name.');
    for(const claim of data.claims)paper(group,{...claim,
      why:[claim.direction&&claim.direction+' '+claim.endpoint,claim.magnitude,claim.stance&&'reads as '+claim.stance].filter(Boolean).join(' · ')});
    for(const mention of data.mentions)paper(group,{...mention,variant:mention.written,why:'Residue named without a replacement'});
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
      indexed(box,c);
    }catch(e){
      if(active===c){box.replaceChildren();add(box,'p',e.message);action(box,'Retry',()=>papers(c))}
    }
  }
  function currentRef(s){
    if(s.source==='af'&&s.accession)return{source:'af',id:s.selectedModelId||s.accession,label:'AlphaFold DB model '+s.accession};
    if(s.source==='pdb'&&s.pdbId)return{source:'pdb',id:s.pdbId,label:'PDB '+s.pdbId};
    return null;
  }
  function badge(parent,ref){
    const el=add(parent,'span','kind'+(ref.kind==='predicted'?' predicted':''));
    el.textContent=ref.sourceLabel||(ref.source==='af'?'AlphaFold DB - predicted':'RCSB PDB - experimental');
    return el;
  }
  async function structureText(ref){
    const url=ref.source==='af'?'/api/structures/'+encodeURIComponent(ref.id)+'/coordinates':
      '/api/structures/file/pdb/'+encodeURIComponent(ref.id)+'.pdb';
    const r=await fetch(url);
    if(!r.ok)throw Error('Coordinates unavailable for '+ref.id+'.');
    return r.text();
  }
  function compare(c,s){
    const box=$('comparison');box.replaceChildren();
    compareSession++;if(compareCleanup){try{compareCleanup()}catch{} compareCleanup=null}
    const left=currentRef(s);
    add(box,'h2','Compare existing structures');
    add(box,'p','Compare two existing structures side by side. No mutant structure is built. RMSD is calculated by the server with a stated alignment scope; confidence and PAE stay separate for each structure.');
    if(!left){
      add(box,'p','Open a saved AlphaFold DB model or a PDB structure to compare it. Temporary folds have no durable identifier.');
      if(s.pdbId)link(box,'View '+s.pdbId+' on RCSB','https://www.rcsb.org/structure/'+s.pdbId);
      return;
    }
    const leftBadge=add(box,'p','hint','');leftBadge.append('Current: ');badge(leftBadge,{source:left.source,sourceLabel:left.source==='af'?'AlphaFold DB - predicted':'RCSB PDB - experimental'});
    leftBadge.append(' '+left.label);
    const options=[];
    const seen=new Set([left.source+':'+left.id]);
    if(Array.isArray(s.models))for(const m of s.models){
      if(!m?.id||seen.has('af:'+m.id))continue;seen.add('af:'+m.id);
      options.push({source:'af',id:m.id,label:'AlphaFold DB'+(m.modelVersion?' v'+m.modelVersion:'')+' · '+m.id});
    }
    for(const id of (s.details?.pdbIds||[])){
      if(!/^[1-9][A-Za-z0-9]{3}$/.test(id)||seen.has('pdb:'+id.toUpperCase()))continue;
      seen.add('pdb:'+id.toUpperCase());options.push({source:'pdb',id:id.toUpperCase(),label:'RCSB PDB experimental · '+id.toUpperCase()});
    }
    if(s.pdbId&&!seen.has('pdb:'+s.pdbId)){seen.add('pdb:'+s.pdbId);options.push({source:'pdb',id:s.pdbId,label:'RCSB PDB experimental · '+s.pdbId})}
    const picker=add(box,'div','compare-picker');
    if(options.length){
      const label=add(picker,'label','Other structure');
      const select=add(label,'select','');select.setAttribute('aria-label','Choose another structure to compare');
      options.forEach((o,i)=>select.add(new Option(o.label,i)));
      const btn=add(picker,'button','btn','Compare selected');btn.type='button';
      btn.onclick=()=>runCompare(c,s,left,options[select.value]);
    }else add(picker,'p','No other listed structure was found for this protein. Enter an existing PDB ID or AlphaFold DB accession below.');
    const manual=add(box,'form','compare-manual');
    const row=add(manual,'div','row');
    const src=add(row,'select','');src.setAttribute('aria-label','Other structure source');
    src.add(new Option('PDB (experimental)','pdb'));src.add(new Option('AlphaFold DB (predicted)','af'));
    const input=add(row,'input','');input.placeholder='1UBQ or P04637';input.maxLength=32;input.autocomplete='off';input.setAttribute('aria-label','Other structure identifier');
    const go=add(row,'button','btn','Compare');go.type='submit';
    const status=add(box,'p','hint','');
    status.setAttribute('role','status');
    manual.onsubmit=e=>{e.preventDefault();const id=input.value.trim();if(!id){status.textContent='Enter a PDB ID or AlphaFold DB accession.';return}runCompare(c,s,left,{source:src.value,id,label:(src.value==='af'?'AlphaFold DB ':'PDB ')+id})};
    const result=add(box,'div','compare-result');result.setAttribute('aria-live','polite');
    if(options.length)runCompare(c,s,left,options[0]);
  }
  async function runCompare(c,s,left,right,resultBox){
    const box=$('comparison');
    const result=box.querySelector('.compare-result');if(!result)return;
    if(!right)return;
    compareSession++;if(compareCleanup){try{compareCleanup()}catch{} compareCleanup=null}
    const session=compareSession;
    result.replaceChildren();
    add(result,'p','Readout: comparing '+left.id+' with '+right.id+'…');
    const q=new URLSearchParams({leftSource:left.source,leftId:left.id,rightSource:right.source,rightId:right.id});
    let data;
    try{
      const r=await fetch('/api/structures/compare?'+q);
      let body=null;try{body=await r.json()}catch{}
      if(!r.ok)throw Error(body?.message||'The structures could not be compared.');
      data=body;
    }catch(e){if(session!==compareSession)return;result.replaceChildren();add(result,'p','Compare unavailable: '+e.message);return}
    if(session!==compareSession)return;
    result.replaceChildren();
    const head=add(result,'div','compare-head');
    for(const ref of [data.left,data.right]){
      const col=add(head,'article','compare-ref');
      add(col,'strong',(ref.source==='af'?'AlphaFold DB model ':'PDB ')+ref.id);
      badge(col,ref);
      if(ref.name)add(col,'p',ref.name);
      const meta=[ref.accession?('UniProt '+ref.accession):'',ref.modelVersion?('model version '+ref.modelVersion):'',ref.provider,ref.residueCount!=null?(ref.residueCount+' modelled Cα residues'):''].filter(Boolean).join(' · ');
      if(meta)add(col,'small',meta);
      if(ref.confidence)add(col,'p','Confidence: '+ref.confidence);
      if(ref.confidenceNote)add(col,'small',ref.confidenceNote);
      if(ref.paeAvailability)add(col,'p','PAE: '+ref.paeAvailability+(ref.paeNote?' — '+ref.paeNote:''));
      if(ref.mapping)add(col,'small','Mapping: '+ref.mapping+(ref.mappingNote?' — '+ref.mappingNote:''));
      if(ref.chains?.length)add(col,'small','Chains: '+ref.chains.map(x=>x||'—').join(', '));
    }
    const warnings=[...(data.warnings||[]),...(data.left?.warnings||[]),...(data.right?.warnings||[])];
    if(warnings.length){
      const warn=add(result,'details','compare-warnings');warn.open=true;
      add(warn,'summary','Source-aware warnings ('+warnings.length+')');
      const ul=add(warn,'ul','');
      for(const t of new Set(warnings))add(ul,'li',t);
    }
    const a=data.alignment;
    if(a){
      add(result,'h2','Superposition');
      if(data.comparable&&a.rmsd!=null){
        const p=add(result,'p','');
        p.append(el('strong',null,'Cα RMSD '+Number(a.rmsd).toFixed(2)+' Å'),' over '+a.usedPairs+' paired residues');
      }else add(result,'p',data.message||a.note||'No RMSD was reported.');
      const facts=[
        ['Aligned residue pairs',a.alignedPairs],['Pairs used in RMSD',a.usedPairs],['Excluded outlier pairs',a.excludedPairs],
        ['All-pair RMSD before exclusions',a.allPairRmsd!=null?Number(a.allPairRmsd).toFixed(2)+' Å':'—'],
        ['Outlier threshold',a.outlierThreshold+' Å'],['Chain pairs',(a.chains||[]).join(', ')||'—'],
        ['Residues parsed (left / right)',a.leftResidues+' / '+a.rightResidues]
      ];
      const dl=add(result,'dl','compare-facts');
      for(const [k,v] of facts){add(dl,'dt',k);add(dl,'dd',String(v))}
      if(a.note)add(result,'p','hint',a.note);
      if(a.exclusions?.length){
        const det=add(result,'details','');add(det,'summary','Excluded pairs ('+a.excludedPairs+')');
        const ul=add(det,'ul','');
        for(const x of a.exclusions)add(ul,'li',x.left+' ↔ '+x.right+' — '+Number(x.distance).toFixed(2)+' Å'+ (a.exclusionsTruncated?'':''));
        if(a.exclusionsTruncated)add(det,'p','hint','Only the first '+a.exclusions.length+' excluded pairs are listed.');
      }
    }
    if(data.interpretationNote)add(result,'p','hint',data.interpretationNote);
    const bothPredicted=data.left?.kind==='predicted'&&data.right?.kind==='predicted';
    if(bothPredicted)add(result,'p','mut-caveat','Both inputs are predicted wild-type models. This view does not predict or depict a mutant.');
    const views=add(result,'div','compare-viewers');
    const specs=[['Left',data.left],['Right',data.right]];
    const cleanup=[];
    for(const [label,ref] of specs){
      const item=add(views,'article','compare-view');add(item,'h3',label+' · '+(ref.source==='af'?'AlphaFold DB':'PDB')+' '+ref.id);
      const host=add(item,'div','compare-viewer-host');
      cleanup.push(()=>host.replaceChildren());
      if(session!==compareSession)break;
      try{
        const text=await structureText(ref);
        if(session!==compareSession)return;
        const viewer=StructureViewer.create(host,{rotate:false});
        await viewer.load({text,id:ref.id,source:ref.source,kind:ref.kind,
          colour:ref.kind==='predicted'?(ref.confidence&&ref.confidence.startsWith('No usable')?'secondary structure':'confidence'):'secondary structure'});
        if(session!==compareSession){host.replaceChildren();return}
        viewer.resize();
      }catch(e){if(session!==compareSession)return;host.replaceChildren();add(host,'p','Viewer unavailable: '+e.message)}
    }
    if(session!==compareSession){cleanup.forEach(fn=>{try{fn()}catch{}});return}
    add(result,'p','hint','Each viewer shows its own existing coordinates in its own orientation. RMSD and the excluded pairs come from the server-side sequence alignment and superposition; the preview does not apply that transform to the drawings.');
    compareCleanup=()=>{cleanup.forEach(fn=>{try{fn()}catch{}})};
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
    const c=active={key,protein,model,chain,letter,residue,confidence,source:s.source,positions,end,accession:s.accession,
      // Only a position this model has mapped to the canonical sequence. An experimental file with unmapped
      // numbering leaves this 0, and the residue index is simply not offered rather than offered wrongly.
      seqPosition:it.sequenceIndex!=null?Number(it.sequenceIndex):0,
      modelId:s.source==='af'?(s.selectedModelId||s.accession):''};
    $('searchTools').hidden=true;$('inspect').hidden=false;$('inspect').parentNode.scrollTop=0;
    $('dismissReview').onclick=dismiss;
    $('modelRef').textContent=({af:'Predicted',pdb:'PDB',fold:'ESMFold2'})[s.source]+' / '+(model||'Temporary model');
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