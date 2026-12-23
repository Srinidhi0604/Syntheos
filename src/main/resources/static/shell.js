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
    if(tools)tools.addEventListener('click',()=>{const g=tools.closest('.side-group');tools.setAttribute('aria-expanded',String(g.classList.toggle('open')))});
    const toggle=document.getElementById('sideToggle');if(!toggle)return;
    const sync=()=>{const collapsed=root.classList.contains('side-collapsed');toggle.setAttribute('aria-expanded',String(!collapsed));toggle.title=toggle.ariaLabel=collapsed?'Expand sidebar':'Collapse sidebar'};
    toggle.addEventListener('click',()=>{root.classList.toggle('side-collapsed');try{localStorage.setItem(KEY,root.classList.contains('side-collapsed')?'collapsed':'open')}catch{}sync()});
    sync();
  });

  /* Command palette: Cmd+K or Ctrl+K, or the Jump to button in the sidebar. Pages, recent research sessions, and two typed actions. */
  document.addEventListener('DOMContentLoaded',()=>{
    const {icon,el}=window.Shell;let box=null,items=[],sel=0,input,list;
    const pages=()=>[...document.querySelectorAll('.side-nav a')].map(a=>({label:a.querySelector('.t')?.textContent.trim()||a.title,hint:'Page',href:a.getAttribute('href'),icon:a.querySelector('use')?.getAttribute('href').split('#')[1]||'link'}));
    const recents=()=>[...document.querySelectorAll('#sessionList .session-link')].map(a=>({label:a.textContent.trim(),hint:'Recent',href:a.getAttribute('href'),icon:'agent'}));
    const build=q=>{
      const t=q.trim().toLowerCase(),all=[...pages(),...recents()];
      const out=all.filter(x=>!t||x.label.toLowerCase().includes(t));
      if(t){out.push({label:'Search papers for \u201c'+q.trim()+'\u201d',hint:'Search',href:'/search?q='+encodeURIComponent(q.trim()),icon:'search'},{label:'Find protein \u201c'+q.trim()+'\u201d',hint:'Structures',href:'/app/proteins?q='+encodeURIComponent(q.trim()),icon:'protein'},{label:'Ask the research agent \u201c'+q.trim()+'\u201d',hint:'Agent',href:'/app/agent?q='+encodeURIComponent(q.trim()),icon:'agent'})}
      return out.slice(0,12);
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
 const d=document.createElement('details'),s=document.createElement('summary');s.textContent='Local workspace';d.append(s);me.replaceChildren(d);
 d.ontoggle=async()=>{
   if(!d.open)return;
   try{
     const r=await fetch('/api/usage/gemini');if(!r.ok)throw Error();
     const {usage,daily,monthly}=await r.json();
     d.replaceChildren(s,document.createTextNode('Gemini  - '+usage.requestsToday+'/'+daily+' today  - $'+usage.spentUsdThisMonth.toFixed(3)+' of $'+monthly+' this month (est.)'));
   }catch{d.replaceChildren(s,document.createTextNode('Usage unavailable'))}
 };
});
