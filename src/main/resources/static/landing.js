/* Landing page behaviour: the particle helix, still pictures of the bundled structures, and the scroll choreography (GSAP + ScrollTrigger).
   Everything is progressive: without JavaScript, WebGL or GSAP the page reads in full, just without the motion and the 3D pictures. */
(function(){
'use strict';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Two helixes: the hero, and a quieter one behind the question form */
if(window.Helix){
  const hero=$('#heroHelix');if(hero)Helix.mount(hero,{count:matchMedia('(max-width:700px)').matches?18000:42000});
  const ask=$('#askHelix');if(ask)Helix.mount(ask,{count:16000,tilt:-.25,size:2.3,time:40,distance:11.5});
}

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
const fade=img=>{img.className='still';requestAnimationFrame(()=>img.classList.add('in'))};
if(window.Ribbon)all('[data-snap]').forEach(el=>still(el,el.dataset.snap,{width:900,height:900,fit:+el.dataset.fit||1,ry:+el.dataset.ry||.6,rx:.3,site:!!el.dataset.site,colourA:'#cfe6a0',colourB:'#f4f8d2',rim:'#ffffff'},fade));

/* Structure tiles from the bundled catalog */
const KIND={predicted:'Predicted model',experimental:'Lab structure'};
const link=e=>`/app/proteins?id=${encodeURIComponent(e.id)}&source=${e.source}`;
const host=$('#gallery');
if(host)fetch('/data/structures.json').then(r=>r.json()).then(list=>{
  for(const e of list){
    const a=document.createElement('a');a.className='tile';a.href=link(e);
    const pic=document.createElement('div');pic.className='pic';pic.setAttribute('aria-hidden','true');
    const cap=document.createElement('div');cap.className='cap';
    const h=document.createElement('h3');h.textContent=e.name.replace(' (Predicted model)','');
    const meta=document.createElement('span');meta.textContent=`${KIND[e.kind]||e.kind} · ${e.id}`;
    cap.append(h,meta);a.append(pic,cap);host.append(a);
    if(window.Ribbon)still(pic,e.file,{width:560,height:700,fit:e.kind==='predicted'?1.35:1.05,ry:.7,rx:.3,site:e.id==='1EMA'},fade);
  }
  window.ScrollTrigger&&ScrollTrigger.refresh();
}).catch(()=>{host.textContent='The structure list could not be loaded.'});

/* Ask form: Enter submits, Shift+Enter makes a new line */
const q=$('.dn-form textarea');
if(q)q.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();q.form.requestSubmit()}});

/* ---------- Motion ---------- */
if(!window.gsap||!window.ScrollTrigger)return;
gsap.registerPlugin(ScrollTrigger);
document.documentElement.classList.add('gsap');
const mm=gsap.matchMedia();

mm.add('(prefers-reduced-motion: no-preference)',()=>{
  /* Hero: lines rise out of a mask, then the rest follows, the way a page settles */
  const tl=gsap.timeline({defaults:{ease:'expo.out',duration:1.1}});
  tl.from('.dn-hero h1 .ln>span',{yPercent:110,stagger:.08})
    .fromTo('.dn-hero [data-in]',{y:18,opacity:0},{y:0,opacity:1,stagger:.05,duration:.9,clearProps:'transform'},'-=.85'); // fromTo: the links' own CSS transition made from() stop 18px low

  /* Generic reveal, batched so neighbours arrive together with a short stagger */
  gsap.set('.reveal',{y:28,opacity:0});
  ScrollTrigger.batch('.reveal',{start:'top 88%',once:true,onEnter:els=>gsap.to(els,{y:0,opacity:1,duration:.9,ease:'expo.out',stagger:.08,overwrite:true})});

  /* About: words light up as you read down */
  const words=$('.dn-words');
  if(words){
    words.innerHTML=words.textContent.trim().split(/\s+/).map(w=>`<span>${w.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c])}</span>`).join(' ');
    gsap.fromTo(words.children,{opacity:.14,filter:'blur(3px)'},{opacity:1,filter:'blur(0px)',stagger:.1,ease:'none',scrollTrigger:{trigger:words,start:'top 80%',end:'bottom 45%',scrub:.6}});
  }

  /* Steps arrive in sequence */
  gsap.from('.dn-steps li',{y:40,opacity:0,stagger:.09,duration:.9,ease:'expo.out',scrollTrigger:{trigger:'.dn-steps',start:'top 82%'}});

  /* Structures: teal card first, then the tiles slide in after it */
  gsap.from('.dn-team-card',{y:40,opacity:0,duration:1,ease:'expo.out',scrollTrigger:{trigger:'.dn-team',start:'top 80%'}});
});

/* Desktop: the services rail scrubs sideways under the scroll, and each stacked block shrinks back as the next rides over it */
mm.add('(min-width: 901px) and (prefers-reduced-motion: no-preference)',()=>{
  const rail=$('#rail'),wrap=$('.dn-services'),leave=new AbortController();
  if(rail&&wrap){
    const dist=()=>Math.max(0,rail.scrollWidth+2*rail.offsetLeft-rail.parentElement.clientWidth); // both side margins count, or the last card stops with its edge cut off
    /* The cards run at a steady pace, then slow to a stop over the last `soft` pixels. Meanwhile the heading and cards start to lift, so the page picks up its own speed instead of jerking free.
       The lift is 0 at both ends of its stretch and largest half way, where the pin lets go: from there the page's own movement takes over. */
    const pace=1.15,soft=()=>Math.min(innerHeight*.7,dist()*pace),length=()=>dist()*pace+soft()/2;
    const slowing=p=>{const s=soft()/(length()||1),q=Math.max(0,p-1+s);return(p-(q&&q*q/(2*s)))/(1-s/2)};
    const slide=gsap.to(rail,{x:()=>-dist(),ease:slowing,scrollTrigger:{trigger:wrap,start:'top top',end:()=>'+='+length(),pin:true,scrub:true,invalidateOnRefresh:true,anticipatePin:1}}); // Lenis already smooths; a scrub delay left the cards sliding after the page let go
    gsap.to(wrap.children,{y:()=>-soft()/8,ease:u=>4*Math.min(u,1-u)**2,scrollTrigger:{start:()=>slide.scrollTrigger.end-soft()/2,end:()=>slide.scrollTrigger.end+soft()/2,scrub:true,invalidateOnRefresh:true}});
    // Tab to a card that is off to the side: scroll the page to the point where the rail shows it. Mouse focus is left alone, or the card would move under the click.
    const show=e=>{const t=slide.scrollTrigger,card=e.target.closest('.svc');if(!card||!card.matches(':focus-visible'))return;
      scrollTo({top:card.offsetLeft<dist()?t.start+card.offsetLeft*pace:t.end-1,behavior:'instant'})};
    rail.addEventListener('focusin',show,{signal:leave.signal});
  }
  all('.dn-block').forEach((b,i,list)=>{
    const nextB=list[i+1];if(!nextB)return;
    gsap.to(b,{scale:.94,opacity:.55,borderRadius:'36px',ease:'none',transformOrigin:'50% 0%',scrollTrigger:{trigger:nextB,start:'top bottom',end:'top top',scrub:true}});
  });
  gsap.from('.dn-team-rail',{x:120,opacity:0,duration:1.2,ease:'expo.out',scrollTrigger:{trigger:'.dn-team',start:'top 75%'}});
  return()=>leave.abort();
});

addEventListener('load',()=>ScrollTrigger.refresh());
})();
