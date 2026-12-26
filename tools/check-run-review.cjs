const assert=require('node:assert/strict');
const test=require('node:test');
const {context,resolve,matches,url,formatFieldValue}=require('../src/main/resources/static/run-review.js');
const params=link=>new URL(link,'http://localhost').searchParams;
test('archive ids require a unique match',()=>{
  const ids=['abcdef012345','abcdef012346','bbbbbbbb1234'];
  assert.equal(resolve(ids,'abcdef01'),'');
  assert.equal(resolve(ids,'bbbbbbbb'),ids[2]);
  assert.equal(resolve(ids,ids[0]),ids[0]);
  assert.equal(resolve(ids,'../abcde'),'');
  assert.equal(resolve(ids,'absent'),'');
});
test('report routes retain public structure and project without forwarding arbitrary parameters',()=>{
  const project='12345678-1234-1234-1234-123456789abc';
  const input=context(new URLSearchParams({pdb:'1ubq',chain:'A',projectId:project,runId:'abde1234',extra:'ignored'}));
  for(const target of ['agent','benchmarks','protein-research','proteins']){
    const q=params(url(target,input));
    assert.equal(q.has('extra'),false);
    assert.deepEqual(context(q),input);
  }
  assert.equal(params(url('protein-research',input)).get('stage'),'4');
  assert.equal(params(url('agent',input)).get('stage'),'3');
  assert.equal(matches({protein:{pdb_id:'1UBQ',chain_id:'B'}},input),false);
  assert.equal(matches({protein:{pdb_id:'1UBQ',chain_id:'A'}},input),true);
});
test('a benchmark handoff claims the history view only when it carries a run',()=>{
  const target=context(new URLSearchParams({pdb:'1lyz',chain:'A'}));
  const arrival=params(url('benchmarks',target));
  assert.equal(arrival.get('view'),null);
  assert.equal(arrival.get('pdb'),'1LYZ');
  assert.equal(params(url('benchmarks',{...target,runId:'abde1234'})).get('view'),'history');
});
test('display structured model fields without losing zero, false or embedded values',()=>{
  const rendered=formatFieldValue([{summary:'review'}, {effect:{details:['a','b']},reported:false,count:0}]);
  for(const word of ['review','a','b','false','0'])assert.ok(rendered.includes(word));
  assert(!rendered.includes('[object Object]'));
  assert.equal(formatFieldValue({summary:'single'}),'single');
  assert.equal(formatFieldValue([]),'\u2014');
});
