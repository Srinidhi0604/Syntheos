// One chain per drawing. Positions are diagram coordinates, never molecular coordinates.
const WorkpadTopology=(()=>{
  'use strict';
  const kinds={helix:'Helix',strand:'Strand',loop:'Loop',domain:'Domain',bridge:'S\u2013S',pin:'Site pin',note:'Note'};
  const pathNode=n=>['helix','strand','loop'].includes(n?.kind);
  const empty=()=>({nodes:[],source:null,claim:'',target:'',evidence:''});
  function valid(g){
    const str=(s,n)=>typeof s==='string'&&s.length<=n;
    if(!g||!Array.isArray(g.nodes)||g.nodes.length>2000||!str(g.target,16)||!str(g.claim,1500)||!str(g.evidence,1500))return false;
    const s=g.source;
    if(s!==null&&(!s||!str(s.chain,1)||!str(s.pdb,4)||!str(s.acc,10)||
      !/^(?:[1-9][A-Z0-9]{3})?$/.test(s.pdb)||!/^(?:[A-Z0-9]{6}|[A-Z0-9]{10})?$/.test(s.acc)||!(s.pdb||s.acc)))return false;
    const ids=new Map(),incoming=new Set();
    for(const n of g.nodes){
      if(!n||!str(n.id,60)||!n.id||ids.has(n.id)||typeof n.kind!=='string'||!Object.hasOwn(kinds,n.kind)||!str(n.label,80)||
        ![n.x,n.y].every(v=>Number.isFinite(v)&&v>=0&&v<=100000)||
        (n.ref&&(!s||!str(n.ref.start,6)||!str(n.ref.end,6)||!str(n.ref.kind,12)))||
        (n.ends&&(!s||!Array.isArray(n.ends)||n.ends.length!==2||!n.ends.every(x=>str(x,10))))||
        (n.anchors&&(!Array.isArray(n.anchors)||n.anchors.length!==2)))return false;
      ids.set(n.id,n);
    }
    for(const n of g.nodes){
      if(n.anchors&&!n.anchors.every(id=>pathNode(ids.get(id))))return false;
      if(n.next){
        if(!str(n.next,60)||!pathNode(n)||!pathNode(ids.get(n.next))||incoming.has(n.next))return false;
        incoming.add(n.next);
      }
    }
    let visited=0;
    for(const start of g.nodes)if(!incoming.has(start.id)){
      for(let n=start;n;n=ids.get(n.next))visited++;
    }
    return visited===ids.size;
  }
  function connect(nodes,a,b){
    const next=nodes.map(n=>n.id===a?{...n,next:b}:n);
    if(!b||!nodes.some(n=>n.id===a&&!n.next)||!valid({...empty(),nodes:next.map(({ends,ref,...n})=>n)}))
      throw Error('Choose two free ends. A path cannot branch or form a cycle.');
    return next;
  }
  function remove(nodes,id){
    const keep=nodes.filter(n=>n.id!==id);
    return keep.map(n=>({...n,next:n.next===id?'':n.next,anchors:n.anchors?.includes(id)?null:n.anchors}));
  }
  const motifs={
    '\u03b2-Hairpin':'EE','\u03b2-\u03b1-\u03b2 Unit':'EHE','4-Helix Bundle':'HHHH',
    'Rossmann Fold':'EHEHEHEHEHE','TIM Barrel':'EH'.repeat(8),'Ig \u03b2-Sandwich':'EEEEEEE'
  };
  function place(nodes,y=110,cols=5){
    return nodes.map((n,i)=>{
      const row=Math.floor(i/cols),col=i%cols;
      return {...n,x:85+128*(row%2?cols-col-1:col),y:y+182*row,down:!!(i%2),next:nodes[i+1]?.id};
    });
  }
  function stamp(name,y,uid){
    const seq=motifs[name],count={H:0,E:0};
    const nodes=place([...seq].map(c=>({id:uid(),kind:c==='H'?'helix':'strand',
      label:(c==='H'?'\u03b1':'\u03b2')+(++count[c])})),y,name.startsWith('Ig')?4:5);
    if(name==='Rossmann Fold'){
      [4,3,2,1,0,5,6,7,8,9,10].forEach((x,i)=>Object.assign(nodes[i],{x:82+57*x,y:y+(i%2?175:0)}));
    }
    if(name==='TIM Barrel')nodes.forEach((n,i)=>{
      const t=i*Math.PI/8,r=i%2?280:148;
      n.x=Math.round(355+r*Math.sin(t));n.y=Math.round(y+275-r*Math.cos(t));
    });
    return nodes;
  }
  function fromRecords(model,chain,uid){
    const rows=model.chains.get(chain);
    if(!rows?.length)throw Error('No ATOM records for this chain.');
    const indices=new Map(rows.map((r,i)=>[r.resi,i]));
    const segments=[],counts={helix:0,strand:0},anchors=new Map();
    let skipped=0;
    for(const r of model.ranges.filter(r=>r.chain===chain)){
      const a=indices.get(r.start),b=indices.get(r.end);
      if(a==null||b==null||a>b){skipped++;continue}
      segments.push({a,b,kind:r.type==='HELIX'?'helix':'strand',record:r.type});
    }
    segments.sort((x,y)=>x.a-y.a);
    const parts=[];
    function part(a,b,kind,record){
      const id=uid(),ref={start:rows[a].resi,end:rows[b].resi,kind:record};
      const label=kind==='loop'?'Span':(kind==='helix'?'\u03b1':'\u03b2')+(++counts[kind]);
      for(let i=a;i<=b;i++)anchors.set(chain+':'+rows[i].resi,id);
      parts.push({id,kind,label,ref});
    }
    let i=0;
    for(const seg of segments){
      if(seg.a>i)part(i,seg.a-1,'loop','ATOM');
      part(seg.a,seg.b,seg.kind,seg.record);i=Math.max(i,seg.b+1);
    }
    if(i<rows.length)part(i,rows.length-1,'loop','ATOM');
    const bonds=model.bonds.filter(pair=>pair.some(k=>k.startsWith(chain+':')));
    const nodes=place(parts,110+Math.ceil(bonds.length/5)*64);
    bonds.forEach((ends,j)=>{
      const ids=ends.map(k=>anchors.get(k)),linked=ids.every(Boolean);
      nodes.push({id:uid(),kind:'bridge',label:'S\u2013S',ends,anchors:linked?ids:null,
        x:85+j%5*128,y:32+Math.floor(j/5)*64});
    });
    return {nodes,skipped,segments:segments.length,bonds:bonds.length};
  }
  function members(n,model,chain){
    if(!n||!model)return [];
    if(n.ends)return n.ends.flatMap(key=>{
      const [c,r]=key.split(':');return (model.chains.get(c)||[]).filter(x=>x.resi===r);
    });
    if(!n.ref)return [];
    const rows=model.chains.get(chain)||[],a=rows.findIndex(r=>r.resi===n.ref.start),b=rows.findIndex(r=>r.resi===n.ref.end);
    return a<0||b<a?[]:rows.slice(a,b+1);
  }
  return {kinds,pathNode,empty,valid,connect,remove,motifs,stamp,fromRecords,members};
})();
if(typeof module!=='undefined')module.exports=WorkpadTopology;
