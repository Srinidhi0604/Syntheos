// A ten-second film of one saved report, drawn from its timestamp alone: film.draw(t) gives the same frame every time.
// Protein: PDB 1LYZ. Papers: research session 44edcf60 (1,246 found, 50 screened, 5 kept). Changes: design run e2de6e61, read from the demo seed.
import * as T from '/vendor/three/three.module.js';
const W=1920,H=1080,FPS=60,PAPERS=1246,SCREENED=50,KEPT=5;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)),mix=(a,b,k)=>a+(b-a)*k;
const ramp=(t,a,b)=>{const k=clamp((t-a)/(b-a));return k*k*(3-2*k)};
const out=(t,a,b)=>1-Math.pow(1-clamp((t-a)/(b-a)),4);
const kick=(t,a,d)=>t<a?0:Math.exp(-(t-a)/d);
let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
const V=(...a)=>new T.Vector3(...a),$=id=>document.getElementById(id);

/* ---------- the real structure ---------- */
const [pdb,run]=await Promise.all([fetch('/data/pdb/1LYZ.pdb').then(r=>r.text()),fetch('/run.json').then(r=>r.json())]);
const atoms={},cloud=[],ss=[];
for(const l of pdb.split('\n')){
  if(l.startsWith('HELIX '))ss.push(['H',+l.slice(21,25),+l.slice(33,37)]);
  if(l.startsWith('SHEET '))ss.push(['E',+l.slice(22,26),+l.slice(33,37)]);
  if(l.startsWith('ATOM')){const r=+l.slice(22,26),p=V(+l.slice(30,38),+l.slice(38,46),+l.slice(46,54));(atoms[r]||={name:l.slice(17,20)})[l.slice(12,16).trim()]=p;cloud.push(p)}
}
const N=129;
if(Object.keys(atoms).length!==N)throw Error('1LYZ should have 129 residues');
for(const [r,n] of [[1,'LYS'],[15,'HIS'],[35,'GLU'],[108,'TRP']])if(atoms[r].name!==n)throw Error('residue '+r+' is '+atoms[r].name);
if(run.evaluated.length!==15||run.evaluated.filter(e=>e.status==='PASSED').length!==5)throw Error('the design run changed');
const mid=cloud.reduce((a,p)=>a.add(p),V()).divideScalar(cloud.length);
for(const p of cloud)p.sub(mid);
const B1=[atoms[1].NZ,atoms[15].NE2],B2=[atoms[35].CD,atoms[108].CD1];
{ // turn the molecule so that both cross-links face the camera
  const c1=B1[0].clone().add(B1[1]).multiplyScalar(.5),c2=B2[0].clone().add(B2[1]).multiplyScalar(.5);
  const z=c1.clone().normalize().add(c2.clone().normalize()).normalize(),y=c1.clone().sub(c2);y.addScaledVector(z,-y.dot(z)).normalize();
  const m=new T.Matrix4().makeBasis(V().crossVectors(y,z),y,z).transpose();for(const p of cloud)p.applyMatrix4(m);
}
const kind=Array(N).fill('C');for(const [k,a,b] of ss)for(let r=a;r<=b;r++)kind[r-1]=k;
const home=[...Array(N)].map((_,i)=>atoms[i+1].CA),side=[...Array(N)].map((_,i)=>atoms[i+1].O.clone().sub(atoms[i+1].C).normalize());

/* ---------- scene ---------- */
const gl=new T.WebGLRenderer({canvas:$('c'),antialias:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
gl.setPixelRatio(1);gl.setSize(W,H,false);gl.autoClear=false;gl.outputColorSpace=T.LinearSRGBColorSpace;
const scene=new T.Scene(),cam=new T.PerspectiveCamera(34,W/H,.5,600);
const TEAL=[.018,.20,.18],LIME=[.72,.95,.10],GOLD=[1.,.50,.08],RED=[1.,.05,.03];
const hot=Array.from({length:12},()=>new T.Vector4(0,0,0,0)),hotC=Array.from({length:12},()=>V());
const uni={heat:{value:0},hot:{value:hot},hotC:{value:hotC},b1:{value:B1[0].clone().lerp(B1[1],.5)},b2:{value:B2[0].clone().lerp(B2[1],.5)},shown:{value:0},cut:{value:0}};
const solid=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{...uni,tint:{value:V(...TEAL)}},
 vertexShader:`varying vec3 n,v,w;void main(){vec4 m=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-m.xyz;w=position;gl_Position=projectionMatrix*m;}`,
 fragmentShader:`uniform float heat,shown;uniform vec3 b1,b2,tint;uniform vec4 hot[12];uniform vec3 hotC[12];varying vec3 n,v,w;
 void main(){vec3 N=normalize(n),E=normalize(v);if(dot(N,E)<0.)N=-N;
 vec3 K=normalize(vec3(-.5,.75,.55)),R=normalize(vec3(.8,.1,-.45));
 float key=max(dot(N,K),0.),back=max(dot(N,R),0.),f=pow(1.-max(dot(N,E),0.),3.);
 float spec=pow(max(dot(N,normalize(K+E)),0.),70.)*1.5+pow(max(dot(N,normalize(R+E)),0.),30.)*.5;
 float open=smoothstep(2.,21.,length(w)); // the core sits in shade
 float d=min(distance(w,b1),distance(w,b2)),front=heat*42.;
 float h=smoothstep(front,front-14.,d)*step(.001,heat);
 vec3 base=mix(tint,vec3(.62,.22,.03),h);
 vec3 c=base*(.10+1.35*key*mix(.45,1.,open)+.45*back)+spec*mix(vec3(.55,.9,.82),vec3(1.,.8,.5),h)*mix(.35,1.,open);
 c+=f*mix(vec3(.10,.62,.52),vec3(1.1,.48,.10),h)*(.55+.6*open)+h*vec3(.20,.06,.0);
 c+=smoothstep(8.,0.,abs(d-front))*step(.001,heat)*(1.-smoothstep(.8,1.,heat))*vec3(.8,.4,.1);
 for(int i=0;i<12;i++)c+=hotC[i]*hot[i].w*exp(-pow(distance(w,hot[i].xyz)/3.4,2.))*1.5;
 gl_FragColor=vec4(c*shown*exp(-max(length(v)-78.,0.)*.018),1.);}`});
const PER=10,RING=18,S=(N-1)*PER+1,geo=new T.BufferGeometry(),pos=new Float32Array(S*RING*3),nor=new Float32Array(S*RING*3),idx=[];
for(let s=0;s<S-1;s++)for(let r=0;r<RING;r++){const a=s*RING+r,b=s*RING+(r+1)%RING;idx.push(a,a+RING,b,b,a+RING,b+RING)}
geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setAttribute('normal',new T.BufferAttribute(nor,3));geo.setIndex(idx);
const ribbon=new T.Mesh(geo,solid);ribbon.frustumCulled=false;scene.add(ribbon);
const SHAPE={C:[.38,.38],H:[1.75,.30],E:[1.65,.30]};
function shape(P,thick){ // ribbon through the CA trace, its flat side set by the backbone oxygens
  const D=[];for(let i=0;i<N;i++){
    const tan=P[Math.min(i+1,N-1)].clone().sub(P[Math.max(i-1,0)]).normalize(),d=side[i].clone();
    if(i&&i<N-1){d.add(side[i-1]).add(side[i+1])}d.addScaledVector(tan,-d.dot(tan)).normalize();
    if(i&&d.dot(D[i-1])<0)d.negate();D.push(d)}
  // light smoothing keeps strands flat without pulling helices off their path
  const Q=P.map((p,i)=>kind[i]==='E'&&i&&i<N-1?p.clone().multiplyScalar(.5).addScaledVector(P[i-1],.25).addScaledVector(P[i+1],.25):p);
  const curve=(a,b,c,d,k,o)=>{const k2=k*k,k3=k2*k;for(const x of ['x','y','z'])o[x]=.5*(2*b[x]+(c[x]-a[x])*k+(2*a[x]-5*b[x]+4*c[x]-d[x])*k2+(3*b[x]-a[x]-3*c[x]+d[x])*k3);return o};
  const c=V(),c2=V(),tan=V(),n=V(),b=V();
  for(let s=0;s<S;s++){
    const i=Math.min(Math.floor(s/PER),N-2),k=s/PER-i,q=j=>Q[clamp(j,0,N-1)];
    curve(q(i-1),q(i),q(i+1),q(i+2),k,c);curve(q(i-1),q(i),q(i+1),q(i+2),k+.02,c2);tan.copy(c2).sub(c).normalize();
    n.copy(D[i]).lerp(D[i+1],k);n.addScaledVector(tan,-n.dot(tan)).normalize();b.crossVectors(tan,n);
    const e=k*k*(3-2*k),A=SHAPE[kind[i]],Z=SHAPE[kind[i+1]];let w=mix(A[0],Z[0],e),h=mix(A[1],Z[1],e);
    if(kind[i]==='E'&&kind[i+1]!=='E')w=mix(2.7,.38,k); // arrow head
    w*=thick;h*=thick;
    for(let r=0;r<RING;r++){const a=r/RING*2*Math.PI,x=Math.cos(a),y=Math.sin(a),o=(s*RING+r)*3;
      for(const [j,z] of [[0,'x'],[1,'y'],[2,'z']]){pos[o+j]=c[z]+n[z]*x*w+b[z]*y*h;nor[o+j]=n[z]*x/Math.max(w,.01)+b[z]*y/Math.max(h,.01)}
      const L=Math.hypot(nor[o],nor[o+1],nor[o+2])||1;nor[o]/=L;nor[o+1]/=L;nor[o+2]/=L}
  }
  geo.attributes.position.needsUpdate=geo.attributes.normal.needsUpdate=true;
}

/* glowing round dots: papers, beads, dust, atoms */
function dots(n){
  const g=new T.BufferGeometry(),a=new Float32Array(n*3),c=new Float32Array(n*4);
  g.setAttribute('position',new T.BufferAttribute(a,3));g.setAttribute('col',new T.BufferAttribute(c,4));
  const m=new T.Points(g,new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
   vertexShader:`attribute vec4 col;varying vec3 c;void main(){vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;gl_PointSize=min(col.a*1766./max(-m.z,1.),420.);c=col.rgb*smoothstep(1.,9.,-m.z);}`,
   fragmentShader:`varying vec3 c;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;float k=exp(-r*r*5.)-.0067;gl_FragColor=vec4(c*(k+smoothstep(.34,.2,r)*1.2),1.);}`}));
  m.frustumCulled=false;scene.add(m);
  return{set(i,p,rgb,size,b){a[i*3]=p.x;a[i*3+1]=p.y;a[i*3+2]=p.z;c[i*4]=rgb[0]*b;c[i*4+1]=rgb[1]*b;c[i*4+2]=rgb[2]*b;c[i*4+3]=size},done(){g.attributes.position.needsUpdate=g.attributes.col.needsUpdate=true}};
}
const papers=dots(PAPERS),beads=dots(N),dust=dots(420),haze=dots(cloud.length),sites=dots(15);
const star=[...Array(PAPERS)].map((_,i)=>{const z=rnd()*2-1,a=rnd()*6.283,r=Math.sqrt(1-z*z);return{dir:V(r*Math.cos(a),z*.62,r*Math.sin(a)),far:26+54*Math.pow(rnd(),.6),spin:.5+rnd()*.9,size:.55+rnd()*.7,warm:rnd()}});
// the 50 screened papers form a sunflower disc; the five kept ones are spread across it
const disc=[...Array(SCREENED)].map((_,i)=>{const r=27*Math.sqrt((i+.6)/SCREENED),a=i*2.39996;return V(r*Math.cos(a)*1.12+3,r*Math.sin(a)*.72+3,0)});
const keptAt=[3,12,20,31,45].slice(0,KEPT);
const motes=[...Array(420)].map(()=>({p:V((rnd()-.5)*150,(rnd()-.5)*90,(rnd()-.5)*130),s:rnd()*6.28}));

const beam=new T.Mesh(new T.PlaneGeometry(26,90),new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide,uniforms:{k:{value:0}},
 vertexShader:`varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
 fragmentShader:`uniform float k;varying vec2 u;void main(){float e=smoothstep(0.,.35,u.y)*smoothstep(1.,.65,u.y);float x=u.x;float l=exp(-pow((x-.93)*70.,2.))*3.+pow(x,5.)*step(x,.93)*.32;gl_FragColor=vec4(vec3(.72,.95,.10)*l*e*k,1.);}`}));scene.add(beam);

const glowMat=(c)=>new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,uniforms:{c:{value:V(...c)},k:{value:0},grow:{value:0}},
 vertexShader:`varying vec2 u;varying vec3 n,v;void main(){u=uv;vec4 m=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-m.xyz;gl_Position=projectionMatrix*m;}`,
 fragmentShader:`uniform vec3 c;uniform float k,grow;varying vec2 u;varying vec3 n,v;void main(){float e=abs(u.x-.5)*2.;if(e>grow)discard;float f=max(dot(normalize(n),normalize(v)),0.);gl_FragColor=vec4((c*2.2+pow(f,3.)*vec3(1.6,1.3,.7)+exp(-pow((e-grow)*9.,2.))*vec3(4.,2.6,1.)*(1.-step(.999,grow)))*k,1.);}`});
const stick=(a,b,r,m)=>{const g=new T.CylinderGeometry(r,r,a.distanceTo(b),12),x=new T.Mesh(g,m);x.position.copy(a).lerp(b,.5);x.quaternion.setFromUnitVectors(V(0,1,0),b.clone().sub(a).normalize());const k=new T.Mesh(new T.SphereGeometry(r,12,10),m);k.position.copy(a);const o=new T.Group();o.add(x,k);return o};
const solidLike=tint=>{const m=solid.clone();m.uniforms={...uni,shown:{value:0},tint:{value:V(...tint)}};
 m.vertexShader=`varying vec3 n,v,w;void main(){vec4 m=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-m.xyz;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*m;}`;return m};
// side chains at the two cross-links, and the four disulfide bonds, from their real atoms
const sticks=[];const chainMat=solidLike([.75,.42,.10]),bondMat=solidLike([.42,.34,.05]);
for(const r of [1,15,35,108]){const a=atoms[r],names=Object.keys(a).filter(k=>!['name','N','C','O'].includes(k));
 names.forEach((x,i)=>names.slice(i+1).forEach(y=>{if(a[x].distanceTo(a[y])<1.75){const g=stick(a[x],a[y],.26,chainMat);sticks.push(g);scene.add(g)}}))}
for(const [a,b] of [[6,127],[30,115],[64,80],[76,94]])for(const [p,q] of [[atoms[a].CA,atoms[a].CB],[atoms[a].CB,atoms[a].SG],[atoms[a].SG,atoms[b].SG],[atoms[b].SG,atoms[b].CB],[atoms[b].CB,atoms[b].CA]]){const g=stick(p,q,.22,bondMat);sticks.push(g);scene.add(g)}
const bridges=[B1,B2].map(([a,b])=>{const m=a.clone().lerp(b,.5),bow=m.clone().normalize().multiplyScalar(Math.max(2.2,a.distanceTo(b)*.35)).add(m),mat=glowMat(GOLD);
 const x=new T.Mesh(new T.TubeGeometry(new T.QuadraticBezierCurve3(a,bow,b),60,.42,14),mat);scene.add(x);return{mat,at:bow}});

/* ---------- film finish: accumulation gives motion blur, focus and smooth edges together ---------- */
const rt=(w,h,o={})=>new T.WebGLRenderTarget(w,h,{type:T.HalfFloatType,minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:false,...o});
const one=rt(W,H,{depthBuffer:true}),sum=rt(W,H,{type:T.FloatType}),levels=[2,4,8,16,32].map(d=>[rt(W/d|0,H/d|0),rt(W/d|0,H/d|0)]);
const quad=new T.Mesh(new T.PlaneGeometry(2,2)),flat=new T.Scene(),fcam=new T.OrthographicCamera(-1,1,1,-1,0,1);quad.frustumCulled=false;flat.add(quad);
const pass=(fragmentShader,uniforms,extra={})=>new T.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,vertexShader:'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:'varying vec2 u;'+fragmentShader,...extra});
const add=pass('uniform sampler2D a;uniform float k;void main(){gl_FragColor=vec4(min(texture2D(a,u).rgb,vec3(14.))*k,1.);}',{a:{value:one.texture},k:{value:1}},{blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,transparent:true});
const blur=pass('uniform sampler2D a;uniform vec2 d;uniform float cut;void main(){vec3 s=vec3(0.);float w=0.;for(int i=-6;i<=6;i++){float g=exp(-float(i*i)/14.);vec3 c=texture2D(a,u+d*float(i)).rgb;c*=smoothstep(cut,cut+.6,max(c.r,max(c.g,c.b))+1e-4)*step(1e-5,cut)+step(cut,1e-5);s+=c*g;w+=g;}gl_FragColor=vec4(s/w,1.);}',{a:{value:null},d:{value:new T.Vector2()},cut:{value:0}});
const finish=pass(`uniform sampler2D a,b0,b1,b2,b3,b4;uniform float t,flash,fade;
 float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
 void main(){vec2 q=u-.5;vec3 c=texture2D(a,u).rgb;
 c.r=mix(c.r,texture2D(a,u-q*.0022).r,.8);c.b=mix(c.b,texture2D(a,u+q*.0022).b,.8);
 c+=texture2D(b0,u).rgb*.22+texture2D(b1,u).rgb*.24+texture2D(b2,u).rgb*.26+texture2D(b3,u).rgb*.24+texture2D(b4,u).rgb*.22;
 c+=vec3(.0025,.011,.010)*(1.2-length(q-vec2(.12,.02))*1.5)+flash*vec3(.5,.62,.42)*exp(-dot(q-vec2(.1,0.),q-vec2(.1,0.))*7.);
 c*=1.-dot(q,q)*.95;c*=1.-.8*smoothstep(.50,.22,u.x)*smoothstep(.52,.34,u.y); // calm ground for the words
 c*=1.15;c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);c=pow(clamp(c,0.,1.),vec3(1./2.2));
 c+=(h(gl_FragCoord.xy+fract(t)*91.)-.5)*.014;gl_FragColor=vec4(c*fade,1.);}`,
 {a:{value:sum.texture},...Object.fromEntries(levels.map((l,i)=>['b'+i,{value:l[1].texture}])),t:{value:0},flash:{value:0},fade:{value:1}});
const paint=(m,to)=>{quad.material=m;gl.setRenderTarget(to);gl.render(flat,fcam)};

/* ---------- timeline ---------- */
const HIT={fold:4.0,heat:5.55,first:6.72,step:.104,last:8.32};
const events=run.evaluated.map((e,i)=>({at:HIT.first+i*HIT.step,ok:e.status==='PASSED',res:e.res_num,round:e.round,p:home[e.res_num-1]}));
const key=(t,k)=>{let i=0;while(i<k.length-2&&t>k[i+1][0])i++;const [a,x]=k[i],[b,y]=k[i+1],m=(j)=>j<=0||j>=k.length-1?0:(k[j+1][1]-k[j-1][1])/(k[j+1][0]-k[j-1][0]),u=clamp((t-a)/(b-a)),d=b-a,u2=u*u,u3=u2*u;
 return(2*u3-3*u2+1)*x+(u3-2*u2+u)*d*m(i)+(3*u2-2*u3)*y+(u3-u2)*d*m(i+1)};
const view=t=>{
  const az=key(t,[[0,-.5],[1.4,-.05],[2.6,0],[3.3,.55],[4.0,-.75],[4.9,.26],[6.1,.52],[6.6,1.0],[7.5,2.3],[8.3,3.6],[8.9,5.3],[10,6.15]]);
  const el=key(t,[[0,.28],[1.4,.05],[2.6,0],[3.5,.3],[4.2,.22],[5.0,.06],[6.2,.1],[7.4,.32],[8.4,.05],[10,.2]]);
  const r=key(t,[[0,60],[.9,98],[1.5,88],[2.4,84],[3.1,74],[4.0,64],[4.35,68],[5.0,61],[6.1,57],[6.7,74],[8.3,72],[8.9,84],[10,74]]);
  const sh=key(t,[[0,.13],[2.6,.13],[4.2,.18],[5,.245],[6.3,.24],[7,.22],[8.4,.22],[10,.19]]);
  return{az,el,r,sh};
};
const P=home.map(p=>p.clone()),tmp=V(),swoosh=(i,t)=>{const s=i/(N-1)-.5,a=(t-2.6)*1.6;return V(s*150-6+Math.sin(s*9+a*2)*5,20*Math.sin(s*6.5+a)+6*Math.cos(s*19),52*Math.cos(s*3.4+.5-a*.7)-6)};
const helixLike=(i,t)=>{const s=i/(N-1)-.5;return V(Math.sin(i*.55+t*3)*8+s*46,Math.cos(i*.42+t*2)*9,Math.sin(i*.3)*12)};
let folded=false;
function world(t){
  // papers
  const live=t<2.95;
  for(let i=0;i<PAPERS;i++){
    const s=star[i],pick=i<SCREENED,k=pick?keptAt.includes(i):false;
    if(!live){papers.set(i,tmp.set(0,0,-500),TEAL,.01,0);continue}
    const g=out(t,.28,1.25),a=s.spin*(.35+t*.9)*(1.3-g*.5);
    const x=s.dir.x*Math.cos(a)-s.dir.z*Math.sin(a),z=s.dir.x*Math.sin(a)+s.dir.z*Math.cos(a);
    tmp.set(x,s.dir.y,z).multiplyScalar(s.far*g+.4+Math.sin(i)*.3);
    const c=s.warm>.86?[.9,.95,.55]:s.warm>.4?[.25,.85,.75]:[.45,.75,.9];let b=(.55+.6*Math.sin(i*3.1+t*5)**2)*mix(.05,.85,g),size=s.size*mix(.7,1,g);
    if(pick){
      const j=out(t,1.32,1.72);tmp.lerp(disc[i],j);b=mix(b,1.05,j);size=mix(size,1.7,j);
      const seen=ramp(t,1.72+(disc[i].x+36)/72*.42,1.78+(disc[i].x+36)/72*.42),flash=Math.max(0,1-Math.abs(seen-.5)*2.);
      const cc=k?c.map((v,q)=>mix(v,LIME[q],seen)):c;
      if(k){b=mix(b,3.1,seen);size=mix(size,3.1,seen)}else{b=mix(b,.05,seen)+flash*1.3;size=mix(size,1.1,seen);if(seen>.98)b*=1-ramp(t,2.2,2.5)}
      if(k){const go=ramp(t,2.5,2.85);b*=1-go}
      papers.set(i,tmp,cc,size,b);
    }else{const die=ramp(t,1.30+s.warm*.12,1.6+s.warm*.15);tmp.z-=die*70;papers.set(i,tmp,c,size,b*(1-die))}
  }
  papers.done();
  beam.position.set(mix(-46,40,clamp((t-1.66)/.52))-11,0,2);beam.material.uniforms.k.value=t>1.6&&t<2.3?ramp(t,1.62,1.74)*(1-ramp(t,2.12,2.26)):0;
  // beads to chain to fold
  const folding=t<4.3;
  if(folding||!folded){
    for(let i=0;i<N;i++){
      const from=disc[keptAt[Math.min(KEPT-1,Math.floor(i*KEPT/N))]],lag=(i/N)*.16;
      tmp.copy(from).lerp(swoosh(i,t),ramp(t,2.52+lag,2.98+lag));
      tmp.lerp(helixLike(i,t),ramp(t,3.05+lag,3.55+lag)*.92);
      const f=clamp((t-3.42-lag*.7)/(HIT.fold-3.42-lag*.7)),e=f*f*f*(f*(6*f-15)+10);
      P[i].copy(tmp).lerp(home[i],t>=HIT.fold?1:e);
      const snap=kick(t,HIT.fold,.09)*Math.sin((t-HIT.fold)*46)*.05;P[i].multiplyScalar(1+snap);
    }
    shape(P,.12+.88*ramp(t,3.3,3.95));folded=!folding;
  }
  ribbon.visible=t>2.75;sticks.forEach(g=>g.visible=t>3.95);
  uni.shown.value=ramp(t,2.75,3.4);
  for(let i=0;i<N;i++){const b=ramp(t,2.5,2.7)*(1-ramp(t,3.7,4.05));beads.set(i,P[i],i%26===0?LIME:[.45,.95,.6],1.25,b*.95)}beads.done();
  // the molecule
  const close=ramp(t,4.3,4.75)*(1-ramp(t,6.35,6.65));
  chainMat.uniforms.shown.value=close;bondMat.uniforms.shown.value=ramp(t,3.95,4.2);
  uni.heat.value=clamp((t-HIT.heat)/.75)*(t<6.35?1:Math.max(0,1-ramp(t,6.35,6.68)));
  bridges.forEach((b,i)=>{const at=4.72+i*.38;b.mat.uniforms.grow.value=clamp((t-at)/.24)*1.01;b.mat.uniforms.k.value=(t<at?0:1)*(1.15+1.4*kick(t,at+.22,.12)+.8*kick(t,HIT.heat,.2))*(1-ramp(t,6.35,6.62))});
  cloud.forEach((p,i)=>haze.set(i,p,mix3([.05,.42,.36],[.9,.4,.08],uni.heat.value),.34,ramp(t,3.95,4.4)*.10));haze.done();
  // the fifteen proposed changes
  hot.forEach(h=>h.w=0);let slot=0;
  events.forEach((e,i)=>{
    const f=kick(t,e.at,e.ok?.16:.12),later=e.ok?ramp(t,e.at,e.at+.05):0,end=kick(t,HIT.last,.25);
    const b=e.ok?later*(.9+end*1.4)+f*2.2:f*3.2;
    sites.set(i,e.p,e.ok?LIME:RED,(e.ok?2.6:3.0)+f*4,b);
    if(b>.03&&slot<12){hot[slot].set(e.p.x,e.p.y,e.p.z,Math.min(b,2.6));hotC[slot].set(...(e.ok?LIME:RED));slot++}
  });sites.done();
  motes.forEach((m,i)=>{tmp.copy(m.p);tmp.y+=Math.sin(t*.7+m.s)*3;tmp.x+=t*1.2;dust.set(i,tmp,[.16,.5,.44],.5,.16)});dust.done();
}
const mix3=(a,b,k)=>a.map((v,i)=>mix(v,b[i],k));
function aim(t,lens,jx,jy){
  const v=view(t),shake=(kick(t,HIT.fold,.12)*.9+kick(t,HIT.heat,.12)*.45)*Math.sin(t*95);
  cam.position.set(Math.sin(v.az)*Math.cos(v.el)*v.r,Math.sin(v.el)*v.r+shake,Math.cos(v.az)*Math.cos(v.el)*v.r);cam.up.set(0,1,0);
  const c=ramp(t,4.3,5.0)*(1-ramp(t,6.2,6.7));tmp.copy(uni.b1.value).lerp(uni.b2.value,.5).multiplyScalar(c*.62);
  cam.position.add(tmp);cam.lookAt(tmp);cam.updateMatrixWorld();cam.updateProjectionMatrix();
  const focus=mix(v.r-8*(1-c),v.r-uni.b1.value.length()*.55,c),e=cam.projectionMatrix.elements,ap=mix(t<2.7?.26:.42,.36,c);
  cam.translateX(lens[0]*ap);cam.translateY(lens[1]*ap);cam.updateMatrixWorld();
  e[8]+=-e[0]*lens[0]*ap/focus-v.sh*2+jx*2/W;e[9]+=-e[5]*lens[1]*ap/focus-.03+c*.09+jy*2/H;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}

/* ---------- words ---------- */
function word(id,t,a,b){const i=out(t,a,a+.28),o=ramp(t,b-.14,b),e=$(id);e.style.opacity=t<a||t>=b?0:i*(1-o);e.style.transform=`translateY(${(1-i)*46-o*22}px)`}
function words(t){
  $('q').style.opacity=1-ramp(t,.84,.97);$('q').style.transform=`translateY(${-ramp(t,.84,.97)*22}px)`;
  word('found',t,1.0,1.46);$('found').firstChild.textContent=Math.round(PAPERS*out(t,.5,1.22)).toLocaleString('en-US');
  word('screened',t,1.46,2.12);word('kept',t,2.12,2.95);
  word('fold',t,3.62,4.72);
  word('heat',t,5.0,6.5);$('heat').firstChild.textContent='+'+(20.8*ramp(t,5.0,HIT.heat)).toFixed(1)+' °C';
  word('tried',t,6.52,8.62);$('tried').firstChild.textContent=events.filter(e=>e.ok&&t>=e.at).length+' of '+events.filter(e=>t>=e.at).length;
  $('triedText').textContent='changes proposed by Agnes passed';
  word('last',t,8.66,99);
  bridges.forEach((b,i)=>{const at=4.8+i*.38,e=$('tag'+(i+1)),q=b.at.clone().project(cam);e.style.opacity=ramp(t,at,at+.16)*(1-ramp(t,6.2,6.4));e.style.transform=`translate(${(q.x*.5+.5)*W+58}px,${(-q.y*.5+.5)*H-20}px)`});
}

window.film={
 where(){const f=p=>{const q=p.clone().project(cam);return[Math.round((q.x*.5+.5)*W),Math.round((-q.y*.5+.5)*H)]};return{disc:disc.map(f),kept:keptAt.map(i=>f(disc[i])),bridges:[B1,B2].map(b=>b.map(f)),span:[B1,B2].map(b=>+b[0].distanceTo(b[1]).toFixed(1))}},fps:FPS,frames:600,counts:{papers:star.length,screened:disc.length,kept:keptAt.length,tried:events.length,passed:events.filter(e=>e.ok).length},events:events.map(e=>[+e.at.toFixed(3),e.ok]),HIT,
 draw(t,samples=24){
  gl.setRenderTarget(sum);gl.setClearColor(0,1);gl.clear();add.uniforms.k.value=1/samples;
  for(let s=0;s<samples;s++){
    const ts=t+((s+.5)/samples-.5)*.5/FPS,a=s*2.39996,r=Math.sqrt((s+.5)/samples);
    if(s===0||t<4.35||samples<9||s%3===0)world(Math.max(0,ts));
    aim(Math.max(0,ts),[Math.cos(a)*r,Math.sin(a)*r],((s*.7549)%1)-.5,((s*.5698)%1)-.5);
    gl.setRenderTarget(one);gl.setClearColor(0,1);gl.clear();gl.render(scene,cam);paint(add,sum);
  }
  let src=sum.texture;levels.forEach(([x,y],i)=>{blur.uniforms.cut.value=i?0:.55;blur.uniforms.a.value=src;blur.uniforms.d.value.set(1/x.width,0);paint(blur,x);blur.uniforms.cut.value=0;blur.uniforms.a.value=x.texture;blur.uniforms.d.value.set(0,1/x.height);paint(blur,y);src=y.texture});
  finish.uniforms.t.value=t;finish.uniforms.flash.value=kick(t,.28,.1)*.5+kick(t,HIT.fold,.10)*.34+kick(t,HIT.heat,.12)*.16+kick(t,HIT.last,.1)*.16;
  paint(finish,null);aim(t,[0,0],0,0);words(t);gl.getContext().finish();return true;
 }};
await document.fonts.load('600 100px HG');await document.fonts.load('500 50px HG');await $('end').querySelector('img').decode();
window.ready=true;
