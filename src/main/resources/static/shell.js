// App shell: the shared page helpers (Shell.icon, Shell.el) and the remembered sidebar state. Loaded in <head>, before the deferred page scripts,
// so the saved sidebar state applies before the first paint.
(function(){
  const KEY='evidencelab.sidebar',root=document.documentElement,SVG='http://www.w3.org/2000/svg';
  // Helpers every page script uses, so none of them keeps its own copy.
  window.Shell={
    /** A line icon from /icons.svg, drawn by .i in app.css. */
    icon(name){const svg=document.createElementNS(SVG,'svg'),use=document.createElementNS(SVG,'use');svg.setAttribute('class','i');use.setAttribute('href','/icons.svg#'+name);svg.append(use);return svg},
    /** A new element with an optional class and text. */
    el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n},
    /** A URL fit for an href, or '' when it is not an http(s) link. Prefix allowlist, case-insensitive, value not rewritten.
     *  Mirror of SafeUrl.webLink (Java). Must give '': javascript:x, JaVaScRiPt:x, '  javascript:x', 'java\tscript:x', data:..., vbscript:x, file:///..., //evil/x, null, '', '   '.
     *  Must pass unchanged: https://www.nature.com/a, http://example.org/a.pdf, HTTPS://EXAMPLE.ORG/A. */
    /** Fetch + parse, never throws on HTTP failure: {ok,status,data}. For pages that branch on status (404, 400, 429, 503). data.message carries the server's message. */
    async result(url,options){
      let r;try{r=await fetch(url,options)}catch{return{ok:false,status:0,data:{message:'The server could not be reached.'}}}
      let data=null;try{data=await r.json()}catch{}
      return{ok:r.ok,status:r.status,data};
    },
    /** Fetch + parse, THROWS Error(message) on a non-2xx response (error.status and error.data are set). The message is the server's detail/message, else 'Request failed (status)'.
     *  Pages that use this rely on a window 'unhandledrejection' handler (see library.js) or a try/catch to show the message: without one, a failure is silent. */
    async request(url,options){
      const r=await Shell.result(url,options);
      if(!r.ok){const e=new Error(r.data?.detail||r.data?.message||(r.status?`Request failed (${r.status})`:'The server could not be reached.'));e.status=r.status;e.data=r.data;throw e}
      return r.data;
    },
    /** Loads a script once and resolves when it has run; for heavy vendor files that few pages need. */
    script(src){return Shell._scripts[src]||=new Promise((ok,fail)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>{delete Shell._scripts[src];fail(new Error('Could not load '+src))};document.head.append(s)})},
    _scripts:{},
    /** Vega and Vega-Lite, loaded on first chart. */
    vega(){return Shell._vega||=Shell.script('/vendor/vega.min.js').then(()=>Shell.script('/vendor/vega-lite.min.js'))},
    webLink(raw){const s=String(raw==null?'':raw).trim().toLowerCase();return s.startsWith('http://')||s.startsWith('https://')?String(raw).trim():''}
  };
  try{if(localStorage.getItem(KEY)==='collapsed')root.classList.add('side-collapsed')}catch{}
  document.addEventListener('DOMContentLoaded',()=>{
    const tools=document.getElementById('toolsToggle');
    if(tools)tools.addEventListener('click',()=>{const g=tools.closest('.side-group');tools.setAttribute('aria-expanded',String(g.classList.toggle('open')));g.scrollIntoView({block:'nearest'})});
    document.querySelector('.side-sub a.active')?.scrollIntoView({block:'nearest'});
    const toggle=document.getElementById('sideToggle');if(!toggle)return;
    const sync=()=>{const collapsed=root.classList.contains('side-collapsed');toggle.setAttribute('aria-expanded',String(!collapsed));toggle.title=toggle.ariaLabel=collapsed?'Expand sidebar':'Collapse sidebar'};
    toggle.addEventListener('click',()=>{root.classList.toggle('side-collapsed');try{localStorage.setItem(KEY,root.classList.contains('side-collapsed')?'collapsed':'open')}catch{}sync()});
    sync();
  });

  /* Command palette: Cmd+K or Ctrl+K, or the Jump to button in the sidebar. Pages, recent research sessions, and two typed actions. */
  document.addEventListener('DOMContentLoaded',()=>{
    const {icon,el}=window.Shell;let box=null,items=[],sel=0,input,list;
    const pages=()=>[...document.querySelectorAll('.side-nav a,.side-foot a')].map(a=>({label:a.querySelector('.t')?.textContent.trim()||a.title,hint:'Page',href:a.getAttribute('href'),icon:a.querySelector('use')?.getAttribute('href').split('#')[1]||'link'}));
    const recents=()=>[...document.querySelectorAll('#sessionList .session-link')].map(a=>({label:a.textContent.trim(),hint:'Recent',href:a.getAttribute('href'),icon:'agent'}));
    const build=q=>{
      const t=q.trim().toLowerCase(),all=[...pages(),...recents()];
      const out=all.filter(x=>!t||x.label.toLowerCase().includes(t));
      if(t){out.push({label:'Search papers for \u201c'+q.trim()+'\u201d',hint:'Search',href:'/search?q='+encodeURIComponent(q.trim()),icon:'search'},{label:'Find protein \u201c'+q.trim()+'\u201d',hint:'Structures',href:'/app/proteins?q='+encodeURIComponent(q.trim()),icon:'protein'},{label:'Ask the research agent \u201c'+q.trim()+'\u201d',hint:'Agent',href:'/app/agent?q='+encodeURIComponent(q.trim()),icon:'agent'})}
      return out.slice(0,24);
    };
    const paint=()=>{
      list.replaceChildren();
      if(!items.length){list.append(el('li','cmdk-empty','Nothing matches.'));return}
      items.forEach((it,i)=>{const li=el('li');li.setAttribute('role','option');li.setAttribute('aria-selected',String(i===sel));li.append(icon(it.icon),el('span',null,it.label),el('small',null,it.hint));li.onmousemove=()=>{if(sel!==i){sel=i;paint()}};li.onclick=()=>go(it);list.append(li)});
      list.children[sel]?.scrollIntoView({block:'nearest'});
    };
    const go=it=>{close();location.href=it.href};
    const close=()=>{box?.remove();box=null;document.body.style.overflow=''};
    const open=()=>{
      if(box)return;
      box=el('div','cmdk');const card=el('div','cmdk-box');input=el('input');input.type='search';input.placeholder='Jump to a page, a session, or search\u2026';input.setAttribute('aria-label','Command palette');input.autocomplete='off';
      list=el('ul','cmdk-list');list.setAttribute('role','listbox');card.append(input,list);box.append(card);document.body.append(box);
      items=build('');sel=0;paint();input.focus();
      input.oninput=()=>{items=build(input.value);sel=0;paint()};
      input.onkeydown=e=>{
        if(e.key==='ArrowDown'){sel=Math.min(sel+1,items.length-1);paint();e.preventDefault()}
        else if(e.key==='ArrowUp'){sel=Math.max(sel-1,0);paint();e.preventDefault()}
        else if(e.key==='Enter'&&items[sel]){go(items[sel]);e.preventDefault()}
        else if(e.key==='Escape')close();
      };
      box.onmousedown=e=>{if(e.target===box)close()};
    };
    document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();box?close():open()}});
    document.getElementById('cmdOpen')?.addEventListener('click',open);
  });
})();

document.addEventListener('DOMContentLoaded',()=>{
 const me=document.querySelector('.side-foot .me .t');if(!me)return;
 const {el}=Shell;
 const open=el('button','workspace-status','Local workspace');
 open.type='button';open.title='View account, service status and usage';me.replaceChildren(open);
 function bindSignOut(button,feedback){
   button.type='button';
   button.onclick=async()=>{
     button.disabled=true;feedback.textContent='';
     try{
       const response=await fetch('/api/auth/exit',{method:'POST',signal:AbortSignal.timeout(5000)});
       if(!response.ok)throw Error();
       location.assign('/login');
     }catch{
       feedback.textContent=' Sign-out failed. Try again.';
       button.disabled=false;
     }
   };
 }
 // Sign out sits in the sidebar itself. Without the sign-in layer (platform/auth.mjs) or a session there is nothing to sign out of.
 Shell.result('/api/auth/status',{cache:'no-store'}).then(({data})=>{
   if(data?.in!==true)return;
   const row=el('button','side-signout'),label=el('span','t','Sign out'),feedback=el('span','side-signout-error');
   row.title='Sign out';row.setAttribute('aria-label','Sign out');
   feedback.setAttribute('role','status');
   row.append(Shell.icon('logout'),label);
   bindSignOut(row,feedback);
   me.closest('.me').before(row,feedback);
 });
 open.onclick=async()=>{
   const dialog=el('dialog','sample-library'),close=el('button','btn','Close');
   dialog.setAttribute('aria-label','Workspace status');
   close.onclick=()=>dialog.close();
   const account=el('p','workspace-account','Loading account…');
   const services=el('div'),usage=el('div');
   const providers=el('div');
   dialog.append(close,el('h2',null,'Workspace status'),account,services,usage,providers);
   dialog.onclose=()=>dialog.remove();
   document.body.append(dialog);dialog.showModal();
   services.textContent='Checking services…';usage.textContent='Loading usage…';
   async function read(path){
     const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(5000)});
     if(!response.ok&&path!=='/healthz')throw Error();
     return response.json();
   }
   read('/api/auth/status').then(({in:active,user})=>{
     if(!active){
       const link=el('a',null,'Sign in');
       link.href='/login?next='+encodeURIComponent(location.pathname+location.search+location.hash);
       account.replaceChildren('Signed out · ',link);
       return;
     }
     const signOut=el('button','btn','Sign out');
     const feedback=el('span');
     feedback.setAttribute('role','status');
     bindSignOut(signOut,feedback);
     account.replaceChildren('Signed in as '+user.displayName+' ',signOut,feedback);
   }).catch(()=>account.textContent='Account status unavailable.');
   read('/healthz').then(({app,benchmarks,boards,ocr})=>{
     if(typeof app!=='boolean')throw Error();
     services.replaceChildren();
     for(const [name,up] of [['Research service',app],['Benchmarks',benchmarks],['Board storage',boards]]){
       services.append(el('p',null,name+' · '+(up?'Available':'Unavailable')));
     }
     services.append(el('p',null,ocr?.configured?'Handwriting relay configured · '+ocr.remaining+' of '+ocr.limit+' requests left this minute':'Handwriting relay unconfigured · Typed labels available'));
   }).catch(()=>services.textContent='Service status unavailable on this deployment.');
   read('/api/usage/providers').then(({month,providers:counts})=>{
     providers.append(el('h3',null,'Research API activity · '+month+' UTC'));
     if(!Object.keys(counts).length)providers.append(el('p',null,'No provider calls recorded yet.'));
     for(const [name,c] of Object.entries(counts)){
       const tokens=c.tokenReports?c.tokens.toLocaleString()+' tokens across '+c.tokenReports+' usage reports':'No token totals reported';
       providers.append(el('p',null,name+' · '+c.attempts+' attempts · '+c.responses+' parsed responses · '+tokens));
     }
     providers.append(el('small',null,'Spring chat and Agnes API calls since tracking began. Includes retries. Excludes benchmark worker calls. Provider invoices determine actual cost.'));
   }).catch(()=>providers.textContent='Provider activity unavailable.');
   read('/api/usage/gemini').then(({usage:u,daily,monthly})=>{
     usage.replaceChildren(el('h3',null,'Gemini usage'));
     for(const [name,value,limit,unit] of [['Requests today',u.requestsToday,daily,''],['Estimated monthly spend',u.spentUsdThisMonth,monthly,'$']]){
       const label=el('label',null,name+' · '+unit+(unit?value.toFixed(3):value)+' / '+unit+limit);
       if(limit>0){
         const meter=el('progress');meter.max=limit;meter.value=value;label.append(meter);
         if(value>=limit)label.append(' Limit reached');
       }
       usage.append(label);
     }
     usage.append(el('small',null,'Other providers, including Agnes, are excluded from these totals.'));
   }).catch(()=>usage.textContent='Gemini usage unavailable.');
 };
});

// Navigation is explicit. Opening a project shortcut never changes an existing session.
document.addEventListener('DOMContentLoaded',()=>{
  const nav=document.querySelector('.side-nav');
  if(!nav)return;
  const panel=document.createElement('details');
  panel.className='project-shortcuts t';
  const summary=document.createElement('summary');
  summary.textContent='Project shortcuts';
  const selector=document.createElement('select');
  selector.setAttribute('aria-label','Saved project');
  const links=document.createElement('div');
  links.setAttribute('aria-live','polite');
  panel.append(summary,selector,links);
  nav.prepend(panel);
  const params=new URLSearchParams(location.search);
  const key='syntheos.shortcut';
  let version=0;
  function link(label,path,query={}){
    const a=document.createElement('a');
    a.textContent=label;
    a.href=path+'?'+new URLSearchParams({...query,project:selector.value});
    links.append(a);
  }
  async function show(){
    const ticket=++version,id=selector.value;
    links.replaceChildren();
    if(!id)return;
    try{
      const response=await fetch('/api/protein-projects/'+id);
      if(!response.ok)throw Error();
      const p=await response.json();
      if(ticket!==version||p.id!==id)return;
      link('Open Protein Lab','/app/protein-research');
      link('Project board','/app/workpad');
      if(p.protein)
        link('Protein structure','/app/proteins',{id:p.protein,source:p.source||(/^\d.{3}$/.test(p.protein)?'pdb':'af')});
      link('Benchmark history','/app/benchmarks');
      const label=document.createElement('label');
      label.textContent='Link a new research run to';
      const stage=document.createElement('select');
      ['Extraction','Purification','Antibodies','Enzymes and reagents','Labels and detection'].forEach((name,i)=>stage.add(new Option(name,i)));
      if(params.get('project')===id&&/^[0-4]$/.test(params.get('stage')))stage.value=params.get('stage');
      label.append(stage);links.append(label);
      link('Start linked research','/app/agent',{stage:stage.value});
      const agent=links.lastElementChild;
      stage.onchange=()=>{agent.href='/app/agent?'+new URLSearchParams({project:id,stage:stage.value})};
    }catch{if(ticket===version)links.textContent='Project unavailable. Reopen to retry.'}
  }
  selector.onchange=()=>{
    try{sessionStorage.setItem(key,selector.value)}catch{}
    show();
  };
  panel.ontoggle=async()=>{
    if(!panel.open)return;
    const ticket=++version;
    selector.disabled=true;
    links.textContent='Loading projects…';
    try{
      const response=await fetch('/api/protein-projects');
      if(!response.ok)throw Error();
      const list=await response.json();
      if(ticket!==version)return;
      selector.replaceChildren(new Option(list.length?'Choose a project':'No saved projects',''));
      if(!list.length){
        links.textContent='Save a project in Protein Lab to see shortcuts.';
        return;
      }
      for(const p of list)selector.add(new Option(p.title,p.id));
      let selected=new URLSearchParams(location.search).get('project');
      try{selected||=sessionStorage.getItem(key)}catch{}
      if(list.some(p=>p.id===selected))selector.value=selected;
      selector.disabled=false;
      show();
    }catch{if(ticket===version)links.textContent='Projects unavailable. Reopen to retry.'}
  };
});

// Read-only tutorial. No writes to the library or session history.
window.openSampleLibrary=async function(){
  if(document.getElementById('sampleLibrary'))return;
  const {el}=Shell;
  const dialog=el('dialog','sample-library');
  dialog.id='sampleLibrary';dialog.setAttribute('aria-labelledby','sampleTitle');
  const close=el('button','btn','Close');
  close.type='button';close.onclick=()=>dialog.close();
  const title=el('h2',null,'Example library');
  title.id='sampleTitle';
  const status=el('p',null,'Opening the sample…');
  dialog.append(close,title,status);
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  try{
    const response=await fetch('/sample-library.json');
    if(!response.ok)throw Error();
    const papers=await response.json();
    status.textContent='Read-only · 10 healthcare records from the Syntheos test catalog. These checks use catalog metadata only. Follow a DOI to verify the source.';
    const actions=el('div','sample-actions'),summary=el('p','sample-result'),list=el('ol');
    summary.setAttribute('aria-live','polite');
    dialog.append(actions,summary,list);
    const tests=[
      ['Publication years',p=>p.year],
      ['Title screening',p=>/predict|risk/i.test(p.title)?'Prediction or risk mentioned':'Other titles']
    ];
    for(const [name,group] of tests){
      const button=el('button','btn',name);button.type='button';actions.append(button);
      button.onclick=()=>{
        for(const b of actions.children)b.setAttribute('aria-pressed',String(b===button));
        const groups=new Map();
        for(const p of papers)groups.set(group(p),(groups.get(group(p))||0)+1);
        summary.textContent=Array.from(groups,([key,count])=>key+' · '+count).join('     /     ');
        list.replaceChildren();
        for(const p of [...papers].sort((a,b)=>group(a).localeCompare(group(b)))){
          const item=el('li'),a=el('a',null,p.title);
          a.href='https://doi.org/'+p.doi;a.target='_blank';a.rel='noopener noreferrer';
          item.append(a,el('small',null,group(p)+' · '+p.doi));list.append(item);
        }
      };
    }
    actions.firstChild.click();
    const csv=el('a',null,'Download sample CSV');
    const quote=v=>'"'+String(v).replaceAll('"','""')+'"';
    csv.href='data:text/csv;charset=utf-8,'+encodeURIComponent(['Title,Year,DOI',...papers.map(p=>[p.title,p.year,p.doi].map(quote).join(','))].join('\r\n'));
    csv.download='syntheos-sample.csv';dialog.append(csv);
  }catch{status.textContent='Sample unavailable. Close and try again.'}
};
document.addEventListener('DOMContentLoaded',()=>{
  const upload=document.getElementById('emptyAdd');
  if(!upload)return;
  const sample=Shell.el('button','outline','Open example library');
  sample.type='button';sample.onclick=window.openSampleLibrary;
  upload.after(sample);
});

// Keep native form actions and server-side validation on the saved workspace pages.
document.addEventListener('DOMContentLoaded',()=>{
  const section=document.querySelector('.main.app-main main > section');
  const key=document.body.dataset.section;
  const config={
    reports:['Saved reports','New report','/app/reports'],
    reviews:['Saved reviews','New review','/app/reviews'],
    routines:['Scheduled searches','Search papers','/search'],
    admin:['Team and usage','Open library','/app/library']
  };
  if(!section||!Object.hasOwn(config,key))return;
  const [title,action,href]=config[key],{el}=Shell;
  section.classList.add('saved-workspace');
  const head=document.querySelector('.main .app-head'),jump=el('a','saved-jump',action);
  jump.href=href;
  head.querySelector('h1').textContent=title;
  head.append(jump);
  const form=section.querySelector(':scope > form');
  if(form){
    const create=el('details','saved-create');
    create.open=!section.querySelector('article,.review-card');
    create.append(el('summary',null,key==='routines'?'Schedule a search':'Create from your library'));
    form.before(create);create.append(form);
  }
  for(const input of section.querySelectorAll('input[placeholder],textarea[placeholder],select')){
    if(!input.labels?.length&&!input.hasAttribute('aria-label'))input.setAttribute('aria-label',input.placeholder||input.name);
  }
  const rows=[...section.querySelectorAll(':scope > .list > article,:scope > .review-card')];
  if(rows.length){
    const tools=el('div','saved-tools'),filter=el('input'),count=el('span');
    filter.type='search';filter.placeholder='Filter '+title.toLowerCase();
    filter.setAttribute('aria-label',filter.placeholder);count.setAttribute('role','status');
    const texts=rows.map(row=>row.textContent.toLowerCase());
    const update=()=>{
      const term=filter.value.trim().toLowerCase();
      rows.forEach((row,i)=>{row.hidden=!texts[i].includes(term)});
      count.textContent=rows.filter(row=>!row.hidden).length+' of '+rows.length;
    };
    filter.oninput=update;tools.append(filter,count);
    (rows[0].closest('.list')||rows[0]).before(tools);
    update();
  }
  for(const pre of section.querySelectorAll('pre.report-body')){
    const view=el('details','saved-reading');
    view.append(el('summary',null,'Read report'));
    pre.before(view);view.append(pre);
  }
  if(key==='admin'){
    const usage=el('button','saved-jump','View service usage');
    usage.type='button';usage.onclick=()=>document.querySelector('.workspace-status')?.click();
    section.querySelector('.admin-metrics')?.after(usage);
  }
  for(const form of section.querySelectorAll('form[method="post"]')){
    form.addEventListener('submit',e=>{
      if(form.getAttribute('aria-busy')==='true'){e.preventDefault();return}
      if(e.defaultPrevented)return;
      form.setAttribute('aria-busy','true');
      form.append(el('span','saved-progress','Saving…'));
    });
  }
  window.addEventListener('pageshow',()=>{
    for(const form of section.querySelectorAll('form[aria-busy]')){
      form.removeAttribute('aria-busy');form.querySelector('.saved-progress')?.remove();
    }
  });
});
