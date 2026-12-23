// Run against a disposable instance with --write to exercise persistence.
import assert from 'node:assert/strict';
const base=process.env.SYNTHEOS_BASE||'http://127.0.0.1:8080';
async function get(path,options,status=200){
  const response=await fetch(base+path,options);
  assert.equal(response.status,status,path);
  return response;
}
const health=await (await get('/healthz')).json();
assert.ok(health.app&&health.benchmarks);
for(const path of ['agent','reviews','reports','pharma','workpad','proteins','protein-research','benchmarks']){
  const r=await get('/app/'+path);
  assert.equal(r.headers.get('x-syntheos-renderer'),'node');
  const page=await r.text();
  assert.match(page,/class="side"/);assert.doesNotMatch(page,/ th:/);
}
for(const path of ['/','/app/agent','/api/agent/sessions','/api/v1/design','/api/usage/gemini','/workpad.js']){
  const r=await get(path);await r.body.cancel();
}
const json=(method,data)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const stream=await get('/api/workpad/stream',json('POST',{}));
const steps=(await stream.text()).trim().split('\n').map(line=>JSON.parse(line));
const original=await (await get('/api/workpad/structure',json('POST',{}))).json();
assert.deepEqual(steps,original.steps);
if(process.argv.includes('--write')){
  const id=crypto.randomUUID(),path='/api/boards/'+id;
  await get('/api/protein-projects/'+id,json('PUT',{id,revision:0,title:'Integration check',entries:[]}));
  const save=revision=>json('PUT',{revision,content:{items:[],text:'Draft '+revision}});
  await get(path,save(0),201);
  await get(path,save(0),409);
  await get(path,save(1),201);
  assert.equal((await (await get(path+'/1')).json()).content.text,'Draft 0');
  assert.equal((await (await get(path+'/history')).json()).length,2);
}
console.log('Platform checks passed.');
