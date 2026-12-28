window.Intelligence=(()=>{
  'use strict';
  const box=document.getElementById('intelligence'),cache=new Map();
  let current,serial=0;
  function add(parent,tag,text,cls){
    const el=document.createElement(tag);if(cls)el.className=cls;
    el.textContent=text||'';parent.append(el);return el;
  }
  function link(parent,text,url){
    const a=add(parent,'a',text);a.href=url;return a;
  }
  function button(parent,text,fn){
    const b=add(parent,'button',text,'btn');b.type='button';b.onclick=fn;return b;
  }
  function disclosure(parent,title,expanded=false){
    const d=add(parent,'details');d.open=expanded;add(d,'summary',title);return d;
  }
  async function get(url){
    const res=await fetch(url,{cache:'no-store'});
    if(!res.ok)throw Error('Data unavailable');return res.json();
  }
  function read(id,refresh=false){
    if(refresh)cache.delete(id);
    if(!cache.has(id))cache.set(id,get('/api/structures/entry/'+encodeURIComponent(id)+'/passages')
      .catch(e=>{cache.delete(id);throw e}));
    return cache.get(id);
  }
  /** The claim graph and the living review diffs. Both rebuild on the server when the saved papers have moved. */
  function claims(id,params){
    const q=new URLSearchParams(Object.entries(params||{}).filter(([,v])=>v!==''&&v!=null));
    return get('/api/claims/'+encodeURIComponent(id)+(q.toString()?'?'+q:''));
  }
  function diffs(id){return get('/api/claims/'+encodeURIComponent(id)+'/diffs')}
  /** Every indexed sentence for one canonical sequence position, and where it sits in {@code model}. */
  function residue(id,position,model){
    const q=model?'?model='+encodeURIComponent(model):'';
    return get('/api/claims/'+encodeURIComponent(id)+'/residue/'+encodeURIComponent(position)+q);
  }
  /** One stream for the whole page: the library's own change events, so a newly ingested paper refreshes views in place. */
  let stream;const watchers=new Set();
  function onLibraryChange(fn){
    watchers.add(fn);
    if(!stream&&window.EventSource){
      stream=new EventSource('/api/claims/events');
      // The browser reconnects an EventSource by itself; a dropped stream must not break the page.
      stream.addEventListener('changed',e=>{if(e.data!=='ready')for(const w of watchers)try{w()}catch{}});
    }
    return ()=>watchers.delete(fn);
  }
  /** Text → 3D: pointing at or focusing a source snippet shows its residue in the viewer, without changing the selection. */
  function linkResidue(el,position){
    if(!(Number(position)>0))return el;
    el.dataset.position=position;
    el.classList.add('residue-linked');
    el.addEventListener('mouseenter',()=>window.ProteinFocus?.peek(position));
    el.addEventListener('mouseleave',()=>window.ProteinFocus?.clear());
    el.addEventListener('focusin',()=>window.ProteinFocus?.peek(position));
    el.addEventListener('focusout',()=>window.ProteinFocus?.clear());
    return el;
  }
  function cite(parent,p){
    const item=add(parent,'article');
    add(item,'strong',p.title||'Untitled source');
    add(item,'small',[p.year,p.source,p.field].filter(Boolean).join(' · '));
    if(p.quote||p.excerpt)add(item,'blockquote',p.quote||p.excerpt);
    if(/^10\.\d+\//.test(p.doi)){
      const a=link(item,p.doi,'https://doi.org/'+p.doi);a.target='_blank';a.rel='noopener';
    }
    return item;
  }
  function locationFor(r,id){
    return '/app/proteins?'+new URLSearchParams({id:r.protein,source:r.source,model:r.model,pdb:r.model,
      chain:r.chain,letter:r.letter,residue:r.residue,end:r.end||'',project:id});
  }
  function clear(){
    serial++;current=null;if(box){box.hidden=true;box.replaceChildren()}
  }
  function open(s,select){
    clear();
    if(!s.accession&&!s.pdbId)return;
    current={s,select};refresh();
  }
  async function refresh(){
    if(!current)return;
    document.querySelectorAll('#strip .has-passage').forEach(el=>el.classList.remove('has-passage'));
    const {s,select}=current,n=++serial,id=s.accession||s.pdbId,d=s.details;
    box.hidden=false;box.replaceChildren();
    add(box,'small','PROTEIN INTELLIGENCE  /  '+id);
    add(box,'h3',s.name);
    add(box,'p',[d.gene,d.organism,d.length&&d.length+' aa'].filter(Boolean).join(' · '));
    const metrics=add(box,'div','','intel-metrics');
    const meanPlddt=d.alphaFold?.mean??s.modelMeta?.confidence?.mean??s.modelMeta?.metric?.meanPlddt;
    for(const [value,label] of [[Number.isFinite(meanPlddt)?Number(meanPlddt).toFixed(1):'—','Mean pLDDT'],[(d.pdbIds||[]).length,'PDB entries'],['…','Papers'],['…','Notes']]){
      const m=add(metrics,'div');add(m,'b',String(value));add(m,'small',label);
    }
    const counts=metrics.querySelectorAll('b');
    const links=add(box,'div','','intel-links');
    link(links,'Start project','/app/protein-research?'+new URLSearchParams({protein:id,source:s.source}));
    link(links,'Research agent','/app/agent?'+new URLSearchParams({q:'Review published evidence and limitations for '+s.name+' ('+id+').'}));
    button(links,'Refresh',()=>{cache.delete(id);refresh()});
    const models=disclosure(box,'Structures and provenance');
    const version=s.text?.match(/MODEL VERSION\s+([0-9.]+)/i)?.[1];
    add(models,'p',s.source==='pdb'?'Displaying PDB '+s.pdbId:s.source==='af'?'Predicted structure · '+(version?'version '+version:'version unavailable'):'No model loaded');
    if(s.source==='pdb')link(models,'RCSB · '+s.pdbId,'https://www.rcsb.org/structure/'+s.pdbId);
    if(s.accession)link(models,'UniProt · '+id,'https://www.uniprot.org/uniprotkb/'+id);
    if(meanPlddt!=null||s.modelMeta){const purl=s.modelMeta?.provenance?.sourceRecordUrl;if(!purl||/^https:\/\/alphafold\.ebi\.ac\.uk\//.test(purl))link(models,'Prediction source ↗',purl||'https://alphafold.ebi.ac.uk/entry/'+id)}
    if((d.pdbIds||[]).length){
      const menu=add(models,'select');menu.setAttribute('aria-label','Experimental structure');
      d.pdbIds.forEach(x=>menu.add(new Option(x,x)));menu.value=s.pdbId||d.pdbIds[0];
      button(models,'View PDB',()=>{if(s.accession){const ctl=document.getElementById('pdbSelect');ctl.value=menu.value;ctl.dispatchEvent(new Event('change'))}
        else window.open('https://www.rcsb.org/structure/'+id,'_blank','noopener')});
    }
    const lab=add(box,'div'),papers=add(box,'div');
    lab.textContent='Loading projects…';
    get('/api/protein-projects/overview/'+id).then(list=>{
      if(serial!==n)return;
      lab.replaceChildren();counts[3].textContent=list.reduce((sum,p)=>sum+p.annotations.length,0);
      const projects=disclosure(lab,'Projects and annotations ('+list.length+')',!!list.length);
      if(!list.length)add(projects,'p','Select a residue to save your first note.');
      for(const p of list){
        link(projects,p.title+' · r'+p.revision,'/app/protein-research?project='+p.id);
        for(const r of p.annotations){
          const article=add(projects,'article');
          link(article,r.model+' / '+r.chain+' / '+r.letter+r.residue+(r.end?'–'+r.end:''),locationFor(r,p.id));
          add(article,'p',r.note);add(article,'small',r.kind+' · '+new Date(r.recorded).toLocaleDateString());
        }
      }
    }).catch(()=>{lab.textContent='Projects unavailable. Refresh to retry.';counts[3].textContent='—'});
    counts[2].textContent='—';
    if(!s.accession){add(papers,'p','Open a UniProt ID to match saved publications.');return}
    papers.textContent='Checking saved literature…';
    try{
      const data=await read(id);if(serial!==n)return;
      counts[2].textContent=data.publications.length;papers.replaceChildren();
      const group=disclosure(papers,'Related literature ('+data.publications.length+')',true);
      add(group,'p',data.papersRead+' saved papers checked. Name matches need review.');
      const bySite=new Map();
      for(const p of data.pins){
        const i=s.source==='af'&&select?s.stripItems.findIndex(x=>Number(x.resi)===p.position&&x.letter===p.variant[0]):-1;
        if(i<0)continue;
        bySite.set(i,(bySite.get(i)||0)+1);
        document.querySelector('#strip [data-i="'+i+'"]')?.classList.add('has-passage');
      }
      for(const [index,count] of bySite){
        const x=s.stripItems[index];button(group,x.letter+x.resi+' · '+count,()=>select(index));
      }
      if(data.pins.length>=200||data.unmatched.length>=30)add(group,'p','Showing up to 200 matched passages and 30 uncertain mentions.');
      if(!data.pins.length)add(group,'p','No sequence-matched variant passages.');
      for(const p of data.publications){
        const row=disclosure(group,p.title||p.doi||'Untitled');cite(row,p);
      }
      if(data.unmatched.length){
        const u=disclosure(papers,'Uncertain mentions ('+data.unmatched.length+')');
        for(const p of data.unmatched)add(cite(u,p),'p',p.written+' · '+p.why);
      }
      if(window.EvidenceDesk)EvidenceDesk.conflicts(papers,data.pins);
    }catch{papers.textContent='Literature unavailable. Refresh to retry.'}
  }
  return {add,button,link,disclosure,read,cite,locationFor,open,clear,refresh,claims,diffs,residue,onLibraryChange,linkResidue};
})();