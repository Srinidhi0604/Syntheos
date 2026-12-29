// Architecture page: draws the connectors between the cards and plays the selected workflow from the top down.
// The cards are plain HTML and stay readable without this file.
(()=>{
const stage=document.querySelector('.arch-stage');if(!stage)return;
const tablist=stage.querySelector('.arch-tabs'),tabs=[...tablist.children],panes=[...stage.querySelectorAll('.arch-pane')];
const replay=document.getElementById('archReplay'),calm=matchMedia('(prefers-reduced-motion: reduce)');
const NS='http://www.w3.org/2000/svg',STEP=420,OUT='cubic-bezier(.16,1,.3,1)';
const svg=(name,attrs)=>{const e=document.createElementNS(NS,name);for(const k in attrs)e.setAttribute(k,attrs[k]);return e};

/** Cards in drawing order with their depth, and one edge per parent. A card always comes after its parents in the page. */
const trees=panes.map(pane=>{
  const tree=pane.querySelector('.arch-tree'),layer=svg('svg',{class:'arch-lines','aria-hidden':'true'}),depth=new Map(),edges=[];
  tree.before(layer);
  const add=(from,to,at,back)=>{
    const kind=to.classList[1],line=svg('path',back?{class:'arch-line back '+kind}:{class:'arch-line '+kind,pathLength:1}),pulse=svg('path',{class:'arch-pulse '+kind});
    layer.append(line,pulse);edges.push({from,to,at,back,line,pulse});
  };
  const cards=[...tree.children];
  for(const card of cards){
    const parents=(card.dataset.from||'').split(' ').filter(Boolean).map(id=>document.getElementById(id));
    depth.set(card,Math.max(-1,...parents.map(p=>depth.get(p)))+1);
    parents.forEach(p=>add(p,card,depth.get(card)));
    if(card.dataset.back)add(card,document.getElementById(card.dataset.back),depth.get(card)+1,true);
  }
  return {pane,tree,layer,cards,edges,depth};
});

/** Right angles with softened corners through the given points. */
function route(points){
  let d='M'+points[0];
  for(let i=1;i<points.length-1;i++){
    const [a,b,c]=[points[i-1],points[i],points[i+1]];
    const near=p=>{const l=Math.hypot(p[0]-b[0],p[1]-b[1]),r=Math.min(10,l/2);return [b[0]+(p[0]-b[0])/l*r,b[1]+(p[1]-b[1])/l*r]};
    d+='L'+near(a)+'Q'+b+' '+near(c);
  }
  return d+'L'+points.at(-1);
}
function draw({tree,edges}){
  const gap=parseFloat(getComputedStyle(tree).rowGap);
  const box=e=>({l:e.offsetLeft,r:e.offsetLeft+e.offsetWidth,t:e.offsetTop,b:e.offsetTop+e.offsetHeight,x:e.offsetLeft+e.offsetWidth/2,y:e.offsetTop+e.offsetHeight/2});
  for(const {from,to,back,line,pulse} of edges){
    const a=box(from),b=box(to),turn=b.t-gap/2,side=a.r+gap*.7;
    const d=back?route([[a.r,a.y],[side,a.y],[side,b.y],[b.r,b.y]])
      :a.t===b.t?route([[a.r,a.y],[b.l,b.y]])
      :Math.abs(a.x-b.x)<2?route([[a.x,a.b],[b.x,b.t]])
      :route([[a.x,a.b],[a.x,turn],[b.x,turn],[b.x,b.t]]);
    line.setAttribute('d',d);pulse.setAttribute('d',d);
    pulse.style.setProperty('--len',pulse.getTotalLength());
  }
}

let running=[],shown=trees[0],visible=false;
function stop(){
  const old=running;running=[];
  old.forEach(a=>a.pause());                       // hold the leaving picture while it fades
  setTimeout(()=>old.forEach(a=>a.cancel()),260);
}
function play(){
  stop();
  if(calm.matches)return;
  const {cards,edges,depth}=shown,last=Math.max(...depth.values()),intro=180;
  const go=(el,frames,options)=>{const a=el.animate(frames,options);if(!visible)a.pause();running.push(a)};
  for(const card of cards)go(card,{opacity:[0,1],transform:['translateY(14px)','none']},{duration:520,delay:intro+depth.get(card)*STEP,easing:OUT,fill:'backwards'});
  for(const {line,at,back} of edges)go(line,back?{opacity:[0,1]}:{strokeDashoffset:[1,0]},{duration:STEP,delay:intro+at*STEP-STEP*.7,easing:'ease-in-out',fill:'backwards'});
  // Then a signal keeps travelling the same route, lighting each card as it arrives.
  const loop=(last+1)*STEP+1500,begin=intro+last*STEP+900,part=STEP/loop;
  for(const {pulse,at} of edges)go(pulse,[
    {strokeDashoffset:'18px',opacity:1},{strokeDashoffset:'calc(var(--len) * -1px)',opacity:1,offset:part},
    {strokeDashoffset:'calc(var(--len) * -1px)',opacity:0,offset:part+.001},{strokeDashoffset:'calc(var(--len) * -1px)',opacity:0}],
    {duration:loop,delay:begin+(at-1)*STEP,iterations:Infinity});
  for(const card of cards)go(card,[{opacity:0},{opacity:1,offset:part*.4},{opacity:0,offset:part*2.4},{opacity:0}],
    {duration:loop,delay:begin+depth.get(card)*STEP-STEP*.15,iterations:Infinity,pseudoElement:'::after'});
}
function mark(){
  const tab=tabs.find(t=>t.getAttribute('aria-selected')==='true');
  tablist.style.setProperty('--x',tab.offsetLeft+'px');tablist.style.setProperty('--w',tab.offsetWidth+'px');
  return tab;
}
function select(tab){
  tabs.forEach(t=>{const on=t===tab;t.setAttribute('aria-selected',on);t.tabIndex=on?0:-1});
  shown=trees.find(t=>t.pane.id===tab.getAttribute('aria-controls'));
  panes.forEach(p=>p.classList.toggle('on',p===shown.pane));
  mark();
  tablist.scrollTo({left:tab.offsetLeft-(tablist.clientWidth-tab.offsetWidth)/2,behavior:calm.matches?'auto':'smooth'});
  play();
}
tabs.forEach((tab,i)=>{
  tab.addEventListener('click',()=>select(tab));
  tab.addEventListener('keydown',e=>{
    const to={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key];
    if(to==null)return;
    e.preventDefault();const next=tabs.at(to%tabs.length);next.focus();select(next);
  });
});
replay.addEventListener('click',play);
calm.addEventListener('change',()=>{replay.hidden=calm.matches;play()});

tablist.hidden=false;replay.hidden=calm.matches;stage.classList.add('live');
play();
new ResizeObserver(()=>{trees.forEach(draw);mark()}).observe(stage);
// Nothing moves off screen, and the first run waits until the diagram is in view.
new IntersectionObserver(([e])=>{visible=e.isIntersecting;running.forEach(a=>visible?a.play():a.pause())},{threshold:.15}).observe(stage);
})();
