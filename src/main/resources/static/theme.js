/* Light and dark theme. Loaded in <head> before the stylesheets, so the saved theme is there for the first paint.
   Pages that paint colours from script listen for 'themechange' and draw again. */
(function(){
'use strict';
const KEY='syntheos.theme',root=document.documentElement;

const saved=()=>{try{return localStorage.getItem(KEY)==='dark'?'dark':'light'}catch{return'light'}};
/** The colours of the page. */
function paint(t){if(root.dataset.theme===t)return;root.dataset.theme=t;dispatchEvent(new Event('themechange'))}
root.dataset.theme=saved();
const follow=()=>paint(saved());
addEventListener('storage',e=>{if(e.key===KEY)follow()});          // changed in another tab
addEventListener('pageshow',e=>{if(e.persisted)follow()});         // back to a page kept from before the change
})();
