/* Handwritten notes: add pages, wait while they are read, check the text beside the original, then use it. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),{el,icon}=Shell,API='/api/notes';
const KINDS={hypothesis:'Hypothesis',protein:'Protein',variant:'Variant',sequence:'Sequence',test:'Planned test'};
const UNCLEAR=/\[unclear\]/gi,MAX_PAGES=20,MAX_BYTES=40*1024*1024,HOLD=1500;
const calm=matchMedia('(prefers-reduced-motion:reduce)');
let status=null,note=null,files=[];                 // the list of notes, the open note, files chosen but not sent
let parts=[],lost=[],handmade=false,chosen='';      // key parts on screen, parts whose words left the text, whether the person changed them, the chosen hypothesis
let edits=0;                                        // counts changes to the text or parts, so a tick never covers words typed after it
let trouble='';                                     // why the last button press on the waiting page did not work
let dirty=false,other=null,base='',unconfirmed=false,working='';
let page=1,zoom=1,shown='',leaving=false,ticket=0,pollTimer,saveTimer;

/* ---------- wording ---------- */
const plural=(n,word)=>n+' '+word+(n===1?'':'s');
function at(iso){
  const d=new Date(iso),time=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}),days=Math.round((new Date(d).setHours(0,0,0,0)-new Date().setHours(0,0,0,0))/864e5);
  return days===0?'at '+time:days===1?'tomorrow at '+time:'on '+d.toLocaleDateString([],{weekday:'short',day:'numeric',month:'short'})+' at '+time;
}
function left(iso){
  const s=Math.ceil((new Date(iso)-Date.now())/1000),m=Math.floor(s/60);
  return s<=0?'Continuing now…':m?`${m} min ${s%60} s`:s+' s';
}
const say=text=>{$('announce').textContent=text};
const show=(node,text)=>{node.hidden=!text;node.textContent=text||''};
const post=(path,body)=>Shell.result(API+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
const why=r=>r.data?.message||`The server answered with an error (${r.status}).`;
/** Rebuilds a part of the page only when its data changed, so polling never steals focus. */
function once(host,data,build){const key=JSON.stringify(data);if(host.dataKey===key)return;host.dataKey=key;host.replaceChildren(...build())}

/* ---------- loading ---------- */
const wanted=()=>new URLSearchParams(location.search).get('note');
const pending=n=>['queued','reading','waiting'].includes(n.status);
async function refresh(){
  clearTimeout(pollTimer);
  const mine=++ticket,id=wanted(),needNote=id&&(!note||note.status!=='ready');
  const [list,one]=await Promise.all([Shell.result(API,{cache:'no-store'}),needNote?Shell.result(API+'/'+encodeURIComponent(id),{cache:'no-store'}):null]);
  if(mine!==ticket)return;
  if(list.ok)status=list.data;
  if(one?.ok)take(one.data);
  else if(one?.status===404&&status?.signedIn){history.replaceState({},'',location.pathname);note=null;show($('addProblem'),'That note no longer exists.')}
  if(!status){show($('addProblem'),why(list)+' Trying again…');$('start').hidden=false}
  else{if(list.ok&&$('addProblem').textContent.endsWith('Trying again…'))show($('addProblem'),'');render()}
  const wait=!list.ok||(one&&!one.ok)?5000:note?(note.status==='waiting'?5000:pending(note)?1500:0):status.notes.some(pending)?5000:0;
  if(wait&&!document.hidden)pollTimer=setTimeout(refresh,wait);
}
/** Puts a note from the server on the page. A note that has just become ready fills the editor. */
function take(n){
  const before=note?.id===n.id?note:null;
  if(!before){page=1;zoom=1}
  if(before?.status!==n.status)trouble='';
  note=n;
  if(n.status==='ready'&&before?.status!=='ready')fill(n);
  if(before&&pending(before)&&!pending(n))say(n.status==='ready'?'Your notes are ready to check.':'These pages were not read. '+n.message);
}
function fill(n){
  note=n;dirty=false;other=null;handmade=false;unconfirmed=false;base=signature(n);
  $('text').value=n.text;$('title').value=n.title;$('text').scrollTop=0;chosen='';parts=[];lost=[];$('saveState').textContent='';$('partHelp').textContent='';
  adoptParts(n.parts);paintMarks();
}
function adoptParts(list){
  const isHypothesis=p=>p.kind==='hypothesis',hypotheses=list.filter(isHypothesis),id=parts.find(p=>isHypothesis(p)&&p.text===chosen)?.id;
  chosen=(hypotheses.find(p=>p.text===chosen)||id&&hypotheses.find(p=>p.id===id)||hypotheses[0])?.text||'';     // a reworded hypothesis keeps its id
  parts=list;
}

/* ---------- moving between the list and a note ---------- */
async function arrive(){
  await save();
  if(dirty&&!confirm('Your last changes are not saved. Leave them behind?')){history.pushState({},'','?note='+note.id);return}
  note=null;dirty=false;other=null;show($('addProblem'),'');
  await refresh();
}
function go(id){history.pushState({},'',id?'?note='+encodeURIComponent(id):location.pathname);return arrive()}
const plainClick=e=>!(e.metaKey||e.ctrlKey||e.shiftKey||e.button);

async function render(){
  const key=()=>!status.signedIn?'signIn':note?note.id+(note.status==='ready'):'start';
  if(leaving)return;
  if(key()===shown)return paint();
  if(shown&&!calm.matches&&!document.hidden){
    leaving=true;$('view').animate([{opacity:1},{opacity:0}],{duration:150,easing:'ease-in',fill:'forwards'});
    await new Promise(done=>setTimeout(done,150));leaving=false;
    $('view').getAnimations().forEach(a=>a.cancel());
  }
  const first=!shown;shown=key();paint();
  if(!calm.matches)$('view').animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:300,easing:'cubic-bezier(.16,1,.3,1)'});
  if(!first){const target=note?(note.status==='ready'?$('title'):$('waitTitle')):$('pageTitle');if(target.tagName!=='INPUT')target.tabIndex=-1;target.focus({preventScroll:true})}
}
function paint(){
  const signedIn=status.signedIn,ready=note?.status==='ready';
  $('signIn').hidden=signedIn;$('start').hidden=!signedIn||!!note;$('note').hidden=!signedIn||!note;
  $('noteName').hidden=$('noteActions').hidden=!note||!signedIn;$('pageTitle').classList.toggle('sr',!!note&&signedIn);
  document.title=(note&&signedIn?(note.title||'Untitled note')+(ready?'':note.status==='failed'?' · not read':' · reading'):'Handwritten notes')+' · Syntheos';
  if(!signedIn)return;
  if(!note)return paintStart();
  $('title').readOnly=!ready;if(!ready)$('title').value=note.title;
  $('waitPanel').hidden=ready;$('review').hidden=!ready;
  paintPages();ready?paintReview():paintWait();
}

/* ---------- start ---------- */
const STATES={queued:()=>'Next in line',reading:()=>'Being read now',waiting:n=>n.retryAt?'Continues '+at(n.retryAt):'Continues by itself',failed:()=>'Not read yet',ready:n=>n.confirmed?'Confirmed':'Ready to check'};
const dropHelp=$('dropHelp').textContent;
function paintStart(){
  const off=!status.reader.ready;
  $('drop').classList.toggle('off',off);$('files').disabled=off;
  $('dropTitle').textContent=off?'Reading pages is switched off':'Drop your pages here, or click to choose';
  $('dropHelp').textContent=off?status.reader.reason:dropHelp+' Page images are sent to '+status.reader.provider+' for transcription and diagram descriptions.';
  $('importNote').disabled=$('exampleNote').disabled=!!working;
  paintPicked();
  $('typeBtn').disabled=!!working;$('listTitle').hidden=!status.notes.length;
  once($('noteList'),status.notes,()=>status.notes.map(n=>{
    const li=el('li'),a=el('a');a.href='?note='+encodeURIComponent(n.id);
    a.append(el('b',null,n.title||'Untitled note'),el('span','state '+(n.confirmed?'confirmed':n.status),STATES[n.status](n)),
      el('small',null,(n.pageCount?plural(n.pageCount,'page'):'Typed')+' · changed '+new Date(n.updated).toLocaleString([],{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})));
    a.onclick=e=>{if(plainClick(e)){e.preventDefault();go(n.id)}};
    li.append(a);return li}));
}
function paintPicked(){
  $('picked').hidden=!files.length;
  once($('pickedList'),files.map(f=>[f.name,f.size,f.lastModified]),()=>files.map((f,index)=>{
    const li=el('li'),x=el('button','icon');x.type='button';x.setAttribute('aria-label','Leave out '+f.name);x.append(icon('close'));
    x.onclick=()=>{if(working)return;files=files.filter(other=>other!==f);show($('addProblem'),'');paintPicked();(files.length?$('readBtn'):$('files')).focus()};
    if(files.length>1)for(const delta of [-1,1]){
      const to=index+delta,b=el('button','btn small move',delta<0?'↑':'↓');
      b.type='button';b.disabled=to<0||to>=files.length;
      b.title=(delta<0?'Move earlier':'Move later')+' · '+f.name;
      b.setAttribute('aria-label',b.title);
      b.onclick=()=>{
        if(working)return;
        [files[index],files[to]]=[files[to],files[index]];
        paintPicked();$('pickedList').children[to].querySelector('.move:not(:disabled)')?.focus();
      };
      li.append(b);
    }
    li.append(el('span','name',(index+1)+'. '+f.name),el('span','quiet',(f.size/1048576).toFixed(1)+' MB'),x);return li}));
  const word=files.length&&files.every(f=>/\.docx$/i.test(f.name));
  const unit=files.every(f=>/\.(jpe?g|png)$/i.test(f.name))?'page':'file';       // a PDF can hold many pages
  $('readBtn').textContent=working==='upload'?'Sending your pages…':word?'Open the Word file'+(files.length>1?'s':''):`Read ${files.length===1?'this '+unit:`these ${files.length} ${unit}s`}`;
  $('readBtn').disabled=$('clearBtn').disabled=!!working;
  $('pickedNote').textContent='You can still add more pages first.';
}
function pick(list){
  if(working||!status?.signedIn||!status.reader.ready||note)return;
  const problems=[],good=[];
  for(const f of [...list].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))){
    if(/\.hei[cf]$/i.test(f.name))problems.push(`${f.name}: HEIC photos cannot be read here. Export it as JPG, or set the iPhone camera format to “Most Compatible”.`);
    else if(/\.doc$/i.test(f.name))problems.push(`${f.name}: save it as .docx in Word first.`);
    else if(!/\.(jpe?g|png|pdf|docx)$/i.test(f.name))problems.push(`${f.name}: only JPG, PNG, PDF and .docx can be read.`);
    else if(!f.size)problems.push(`${f.name} is empty.`);
    else if(!files.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))good.push(f);
  }
  const all=[...files,...good];
  if(all.length>MAX_PAGES)problems.push(`A note can hold at most ${MAX_PAGES} pages. These files were not added.`);
  else if(all.reduce((sum,f)=>sum+f.size,0)>MAX_BYTES)problems.push('Together these files are larger than 40 MB. They were not added.');
  else files=all;
  show($('addProblem'),problems.join(' '));paintPicked();
  if(files.length)$('readBtn').focus();
}
/** Runs one button's request; the page shows it as busy until it is done. */
async function work(name,job){
  if(working)return;
  const button=document.activeElement;working=name;paint();
  try{await job()}finally{working='';await render();if(document.activeElement===document.body)button.focus({preventScroll:true})}   // a disabled button drops the focus
}
$('files').onchange=e=>{pick(e.target.files);e.target.value=''};
let depth=0;
const over=on=>$('drop').classList.toggle('over',on&&!!status?.reader.ready);
addEventListener('dragenter',e=>{e.preventDefault();depth++;over(true)});
addEventListener('dragleave',()=>{if(--depth<=0){depth=0;over(false)}});
addEventListener('dragover',e=>e.preventDefault());                        // a file dropped beside the box must not replace the page
addEventListener('drop',e=>{e.preventDefault();depth=0;over(false);if(e.dataTransfer.files.length)pick(e.dataTransfer.files)});
$('clearBtn').onclick=()=>{files=[];show($('addProblem'),'');paintPicked();$('files').focus()};
$('readBtn').onclick=()=>work('upload',async()=>{
  show($('addProblem'),'');
  const data=new FormData();for(const f of files)data.append('files',f);
  opened(await Shell.result(API,{method:'POST',body:data}));
});
$('exampleNote').onclick=()=>work('example',async()=>opened(await post('/example')));
$('importNote').onclick=()=>$('bundleFile').click();
$('bundleFile').onchange=e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  if(file.size>MAX_BYTES)return show($('addProblem'),'Note packages must be under 40 MB.');
  work('import',async()=>{
    const form=new FormData();form.append('file',file);
    opened(await Shell.result(API+'/import',{method:'POST',body:form}));
  });
};
$('typeBtn').onclick=()=>work('type',async()=>opened(await post('/blank',{title:'Typed notes'})));
function opened(r){
  if(!r.ok)return show($('addProblem'),why(r));
  files=[];history.pushState({},'','?note='+encodeURIComponent(r.data.id));take(r.data);refresh();
}

/* ---------- original pages ---------- */
function paintPages(){
  const pages=note.pages;$('note').classList.toggle('no-pages',!pages.length);if(!pages.length)return;
  const now=pages.find(p=>p.number===page)||pages[0];page=now.number;
  once($('pageTabs'),[note.id,page,pages],()=>pages.map(p=>{
    const b=el('button','btn',String(p.number));b.type='button';b.setAttribute('aria-label','Page '+p.number+(p.blank?', blank':''));b.setAttribute('aria-pressed',String(p.number===page));
    b.onclick=()=>{
      turn(p.number);
      if(note.status==='ready'){
        const t=$('text'),start=t.value.search(new RegExp('^## Page '+p.number+'\\s*$','m'));
        if(start>=0){
          t.setSelectionRange(start,start);
          const range=document.createRange(),walker=document.createTreeWalker($('marks'),NodeFilter.SHOW_TEXT);
          let node,offset=start;
          while((node=walker.nextNode())){
            if(offset>node.length){offset-=node.length;continue}
            range.setStart(node,offset);range.setEnd(node,Math.min(offset+1,node.length));
            t.scrollTop+=range.getBoundingClientRect().top-$('marks').getBoundingClientRect().top-10;
            $('marks').scrollTop=t.scrollTop;break;
          }
        }
      }
      $('pageTabs').querySelector('[aria-pressed=true]').focus()};return b}));
  const img=$('pageImage'),src=`${API}/${note.id}/pages/${page}`;
  if(img.getAttribute('src')!==src){img.width=now.width;img.height=now.height;img.src=src;img.alt=`Page ${page} of ${pages.length} of your notes`}
  show($('pageBlank'),now.blank?'This page looks blank, so it was skipped.':'');
  $('stage').style.setProperty('--zoom',zoom);$('zoomFit').textContent=Math.round(zoom*100)+'%';
}
function turn(n){
  if(n===page||!note.pages.some(p=>p.number===n))return;
  page=n;paintPages();$('stage').scrollTop=0;
  const img=$('pageImage');img.classList.remove('turn');void img.offsetWidth;img.classList.add('turn');
}
function setZoom(z){
  const s=$('stage'),x=(s.scrollLeft+s.clientWidth/2)/s.scrollWidth,y=(s.scrollTop+s.clientHeight/2)/s.scrollHeight;
  zoom=Math.min(4,Math.max(.5,z));paintPages();
  s.scrollLeft=x*s.scrollWidth-s.clientWidth/2;s.scrollTop=y*s.scrollHeight-s.clientHeight/2;
}
$('zoomIn').onclick=()=>setZoom(zoom*1.25);$('zoomOut').onclick=()=>setZoom(zoom/1.25);$('zoomFit').onclick=()=>setZoom(1);
$('stage').addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();setZoom(zoom*(e.deltaY<0?1.1:1/1.1))}},{passive:false});
$('stage').onpointerdown=e=>{
  if(e.pointerType!=='mouse'||e.button||e.target===$('stage'))return;
  const s=$('stage');e.preventDefault();s.focus({preventScroll:true});s.setPointerCapture(e.pointerId);s.classList.add('dragging');
  s.onpointermove=m=>{s.scrollLeft-=m.movementX;s.scrollTop-=m.movementY};
};
$('stage').onlostpointercapture=()=>{$('stage').onpointermove=null;$('stage').classList.remove('dragging')};

/* ---------- waiting for the reading ---------- */
function paintWait(){
  const s=note.status,waiting=s==='waiting',failed=s==='failed';
  $('waitTitle').textContent={queued:'Your pages are next in line',reading:'Reading your handwriting',waiting:'Your pages are saved',failed:'These pages were not read'}[s];
  $('waitText').textContent=waiting?'The app reads them by itself, so there is nothing you need to do. You can leave this page or close it.':failed?'Your pages are saved. Try again, or type the text beside them.':'Words that are hard to read will be marked [unclear], never guessed.';
  $('countdown').hidden=!waiting||!note.retryAt;tickCountdown();
  show($('waitMessage'),trouble||note.message);
  $('retryBtn').hidden=!waiting&&!failed;$('retryBtn').textContent=working==='retry'?'Starting…':waiting?'Try now':'Try again';
  $('retryBtn').classList.toggle('primary',failed);$('retryBtn').disabled=!!working||!status.reader.ready;
  document.querySelector('[data-type-myself]').disabled=!!working;
  $('ghost').hidden=failed;$('ghost').classList.toggle('still',waiting);
}
function tickCountdown(){
  if(note?.status!=='waiting'||!note.retryAt)return;
  const soon=new Date(note.retryAt)-Date.now()<36e5,time=at(note.retryAt);
  $('countValue').textContent=soon?left(note.retryAt):'Continues '+time;$('countWhen').textContent=soon?'continues '+time+', your time':'your time';
}
setInterval(tickCountdown,1000);
const change=(name,path)=>work(name,async()=>{const id=note.id,r=await post('/'+id+path);if(note?.id!==id)return;trouble=r.ok?'':why(r);if(r.ok)take(r.data);else if(note.status==='ready')$('saveState').textContent=trouble;await refresh()});
$('retryBtn').onclick=()=>change('retry','/retry');
document.querySelector('[data-type-myself]').onclick=()=>change('typing','/type');
$('againBtn').onclick=async()=>{
  if(!confirm('Read these pages again? This replaces the text and key parts on this page.'))return;
  clearTimeout(saveTimer);await save();if(!dirty)change('again','/retry');
};

/* ---------- saving: one request at a time, later edits wait for the one before ---------- */
let chain=Promise.resolve(),saving=false;
const inTurn=job=>chain=chain.then(job,job);
const signature=n=>JSON.stringify([n.title,n.text,n.parts.map(p=>[p.kind,p.text])]);
const send=(method,path,body)=>Shell.result(API+'/'+note.id+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function edited(content){
  dirty=true;
  if(content){edits++;unconfirmed||=note.confirmed;note.confirmed=false}
  $('saveState').textContent='Not saved yet';clearTimeout(saveTimer);saveTimer=setTimeout(save,700);paintReview();
}
const save=()=>{clearTimeout(saveTimer);return inTurn(saveAll)};
async function saveAll(){
  while(dirty&&!other&&note){
    dirty=false;saving=true;$('saveState').textContent='Saving…';
    const r=await send('PUT','',{revision:note.revision,title:$('title').value.trim()||'Untitled note',text:$('text').value,parts:handmade||lost.length?[...parts,...lost]:null});
    saving=false;
    if(r.ok){adopt(r.data);if(!dirty)$('saveState').textContent='Saved'}
    else{
      dirty=true;
      if(r.status===409){
        const latest=await Shell.result(API+'/'+note.id,{cache:'no-store'});
        if(latest.ok&&latest.data.revision!==note.revision){
          // Only the revision moved, not what is written: carry on with ours.
          if(signature(latest.data)===base||latest.data.text===$('text').value&&latest.data.title===$('title').value.trim()){note.revision=latest.data.revision;base=signature(latest.data);continue}
          other=latest.data;$('saveState').textContent='Not saved';break;
        }
      }
      $('saveState').textContent='Not saved. '+why(r);
      if(!r.status||r.status>=500)saveTimer=setTimeout(save,5000);
      break;
    }
  }
  if(note&&status&&shown===note.id+true)paintReview();
}
/** Takes the server's answer without touching anything typed since the request left. */
function adopt(n){
  base=signature(n);
  if(dirty){note.revision=n.revision;return}
  // Half-typed words must not cost a key part: keep the ones that fell out and offer them again with the next save.
  lost=[...parts,...lost].filter((p,i,all)=>p.id&&all.findIndex(q=>q.id===p.id)===i&&!n.parts.some(q=>q.id===p.id||q.kind===p.kind&&q.text===p.text));
  note=n;adoptParts(n.parts);
}
$('keepMine').onclick=()=>{note.revision=other.revision;base=signature(other);other=null;save();$('text').focus()};
$('useOther').onclick=()=>{fill(other);render();$('text').focus()};
addEventListener('beforeunload',e=>{if(dirty||saving){if(dirty)save();e.preventDefault();e.returnValue=''}});

/* ---------- review ---------- */
function sourceLine(){
  if(note.reusedFrom)return`You read these pages before, in “${note.reusedFrom}”, so the text was ready at once.`;
  if(note.readBy==='import')return 'Imported copy · Check the saved text and diagram descriptions against the pages.';
  if(note.readBy.startsWith('agnes-'))return 'Read by Agnes · Check the text and diagram descriptions against each page.';
  return{handwriting:'Read from your handwriting. Check it against the page.',you:'Typed by you','Word file':'Text from your Word file'}[note.readBy]||'';
}
// Only explicit identifiers produce links. Never pass the transcript or private note ID.
function showReferences(text){
  const host=$('noteReferences');
  const ids=[...new Set(Array.from(text.matchAll(/\bPDB\s+(?:ID\s*)?[:#]?\s*([1-9][a-z0-9]{3})\b/ig),m=>m[1].toUpperCase()))].slice(0,4);
  const doi=text.match(/\bDOI\s*:?\s*(10\.\d{4,9}\/[a-z0-9._;()\/-]{1,150})/i)?.[1].replace(/[.;]+$/,'');
  host.hidden=!ids.length&&!doi;
  once(host,[ids,doi],()=>{
    const links=[];
    const add=(name,url)=>{
      const a=el('a','btn small',name+' ↗');
      a.href=url;a.target='_blank';a.rel='noopener noreferrer';links.push(a);
    };
    if(doi)add('Paper','https://doi.org/'+doi);
    for(const id of ids){
      add(id+' in 3D','/app/proteins?source=pdb&id='+id);
      add(id+' in Workpad','/app/workpad?pdb='+id);
      add(id+' in Protein Lab','/app/protein-research?pdb='+id+'&stage=3');
    }
    return links;
  });
}
function paintReview(){
  showReferences($('text').value);
  const text=$('text').value,unclear=(text.match(UNCLEAR)||[]).length,agent=status.agent,gap=/\[unclear\]/i.test(chosen),ok=note.confirmed&&!other&&!working;
  show($('source'),sourceLine());show($('remark'),note.message);$('conflict').hidden=!other;
  $('unclearCount').textContent=unclear?`${unclear} still marked [unclear]`:text.trim()?'Nothing is marked unclear':'';$('nextUnclear').hidden=!unclear;
  const gone=lost.length||note.dropped;$('dropped').hidden=!gone;
  once($('dropped'),[gone,lost],()=>{
    const out=[`${plural(gone,'key part')} left out, because the words are not in the text exactly as written${lost.length?': '+lost.map(p=>`“${p.text}”`).join(', '):''}. Put the words back in the text, or select the right ones and label them. `];
    if(lost.length){const b=el('button','btn small','Leave out');b.type='button';b.onclick=()=>{lost=[];note.dropped=0;paintReview();$('text').focus({preventScroll:true})};out.push(b)}
    return out});
  once($('parts'),[parts,chosen],paintParts);
  $('runs').hidden=!note.runs.length;
  once($('runList'),note.runs,()=>note.runs.map(r=>{const li=el('li'),a=el('a',null,r.question);a.href='/app/agent?session='+encodeURIComponent(r.id);li.append(a);return li}));
  $('againBtn').hidden=note.pages.every(p=>p.blank)||!status.reader.ready;$('againBtn').disabled=!!working||!!other;
  if(working!=='confirm')$('confirm').checked=note.confirmed;$('confirm').disabled=!text.trim()||!!other||!!working&&working!=='confirm';
  $('sendBtn').disabled=!ok||!chosen||!agent.ready||gap;$('mode').disabled=$('sendBtn').disabled;$('shareNote').disabled=$('mdBtn').disabled=$('padBtn').disabled=!ok;
  $('sendBtn').querySelector('span').textContent=working==='send'?'Sending…':'Send to agent';
  const reason=other?'Choose which version to keep first.':!text.trim()?'Add some text first.':
    !note.confirmed?(unconfirmed?'You changed the notes, so tick the box again to use them.':'Tick the box when the text is right. That turns these on.')+(unclear?` ${plural(unclear,'word')} still marked [unclear].`:''):
    !agent.ready?agent.reason:!chosen?'To send, first pick a hypothesis under Key parts.':gap?'To send, first replace [unclear] in the picked hypothesis.':'The agent researches the picked hypothesis. Your notes go along as background.';
  if($('why').textContent!==reason)$('why').textContent=reason;
}
function paintParts(){
  if(!parts.length)return[el('p','quiet','None yet. Select words in the text, then press “Use as hypothesis” or another label.')];
  const order=Object.keys(KINDS),out=[];
  for(const p of [...parts].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind))){
    const row=el('div','part'),words=el(p.kind==='hypothesis'?'label':'span',p.kind==='hypothesis'?'':'words');
    if(p.kind==='hypothesis'){
      const radio=el('input');radio.type='radio';radio.name='hypothesis';radio.checked=p.text===chosen;
      radio.onchange=()=>{chosen=p.text;paintReview();$('parts').querySelector('input:checked').focus()};
      words.append(radio,el('span','words',p.text));
    }else words.textContent=p.text;
    const x=el('button','icon');x.type='button';x.title='Remove';x.setAttribute('aria-label',`Remove ${KINDS[p.kind].toLowerCase()}: ${p.text}`);x.append(icon('close'));
    x.onclick=()=>{handmade=true;lost=lost.filter(q=>q.id!==p.id);adoptParts(parts.filter(q=>q!==p));$('partHelp').textContent='Removed from the key parts. The text is unchanged.';edited(true);$('text').focus({preventScroll:true})};
    row.append(el('span','tag',KINDS[p.kind]),words,x);out.push(row);
  }
  if(!chosen)out.unshift(el('p','quiet','No hypothesis yet. Select one in the text and press “Use as hypothesis”.'));
  return out;
}
/** The layer behind the text box: same text, invisible, with [unclear] highlighted. */
function paintMarks(){
  const text=$('text').value,out=[];let from=0;
  for(const m of text.matchAll(UNCLEAR)){out.push(text.slice(from,m.index),el('mark',null,m[0]));from=m.index+m[0].length}
  $('marks').replaceChildren(...out,text.slice(from)+'\n');$('marks').scrollTop=$('text').scrollTop;
}
function followPage(position){
  const heads=[...$('text').value.slice(0,position).matchAll(/^## Page (\d+)/gm)];
  if(heads.length)turn(Number(heads.at(-1)[1]));
}
$('text').oninput=()=>{paintMarks();edited(true)};
$('text').onscroll=()=>{$('marks').scrollTop=$('text').scrollTop};
$('text').onclick=()=>followPage($('text').selectionStart);
$('title').oninput=()=>edited(false);
$('nextUnclear').onclick=()=>{
  const t=$('text'),all=[...t.value.matchAll(UNCLEAR)];if(!all.length)return;
  const i=Math.max(0,all.findIndex(m=>m.index>=t.selectionEnd)),m=all[i],mark=$('marks').querySelectorAll('mark')[i];
  t.focus({preventScroll:true});t.setSelectionRange(m.index,m.index+m[0].length);t.scrollTop=mark.offsetTop-t.clientHeight/2;
  followPage(m.index+1);
};
for(const b of document.querySelectorAll('[data-kind]'))b.onclick=()=>{
  const t=$('text'),kind=b.dataset.kind,words=t.value.slice(t.selectionStart,t.selectionEnd).trim();
  if(!words){$('partHelp').textContent='Select the words in the text first, then press this again.';return}
  if(parts.some(p=>p.kind===kind&&p.text===words)){$('partHelp').textContent='That is already a key part.';return}
  handmade=true;if(kind==='hypothesis')chosen=words;
  adoptParts([...parts,{kind,text:words}]);$('partHelp').textContent=`Added as ${KINDS[kind].toLowerCase()}.`;edited(true);
};

/* ---------- confirm, then use ---------- */
$('confirm').onchange=()=>work('confirm',async()=>{
  const confirmed=$('confirm').checked,before=edits;await save();
  if(dirty||other)return;
  if(edits!==before){unconfirmed=true;return}
  await inTurn(async()=>{
    const r=await send('POST','/confirm',{revision:note.revision,confirmed});
    if(r.ok){if(!dirty)unconfirmed=false;adopt(r.data)}
    else if(r.status===409)dirty=true;        // the save that follows sorts out which version counts
    else $('saveState').textContent=why(r);
  });
  await save();
});
const useNote=(name,job)=>work(name,async()=>{await save();if(dirty||other||!note.confirmed)return;await job(parts.find(p=>p.kind==='hypothesis'&&p.text===chosen)?.id)});
$('sendBtn').onclick=()=>useNote('send',async part=>{
  const r=await send('POST','/send',{revision:note.revision,part,mode:$('mode').value});
  if(r.ok){location.href=r.data.url;await new Promise(()=>{})}      // stays "Sending…" until the agent page opens
  note.message=why(r);$('remark').scrollIntoView({block:'nearest'});
});
$('shareNote').onclick=()=>useNote('bundle',async()=>{
  try{
    const response=await fetch(API+'/'+note.id+'/bundle?revision='+note.revision);
    if(!response.ok)throw Error();
    const link=el('a');link.href=URL.createObjectURL(await response.blob());link.download='syntheos-note.zip';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch{$('saveState').textContent='Export failed. Check for newer edits and retry.'}
});
$('mdBtn').onclick=()=>useNote('download',async part=>{
  const a=el('a');a.href=`${API}/${note.id}/notes.md`+(part?'?part='+encodeURIComponent(part):'');a.download='';document.body.append(a);a.click();a.remove();
});
$('padBtn').onclick=()=>useNote('workpad',async()=>{
  // Page headings are ours, not the researcher's: the Workpad would look "Page 1" up as a protein.
  try{sessionStorage.setItem('syntheos.notes.workpad',$('text').value.replace(/^## Page \d+\s*$/gm,'').trim());location.href='/app/workpad'}
  catch{note.message='This browser would not hand the text over. Copy it into the Workpad instead.'}
});
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});

/* ---------- hold to delete ---------- */
{
  const b=$('deleteBtn');let timer=0;
  const label=text=>{b.querySelector('.hold-label').textContent=text;b.querySelector('.hold-fill').dataset.label=text};   // the red layer carries its own white copy
  const start=()=>{
    if(timer||b.disabled||!note)return;
    b.classList.add('holding');label('Keep holding…');say('Keep holding to delete.');
    timer=setTimeout(remove,HOLD);
  };
  const stop=()=>{
    if(!timer)return;
    clearTimeout(timer);timer=0;b.classList.remove('holding');label('Hold to delete');say('Not deleted. Hold for one and a half seconds to delete.');
  };
  async function remove(){
    timer=0;b.disabled=true;label('Deleting…');clearTimeout(saveTimer);clearTimeout(pollTimer);ticket++;
    const id=note.id,r=await inTurn(()=>Shell.result(API+'/'+id,{method:'DELETE'}));
    b.disabled=false;b.classList.remove('holding');label('Hold to delete');
    if(!r.ok){$('saveState').textContent='Not deleted. '+why(r);say('Not deleted.');refresh();return}
    dirty=false;other=null;note=null;history.replaceState({},'',location.pathname);await refresh();say('Note deleted.');
  }
  b.onpointerdown=e=>{if(e.button||!e.isPrimary)return;if(e.target.hasPointerCapture(e.pointerId))e.target.releasePointerCapture(e.pointerId);start()};   // touch captures the pointer, which would hide leaving the button
  for(const end of ['pointerup','pointercancel','pointerleave','blur'])b.addEventListener(end,stop);
  b.oncontextmenu=e=>e.preventDefault();
  b.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!e.repeat)start()}else if(e.key==='Escape')stop()};
  b.onkeyup=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();stop()}};
  b.onclick=e=>{if(!e.detail)say('To delete, hold Enter or Space for one and a half seconds.')};
}

$('backLink').onclick=e=>{if(plainClick(e)){e.preventDefault();go()}};
addEventListener('popstate',arrive);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden){refresh();return}
  clearTimeout(pollTimer);
  if(dirty&&!other)save();
});
refresh();
})();
