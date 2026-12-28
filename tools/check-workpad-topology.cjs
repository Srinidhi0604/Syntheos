const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const t=require('../src/main/resources/static/workpad-topology.js');
const shared=require('../src/main/resources/static/workpad-shared.js');
const {parse}=require('../src/main/resources/static/protein-lab-math.js');
const uid=()=>crypto.randomUUID();
function data(id){
  const model=parse(readFileSync(join(__dirname,'../src/main/resources/static/data/pdb',id+'.pdb'),'utf8'));
  const chain=model.chains.keys().next().value;
  return {model,chain,...t.fromRecords(model,chain,uid)};
}
test('real PDB header ranges, unassigned spans and SSBOND endpoints map back to observed residues',()=>{
  const {nodes,model,chain,skipped,segments,bonds}=data('1LYZ');
  assert.deepEqual([skipped,segments,bonds],[0,9,4]);
  const first=nodes.find(n=>n.ref.kind==='HELIX');
  assert.deepEqual(t.members(first,model,chain).map(r=>Number(r.resi)),[5,6,7,8,9,10,11,12,13,14,15]);
  const bridges=nodes.filter(n=>n.ends);
  assert.equal(new Set(bridges.map(n=>[n.x,n.y].join())).size,4);
  assert.deepEqual(t.members(bridges[0],model,chain).map(r=>r.resi),['6','127']);
  assert.deepEqual(nodes.slice(0,3).map(n=>n.ref.kind),['SHEET','ATOM','HELIX']);
  assert.ok(t.valid(JSON.parse(JSON.stringify({...t.empty(),source:{pdb:'1LYZ',chain,acc:''},nodes}))));
});
test('inter-chain bonds preserve the partner chain and never attach to the wrong block',()=>{
  const {nodes,model,chain}=data('4INS');
  const bond=nodes.find(n=>n.ends?.[1]==='B:7');
  assert.equal(bond.anchors,null);
  assert.deepEqual(t.members(bond,model,chain).map(r=>r.chain),['A','B']);
});
test('files without secondary structure records never get invented assignments',()=>{
  const {nodes,segments}=data('AF-P02754');
  assert.equal(segments,0);assert.equal(nodes[0].ref.kind,'ATOM');
});
test('templates are schematic and paths survive repositioning, rejecting branches and cycles',()=>{
  assert.equal(Object.keys(t.motifs).length,6);
  for(const name of Object.keys(t.motifs)){
    const nodes=t.stamp(name,110,uid);
    assert.ok(t.valid({...t.empty(),nodes}));
    assert.ok(nodes.every(n=>!n.ref));
    const [a,b]=nodes;
    a.x+=500;
    assert.equal(a.next,b.id);
    assert.throws(()=>t.connect(nodes,nodes.at(-1).id,a.id));
    assert.throws(()=>t.connect(nodes,nodes.at(-1).id,b.id));
    assert.throws(()=>t.connect(nodes,a.id,b.id));
    assert.ok(t.valid({...t.empty(),nodes:t.remove(nodes,b.id)}));
  }
});
test('reject malformed or unbounded saved graph data',()=>{
  const nodes=t.stamp('4-Helix Bundle',110,uid);
  const g={...t.empty(),nodes};
  assert.ok(t.valid(t.empty()));
  assert.equal(t.valid({...g,source:{pdb:'../X',chain:'A',acc:''}}),false);
  assert.equal(t.valid({...g,nodes:[...nodes,nodes[0]]}),false);
  assert.equal(t.valid({...g,claim:'x'.repeat(1600)}),false);
  nodes[0].x=Infinity;
  assert.equal(t.valid(g),false);
});

test('the Workpad does not call a benchmark link history when it opens the run form',()=>{
  // RunReview.url sends view=history only with a runId, so a handoff from a sketch lands on the form to run a benchmark.
  const workpad=readFileSync(join(__dirname,'../src/main/resources/static/workpad.js'),'utf8');
  assert.ok(!workpad.includes('Benchmark history'),'no link labelled "Benchmark history"');
  assert.ok(workpad.includes('Run a stability benchmark'),'the runless link says what it opens');
});
test('Spatial projection preserves IDs, bonds and links and separates imported spans',()=>{
  const {nodes,model,chain}=data('1LYZ');
  const result=t.layout(nodes,model,chain,true);
  const blocks=result.filter(n=>n.ref);
  assert.ok(blocks.some(n=>Math.abs(n.angle)>5));
  for(const [i,a] of blocks.entries())for(const b of blocks.slice(i+1))
    assert.ok(Math.abs(a.x-b.x)>=120||Math.abs(a.y-b.y)>=126);
  const graph=ns=>ns.map(n=>[n.id,n.next,n.ref,n.anchors]);
  assert.deepEqual(graph(result),graph(nodes));
  assert.ok(t.layout(result,model,chain,false).filter(n=>n.ref).every(n=>n.angle===0));
});

test('shared topology selects the newest compatible links without losing blocks',()=>{
  const blocks=['a','b','c'].map(id=>({kind:'block',id,value:{id,kind:'helix',label:id,x:100,y:100}}));
  const link=(from,to)=>({kind:'link',id:from+':next',value:{from,to}});
  const objects=shared.apply(new Map(),[...blocks,link('a','b'),link('b','c'),link('c','a')]);
  let graph=shared.project(objects,t).topology;
  assert.ok(t.valid(graph));
  assert.deepEqual(graph.nodes.map(n=>n.next),[undefined,'c','a']);
  shared.apply(objects,[{...link('c','a'),value:null}]);
  graph=shared.project(objects,t).topology;
  assert.ok(t.valid(graph));
  assert.deepEqual(graph.nodes.map(n=>n.next),['b','c',undefined]);
});

test('shared undo leaves a collaborator edit and restores ink in drawing order',()=>{
  const label=(id,order)=>({id,order,type:'label',text:id,color:'#111827',size:18,x:0,y:0});
  const a=label('a',1),b=label('b',2),c=label('c',3);
  const before={items:[a,b],topology:t.empty()};
  const after={items:[{...b,text:'Edited'}],topology:t.empty()};
  const edited=shared.diff(before,after);
  const ops=changes=>changes.map(c=>c.redo);
  assert.equal(edited.length,2);
  const objects=shared.apply(new Map(),ops(shared.diff({items:[],topology:t.empty()},after)));
  shared.apply(objects,ops(shared.diff(after,{...after,items:[{...b,text:'Collaborator edit'},c]})));
  const changes=shared.matching(edited,'undo',objects);
  assert.deepEqual(changes.map(c=>c.undo.id),['a']);
  shared.apply(objects,changes.map(c=>c.undo));
  assert.deepEqual(shared.project(objects,t).items.map(i=>[i.id,i.text]),[['a','a'],['b','Collaborator edit'],['c','c']]);
});
