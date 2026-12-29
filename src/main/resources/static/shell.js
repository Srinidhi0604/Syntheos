// App shell: the shared page helpers (Shell.icon, Shell.el) and the remembered sidebar state. Loaded in <head>, before the deferred page scripts,
// so the saved sidebar state applies before the first paint.
(function(){
  const KEY='evidencelab.sidebar',root=document.documentElement,SVG='http://www.w3.org/2000/svg';
  // Helpers every page script uses, so none of them keeps its own copy.
  // Share concurrent report reads only until settlement. Never cache user data across edits.
  const pendingReports=new Map();
  window.Shell={
    reportRead(url){
      if(!pendingReports.has(url)){
        const read=Shell.request(url,{signal:AbortSignal.timeout(20000)})
          .finally(()=>pendingReports.delete(url));
        pendingReports.set(url,read);
      }
      return pendingReports.get(url);
    },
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
    const toggle=document.getElementById('sideToggle');if(!toggle)return;
    const sync=()=>{const collapsed=root.classList.contains('side-collapsed');toggle.setAttribute('aria-expanded',String(!collapsed));toggle.title=toggle.ariaLabel=collapsed?'Expand sidebar':'Collapse sidebar'};
    toggle.addEventListener('click',()=>{root.classList.toggle('side-collapsed');try{localStorage.setItem(KEY,root.classList.contains('side-collapsed')?'collapsed':'open')}catch{}sync()});
    sync();
  });

  /* Command palette: Cmd+K or Ctrl+K, or the Jump to button in the sidebar. Pages, recent research sessions, and two typed actions. */
  document.addEventListener('DOMContentLoaded',()=>{
    const {icon,el}=window.Shell;let box=null,items=[],sel=0,input,list;
    const pages=()=>[...document.querySelectorAll('.side-nav a[title],.side-foot a[title]')].map(a=>({label:a.querySelector('.t')?.textContent.trim()||a.title,hint:'Page',href:a.getAttribute('href'),icon:a.querySelector('use')?.getAttribute('href').split('#')[1]||'link'}));
    let previousFocus;
    const recents=()=>Shell.sessionChoices?.()||[];
    const build=q=>{
      const t=q.trim().toLowerCase(),all=[...pages(),...recents()];
      const terms=t.split(/\s+/);
      const out=all.filter(x=>terms.every(word=>x.label.toLowerCase().includes(word))).slice(0,t?21:24);
      if(t){out.push({label:'Search papers for \u201c'+q.trim()+'\u201d',hint:'Search',href:'/search?q='+encodeURIComponent(q.trim()),icon:'search'},{label:'Find protein \u201c'+q.trim()+'\u201d',hint:'Structures',href:'/app/proteins?q='+encodeURIComponent(q.trim()),icon:'protein'},{label:'Ask the research agent \u201c'+q.trim()+'\u201d',hint:'Agent',href:'/app/agent?q='+encodeURIComponent(q.trim()),icon:'agent'})}
      return out.slice(0,24);
    };
    const highlight=(i,scroll=true)=>{
      if(!items[i])return;
      list.children[sel]?.setAttribute('aria-selected','false');
      sel=i;
      const row=list.children[i];
      row.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',row.id);
      if(scroll)row.scrollIntoView({block:'nearest'});
    };
    const paint=()=>{
      list.replaceChildren();
      if(!items.length){list.append(el('li','cmdk-empty','Nothing matches.'));return}
      items.forEach((it,i)=>{const li=el('li');li.setAttribute('role','option');li.setAttribute('aria-selected',String(i===sel));li.append(icon(it.icon),el('span',null,it.label),el('small',null,it.hint));li.id='cmdResult'+i;li.onmousemove=()=>{if(sel!==i)highlight(i,false)};li.onclick=()=>go(it);list.append(li)});
      highlight(sel);
    };
    const go=it=>{close();location.href=it.href};
    const close=()=>{box?.remove();box=null;previousFocus?.focus({preventScroll:true})};
    const open=()=>{
      if(box)return;
      previousFocus=document.activeElement;
      box=el('div','cmdk');const card=el('div','cmdk-box');input=el('input');input.type='search';input.placeholder='Jump to a page, a session, or search\u2026';input.setAttribute('aria-label','Command palette');input.autocomplete='off';
      input.setAttribute('role','combobox');input.setAttribute('aria-expanded','true');input.setAttribute('aria-controls','cmdResults');
      list=el('ul','cmdk-list');list.id='cmdResults';list.setAttribute('role','listbox');card.append(input,list);box.append(card);document.body.append(box);
      items=build('');sel=0;paint();input.focus();
      input.oninput=()=>{items=build(input.value);sel=0;paint()};
      input.onkeydown=e=>{
        if(e.key==='ArrowDown'){highlight(Math.min(sel+1,items.length-1));e.preventDefault()}
        else if(e.key==='ArrowUp'){highlight(Math.max(sel-1,0));e.preventDefault()}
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
 const menu=document.getElementById('profileMenu');if(!menu)return;
 const {el}=Shell,me=document.querySelector('.side-foot .me'),open=menu.querySelector('.workspace-status');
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
 // Without the sign-in layer (platform/auth.mjs) or a session there is no name to show and nothing to sign out of.
 Shell.result('/api/auth/status',{cache:'no-store'}).then(({data})=>{
   if(data?.in!==true)return;
   const name=String(data.user?.displayName||'').trim()||'Account';
   me.querySelector('.me-name').textContent=name;me.title=name;
   me.querySelector('.me-avatar').textContent=name.split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
   const row=el('button','side-signout'),feedback=el('span','side-signout-error');
   feedback.setAttribute('role','status');
   row.append(Shell.icon('logout'),el('span',null,'Sign out'));
   bindSignOut(row,feedback);
   menu.append(row,feedback);
 });
 open.onclick=async()=>{
   menu.hidePopover?.();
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
  const host=document.getElementById('projectShortcuts');
  if(!host)return;
  const flyout=host.closest('.side-panel');
  const selector=document.createElement('select');
  selector.setAttribute('aria-label','Saved project');
  const links=document.createElement('div');
  links.setAttribute('aria-live','polite');
  host.append(selector,links);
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
  flyout.addEventListener('toggle',async event=>{
    if(event.newState!=='open')return;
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
  });
});

// Sidebar sections and the account button open popovers beside the sidebar. The browser handles Esc, outside clicks and one-at-a-time.
document.addEventListener('DOMContentLoaded',()=>{
  const side=document.querySelector('.side');
  if(!side)return;
  const panels=[...side.querySelectorAll('.side-panel')];
  for(const button of side.querySelectorAll('button[popovertarget]')){
    const pop=document.getElementById(button.getAttribute('popovertarget'));
    const section=pop.classList.contains('side-panel');
    let hovered=false,keyboard=false;
    if(pop.querySelector('a.active'))button.classList.add('current');
    const place=()=>{
      const box=button.getBoundingClientRect(),edge=side.getBoundingClientRect().right;
      pop.style.left=(section?edge+8:Math.max(8,box.left))+'px';
      pop.style.top=Math.max(8,Math.min(section?box.top-8:box.top-pop.offsetHeight-8,innerHeight-pop.offsetHeight-8))+'px';
    };
    pop.addEventListener('toggle',event=>{
      const open=event.newState==='open';
      button.setAttribute('aria-expanded',String(open));
      if(!open)return;
      place();
      if(keyboard)pop.querySelector('a,select,button')?.focus();
      keyboard=false;
    });
    new ResizeObserver(()=>{if(pop.matches(':popover-open'))place()}).observe(pop);
    button.addEventListener('click',event=>{
      keyboard=event.detail===0;
      if(hovered){event.preventDefault();hovered=false}   // the pointer already opened it
    });
    if(!section)continue;
    button.addEventListener('pointerenter',event=>{
      if(event.pointerType!=='mouse'||!panels.some(other=>other!==pop&&other.matches(':popover-open')))return;
      hovered=true;pop.showPopover();
    });
    button.addEventListener('pointerleave',()=>{hovered=false});
    pop.addEventListener('click',event=>{if(event.target.closest('a'))pop.hidePopover()});
  }
  addEventListener('resize',()=>side.querySelectorAll('[popover]:popover-open').forEach(pop=>pop.hidePopover()));
});

/* Recent sessions of every kind, newest first. Agent pages pass their own list (and open their own kind in place). */
(function(){
  const PAGES={research:'/app/agent',pharma:'/app/agent',report:'/app/reports',review:'/app/reviews'};
  const STEP=10;
  let sessions=[],options={},limit=STEP,drawn='',menu=null,target=null;
  Shell.recentHref=session=>(PAGES[session.kind||'research']||PAGES.research)+'?session='+encodeURIComponent(session.id);
  Shell.recentGroup=(created,now=new Date())=>{
    const day=back=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-back),date=new Date(created);
    return date>=day(0)?'Today':date>=day(1)?'Yesterday':date>=day(7)?'Previous 7 days':'Older';
  };
  function note(text){
    const list=document.getElementById('sessionList');
    drawn='';if(list)list.replaceChildren(Shell.el('p','session-note',text));
  }
  function actions(){
    if(menu)return menu;
    menu=Shell.el('div','side-menu session-menu');menu.popover='auto';
    const remove=Shell.el('button','danger');remove.type='button';
    remove.append(Shell.icon('trash'),Shell.el('span',null,'Delete'));
    remove.onclick=async()=>{
      const session=target;menu.hidePopover();
      if(!confirm('Delete \u201c'+(session.question||'this session')+'\u201d? This cannot be undone.'))return;
      try{await Shell.request('/api/agent/sessions/'+encodeURIComponent(session.id)+'/remove',{method:'POST'})}
      catch(error){alert('Not deleted. '+error.message);return}
      sessions=sessions.filter(item=>item.id!==session.id);draw();options.onRemove?.(session);
    };
    menu.append(remove);document.querySelector('.side').append(menu);
    return menu;
  }
  function draw(){
    const list=document.getElementById('sessionList');if(!list)return;
    const sorted=[...sessions].sort((a,b)=>String(b.created).localeCompare(String(a.created)));
    Shell.sessionChoices=()=>sorted.map(s=>({
      label:String(s.question||'').trim()||'Untitled session',hint:'Session',href:Shell.recentHref(s),icon:'agent'
    }));
    const shown=sorted.slice(0,limit);
    const next=JSON.stringify([options.activeId,sorted.length,shown.map(s=>[s.id,s.question,Shell.recentGroup(s.created)])]);
    if(next===drawn)return;   // a running session redraws every few seconds; leave focus and scroll alone
    drawn=next;list.replaceChildren();
    let group='';
    for(const session of shown){
      const name=Shell.recentGroup(session.created);
      if(name!==group){group=name;list.append(Shell.el('p','side-label',name))}
      const title=String(session.question||'').replace(/\s+/g,' ').trim()||'Untitled session';
      const row=Shell.el('div','session-row'),link=Shell.el('a','session-link'),more=Shell.el('button','session-more');
      link.href=Shell.recentHref(session);link.title=title;link.append(Shell.el('span','name',title));
      if(options.activeId===session.id){link.classList.add('active');link.setAttribute('aria-current','page')}
      link.onclick=event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&options.open?.(session))event.preventDefault()};
      more.type='button';more.setAttribute('aria-label','Options for '+title);more.title='Options';more.append(Shell.icon('more'));
      more.onclick=()=>{
        target=session;const pop=actions(),box=more.getBoundingClientRect();
        pop.style.left=box.left+'px';pop.style.top=Math.min(box.bottom+4,innerHeight-60)+'px';
        pop.showPopover();
      };
      row.append(link,more);list.append(row);
    }
    if(sorted.length>limit){
      const show=Shell.el('button','session-show','Show more');show.type='button';
      show.onclick=()=>{limit+=STEP;draw()};
      list.append(show);
    }
  }
  Shell.recents=(items,settings={})=>{sessions=items;options=settings;draw()};
  Shell.recentsFailed=()=>note('Recent sessions are unavailable.');
  document.addEventListener('DOMContentLoaded',()=>{
    if(!document.getElementById('sessionList'))return;
    note('Loading\u2026');
    if(document.getElementById('agentApp'))return;
    Shell.reportRead('/api/agent/sessions').then(items=>Shell.recents(items)).catch(Shell.recentsFailed);
  });
})();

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

document.addEventListener('DOMContentLoaded',()=>{
  if(!document.querySelector('.side')||document.getElementById('direct'))return;
  const css=document.createElement('link');
  css.rel='stylesheet';css.href='/hands-free.css';document.head.append(css);
  const script=document.createElement('script');
  script.src='/workpad-direct.js';document.head.append(script);
});
