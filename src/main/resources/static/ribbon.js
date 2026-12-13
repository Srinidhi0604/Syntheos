/* Display renderer for protein ribbons: the live picture on the landing page, the workspace home and empty states.
   It reads one PDB file, draws a smooth ribbon with rim light, and marks the ligand or chromophore (the "site") in amber.
   Display only: the scientific viewer stays iCn3D (structure-viewer.js). Three.js is loaded on first use, so pages that never show a ribbon pay nothing.
   Usage:  const r = await Ribbon.mount(hostElement, { src: '/data/pdb/1EMA.pdb', spin: .12, site: true });  r.destroy();
   Falls back to a still drawing (2D canvas, same path) when WebGL is off, the page already holds too many contexts, or motion is reduced. */
(function(){
'use strict';
const MAX_LIVE=2;let live=0,threeLoad;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const three=()=>threeLoad||=import('/vendor/three/three.module.js');
const cache=new Map();

/* ---------- PDB -> chain of residues ---------- */
async function load(src){
  if(!cache.has(src))cache.set(src,fetch(src).then(r=>{if(!r.ok)throw new Error('structure file');return r.text()}).then(parse));
  return cache.get(src);
}
function parse(text){
  const res=[],seen=new Set(),ss=[],site=[];let firstChain=null;
  for(const line of text.split('\n')){
    const rec=line.slice(0,6);
    if(rec==='ENDMDL')break;
    if(rec==='HELIX '||rec==='SHEET '){
      const h=rec==='HELIX ';
      const c1=line[h?19:21],a=+line.slice(h?21:22,h?25:26),b=+line.slice(h?33:33,h?37:37);
      if(!Number.isNaN(a)&&!Number.isNaN(b))ss.push({chain:c1,a,b,type:h?'H':'E'});
    }else if(rec==='ATOM  '||rec==='HETATM'){
      const name=line.slice(12,16).trim(),resn=line.slice(17,20).trim(),chain=line[21],resi=+line.slice(22,26);
      if(resn==='HOH'||resn==='WAT')continue;
      const p=[+line.slice(30,38),+line.slice(38,46),+line.slice(46,54)];
      if(firstChain===null)firstChain=chain;
      if(rec==='HETATM'&&resn!=='MSE'&&resn!=='CRO'&&chain===firstChain&&/^(?:[A-Z0-9]{2,3})$/.test(resn)&&name!=='CA')site.push(p);
      if(rec==='HETATM'&&resn==='CRO'&&name!=='CA')site.push(p);
      if(name!=='CA'||chain!==firstChain)continue;
      const key=chain+resi;if(seen.has(key))continue;seen.add(key);
      res.push({resi,p,t:'C'});
    }
  }
  for(const s of ss)for(const r of res)if(r.resi>=s.a&&r.resi<=s.b)r.t=s.type;
  if(!ss.length)guess(res); // predicted models often ship without HELIX and SHEET records
  smoothTypes(res);
  const sitePts=[...new Map(site.map(p=>[p.join(),p])).values()];
  return{res,site:sitePts};
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
// Rough secondary structure from CA spacing: i to i+3 near 5.0-5.6 A is helical, i to i+2 near 6.4-7.2 A is extended.
function guess(res){
  for(let i=0;i<res.length-3;i++){
    const d3=dist(res[i].p,res[i+3].p),d2=dist(res[i].p,res[i+2].p);
    if(d3>4.8&&d3<5.8&&d2>5.0&&d2<5.8)for(let k=0;k<4;k++)res[i+k].t='H';
    else if(d2>6.3&&d2<7.3&&d3>9&&d3<10.8)for(let k=0;k<3;k++)if(res[i+k].t==='C')res[i+k].t='E';
  }
}
function smoothTypes(res){ // drop runs shorter than 3, so the ribbon does not flicker between shapes
  let i=0;while(i<res.length){let j=i;while(j<res.length&&res[j].t===res[i].t)j++;if(j-i<3&&res[i].t!=='C')for(let k=i;k<j;k++)res[k].t='C';i=j}
}

/* ---------- geometry ---------- */
const SHAPE={C:{w:.42,h:.42},H:{w:1.5,h:.32},E:{w:1.3,h:.3}};
function build(T,{res}){
  const pts=res.map(r=>new T.Vector3(...r.p));
  const curve=new T.CatmullRomCurve3(pts,false,'catmullrom',.5);
  const per=6,n=(res.length-1)*per+1,ring=10;
  const frames=curve.computeFrenetFrames(n-1,false);
  const pos=new Float32Array(n*ring*3),nor=new Float32Array(n*ring*3),along=new Float32Array(n*ring),idx=[];
  const tmp=new T.Vector3(),nrm=new T.Vector3();
  // width and height per sample, blended between neighbouring residues; strands end in an arrow head
  const wh=[];
  for(let s=0;s<n;s++){
    const f=s/per,i0=Math.min(Math.floor(f),res.length-1),i1=Math.min(i0+1,res.length-1),k=f-i0;
    const a=SHAPE[res[i0].t],b=SHAPE[res[i1].t],e=k*k*(3-2*k);
    let w=a.w+(b.w-a.w)*e,h=a.h+(b.h-a.h)*e;
    if(res[i0].t==='E'&&res[Math.min(i0+1,res.length-1)].t!=='E')w*=1.9-1.5*k; // arrow head
    wh.push([w,h]);
  }
  for(let s=0;s<n;s++){
    const c=curve.getPoint(s/(n-1)),N=frames.normals[s],B=frames.binormals[s],[w,h]=wh[s];
    for(let r=0;r<ring;r++){
      const a=r/ring*Math.PI*2,ca=Math.cos(a),sa=Math.sin(a),o=(s*ring+r)*3;
      tmp.copy(N).multiplyScalar(ca*w).addScaledVector(B,sa*h).add(c);
      pos[o]=tmp.x;pos[o+1]=tmp.y;pos[o+2]=tmp.z;
      nrm.copy(N).multiplyScalar(ca/Math.max(w,.05)).addScaledVector(B,sa/Math.max(h,.05)).normalize();
      nor[o]=nrm.x;nor[o+1]=nrm.y;nor[o+2]=nrm.z;
      along[s*ring+r]=s/(n-1);
    }
  }
  for(let s=0;s<n-1;s++)for(let r=0;r<ring;r++){const a=s*ring+r,b=s*ring+(r+1)%ring,c=(s+1)*ring+r,d=(s+1)*ring+(r+1)%ring;idx.push(a,c,b,b,c,d)}
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(pos,3));g.setAttribute('normal',new T.BufferAttribute(nor,3));g.setAttribute('along',new T.BufferAttribute(along,1));g.setIndex(idx);
  g.computeBoundingSphere();return g;
}

const VERT=`varying vec3 vN;varying vec3 vV;varying float vA;varying float vD;attribute float along;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=-mv.xyz;vA=along;vD=-mv.z;gl_Position=projectionMatrix*mv;}`;
const FRAG=`uniform vec3 cA;uniform vec3 cB;uniform vec3 rim;uniform float near;uniform float far;uniform float dim;varying vec3 vN;varying vec3 vV;varying float vA;varying float vD;
void main(){vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;vec3 v=normalize(vV);
float key=max(dot(n,normalize(vec3(-.4,.7,.6))),0.);float fill=max(dot(n,normalize(vec3(.6,-.2,.5))),0.)*.35;
float fres=pow(1.-max(dot(n,v),0.),2.6);
vec3 base=mix(cA,cB,smoothstep(0.,1.,vA));
vec3 col=base*(.20+.95*key+fill)+rim*fres*.9;
float depth=clamp((vD-near)/(far-near),0.,1.);
float a=mix(1.,.28,depth)*dim;
gl_FragColor=vec4(col*a,a);}`;

/* ---------- 2D fallback: the same trace, drawn flat ---------- */
function still(host,data,opt){
  const c=document.createElement('canvas');c.className='ribbon-canvas';c.setAttribute('role','img');c.setAttribute('aria-label',opt.label||'Protein structure');host.append(c);
  const draw=()=>{
    const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;const dpr=Math.min(devicePixelRatio||1,2);c.width=w*dpr;c.height=h*dpr;
    const g=c.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,w,h);
    const P=data.res.map(r=>r.p),cx=P.reduce((s,p)=>s+p[0],0)/P.length,cy=P.reduce((s,p)=>s+p[1],0)/P.length;
    let r=0;for(const p of P)r=Math.max(r,Math.hypot(p[0]-cx,p[1]-cy));const k=Math.min(w,h)*.42/r;
    g.lineCap=g.lineJoin='round';
    for(let i=1;i<P.length;i++){g.strokeStyle=`hsl(${150-i/P.length*70} 55% ${32+((i*7)%10)}%)`;g.lineWidth=data.res[i].t==='C'?2:5;g.beginPath();g.moveTo(w/2+(P[i-1][0]-cx)*k,h/2+(P[i-1][1]-cy)*k);g.lineTo(w/2+(P[i][0]-cx)*k,h/2+(P[i][1]-cy)*k);g.stroke()}
    if(opt.site)for(const p of data.site){g.fillStyle=css('--accent')||'#f2b04a';g.beginPath();g.arc(w/2+(p[0]-cx)*k,h/2+(p[1]-cy)*k,2.2,0,7);g.fill()}
  };
  draw();const ro=new ResizeObserver(draw);ro.observe(host);
  return{destroy(){ro.disconnect();c.remove()},pause(){},resume(){}};
}

/* ---------- scene (shared by the live canvas and still snapshots) ---------- */
function makeScene(T,data,opt){
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(32,1,.1,1000);
  const geo=build(T,data),sph=geo.boundingSphere;
  // Fit to the compact core, so a long floppy tail does not shrink the whole picture
  const rms=Math.sqrt(data.res.reduce((a,r)=>a+(r.p[0]-sph.center.x)**2+(r.p[1]-sph.center.y)**2+(r.p[2]-sph.center.z)**2,0)/data.res.length),R=Math.min(sph.radius,rms*2.1);
  const mat=new T.ShaderMaterial({vertexShader:VERT,fragmentShader:FRAG,side:T.DoubleSide,transparent:true,premultipliedAlpha:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor,
    uniforms:{cA:{value:new T.Color(opt.colourA||'#14625c')},cB:{value:new T.Color(opt.colourB||'#9cc24a')},rim:{value:new T.Color(opt.rim||'#eef4a6')},near:{value:R*1.4},far:{value:R*3.6},dim:{value:opt.dim??1}}});
  const group=new T.Group(),mesh=new T.Mesh(geo,mat);mesh.position.copy(sph.center).multiplyScalar(-1);group.add(mesh);scene.add(group);
  // the site: small amber spheres with a soft halo, inside the ribbon
  if(opt.site&&data.site.length){
    const sg=new T.SphereGeometry(.5,12,10),sm=new T.MeshBasicMaterial({color:new T.Color(css('--accent')||'#f2b04a')});
    const halo=new T.SpriteMaterial({map:glow(T),color:new T.Color(css('--accent')||'#f2b04a'),transparent:true,blending:T.AdditiveBlending,depthWrite:false,opacity:.9});
    const grp=new T.Group();
    for(const p of data.site){const m=new T.Mesh(sg,sm);m.position.set(p[0],p[1],p[2]);grp.add(m)}
    const c=data.site.reduce((a,p)=>[a[0]+p[0]/data.site.length,a[1]+p[1]/data.site.length,a[2]+p[2]/data.site.length],[0,0,0]);
    const s=new T.Sprite(halo);s.position.set(...c);s.scale.setScalar(R*.55);grp.add(s);
    grp.position.copy(mesh.position);group.add(grp);
  }
  const place=(w,h)=>{cam.aspect=w/h;const fov=cam.fov*Math.PI/180,fit=opt.fit??1,dist=(R*1.18/fit)/Math.sin(Math.min(fov/2,Math.atan(Math.tan(fov/2)*cam.aspect)));
    cam.position.set(0,0,dist);cam.near=dist-R*1.5;cam.far=dist+R*2;cam.updateProjectionMatrix();mat.uniforms.near.value=dist-R;mat.uniforms.far.value=dist+R};
  const dispose=()=>{geo.dispose();mat.dispose()};
  return{scene,cam,group,place,dispose};
}

/* ---------- live renderer ---------- */
async function mount(host,opt={}){
  const data=await load(opt.src);
  const gl=(()=>{try{const c=document.createElement('canvas'),x=c.getContext('webgl2')||c.getContext('webgl');x?.getExtension('WEBGL_lose_context')?.loseContext();return!!x}catch{return false}})();
  if(!gl||live>=MAX_LIVE)return still(host,data,opt);
  const T=await three();
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
  live++;
  renderer.setClearColor(0x000000,0);renderer.domElement.className='ribbon-canvas';renderer.domElement.setAttribute('role','img');renderer.domElement.setAttribute('aria-label',opt.label||'Protein structure, slowly turning');
  host.append(renderer.domElement);
  const {scene,cam,group,place,dispose:disposeScene}=makeScene(T,data,opt);
  let w=0,h=0,raf=0,running=false,visible=true,drag=0,tx=0,ty=0,rx=.25,ry=0,t0=performance.now();
  const spin=opt.spin??.12;
  const size=()=>{w=host.clientWidth;h=host.clientHeight;if(!w||!h)return;renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));renderer.setSize(w,h,false);place(w,h);frame()};
  const frame=()=>{renderer.render(scene,cam)};
  const tick=now=>{
    if(!running)return;
    const dt=Math.min((now-t0)/1000,.05);t0=now;
    ry+=spin*dt;rx+=(.25+ty*.25-rx)*Math.min(dt*3,1);group.rotation.set(rx,ry+tx*.5,0);frame();raf=requestAnimationFrame(tick);
  };
  const go=()=>{if(running||reduced.matches||!visible||document.hidden)return;running=true;t0=performance.now();raf=requestAnimationFrame(tick)};
  const stop=()=>{running=false;cancelAnimationFrame(raf)};
  const ro=new ResizeObserver(size);ro.observe(host);
  const io=new IntersectionObserver(e=>{visible=e[0].isIntersecting;visible?go():stop()});io.observe(host);
  const vis=()=>document.hidden?stop():go();document.addEventListener('visibilitychange',vis);
  const mm=()=>reduced.matches?(stop(),frame()):go();reduced.addEventListener('change',mm);
  const move=e=>{const r=host.getBoundingClientRect();tx=((e.clientX-r.left)/r.width-.5);ty=((e.clientY-r.top)/r.height-.5)};
  if(opt.parallax!==false)window.addEventListener('pointermove',move,{passive:true});
  size();if(reduced.matches){ry=.6;group.rotation.set(rx,ry,0);frame()}else go();
  host.dataset.ribbon='ready';
  return{
    pause:stop,resume:go,
    destroy(){stop();ro.disconnect();io.disconnect();document.removeEventListener('visibilitychange',vis);reduced.removeEventListener('change',mm);window.removeEventListener('pointermove',move);
      disposeScene();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();live--}
  };
}
function glow(T){
  const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d'),r=g.createRadialGradient(32,32,0,32,32,32);
  r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.25,'rgba(255,255,255,.45)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=r;g.fillRect(0,0,64,64);return new T.CanvasTexture(c);
}

/* One still picture of a structure, as a data URL. Uses one short-lived WebGL context, so a gallery of stills never holds more than one. */
async function snapshot(src,opt={}){
  const data=await load(src),T=await three();
  const w=opt.width||640,h=opt.height||640,r=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
  r.setClearColor(0x000000,0);r.setPixelRatio(1);r.setSize(w,h,false);
  const sc=makeScene(T,data,opt);sc.place(w,h);sc.group.rotation.set(opt.rx??.25,opt.ry??.6,0);r.render(sc.scene,sc.cam);
  const url=r.domElement.toDataURL('image/png');sc.dispose();r.dispose();r.forceContextLoss();return url;
}
window.Ribbon={mount,snapshot,load};
})();
