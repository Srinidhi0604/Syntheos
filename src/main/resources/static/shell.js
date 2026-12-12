// App shell: the shared page helpers (Shell.icon, Shell.el) and the remembered sidebar state. Loaded in <head>, before the deferred page scripts,
// so the saved sidebar state applies before the first paint.
(function(){
  const KEY='evidencelab.sidebar',root=document.documentElement,SVG='http://www.w3.org/2000/svg';
  // Helpers every page script uses, so none of them keeps its own copy.
  window.Shell={
    /** A line icon from /icons.svg, drawn by .i in app.css. */
    icon(name){const svg=document.createElementNS(SVG,'svg'),use=document.createElementNS(SVG,'use');svg.setAttribute('class','i');use.setAttribute('href','/icons.svg#'+name);svg.append(use);return svg},
    /** A new element with an optional class and text. */
    el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
  };
  try{if(localStorage.getItem(KEY)==='collapsed')root.classList.add('side-collapsed')}catch{}
  document.addEventListener('DOMContentLoaded',()=>{
    const toggle=document.getElementById('sideToggle');if(!toggle)return;
    const sync=()=>{const collapsed=root.classList.contains('side-collapsed');toggle.setAttribute('aria-expanded',String(!collapsed));toggle.title=toggle.ariaLabel=collapsed?'Expand sidebar':'Collapse sidebar'};
    toggle.addEventListener('click',()=>{root.classList.toggle('side-collapsed');try{localStorage.setItem(KEY,root.classList.contains('side-collapsed')?'collapsed':'open')}catch{}sync()});
    sync();
  });
})();
