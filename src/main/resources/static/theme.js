/* Light and dark theme, and the ink that carries one over the other. Loaded in <head> before the stylesheets, so the saved theme is there for the first paint.
   <theme-toggle></theme-toggle> places the switch. Pages that paint colours from script listen for 'themechange' and draw again.
   The new theme spreads from the switch as liquid: droplets fly ahead, a lobed front follows and swallows them. Pressing the switch again on the way pulls the ink back.
   Without view transitions, or with reduced motion, the theme simply changes. */
(function(){
'use strict';
const KEY='syntheos.theme',root=document.documentElement,reduced=matchMedia('(prefers-reduced-motion: reduce)');
const T=1150,LAG=90,MAX=2400;   // ms: how long the ink takes to cover the page, the head start the knob gets, and the most a slow machine may take
let ink=null;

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
const follow=()=>{if(!ink){choose(saved());paint(saved())}};
addEventListener('storage',e=>{if(e.key===KEY)follow()});          // changed in another tab
addEventListener('pageshow',e=>{if(e.persisted)follow()});         // back to a page kept from before the change

customElements.define('theme-toggle',class extends HTMLElement{
  connectedCallback(){
    if(this.firstChild)return;
    this.innerHTML=`<button type="button" role="switch" aria-label="Dark mode" title="Dark mode" aria-checked="${root.dataset.theme==='dark'}"><span class="tt-live"><i class="tt-knob"><svg viewBox="0 0 24 24" aria-hidden="true"><mask id="tt-bite"><path fill="#fff" d="M0 0h24v24H0z"/><circle class="tt-cut" cx="12" cy="12" r="6"/></mask><path class="tt-rays" d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4 6.9 6.9M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5"/><g mask="url(#tt-bite)"><circle class="tt-core" cx="12" cy="12" r="4.4"/></g></svg></i></span></button>`;
    this.firstChild.addEventListener('click',()=>press(this.firstChild));
  }
});

function press(button){
  if(ink){ink.dir*=-1;ink.end=performance.now()+MAX;choose(ink.dir>0?ink.to:other(ink.to));return}
  const to=other(root.dataset.theme);
  if(!document.startViewTransition||reduced.matches){choose(to);paint(to);return}
  const mine=ink={to,dir:1,p:-LAG/T,box:button.getBoundingClientRect()};
  root.classList.add('inking');
  const change=document.startViewTransition(()=>{choose(mine.dir>0?to:other(to));paint(to)});
  change.ready.then(()=>spread(mine)).catch(()=>{});
  change.finished.finally(()=>{const t=mine.dir>0?to:other(to);ink=null;root.classList.remove('inking');choose(t);paint(t)});
}
/* While the ink runs the browser shows pictures of the page, so a press lands on the document instead of the switch. */
addEventListener('click',e=>{
  if(!ink||!e.isTrusted||e.target.closest?.('theme-toggle'))return;
  const b=ink.box;
  if(e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom)press();
},true);

function spread(mine){
  const shape=splash(innerWidth,innerHeight,mine.box.left+mine.box.width/2,mine.box.top+mine.box.height/2);
  const cut=d=>({clipPath:[d,d]});
  const mask=root.animate(cut(shape(0)),{pseudoElement:'::view-transition-new(root)',duration:1e6});   // held open; every frame hands it a new outline
  let last=performance.now();mine.end=last+MAX;
  requestAnimationFrame(function frame(now){
    if(ink!==mine)return;
    mine.p+=mine.dir*Math.min(Math.max(now-last,0),34)/T;last=now;   // a slow frame delays the ink instead of making it jump
    if(mine.p>=1||(mine.dir<0&&mine.p<=0)||now>mine.end){if(mine.dir<0)paint(other(mine.to));mask.cancel();return}
    mask.effect.setKeyframes(cut(shape(mine.p)));
    requestAnimationFrame(frame);
  });
}

/** Returns shape(p): the outline of the ink at progress p (0 to 1) as a CSS path(). It is a field of circles melted together (smooth minimum of their distances), traced by marching squares. */
function splash(W,H,x,y){
  const rnd=(a,b)=>a+Math.random()*(b-a),out=t=>1-(1-Math.min(Math.max(t,0),1))**3;
  const reach=Math.hypot(Math.max(x,W-x),Math.max(y,H-y))*1.14,first=Math.max(40,reach*.075),TAU=Math.PI*2,LOBES=26;
  const lobes=Array.from({length:LOBES},(_,i)=>({a:(i+rnd(-.32,.32))/LOBES*TAU,r:rnd(.045,.14),at:rnd(.89,1.02),arm:rnd(-.25,.5)}));
  const drops=Array.from({length:30},(_,i)=>{   // the first few stay near the switch, the rest head for anywhere on the page
    const near=i<9,a=rnd(0,TAU),tx=near?x+Math.cos(a)*first*2.4:rnd(0,W),ty=near?y+Math.sin(a)*first*2.4:rnd(0,H);
    return{a:Math.atan2(ty-y,tx-x),far:Math.hypot(tx-x,ty-y)*rnd(.75,1),born:near?rnd(0,.06):rnd(.03,.36),r:reach*(near?rnd(.006,.014):rnd(.008,.024))};
  });
  const s=Math.max(6,Math.sqrt(W*H/16000)),nx=Math.ceil(W/s)+4,ny=Math.ceil(H/s)+4,N=nx*ny,X=i=>(i-1.5)*s;
  const f=new Float32Array(N),next=new Int32Array(N*2);
  // Cell corners inside the ink (1 top left, 2 top right, 4 bottom right, 8 bottom left) to directed edges (0 top, 1 right, 2 bottom, 3 left), ink on the right-hand side
  const SEG=[[],[0,3],[1,0],[1,3],[2,1],[0,3,2,1],[2,0],[2,3],[3,2],[0,2],[1,0,3,2],[1,2],[3,1],[0,1],[3,0],[]];
  let k=6;
  function melt(cx,cy,r){
    const m=r+Math.max(k,s*1.5),i1=Math.min(nx-1,Math.ceil((cx+m)/s+1.5)),j1=Math.min(ny-1,Math.ceil((cy+m)/s+1.5));
    for(let j=Math.max(0,Math.floor((cy-m)/s+1.5));j<=j1;j++)for(let i=Math.max(0,Math.floor((cx-m)/s+1.5));i<=i1;i++){
      const n=j*nx+i,d=Math.hypot(X(i)-cx,X(j)-cy)-r,h=Math.max(k-Math.abs(f[n]-d),0)/k;
      f[n]=Math.min(f[n],d)-h*h*k/4;
    }
  }
  const spot=e=>{   // where the outline crosses grid edge e
    const n=e%N,down=e>=N,t=f[n]/(f[n]-f[n+(down?nx:1)]),i=n%nx,j=(n-i)/nx;
    return down?[X(i),X(j)+t*s]:[X(i)+t*s,X(j)];
  };
  return p=>{
    if(p<=0)return'path("M0 0")';
    const front=first*out(p/.2)+(reach-first)*p**1.8,early=Math.max(0,1-p/.22);
    k=Math.min(Math.max(front*.06,5),24);
    for(let j=0,n=0;j<ny;j++)for(let i=0;i<nx;i++,n++)f[n]=Math.hypot(X(i)-x,X(j)-y)-front*.9;
    for(const l of lobes){const d=front*l.at*(1+l.arm*early),a=l.a+.05*Math.sin(p*7+l.a*3);melt(x+Math.cos(a)*d,y+Math.sin(a)*d,front*l.r*(1+early*.6))}
    let d='';
    for(const o of drops){
      const q=(p-o.born)/.42;if(q<=0)continue;
      const go=o.far*out(q)*(1+.05*p),r=o.r*(.35+.65*out(q))*Math.min(1,q*7),cx=x+Math.cos(o.a)*go,cy=y+Math.sin(o.a)*go;
      melt(cx,cy,r);
      if(r<s*3)d+=`M${(cx-r).toFixed(1)} ${cy.toFixed(1)}a${r.toFixed(1)} ${r.toFixed(1)} 0 1 1 ${(2*r).toFixed(1)} 0a${r.toFixed(1)} ${r.toFixed(1)} 0 1 1 ${(-2*r).toFixed(1)} 0`;   // too small for the grid: a true circle
    }
    for(let i=0;i<nx;i++)f[i]=f[N-1-i]=s;for(let j=0;j<ny;j++)f[j*nx]=f[j*nx+nx-1]=s;   // the rim is dry, so every outline closes (off screen)
    next.fill(-1);const starts=[];
    for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
      const n=j*nx+i,seg=SEG[(f[n]<0)|(f[n+1]<0)<<1|(f[n+nx+1]<0)<<2|(f[n+nx]<0)<<3];
      for(let q=0;q<seg.length;q+=2){const e=[n,N+n+1,n+nx,N+n];next[e[seg[q]]]=e[seg[q+1]];starts.push(e[seg[q]])}
    }
    for(const start of starts){
      if(next[start]<0)continue;
      const pts=[];for(let e=start;next[e]>=0;){const to=next[e];next[e]=-1;pts.push(spot(e));e=to}
      let a=pts[pts.length-1];const mid=(u,v)=>((u[0]+v[0])/2).toFixed(1)+' '+((u[1]+v[1])/2).toFixed(1);
      d+='M'+mid(a,pts[0]);
      for(let i=0;i<pts.length;i++)d+=`Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mid(pts[i],pts[(i+1)%pts.length])}`;
      d+='Z';
    }
    return`path("${d||'M0 0'}")`;
  };
}
window.Theme={splash};   // tools/check-theme.cjs reads the outline
})();
