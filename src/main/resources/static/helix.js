/* Particle double helix for the public pages: a green helix that keeps shedding plumes like ink in water, and parts where the pointer goes.
   All motion runs in the vertex shader, so the CPU only updates four uniforms a frame. One WebGL context per mount; paused off screen and in hidden tabs.
   Usage: const h = await Helix.mount(host, { count: 26000, tilt: -.55 }); h.destroy();
   Reduced motion draws one still frame. Without WebGL the host keeps its CSS background and nothing else changes. */
(function(){
'use strict';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const three=()=>import('/vendor/three/three.module.js');

const VERT=`
uniform float uTime,uPx,uSize,uAspect;uniform vec2 uMouse;uniform float uMouseOn;
attribute vec4 aSeed; /* x: place along the helix, y: strand or rung, z: random, w: random */
varying float vA;varying float vTone;
vec3 flow(vec3 p,float t){ /* cheap divergence-ish flow from layered sines: soft, swirling, never repeating visibly */
  return vec3(sin(p.y*1.3+t*.7)+sin(p.z*2.1-t*.4)*.5,
              sin(p.z*1.1+t*.5)+sin(p.x*1.9+t*.3)*.5,
              sin(p.x*1.2-t*.6)+sin(p.y*1.7+t*.5)*.5);}
void main(){
  float s=aSeed.x,k=aSeed.y,r1=aSeed.z,r2=aSeed.w;
  float y=(s-.5)*9.;                     /* length along the axis */
  float a=y*1.05+uTime*.18;              /* twist, slowly turning */
  float side=k<.5?0.:3.14159;
  vec3 p;
  if(k<.9){p=vec3(cos(a+side),y,sin(a+side))*vec3(1.05,1.,1.05);}
  else{ float m=fract(r1*7.3)*2.-1.; p=vec3(cos(a)*m,y,sin(a)*m)*vec3(1.05,1.,1.05);} /* rungs: points between the strands */
  p.x+=sin(y*.32+.6)*.9;                 /* a gentle bend, like the helix is floating */
  /* shedding: each particle drifts off the strand along the flow, fades, and is reborn on the strand */
  float life=fract(uTime*(.035+r2*.05)+r1);
  float loose=smoothstep(.25,1.,r2);     /* a dense core stays close, the rest plume outward */
  vec3 q=p;
  for(int i=0;i<3;i++){q+=flow(q*.55+r1,uTime*.25+float(i))*.34*life*loose;}
  vec3 j=vec3(fract(r1*91.7),fract(r2*57.3),fract(r1*13.1+r2*7.9))-.5;q+=j*(.42+1.1*life*loose)*(.55+.45*fract(r2*31.7));
  vec4 mv=modelViewMatrix*vec4(q,1.);
  vec4 clip=projectionMatrix*mv;
  /* pointer parts the cloud in screen space */
  vec2 ndc=clip.xy/clip.w;vec2 d=(ndc-uMouse)*vec2(uAspect,1.);float dl=length(d); /* x scaled by aspect, so the parting is a circle on screen */
  float push=uMouseOn*smoothstep(.32,0.,dl)*.18;
  clip.xy+=normalize(d+1e-5)*vec2(1./uAspect,1.)*push*clip.w;
  gl_Position=clip;
  float fade=1.-smoothstep(.55,1.,life*loose);
  vA=fade*(.35+.65*(1.-loose*.6))*smoothstep(4.8,3.6,abs(y));
  vTone=clamp(r2*.7+life*loose*.6,0.,1.);
  gl_PointSize=uSize*uPx*(.6+1.1*r1*(1.-loose*.5))*(6.5/ -mv.z);
}`;
const FRAG=`
uniform vec3 uDeep,uMid,uLight;varying float vA;varying float vTone;
void main(){
  vec2 c=gl_PointCoord-.5;float d=dot(c,c);if(d>.25)discard;
  vec3 col=vTone<.5?mix(uDeep,uMid,vTone*2.):mix(uMid,uLight,vTone*2.-1.);
  gl_FragColor=vec4(col,vA*smoothstep(.25,.05,d)*.9);
}`;

async function mount(host,opt={}){
  let T;try{T=await three()}catch{return{destroy(){}}}
  let renderer;try{renderer=new T.WebGLRenderer({antialias:false,alpha:true,powerPreference:'high-performance'})}catch{return{destroy(){}}}
  renderer.setClearColor(0x000000,0);
  const cv=renderer.domElement;cv.className='helix-canvas';cv.setAttribute('aria-hidden','true');host.append(cv);
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(34,1,.1,100);cam.position.set(0,0,opt.distance||10.5);
  const n=opt.count||26000,seed=new Float32Array(n*4);
  for(let i=0;i<n;i++){seed[i*4]=Math.random();seed[i*4+1]=Math.random()<.12?.95:(i%2?.25:.75);seed[i*4+2]=Math.random();seed[i*4+3]=Math.random()}
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(n*3),3)); /* positions come from the shader */
  g.setAttribute('aSeed',new T.BufferAttribute(seed,4));
  g.boundingSphere=new T.Sphere(new T.Vector3(),20);
  const css=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const u={uTime:{value:opt.time??8},uAspect:{value:1},uPx:{value:1},uSize:{value:opt.size||2.6},uMouse:{value:new T.Vector2(9,9)},uMouseOn:{value:0},
    uDeep:{value:new T.Color(opt.deep||'#2f6b33')},uMid:{value:new T.Color(opt.mid||'#86b245')},uLight:{value:new T.Color(opt.light||css('--lime-deep')||'#d6e57a')}};
  const tones=()=>{const night=document.documentElement.dataset.theme==='dark';u.uDeep.value.set(opt.deep||(night?'#58ab86':'#2f6b33'));u.uMid.value.set(opt.mid||(night?'#b9de74':'#86b245'));if(!running)renderer.render(scene,cam)};   // on the dark ground the deep green would vanish
  const mat=new T.ShaderMaterial({vertexShader:VERT,fragmentShader:FRAG,uniforms:u,transparent:true,depthWrite:false});
  const pts=new T.Points(g,mat);pts.rotation.z=opt.tilt??-.62;pts.rotation.x=.25;scene.add(pts);

  let raf=0,running=false,visible=true,last=performance.now(),mx=9,my=9,on=0;
  const size=()=>{const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;const pr=Math.min(devicePixelRatio||1,2);renderer.setPixelRatio(pr);renderer.setSize(w,h,false);
    cam.aspect=w/h;cam.updateProjectionMatrix();u.uAspect.value=w/h;u.uPx.value=pr*Math.min(1.4,Math.max(.8,h/800));if(!running)renderer.render(scene,cam)};
  const tick=now=>{if(!running)return;const dt=Math.min((now-last)/1000,.05);last=now;u.uTime.value+=dt;
    /* ease the pointer, so the parting follows like water rather than snapping */
    const m=u.uMouse.value;m.x+=(mx-m.x)*Math.min(dt*6,1);m.y+=(my-m.y)*Math.min(dt*6,1);u.uMouseOn.value+=(on-u.uMouseOn.value)*Math.min(dt*4,1);
    pts.rotation.y=Math.sin(u.uTime.value*.05)*.18;renderer.render(scene,cam);raf=requestAnimationFrame(tick)};
  const go=()=>{if(running||reduced.matches||!visible||document.hidden)return;running=true;last=performance.now();raf=requestAnimationFrame(tick)};
  const stop=()=>{running=false;cancelAnimationFrame(raf)};
  const move=e=>{const r=host.getBoundingClientRect();mx=(e.clientX-r.left)/r.width*2-1;my=-((e.clientY-r.top)/r.height*2-1);on=e.clientY>=r.top&&e.clientY<=r.bottom?1:0};
  const leave=()=>{on=0};
  const ro=new ResizeObserver(size);ro.observe(host);
  const io=new IntersectionObserver(e=>{visible=e[0].isIntersecting;visible?go():stop()});io.observe(host);
  const vis=()=>document.hidden?stop():go();document.addEventListener('visibilitychange',vis);
  const mm=()=>reduced.matches?(stop(),renderer.render(scene,cam)):go();reduced.addEventListener('change',mm);
  addEventListener('pointermove',move,{passive:true});document.addEventListener('pointerleave',leave);
  addEventListener('themechange',tones);
  size();tones();go();
  requestAnimationFrame(()=>host.classList.add('helix-on'));
  return{destroy(){stop();ro.disconnect();io.disconnect();document.removeEventListener('visibilitychange',vis);reduced.removeEventListener('change',mm);
    removeEventListener('pointermove',move);removeEventListener('themechange',tones);document.removeEventListener('pointerleave',leave);g.dispose();mat.dispose();renderer.dispose();renderer.forceContextLoss();cv.remove()}};
}
window.Helix={mount};
})();
