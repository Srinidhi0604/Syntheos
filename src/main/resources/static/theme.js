/* Light and dark theme. Loaded in <head> before the stylesheets, so the saved theme is there for the first paint.
   <theme-toggle></theme-toggle> places the switch. Pages that paint colours from script listen for 'themechange' and draw again. */
(function(){
'use strict';
const KEY='syntheos.theme',root=document.documentElement;

const saved=()=>{try{return localStorage.getItem(KEY)==='dark'?'dark':'light'}catch{return'light'}};
const other=t=>t==='dark'?'light':'dark';
/** The colours of the page. */
function paint(t){if(root.dataset.theme===t)return;root.dataset.theme=t;dispatchEvent(new Event('themechange'))}
/** The switch and the remembered choice. They lead; the colours follow. */
function choose(t){
  try{localStorage.setItem(KEY,t)}catch{}
  document.querySelectorAll('theme-toggle button').forEach(b=>b.setAttribute('aria-checked',t==='dark'));
}
root.dataset.theme=saved();
const follow=()=>{choose(saved());paint(saved())};
addEventListener('storage',e=>{if(e.key===KEY)follow()});          // changed in another tab
addEventListener('pageshow',e=>{if(e.persisted)follow()});         // back to a page kept from before the change

customElements.define('theme-toggle',class extends HTMLElement{
  connectedCallback(){
    if(this.firstChild)return;
    this.innerHTML=`<button type="button" role="switch" aria-label="Dark mode" title="Dark mode" aria-checked="${root.dataset.theme==='dark'}"><span class="tt-live"><i class="tt-knob"><svg viewBox="0 0 24 24" aria-hidden="true"><mask id="tt-bite"><path fill="#fff" d="M0 0h24v24H0z"/><circle class="tt-cut" cx="12" cy="12" r="6"/></mask><path class="tt-rays" d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4 6.9 6.9M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5"/><g mask="url(#tt-bite)"><circle class="tt-core" cx="12" cy="12" r="4.4"/></g></svg></i></span></button>`;
    this.firstChild.addEventListener('click',()=>press());
  }
});

function press(){const to=other(root.dataset.theme);choose(to);paint(to)}
})();
