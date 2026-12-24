const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {points,extent,comparison}=require('../src/main/resources/static/benchmark-explorer.js');
const {parse}=require('../src/main/resources/static/protein-lab-math.js');

test('coordinate windows are inclusive and retain residue indices after swapping axes',()=>{
  const text=readFileSync(__dirname+'/../src/main/resources/static/data/pdb/1UBQ.pdb','utf8');
  const rows=parse(text).chains.get('A');
  const p=points(rows,'x','b',13,67);
  assert.equal(p.length,55);
  assert.equal(p[0].i,12);
  assert.equal(p[0].x,rows[12].xyz[0]);
  assert.equal(p.at(-1).y,rows[66].b);
  assert.deepEqual(points(rows,'b','x',13,67),p.map(({i,x,y})=>({i,x:y,y:x})));
});
test('missing coordinates and B values are omitted, zero is retained, flat axes have a span',()=>{
  const rows=[{index:0,b:0,xyz:[0,0,1]},{index:1,b:null,xyz:[0,0,2]},{index:2,b:1}];
  assert.deepEqual(points(rows,'index','b',1,3),[{i:0,x:1,y:0},{i:2,x:3,y:1}]);
  assert.deepEqual(extent(points(rows,'x','z',1,3),'x'),[-1,1]);
  assert.equal(points(rows,'b','x',1,3).length,1);
});
test('report comparison distinguishes missing fields from explicit zero',()=>{
  const a=comparison({protein:{pdb_id:'1UBQ'},recorded_rounds:[{total:2},{total:3}],scorecards:[],latency_s:0});
  assert.equal(a.Entries,5);
  assert.equal(a.Scorecards,0);
  assert.equal(a['Runtime (s)'],0);
  const b=comparison({});
  assert.equal(b.Entries,null);
  assert.equal(b['Runtime (s)'],null);
  assert.equal(b.Scorecards,undefined);
});
