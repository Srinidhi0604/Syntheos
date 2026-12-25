/* Sign-in page: a sheet of liquid with two surfaces, each a column of damped springs, that crosses the card to swap the forms.
   The page works without the motion: the swap, the request and the way in never wait for a frame to be drawn. */
(function(){
'use strict';
const $=s=>document.querySelector(s),card=$('.card'),svg=$('.liquid'),wave=$('#wave'),glass=$('.glass'),tint=$('#tint');
const reduced=matchMedia('(prefers-reduced-motion: reduce)'),phone=matchMedia('(max-width:760px)');

/* On a first visit the graphics card needs up to a second before it can draw this page. Keep the previous page up until frames flow,
   so the fade between the two never freezes halfway. */
addEventListener('pagereveal',async e=>{
  try{await e.viewTransition.ready}catch{return}
  const fades=document.getAnimations().filter(a=>a.effect.pseudoElement?.startsWith('::view-transition'));
  fades.forEach(a=>a.pause());
  let frames=0;const end=performance.now()+1500;   // the wait shows up before the fifth frame; the limit is for a very slow machine
  requestAnimationFrame(function look(now){
    if(++frames<6&&now<end)requestAnimationFrame(look);else fades.forEach(a=>a.play());
  });
});

/* ---------- The liquid ---------- */
const N=30,DT=1/120,OUT=.24;                                   // nodes per surface, step, how far past the card a hidden surface rests
const edge=(p,flip)=>({p,to:p,v:0,flip,phase:flip?2:0,x:new Float64Array(N),w:new Float64Array(N)});
const split=()=>phone.matches?.345:.5;
const rest=()=>({in:[-OUT,split()],up:[1-split(),1+OUT],open:[-OUT,1+OUT]})[card.dataset.mode];
const left=edge(-OUT,1),right=edge(split(),0),lines=[.16,.34,.52,.7,.86].map(at=>{
  const el=document.createElementNS('http://www.w3.org/2000/svg','path');$('.liquid .lines').append(el);return{at,el}});
let clock=0,last=0,debt=0,W=1,H=1,late=0;

function step(e){
  e.v+=(46*(e.to-e.p)-10.8*e.v)*DT;e.p+=e.v*DT;
  for(let i=0;i<N;i++){
    const u=i/(N-1),x=e.x[i],push=e.v*(6.6*Math.sin(u*6.6+e.phase)+3.4*Math.sin(u*11+e.phase*1.7));
    const pull=(e.x[i-1]??x)+(e.x[i+1]??x)-2*x;
    e.w[i]+=(push-70*x+210*pull-10.5*e.w[i])*DT;
  }
  for(let i=0;i<N;i++)e.x[i]+=e.w[i]*DT;
}
const swell=(e,u)=>(e.flip?-1:1)*(.034*Math.sin((u*1.3-.38)*Math.PI)+.006*Math.sin(u*5+clock*1.1))+.004*Math.sin(u*9-clock*.8);
const surface=e=>Array.from({length:N},(_,i)=>e.p+e.x[i]+swell(e,i/(N-1)));
const spot=(at,i)=>{const a=at*(phone.matches?H:W),b=i/(N-1)*((phone.matches?W:H)+48)-24;   // runs past the card, so its ends never show
  return phone.matches?[b,a]:[a,b]};
/* A smooth curve through the midpoints of the nodes */
function trace(xs,back){
  const p=xs.map(spot);if(back)p.reverse();
  let d=p[0].map(n=>n.toFixed(1)).join(' ');
  for(let i=1;i<N-1;i++)d+=`Q${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)} ${((p[i][0]+p[i+1][0])/2).toFixed(1)} ${((p[i][1]+p[i+1][1])/2).toFixed(1)}`;
  return d+'L'+p[N-1].map(n=>n.toFixed(1)).join(' ');
}
function draw(){
  const a=surface(left),b=surface(right);
  wave.setAttribute('d','M'+trace(a)+'L'+trace(b,true)+'Z');
  for(const {at,el} of lines){
    el.setAttribute('d','M'+trace(a.map((x,i)=>x+(b[i]-x)*at+.007*Math.sin(i*.33+at*9+clock*.6))));
    el.style.opacity=.06+.12*at;
  }
}
function frame(now){
  debt=Math.min(debt+(now-last)/1000,.05);last=now;
  for(;debt>=DT;debt-=DT){clock+=DT;step(left);step(right)}
  draw();requestAnimationFrame(frame);
}
/* The surface in front leaves at once and the one behind follows, from wherever both are now */
function flow(){
  const [l,r]=rest();clearTimeout(late);
  if(reduced.matches){for(const [e,to] of [[left,l],[right,r]]){e.p=e.to=to;e.v=0;e.x.fill(0);e.w.fill(0)}draw();return}
  const first=()=>{left.to=l;left.phase=Math.random()*6},second=()=>{right.to=r;right.phase=Math.random()*6};
  if(card.dataset.mode==='up'){second();late=setTimeout(first,300)}else{first();late=setTimeout(second,card.dataset.mode==='open'?0:300)}
}
function size(){
  W=card.clientWidth||1;H=card.clientHeight||1;svg.setAttribute('viewBox',`0 0 ${W} ${H}`);
  tint.setAttribute('x2',phone.matches?0:1);tint.setAttribute('y2',phone.matches?1:0);   // the glass thins towards the surface, whichever way it faces
  [left.to,right.to]=rest();if(reduced.matches){left.p=left.to;right.p=right.to}
  clearTimeout(late);draw();
}
new ResizeObserver(size).observe(card);size();glass.hidden=false;
if(!reduced.matches)requestAnimationFrame(t=>{last=t;frame(t)});

/* ---------- Forms ---------- */
const forms={in:$('.enter'),up:$('.create')},hello={in:$('.hello-in'),up:$('.hello-up')};
let busy=false;
function show(mode){
  if(busy||card.dataset.mode===mode)return;
  const from=forms[card.dataset.mode],to=forms[mode];
  to.email.value=from.email.value||to.email.value;say(to,'');
  card.dataset.mode=mode;from.inert=true;to.inert=false;
  for(const k in hello){hello[k].setAttribute('aria-hidden',k!==mode);hello[k].querySelector('a').tabIndex=k===mode?0:-1}
  document.title=(mode==='in'?'Sign in':'Create account')+' · Syntheos';
  flow();
  if(matchMedia('(hover:hover)').matches)to.email.focus({preventScroll:true});   // on a phone this would throw up the keyboard
  else to.querySelector('h1').scrollIntoView({block:'nearest'});
}
document.querySelectorAll('[data-to]').forEach(b=>b.addEventListener('click',()=>show(b.dataset.to)));

function say(form,text,bad){
  form.querySelector('.note').textContent=text;
  for(const f of [form.email,form.password])f.toggleAttribute('aria-invalid',false);
  if(bad){bad.setAttribute('aria-invalid','true');bad.focus()}
}
const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
async function send(form){
  const next=new URLSearchParams(location.search).get('next');
  const options={method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:form.email.value,password:form.password.value,next:next?next+location.hash:''})};
  for(let tries=0;tries<4;tries++){
    try{
      const r=await fetch('/api/auth/enter',{...options,signal:AbortSignal.timeout(5000)});
      if(r.ok)return(await r.json()).to;
      if(r.status===400)return null;
    }catch{}
    await wait(400);
  }
  throw Error('no answer');
}
/* Right after start-up the main application can lag behind this page. Give it a moment rather than opening an error. */
async function ready(to){
  if(to.startsWith('/app/'))return;
  for(const end=Date.now()+20000;Date.now()<end;await wait(700)){
    const up=await fetch('/healthz',{signal:AbortSignal.timeout(4000)}).then(r=>r.ok,()=>false);
    if(up)return;
    $('.opening').textContent='Starting the workspace…';
  }
}
for(const [mode,form] of Object.entries(forms)){
  const label=form.querySelector('.go span'),idle=label.textContent,button=form.querySelector('.go');
  const free=()=>{busy=false;label.textContent=idle;button.removeAttribute('aria-disabled')};
  form.noValidate=true;
  form.addEventListener('input',()=>{if(!busy)say(form,'')});
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;
    if(!form.email.value.trim())return say(form,'Enter your email address.',form.email);
    if(!form.password.value)return say(form,'Enter a password.',form.password);
    busy=true;say(form,'');label.textContent=mode==='in'?'Signing in…':'Creating your account…';button.setAttribute('aria-disabled','true');
    let to;try{to=await send(form)}catch{free();return say(form,'Syntheos is not answering. Check that it is running, then try again.')}
    if(!to){free();return say(form,'Enter an email and a password.',form.email)}
    form.inert=true;$('.opening').textContent='Opening your workspace…';card.dataset.mode='open';flow();
    await Promise.all([ready(to),wait(reduced.matches?0:750)]);
    location.replace(to);
  });
}
/* Coming back with the browser's Back button: start clean, or go straight in if signed in */
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
})();
