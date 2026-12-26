// Writes isolated test records. Only run on disposable volumes.
import assert from 'node:assert/strict';
if(!process.argv.includes('--write'))throw Error('Disposable test instance required');
const base=process.env.SYNTHEOS_BASE||'http://127.0.0.1:18082';
const id=crypto.randomUUID(),project='/api/protein-projects/'+id,room='/api/scientific-review/'+id;
// The gateway's sign-in layer gates /api, so take a demo session first. The core on its own port has no such layer and sends no cookie.
const entry=await fetch(base+'/api/auth/enter',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({email:'project-check@demo.local',password:'check'})});
await entry.body?.cancel();
const session=entry.headers.getSetCookie().map(c=>c.split(';')[0]);
async function call(path,status=200,data,cookie='',method=data?'POST':'GET'){
  const response=await fetch(base+path,{method,headers:{cookie:[...session,cookie].filter(Boolean).join('; '),'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal(response.status,status,method+' '+path);
  const body=await response.text();
  if(path.includes('/account/'))return response.headers.get('set-cookie')?.split(';')[0];
  return body&&JSON.parse(body);
}
const put=(p,status)=>call(project,status,p,'','PUT');
const p={id,revision:0,title:' Project ',entries:[]};
await call(project,404);
const first=await put(p);
assert.equal(first.title,'Project');
assert.equal(first.revision,1);
await put(p,409);
const invalid={id:crypto.randomUUID(),stage:3,fields:['a','','2025-02-29']};
await put({...first,entries:[invalid]},400);
const note={protein:'P02754',source:'af',model:'P02754',chain:'A',residue:'1',letter:'A',kind:'Note',note:' test ',doi:''};
const second=await put({...first,reviews:[note],workspaceView:{pdbId:'1LYZ',chainId:'A',ph:7}});
assert.equal(second.reviews[0].note,'test');
await put({...second,reviews:[{...second.reviews[0],note:'changed'}]},409);
assert.deepEqual(await call(project+'/revisions'),[1]);
assert.deepEqual(await call(project+'/revisions/1'),first);
const third=await put({...second,reviews:[],workspaceView:undefined});
assert.deepEqual(third.workspaceView,{pdbId:'1LYZ',chainId:'A',ph:7});
assert.deepEqual(third.reviews,second.reviews);
assert.ok((await call('/api/protein-projects/overview/P02754')).some(x=>x.id===id));
const credentials=name=>({name:name+id.slice(0,8),password:id});
const users=[credentials('alice'),credentials('bob')];
const account='/api/scientific-review/account/';
const [a,b]=await Promise.all(users.map(u=>call(account+'register',200,u)));
await call(account+'register',409,users[0]);
await call(account+'login',401,{...users[0],password:id+'x'});
const action={revision:3,type:'Request',text:'Please review',reviewer:users[1].name};
await call(room,401,action);
await call(room,409,{...action,revision:1},a);
const request=(await call(room,200,action,a)).events[0].id;
const decision={...action,type:'Accept',request};
await call(room,403,decision,a);
await call(room,200,decision,b);
await call(room,409,decision,b);
await call(account+'logout',200,{},a);
assert.equal((await call(room,200,undefined,a)).user,'');
const login=await call(account+'login',200,users[0]);
assert.equal((await call(room,200,undefined,login)).user,users[0].name);
// Exactly one writer can advance a shared revision, even under concurrent edits.
const statuses=await Promise.all(Array.from({length:100},async(_,i)=>{
  const res=await fetch(base+project,{method:'PUT',headers:{'Content-Type':'application/json',...(session.length&&{cookie:session.join('; ')})},
    body:JSON.stringify({...third,title:'Writer '+i})});
  await res.body?.cancel();
  return res.status;
}));
assert.equal(statuses.filter(code=>code===200).length,1);
assert.equal(statuses.filter(code=>code===409).length,99);
assert.deepEqual(await call(project+'/revisions'),[3,2,1]);
assert.equal((await call(project)).revision,4);
console.log('Project and review contracts passed, including 100 concurrent writers.');
