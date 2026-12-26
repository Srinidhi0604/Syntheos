// Coordinate visualisation is independent of model output and saved-run availability.
const BenchmarkExplorer=(()=>{
  'use strict';
  const fields={index:'Sequence position',b:'Mean B column',x:'X (\u00c5)',y:'Y (\u00c5)',z:'Z (\u00c5)'};
  function value(r,key){
    if(key==='index')return r.index+1;
    if(key==='b')return r.b;
    return r.xyz?.['xyz'.indexOf(key)];
  }
  function points(rows,x,y,first,last){
    const list=[];
    for(let i=first-1;i<last;i++){
      const rx=value(rows[i],x),ry=value(rows[i],y);
      if(Number.isFinite(rx)&&Number.isFinite(ry))list.push({i,x:rx,y:ry});
    }
    return list;
  }
  function extent(list,key){
    let min=Infinity,max=-Infinity;
    for(const p of list){min=Math.min(min,p[key]);max=Math.max(max,p[key])}
    return min===max?[min-1,max+1]:[min,max];
  }
  const num=n=>Number.isFinite(n)?String(Number(n.toFixed(2))):'\u2014';
  function create(select){
    const $=id=>document.getElementById(id);
    const x=$('plotX'),y=$('plotY'),first=$('plotStart'),last=$('plotEnd'),host=$('scatter');
    let rows=[],selected=-1,marker=null,positions=new Map();
    for(const [key,name] of Object.entries(fields)){
      x.add(new Option(name,key));y.add(new Option(name,key));
    }
    y.value='b';
    function mark(i){
      selected=i;
      if(!marker)return;
      const p=positions.get(i);
      marker.setAttribute('visibility',p?'visible':'hidden');
      if(p){marker.setAttribute('cx',p[0]);marker.setAttribute('cy',p[1])}
    }
    function draw(){
      if(!rows.length)return;
      host.replaceChildren();positions.clear();marker=null;
      const a=+first.value,b=+last.value;
      const list=points(rows,x.value,y.value,a,b);
      const label=i=>rows[i].aa+rows[i].resi;
      $('plotted').textContent=label(a-1)+' to '+label(b-1)+' / '+list.length+' plotted / '+(b-a+1-list.length)+' missing';
      if(!list.length){host.textContent='No recorded values on these axes. Try another pair.';return}
      const [xmin,xmax]=extent(list,'x'),[ymin,ymax]=extent(list,'y');
      function svg(tag,attrs,parent){
        const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
        for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
        parent.append(n);return n;
      }
      const root=svg('svg',{viewBox:'0 0 560 305',tabindex:0,role:'group','aria-label':'Coordinate plot. Use left and right arrows to inspect positions.'},host);
      for(let i=0;i<=4;i++){
        const f=i/4,px=62+464*f,py=265-240*f;
        svg('path',{d:'M62 '+py+'H526 M'+px+' 25V265',stroke:'light-dark(#e1ece7,#29433c)'},root);
        svg('text',{x:54,y:py+4,'text-anchor':'end'},root).textContent=num(ymin+(ymax-ymin)*f);
        svg('text',{x:px,y:289,'text-anchor':'middle'},root).textContent=num(xmin+(xmax-xmin)*f);
      }
      const dots=svg('g',{fill:'light-dark(#087668,#70d2c2)',opacity:.8},root);
      for(const p of list){
        const cx=62+464*(p.x-xmin)/(xmax-xmin),cy=265-240*(p.y-ymin)/(ymax-ymin);
        positions.set(p.i,[cx,cy]);
        const dot=svg('circle',{cx,cy,r:list.length>700?2:3.8,'data-index':p.i},dots);
        svg('title',{},dot).textContent=label(p.i)+' / '+num(p.x)+' / '+num(p.y);
      }
      marker=svg('circle',{r:7,fill:'#fff1b8',stroke:'#af5e0c','stroke-width':2,'pointer-events':'none'},root);
      mark(selected);
      dots.onclick=e=>{if(e.target.hasAttribute('data-index'))select(+e.target.dataset.index)};
      root.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();
        const pos=list.findIndex(p=>p.i===selected);
        select(list[pos<0?0:Math.max(0,Math.min(list.length-1,pos+(e.key==='ArrowRight'?1:-1)))].i);
      };
    }
    first.oninput=()=>{if(+first.value>+last.value)last.value=first.value;draw()};
    last.oninput=()=>{if(+last.value<+first.value)first.value=last.value;draw()};
    x.onchange=y.onchange=draw;
    $('swapAxes').onclick=()=>{[x.value,y.value]=[y.value,x.value];draw()};
    $('fullRange').onclick=()=>{first.value=1;last.value=rows.length;draw()};
    function set(chain,kind){
      rows=chain;selected=-1;marker=null;positions.clear();host.replaceChildren();
      const name=kind==='af'?'AlphaFold pLDDT':kind==='pdb'?'Mean B-factor (\u00c5\u00b2)':'Mean B column';
      for(const node of [x,y])node.options[1].textContent=name;
      $('plotTools').hidden=!rows.length;
      $('plotHelp').textContent=rows.length?
        'Select a point or use arrow keys to locate a residue in 3D. X, Y and Z use recorded C\u03b1 coordinates. '+(kind==='af'?'pLDDT indicates model confidence.':kind==='local'?'Check the source file for the meaning of the B column.':'B values are means across ATOM records.'):'Load a structure to plot its coordinates.';
      if(rows.length){
        first.max=last.max=rows.length;first.value=1;last.value=rows.length;
        if(!rows.some(r=>Number.isFinite(r.b))&&y.value==='b')y.value='y';
        draw();
      }
    }
    return {set,mark};
  }
  function comparison(run){
    const groups=run?.recorded_rounds||[];
    return {
      'Structure':run.protein?.pdb_id,'Chain':run.protein?.chain_id,
      'Saved':run.generated_at?.slice(0,10),'Recorded rounds':groups.length||null,
      'Entries':groups.length?groups.reduce((n,g)=>n+g.total,0):null,
      'Scorecards':run.scorecards?.length,'Model notes':run.behavioral_pipeline?.candidates?.length,
      'Verdicts':run.ranked_verdicts?.length,'Runtime (s)':Number.isFinite(run.latency_s)?Number(run.latency_s.toFixed(2)):null
    };
  }
  return {create,points,extent,comparison,num};
})();
if(typeof module!=='undefined')module.exports=BenchmarkExplorer;
