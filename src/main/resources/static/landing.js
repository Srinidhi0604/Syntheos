/* Landing page behaviour: the live hero protein, still pictures of the bundled structures, the step timeline, the pill nav and reveal on scroll.
   Everything is progressive: without JavaScript the page reads in full, just without the 3D pictures. */
(function(){
'use strict';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Top bar gets a hairline once the page scrolls */
const nav=$('.nav');
if(nav){const f=()=>nav.classList.toggle('scrolled',scrollY>8);addEventListener('scroll',f,{passive:true});f()}

/* Hero: one live protein */
const hero=$('#heroArt');
if(hero)Ribbon.mount(hero,{src:'/data/pdb/1EMA.pdb',site:true,fit:.82,spin:.1,label:'Green fluorescent protein, slowly turning, with its chromophore glowing amber'}).catch(()=>{});

/* Stills: one WebGL context at a time, drawn as images */
const queue=[];let busy=false;
function still(el,src,o,done){queue.push({el,src,o,done});if(!busy)next()}
async function next(){
  busy=true;
  while(queue.length){
    const {el,src,o,done}=queue.shift();
    try{
      const url=await Ribbon.snapshot(src,o);
      const img=new Image();img.alt='';img.decoding='async';img.src=url;el.append(img);done&&done(img);
    }catch{/* no picture, the page still reads */}
    await new Promise(r=>setTimeout(r,16));
  }
  busy=false;
}
all('[data-snap]').forEach(el=>still(el,el.dataset.snap,{width:900,height:900,fit:+el.dataset.fit||1,ry:+el.dataset.ry||.6,rx:.3},img=>{img.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:cover'}));

/* Structures gallery from the bundled catalog */
const KIND={predicted:'AlphaFold model',experimental:'Lab structure'};
const link=e=>`/app/proteins?id=${encodeURIComponent(e.id)}&source=${e.source}`;
fetch('/data/structures.json').then(r=>r.json()).then(list=>{
  const feat=list.find(e=>e.id==='1EMA')||list[0],rest=list.filter(e=>e!==feat);
  const f=$('#featured');
  if(f){f.href=link(feat);still(f.querySelector('.frame'),feat.file,{width:900,height:900,fit:1,ry:.8,rx:.35,site:true})}
  const host=$('#gallery');
  for(const e of rest){
    const a=document.createElement('a');a.className='row-item';a.href=link(e);
    const copy=document.createElement('div'),h=document.createElement('h3');h.textContent=e.name.replace(' (AlphaFold model)','');
    const meta=document.createElement('div');meta.className='meta';
    const tag=document.createElement('span');tag.className='tag';tag.textContent=KIND[e.kind]||e.kind;
    const id=document.createElement('b');id.textContent=e.id;const note=document.createElement('span');note.textContent=e.note.replace(/\. Estimate for researcher review\.?/,'');
    meta.append(tag,id,note);copy.append(h,meta);
    const th=document.createElement('div');th.className='thumb';th.setAttribute('aria-hidden','true');
    a.append(copy,th);host.append(a);
    still(th,e.file,{width:240,height:240,fit:e.kind==='predicted'?1.5:1,ry:.7,rx:.3,site:false});
  }
}).catch(()=>{const g=$('#gallery');if(g)g.textContent='The structure list could not be loaded.'});

/* Timeline arrows */
const track=$('#track'),prev=$('#prev'),nextBtn=$('#next');
if(track){
  const step=()=>track.querySelector('.step').getBoundingClientRect().width+16;
  const sync=()=>{prev.disabled=track.scrollLeft<4;nextBtn.disabled=track.scrollLeft+track.clientWidth>=track.scrollWidth-4};
  prev.onclick=()=>track.scrollBy({left:-step(),behavior:reduced?'auto':'smooth'});
  nextBtn.onclick=()=>track.scrollBy({left:step(),behavior:reduced?'auto':'smooth'});
  track.addEventListener('scroll',sync,{passive:true});addEventListener('resize',sync);sync();
}

/* Pill nav follows the page */
const links=all('.pillnav a'),map=new Map(links.map(a=>[a.getAttribute('href').slice(1),a]));
const secs=[...map.keys()].map(id=>document.getElementById(id)).filter(Boolean);
if(secs.length&&'IntersectionObserver'in window){
  const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){links.forEach(a=>a.classList.remove('on'));map.get(e.target.id)?.classList.add('on')}},{rootMargin:'-40% 0px -55% 0px'});
  secs.forEach(s=>io.observe(s));
}

/* Reveal on scroll */
const rev=all('.reveal');
if('IntersectionObserver'in window&&!reduced){
  const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}},{threshold:.12});
  rev.forEach(r=>io.observe(r));
}else rev.forEach(r=>r.classList.add('in'));
})();
