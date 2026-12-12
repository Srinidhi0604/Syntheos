/* Workspace home: a dim, slowly turning protein behind the question box. Decoration only; it never blocks the form. */
(function(){
'use strict';
const host=document.getElementById('homeArt');if(!host||!window.Ribbon)return;
fetch('/data/structures.json').then(r=>r.json()).then(list=>{
  const pick=list[Math.floor(Math.random()*list.length)];
  return Ribbon.mount(host,{src:pick.file,site:pick.id==='1EMA',fit:.7,spin:.05,dim:.5,parallax:false,label:'A protein structure, slowly turning, as a quiet background'});
}).catch(()=>{});
})();
