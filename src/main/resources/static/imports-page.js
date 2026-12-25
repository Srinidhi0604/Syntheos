async function refresh(){try{const r=await fetch('/api/import-status');if(!r.ok)throw new Error();const papers=await r.json();const body=document.getElementById('rows');body.replaceChildren();for(const p of papers){const tr=document.createElement('tr');for(const value of [p.title,p.doi,p.metadataVerified?'Verified':'Unverified',p.abstractText?'Available':'Missing',p.conclusionText?'Available':'Needs PDF',p.retrievalStatus+(p.citationWarning?' · '+p.citationWarning:''),p.extractionMode]){const td=document.createElement('td');td.textContent=value;tr.append(td)}body.append(tr)}const pending=papers.filter(p=>p.retrievalStatus==='Queued'||p.retrievalStatus.startsWith('Retrieving')||p.extractionMode==='Queued AI extraction'||p.extractionMode==='Extracting with local AI').length;document.getElementById('progress').textContent=`${papers.length} papers · ${pending} pending · ${papers.filter(p=>p.abstractText).length} abstracts · ${papers.filter(p=>p.conclusionText).length} conclusions`;if(pending)setTimeout(refresh,5000)}catch(e){document.getElementById('progress').textContent='Connection interrupted. Reload to check retrieval status.'}}refresh();

// The one drop box. The server sorts the files; this only shows what each one will be read as.
(()=>{
  const form=document.getElementById('addForm'),input=document.getElementById('files'),dois=document.getElementById('dois'),list=document.getElementById('fileList'),paired=document.getElementById('pairedRow'),send=form.querySelector('[type=submit]');
  const refs='Reference list from Zotero, Mendeley or EndNote',kinds={pdf:'PDF',bib:refs,ris:refs,txt:'List of DOIs or BibTeX',xlsx:'Spreadsheet'};
  const kind=file=>file.name.split('.').pop().toLowerCase();
  const keep=files=>{const data=new DataTransfer();files.forEach(file=>data.items.add(file));input.files=data.files;show()};
  function show(){
    const files=[...input.files];
    list.replaceChildren(...files.map((file,i)=>{
      const row=Shell.el('li'),remove=Shell.el('button','icon');
      remove.type='button';remove.title='Remove';remove.setAttribute('aria-label','Remove '+file.name);remove.append(Shell.icon('close'));
      remove.onclick=()=>{keep(files.filter(f=>f!==file));(list.querySelectorAll('button')[Math.min(i,files.length-2)]||input).focus()};
      row.append(Shell.el('span',null,file.name),Shell.el('small',kinds[kind(file)]?null:'bad',kinds[kind(file)]||'This type cannot be read'),remove);
      return row;
    }));
    const has=(...types)=>files.some(file=>types.includes(kind(file)));
    paired.hidden=!(has('pdf')&&(dois.value.trim()||has('bib','ris','txt')));
    if(paired.hidden)paired.firstElementChild.checked=false;
  }
  input.addEventListener('change',show);dois.addEventListener('input',show);show();
  let depth=0;
  form.addEventListener('dragenter',()=>{depth++;form.classList.add('over')});
  form.addEventListener('dragleave',()=>{if(!--depth)form.classList.remove('over')});
  form.addEventListener('dragover',e=>e.preventDefault());
  form.addEventListener('drop',e=>{
    e.preventDefault();depth=0;form.classList.remove('over');
    if(e.dataTransfer.files.length)return keep([...input.files,...e.dataTransfer.files]);
    dois.value=[dois.value.trim(),e.dataTransfer.getData('text').trim()].filter(Boolean).join('\n');show();
  });
  form.addEventListener('submit',()=>{send.disabled=true;send.lastElementChild.textContent='Adding papers…'});
  addEventListener('pageshow',()=>{send.disabled=false;send.lastElementChild.textContent='Add papers';show()});
})();
