/* Sign-in page: a soft body of slime that crosses the card to swap the forms.
   The page works without the motion: the swap, the request and the way in never wait for a frame to be drawn. */
(function(){
'use strict';
const $=s=>document.querySelector(s),card=$('.card'),svg=$('.liquid'),wave=$('#wave'),glass=$('.glass');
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
/* A loop of points around one soft body. x runs across the card (down it on phones) and y along the border, both in card lengths.
   Its weight pulls it to the side it belongs on, its volume is kept, and walls just outside the card hold it, so it always settles filling its half. */
const N=84,DT=1/120,OUT=.07,PAD=.1,NEAR=.05;   // points, step, how far outside the card the walls stand, thinnest neck or gap
const X=new Float64Array(N),Y=new Float64Array(N),U=new Float64Array(N),V=new Float64Array(N),A=new Float64Array(N),B=new Float64Array(N);
const split=()=>phone.matches?.345:.5,rnd=(a,b)=>a+Math.random()*(b-a);
let clock=0,last=0,debt=0,W=1,H=1,tall=1,side=-1,t=9,full=1,reach=[],grip=[];
const lumps=(list,y)=>{let s=0;for(const [at,wide,high] of list)s+=high*Math.exp(-(((y/tall-at)/wide)**2));return s};
/* Uneven on purpose: each run picks its own places, widths and strengths */
const scatter=(n,low,high)=>{const o=rnd(0,1);return Array.from({length:n},(_,i)=>[(o+i+rnd(-.28,.28))/n%1,rnd(.05,.13),rnd(low,high)])};
const creep=y=>.013*Math.sin(y*5+clock*.53+2*Math.sin(clock*.31))+.007*Math.sin(y*11-clock*.83+Math.sin(clock*.47));
const goal=()=>card.dataset.mode==='open'?1.06*(1+2*OUT)*(tall+2*PAD):(split()+OUT)*(tall+2*PAD);

function step(){
  const lo=-OUT,hi=1+OUT,top=tall+PAD,open=card.dataset.mode==='open',level=side<0?split():1-split();
  t+=DT;clock+=DT;
  // it gathers for a moment before it goes, and swells a little on the way
  const pull=t<.09?0:Math.min(1,(t-.09)/.12)*(open?4:21),puff=t<.1?-.05*Math.sin(t*31.4):t<.8?.2*Math.sin((t-.1)*4.49):0;
  let area=0,loose=0;
  for(let i=0;i<N;i++){
    const p=(i+N-1)%N,q=(i+1)%N,dx=X[q]-X[p],dy=Y[q]-Y[p],len=Math.hypot(dx,dy)||1e-6,nx=dy/len,ny=-dx/len;   // the outward normal
    const lx=X[p]+X[q]-2*X[i],ly=Y[p]+Y[q]-2*Y[i],g=(i+N-3)%N,h=(i+3)%N,wx=X[g]+X[h]-2*X[i],wy=Y[g]+Y[h]-2*Y[i],ahead=side*nx;   // the skin: measured wide, so it irons out small creases
    const deep=open?1:side*(X[i]-level)-creep(Y[i]),drag=deep<0?-side*pull*deep:0;   // short of the border it is dragged across, beyond it it presses outwards
    const load=(deep>0?pull*deep:0)+(ahead>0?ahead*lumps(reach,Y[i])*(open?.5:1)*(t<.09?0:Math.max(0,1-t/.6)):0)+18*((wx+4*lx)*nx+(wy+4*ly)*ny);
    A[i]=U[i]+(drag+nx*load+45*(U[p]+U[q]-2*U[i])-3.6*U[i])*DT;B[i]=V[i]+(ny*load+45*(V[p]+V[q]-2*V[i])-3.6*V[i])*DT;
  }
  for(let i=0;i<N;i++){U[i]=A[i];V[i]=B[i];X[i]+=U[i]*DT;Y[i]+=V[i]*DT}
  for(let i=0;i<N;i++){                                        // slide the points along the outline so they stay evenly spaced, and iron out creases
    const p=(i+N-1)%N,q=(i+1)%N,dx=X[q]-X[p],dy=Y[q]-Y[p],lx=X[p]+X[q]-2*X[i],ly=Y[p]+Y[q]-2*Y[i],s=.38*(lx*dx+ly*dy)/(dx*dx+dy*dy||1e-9);
    X[i]+=dx*s+.13*lx;Y[i]+=dy*s+.13*ly;
  }
  for(let i=0;i<N;i++){
    const p=(i+N-1)%N,q=(i+1)%N;area+=X[i]*Y[q]-X[q]*Y[i];
    A[i]=(Y[q]-Y[p])/2;B[i]=(X[p]-X[q])/2;
    if(X[i]>lo&&X[i]<hi&&Y[i]>-PAD&&Y[i]<top)loose+=Math.hypot(A[i],B[i]);
  }
  full+=(goal()*(open?1:1+puff)-full)*DT*(open?3.4:30);
  const fix=Math.max(-.006,Math.min(.006,(full-area/2)/Math.max(loose,.1)*.5));
  for(let i=0;i<N;i++){
    const l=Math.hypot(A[i],B[i])||1e-6,fx=A[i]/l*fix,fy=B[i]/l*fix;
    X[i]+=fx;Y[i]+=fy;U[i]+=fx/DT;V[i]+=fy/DT;
    if((side>0?X[i]-lo:hi-X[i])<.02&&t<.1+lumps(grip,Y[i])){X[i]=side>0?lo:hi;U[i]=V[i]=0}   // it clings to the wall it is leaving, longer in some places
    if(X[i]<lo||X[i]>hi){X[i]=X[i]<lo?lo:hi;U[i]=0;V[i]*=.9}
    if(Y[i]<-PAD||Y[i]>top){Y[i]=Y[i]<top?-PAD:top;V[i]=0;U[i]*=.97}
  }
  for(let i=0;i<N;i++)for(let j=i+4;j<N&&j<i+N-3;j++){         // the outline never touches itself
    const dx=X[j]-X[i],dy=Y[j]-Y[i],d2=dx*dx+dy*dy;if(d2>NEAR*NEAR)continue;
    const d=Math.sqrt(d2)||1e-6,s=.4*(NEAR-d)/d,m=Math.min(0,(U[j]-U[i])*dx+(V[j]-V[i])*dy)/(d2||1e-9)/2;
    X[i]-=dx*s;Y[i]-=dy*s;X[j]+=dx*s;Y[j]+=dy*s;U[i]+=dx*m;V[i]+=dy*m;U[j]-=dx*m;V[j]-=dy*m;
  }
}
/* A smooth closed curve through the midpoints of the points */
function draw(){
  const at=i=>phone.matches?[Y[i]*H,X[i]*H]:[X[i]*W,Y[i]*W],f=n=>n.toFixed(1);let d='',[x,y]=at(N-1);
  for(let i=0;i<=N;i++){const [a,b]=at(i%N),m=f((x+a)/2)+' '+f((y+b)/2);d+=i?`Q${f(x)} ${f(y)} ${m}`:'M'+m;x=a;y=b}
  wave.setAttribute('d',d+'Z');
}
/* At rest at once: the points spread evenly around the half it belongs on */
function lay(){
  const open=card.dataset.mode==='open',a=side<0||open?-OUT:1-split(),w=open?1+2*OUT:split()+OUT,h=tall+2*PAD;
  for(let i=0;i<N;i++){
    let s=i/N*2*(w+h),x=0,y=0;if(s<w)x=s;else if((s-=w)<h){x=w;y=s}else if((s-=h)<w){x=w-s;y=h}else y=h-(s-w);
    X[i]=a+x;Y[i]=y-PAD;U[i]=V[i]=0;if(!open&&(side<0?x===w:x===0))X[i]+=side*creep(Y[i]);
  }
  full=goal();t=9;draw();
}
function frame(now){
  if(document.documentElement.classList.contains('inking')){last=now;requestAnimationFrame(frame);return}   // the theme ink is crossing (theme.js): hold still, so the graphics card draws one moving thing
  debt=Math.min(debt+(now-last)/1000,.05);last=now;
  for(;debt>=DT;debt-=DT)step();
  draw();requestAnimationFrame(frame);
}
/* The weight changes sides and the body follows from whatever shape and speed it has now */
function flow(){
  side=card.dataset.mode==='open'?-side:card.dataset.mode==='up'?1:-1;t=0;
  reach=scatter(3,10,130);grip=scatter(3,.3,.7);
  if(reduced.matches)lay();
}
function size(){
  W=card.clientWidth||1;H=card.clientHeight||1;tall=phone.matches?W/H:H/W;svg.setAttribute('viewBox',`0 0 ${W} ${H}`);
  lay();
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
