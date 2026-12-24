// Keep the search controls mounted while the dashboard and the 3D view redraw.
const LabPicker=(()=>{
  'use strict';
  function create({read,pdb,acc,select,preview,restore}){
    const $=id=>document.getElementById(id);
    const input=$('targetQuery'),list=$('targetMatches'),source=$('labSource');
    const notice=text=>$('targetNotice').textContent=text;
    let debounce,request=0,active=-1,accession='',current='';
    function close(){
      clearTimeout(debounce);request++;active=-1;
      list.replaceChildren();list.hidden=true;
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
    }
    function reset(){close();input.value='';notice('')}
    function open(id,linked=''){
      close();notice('');
      if(select(id,linked))input.value='';
      else source.value=current;
    }
    function highlight(i){
      const options=[...list.children];
      active=(i+options.length)%options.length;
      options.forEach((o,j)=>o.setAttribute('aria-selected',String(j===active)));
      input.setAttribute('aria-activedescendant',options[active].id);
      options[active].scrollIntoView({block:'nearest'});
    }
    async function suggest(q,ticket){
      try{
        const hits=await read('/api/structures/search?q='+encodeURIComponent(q));
        if(ticket!==request)return;
        for(const item of hits){
          if(!acc(item.accession))continue;
          const b=Shell.el('button');b.type='button';b.id='targetHit'+list.childElementCount;
          b.setAttribute('role','option');
          b.append(Shell.el('strong','',item.name||item.accession),
            Shell.el('span','',[item.accession,item.gene,item.organism,item.length+' aa',item.pdbCount+' PDB structures'].filter(Boolean).join(' \u00b7 ')));
          b.onmousedown=e=>e.preventDefault();
          b.onclick=()=>open(item.accession);
          list.append(b);
        }
        list.hidden=!list.childElementCount;
        input.setAttribute('aria-expanded',String(!list.hidden));
        notice(list.hidden?'No UniProt matches. Press Enter to look up a structure ID.':'');
      }catch{if(ticket===request)notice('Search unavailable. Try a PDB ID or a local file.')}
    }
    async function resolve(){
      if(active>=0){list.children[active].click();return}
      close();
      const q=input.value.trim(),id=q.toUpperCase(),ticket=request;
      if(!q){input.focus();notice('Enter a protein name or identifier.');return}
      notice('Looking up the structure\u2026');
      try{
        const data=await read('/api/structures/resolve?q='+encodeURIComponent(q));
        if(ticket!==request)return;
        const match=data.uniprot||data.best?.id||data.pdbIds?.[0];
        if(!match)throw Error();
        open(match);
      }catch{
        if(ticket!==request)return;
        if(pdb(id)||acc(id))open(id);
        else notice('Could not resolve this search. Check the name or select a UniProt match.');
      }
    }
    input.oninput=()=>{
      close();notice('');
      const q=input.value.trim(),ticket=request;
      if(q.length>=2)debounce=setTimeout(()=>suggest(q,ticket),300);
    };
    input.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Enter'){e.preventDefault();resolve()}
      if(e.key==='Escape'){e.preventDefault();close();notice('')}
      if(!list.hidden&&['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault();highlight(e.key==='ArrowDown'?active+1:active<0?-1:active-1);
      }
    };
    $('resolveTarget').onclick=resolve;
    $('targetSearch').addEventListener('focusout',e=>{
      if(!$('targetSearch').contains(e.relatedTarget))close();
    });
    document.addEventListener('pointerdown',e=>{
      if(!$('targetSearch').contains(e.target)&&!list.hidden)close();
    });
    for(const [id,name] of [['1LYZ','Lysozyme'],['P04637','p53 (AlphaFold)'],['1UBQ','Ubiquitin'],['2LZM','T4 lysozyme']]){
      const chip=Shell.el('button','btn',id+' \u00b7 '+name);
      chip.type='button';chip.onclick=()=>open(id);
      $('targetExamples').querySelector('.v-row').append(chip);
    }
    source.onchange=()=>open(source.value,accession);
    $('openLocal').onclick=()=>$('labUpload').click();
    if($('previewFile'))$('previewFile').onclick=$('openLocal').onclick;
    $('closeLocal').onclick=restore;
    $('labUpload').onchange=e=>{
      const file=e.target.files[0];e.target.value='';
      if(!file)return;
      close();const ticket=request;
      function fail(message){
        if(ticket!==request)return;
        notice(message);if($('fileStatus'))$('fileStatus').textContent=message;
      }
      if(file.size>LabReview.previewLimit||!/\.(pdb|ent)$/i.test(file.name))return fail('Choose a .pdb or .ent file up to 12 MB.');
      const reader=new FileReader();
      reader.onerror=()=>fail('Could not read this file.');
      reader.onload=()=>{
        if(ticket!==request)return;
        try{
          const text=LabReview.coordinates(reader.result,true);
          const model=LabMath.parse(text);
          if(!model.chains.size)throw Error('No readable protein chains in this file.');
          reset();preview({name:file.name,text,model});
        }catch(err){fail(err.message)}
      };
      reader.readAsText(file);
    };
    function update(v,meta,local,stage){
      current=v.pdbId||v.uniprotAccession||'';
      accession=v.uniprotAccession;
      $('labPicker').hidden=stage!==0;
      $('targetSearch').hidden=!!local;
      $('targetExamples').hidden=!!current||!!local;
      $('localPreview').hidden=!local;
      $('localName').textContent=local?.name||'';
      $('structureControls').hidden=!current&&!local;
      $('targetIds').hidden=!!local;
      $('currentPdb').textContent=v.pdbId||'\u2014';
      $('currentAcc').textContent=accession||'\u2014';
      source.replaceChildren();
      if(local)source.add(new Option('Local file',''));
      if(accession)source.add(new Option('AlphaFold / '+accession,accession));
      const ids=new Set([v.pdbId,...(meta?.pdbIds||[])].filter(pdb));
      for(const id of ids)source.add(new Option('PDB / '+id,id));
      source.value=current;source.disabled=source.length<2;
    }
    return {reset,update};
  }
  return {create};
})();
