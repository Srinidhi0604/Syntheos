import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import WebSocket from 'ws';

const root=new URL('..',import.meta.url);
const password='correct-board-passphrase';
const freePort=()=>new Promise(ok=>{
  const server=net.createServer().listen(0,'127.0.0.1',()=>{
    const {port}=server.address();
    server.close(()=>ok(port));
  });
});
async function start(directory){
  const port=await freePort();
  const proc=spawn(process.execPath,['--import','./platform/auth.mjs','platform/server.mjs'],{
    cwd:root,stdio:['ignore','ignore','pipe'],
    env:{...process.env,PORT:port,BIND:'127.0.0.1',PLATFORM_DATA:directory,PROJECT_DATA:join(directory,'projects'),
      SYNTHEOS_DEMO_OWNER_PASSWORD:'',SYNTHEOS_PROJECT_ID:'',SYNTHEOS_PROJECT_CODE:'',SYNTHEOS_PROJECT_PASSWORD:''}
  });
  let log='';
  proc.stderr.on('data',chunk=>{log+=chunk});
  const base='http://127.0.0.1:'+port;
  async function stop(){
    if(proc.exitCode!==null||proc.signalCode!==null)return;
    const done=once(proc,'exit');
    proc.kill();
    await done;
  }
  for(let i=0;i<150;i++){
    if(await fetch(base+'/api/auth/status').then(r=>r.ok,()=>false))return {base,stop};
    if(proc.exitCode!==null)break;
    await delay(100);
  }
  await stop();
  throw Error('Gateway did not start: '+log);
}
function request(base,path,{cookie,method='GET',body,headers}={}){
  return fetch(base+path,{method,headers:{...headers,...(cookie&&{cookie}),...(body&&{'content-type':'application/json'})},
    body:body&&JSON.stringify(body)});
}
async function account(base,email){
  const response=await request(base,'/api/auth/email/register',{method:'POST',body:{email,password}});
  assert.equal(response.status,200,await response.clone().text());
  return response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
}
async function post(base,path,cookie,body,status=201){
  const response=await request(base,path,{cookie,method:'POST',body});
  assert.equal(response.status,status,await response.clone().text());
  return response.json();
}
function expectRejected(base,path,cookie,status,origin=base){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(base.replace(/^http/,'ws')+path+'/socket',{headers:{cookie,'X-Syntheos-User':'owner@example.com'},origin});
    ws.on('error',reject);
    ws.once('open',()=>{ws.terminate();reject(Error('Unexpected WebSocket upgrade'))});
    ws.once('unexpected-response',(_req,response)=>{
      response.resume();
      try{assert.equal(response.statusCode,status);resolve()}catch(e){reject(e)}
    });
  });
}
function peer(base,path,cookie){
  const ws=new WebSocket(base.replace(/^http/,'ws')+path+'/socket',{headers:{cookie},origin:base});
  const messages=[];
  let pending;
  ws.on('error',error=>pending?.reject(error));
  ws.on('message',raw=>{
    messages.push(JSON.parse(raw));
    pending?.check();
  });
  function next(predicate){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>fail(Error('Expected WebSocket message was not received.')),4000);
      function fail(error){clearTimeout(timer);pending=null;reject(error)}
      pending={reject:fail,check(){
        const i=messages.findIndex(predicate);
        if(i<0)return;
        clearTimeout(timer);
        pending=null;
        resolve(messages.splice(i,1)[0]);
      }};
      pending.check();
    });
  }
  const send=input=>ws.send(JSON.stringify(input));
  const close=()=>ws.terminate();
  return {ws,next,send,close};
}

test('shared board membership, live edits, reconnect and restart', {timeout:45000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'syntheos-multiplayer-'));
  const clients=[];
  let gateway;
  t.after(async()=>{
    clients.forEach(p=>p.close());
    await gateway?.stop();
    await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  gateway=await start(directory);
  let {base}=gateway;
  const owner=await account(base,'owner@example.com');
  const collaborator=await account(base,'member@example.com');
  const org=await post(base,'/api/orgs',owner,{name:'Study group',password});
  const listing='/api/orgs/'+org.id+'/boards';
  const board=await post(base,listing,owner,{title:'Assay'});
  const path='/api/shared-boards/'+board.id;

  const forged={'X-Syntheos-User':'owner@example.com'};
  assert.equal((await request(base,path,{headers:forged})).status,401);
  assert.equal((await request(base,path,{cookie:collaborator,headers:forged})).status,403);
  assert.equal((await request(base,listing,{cookie:collaborator})).status,403);
  assert.equal((await request(base,listing,{cookie:collaborator,method:'POST',body:{title:'Other'}})).status,403);
  assert.equal((await request(base,listing,{cookie:owner,method:'POST',body:{title:'x'.repeat(200000)}})).status,413);
  await expectRejected(base,path,'',401);
  await expectRejected(base,path,collaborator,403);
  await expectRejected(base,path,owner,403,'http://localhost:8080');

  await post(base,'/api/orgs/join',collaborator,{orgId:org.id,password},200);
  assert.deepEqual(await (await request(base,listing,{cookie:collaborator})).json(),[board]);
  const connect=cookie=>{
    const client=peer(base,path,cookie);
    clients.push(client);
    return client;
  };
  const a=connect(owner),b=connect(collaborator);
  const [aStart,bStart]=await Promise.all([a.next(x=>x.type==='snapshot'),b.next(x=>x.type==='snapshot')]);
  assert.deepEqual(aStart.objects,[]);
  assert.equal(bStart.revision,0);
  assert.deepEqual(bStart.board,board);

  const block={kind:'block',id:'helix-a',value:{id:'helix-a',kind:'helix',label:'A',x:70,y:90}};
  const ink={kind:'stroke',id:'stroke-a',value:{type:'stroke',tool:'pen',width:4,color:'#111827',points:[[4,6],[8,7]]}};
  a.send({type:'ops',clientSeq:1,ops:[block,ink]});
  const first=await b.next(x=>x.type==='ops');
  assert.deepEqual(first.ops,[block,ink]);
  assert.equal(first.revision,1);
  assert.equal(first.senderId,aStart.selfId);
  assert.deepEqual(await a.next(x=>x.type==='ops'),first);

  const cursor={x:80,y:94};
  b.send({type:'cursor',cursor});
  const visible=await a.next(x=>x.type==='presence'&&x.presence.some(p=>p.cursor?.x===cursor.x));
  const member=visible.presence.find(p=>p.id===bStart.selfId);
  assert.equal(member.name,'member@example.com');
  assert.deepEqual(member.cursor,cursor);
  assert.notEqual(member.color,visible.presence.find(p=>p.id===aStart.selfId).color);

  const changed={...block,value:{...block.value,label:'Updated'}};
  b.send({type:'ops',clientSeq:1,ops:[changed]});
  const updated=await a.next(x=>x.type==='ops');
  assert.deepEqual(updated.ops,[changed]);
  assert.equal(updated.revision,2);
  assert.equal(updated.senderId,bStart.selfId);

  b.close();
  await a.next(x=>x.type==='presence'&&x.presence.length===1);
  const deleted={...ink,value:null};
  a.send({type:'ops',clientSeq:2,ops:[deleted]});
  assert.equal((await a.next(x=>x.type==='ops')).revision,3);
  const reconnected=connect(collaborator),snapshot=await reconnected.next(x=>x.type==='snapshot');
  assert.equal(snapshot.revision,3);
  assert.deepEqual(snapshot.objects,[changed]);
  assert.notEqual(snapshot.selfId,bStart.selfId);

  const unsafe={kind:'label',id:'bad',value:{type:'label',text:'Bad',x:1,y:1,color:'#111827',size:18,href:'javascript:alert(1)'}};
  reconnected.send({type:'ops',clientSeq:3,ops:[unsafe]});
  assert.equal((await reconnected.next(x=>x.type==='error')).clientSeq,3);
  assert.equal((await request(base,'/api/boards/'+board.id,{cookie:owner})).status,404);
  const closed=once(reconnected.ws,'close');
  assert.equal((await request(base,'/api/auth/exit',{cookie:collaborator,method:'POST'})).status,200);
  reconnected.send({type:'cursor',cursor});
  assert.equal((await closed)[0],1008);

  a.close();
  await gateway.stop();
  gateway=await start(directory);
  base=gateway.base;
  const restored=await request(base,path,{cookie:owner});
  assert.equal(restored.status,200);
  assert.deepEqual(await restored.json(),{board,revision:3,objects:[changed]});
});
