// Run against a disposable instance with --write to exercise persistence.
import assert from 'node:assert/strict';
const base=process.env.SYNTHEOS_BASE||'http://127.0.0.1:8080';
// Use an account on the gateway; a standalone service sends no session cookie.
const password=process.env.SYNTHEOS_DEMO_OWNER_PASSWORD;
const entry=await fetch(base+'/api/auth/email/'+(password?'enter':'register'),{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({email:password?(process.env.SYNTHEOS_DEMO_OWNER_EMAIL||'demo-owner@example.com'):`platform-check-${crypto.randomUUID()}@demo.local`,
    password:password||crypto.randomUUID()})});
await entry.body?.cancel();
const session=entry.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function get(path,options,status=200){
  const response=await fetch(base+path,{...options,headers:{...options?.headers,...(session&&{cookie:session})}});
  assert.equal(response.status,status,path);
  return response;
}
const health=await (await get('/healthz')).json();
assert.ok(health.app&&health.benchmarks&&health.boards);
assert.equal(health.ocr.limit,6);
assert.ok(health.ocr.remaining>=0&&health.ocr.remaining<=6);
const sample=await (await get('/sample-library.json')).json();
assert.equal(new Set(sample.map(p=>p.doi)).size,10);
for(const path of ['agent','reviews','reports','workpad','proteins','protein-research','benchmarks']){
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
  // Only send malformed empty requests to a disposable instance, never images.
  if(process.argv.includes('--check-limit')){
    assert.equal(health.ocr.remaining,6,'Run on a freshly started disposable gateway');
    for(let i=0;i<6;i++)await get('/api/workpad/ocr',json('POST',{}),400);
    const limited=await get('/api/workpad/ocr',json('POST',{}),429);
    assert.equal(limited.headers.get('retry-after'),'60');
  }
  const id=crypto.randomUUID(),path='/api/boards/'+id;
  await get('/api/protein-projects/'+id,json('PUT',{id,revision:0,title:'Integration check',entries:[]}));
  const save=revision=>json('PUT',{revision,content:{items:[],text:'Draft '+revision}});
  await get(path,save(0),201);
  await get(path,save(0),409);
  const now=new Date().toISOString();
  const receipt={path:'/api/workpad/stream',state:'partial',started:now,
    records:[{title:'Example',received:now,raw:'{"title":"Example"}'}]};
  const withReceipt=r=>json('PUT',{revision:1,content:{items:[],text:'Draft 1',receipt:r}});
  await get(path,withReceipt({...receipt,records:[null]}),400);
  await get(path,withReceipt(receipt),201);
  assert.deepEqual((await (await get(path)).json()).content.receipt,receipt);
  assert.equal((await (await get(path+'/1')).json()).content.text,'Draft 0');
  assert.equal((await (await get(path+'/history')).json()).length,2);
  const topology={source:null,claim:'Review',target:'',evidence:'',nodes:[{id:'a',kind:'note',label:'Note',x:60,y:90}]};
  const diagram=t=>json('PUT',{revision:2,content:{items:[],text:'',topology:t}});
  await get(path,diagram({...topology,nodes:[{...topology.nodes[0],next:'a'}]}),400);
  await get(path,diagram(topology),201);
  await get(path,diagram(topology),409);
  assert.deepEqual((await (await get(path+'/3')).json()).content.topology,topology);
  assert.equal((await (await get(path+'/1')).json()).content.topology,undefined);
}
console.log('Platform checks passed.');
