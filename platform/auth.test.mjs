// Runs the real gateway with the sign-in layer on spare ports and throwaway data. No main application is needed.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import net from 'node:net';
import http from 'node:http';

const root=new URL('..',import.meta.url),running=new Set(),dirs=[];
after(()=>{for(const p of running)p.kill();for(const d of dirs)try{rmSync(d,{recursive:true,force:true,maxRetries:5,retryDelay:100})}catch{}});
const folder=()=>{const d=mkdtempSync(join(tmpdir(),'syntheos-auth-'));dirs.push(d);return d};
const freePort=()=>new Promise(ok=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>ok(port))})});
async function start(dir,core,more={}){
  const port=await freePort(),dead=await freePort();
  const p=spawn(process.execPath,['--import','./platform/auth.mjs','platform/server.mjs'],{cwd:root,stdio:['ignore','ignore','pipe'],
    env:{...process.env,PORT:port,BIND:'127.0.0.1',CORE_URL:'http://127.0.0.1:'+(core??dead),WORKER_URL:'http://127.0.0.1:'+dead,PLATFORM_DATA:dir,PROJECT_DATA:join(dir,'projects'),...more}});
  running.add(p);let log='';p.stderr.on('data',d=>log+=d);
  const base='http://127.0.0.1:'+port;
  for(let i=0;;i++){if(await fetch(base+'/api/auth/status').then(r=>r.ok,()=>false))break;if(i>150||p.exitCode!==null)throw Error('Gateway did not start: '+log);await new Promise(r=>setTimeout(r,100))}
  return {base,log:()=>log,stop:()=>new Promise(ok=>{p.once('exit',ok);p.kill();running.delete(p)})};
}
const enter=(base,email,password,next)=>fetch(base+'/api/auth/enter',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,next})});
const cookie=r=>r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
const isIn=(base,c)=>fetch(base+'/api/auth/status',{headers:{cookie:c}}).then(r=>r.json()).then(s=>s.in);
const visit=(base,path,c='')=>fetch(base+path,{redirect:'manual',headers:{accept:'text/html',cookie:c}});

test('sign-in on a healthy gateway',async t=>{
  const g=await start(folder()),{base}=g;
  await t.test('any email and any password get in, with a real Better Auth session',async()=>{
    const odd=['judge@example.com','JUDGE@Example.com','judge','a@b','a..b@x.com','  spaced@lab.org  ',"o'brien@lab.org","' OR 1=1 --",'<script>alert(1)</script>','名前@例え.jp','🧬','x'.repeat(5000),'null','\u0000\n'];
    for(const email of odd)for(const password of ['x',' ','12345678','wrong-'+Math.random(),'p'.repeat(20000),'🔑"\\']){
      const r=await enter(base,email,password);if(!email.trim())continue;
      assert.equal(r.status,200,email.slice(0,40));
      assert.match(cookie(r),/syntheos\.session_token=/);assert.ok(await isIn(base,cookie(r)),email.slice(0,40));
    }
  });
  await t.test('the cookie lasts a year, so closing the browser keeps the session',async()=>{
    const c=(await enter(base,'a@lab.org','x')).headers.getSetCookie().find(c=>c.startsWith('syntheos.session_token='));
    assert.ok(Number(c.match(/Max-Age=(\d+)/i)[1])>=31536000);assert.match(c,/HttpOnly/i);assert.doesNotMatch(c,/Secure/i);
  });
  await t.test('80 people signing in at once, half of them as the same new person',async()=>{
    const all=await Promise.all(Array.from({length:80},(_,i)=>enter(base,i%2?'same@lab.org':`p${i}@lab.org`,'x')));
    assert.ok(all.every(r=>r.status===200&&/session_token/.test(cookie(r))));
  });
  await t.test('blank or broken requests get an answer, not a crash',async()=>{
    for(const [e,p] of [['','x'],['   ','x'],['a@b.co',''],[null,'x'],[['a'],'x'],['a@b.co',{}]])assert.equal((await enter(base,e,p)).status,400);
    for(const body of ['','{','null','[]','"x"','x'.repeat(200000)])assert.equal((await fetch(base+'/api/auth/enter',{method:'POST',headers:{'content-type':'application/json'},body})).status,400);
    assert.equal((await enter(base,'still@alive.org','x')).status,200);
  });
  await t.test('the plain form works without scripts',async()=>{
    const r=await fetch(base+'/api/auth/enter',{method:'POST',redirect:'manual',body:new URLSearchParams({email:'form@lab.org',password:'x'})});
    assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/workspace');assert.ok(await isIn(base,cookie(r)));
  });
  await t.test('only paths on this site are followed after signing in',async()=>{
    for(const bad of ['https://evil.com','//evil.com','/\\evil.com','\\\\evil.com','/.//evil.com','javascript:alert(1)','/login','/login?next=/login','/api/auth/exit','http://[',{},'\t//evil.com'])
      assert.equal((await (await enter(base,'a@lab.org','x',bad)).json()).to,'/workspace',String(bad));
    assert.equal((await (await enter(base,'a@lab.org','x','/app/agent?question=a%26b&mode=deep#s')).json()).to,'/app/agent?question=a%26b&mode=deep#s');
  });
  await t.test('app pages ask for sign-in, public pages and scripts do not',async()=>{
    for(const p of ['/workspace','/app/agent?question=a%20b&mode=deep','/search?q=x','/admin']){
      const r=await visit(base,p);assert.equal(r.status,303);assert.equal(new URL(r.headers.get('location'),base).searchParams.get('next'),p);
    }
    for(const p of ['/','/pricing','/login','/login/'])assert.equal((await visit(base,p)).status,200,p);
    assert.equal((await fetch(base+'/app/agent')).status,200);assert.equal((await fetch(base+'/login.js')).status,200);
    const c=cookie(await enter(base,'a@lab.org','x'));
    assert.equal((await visit(base,'/app/agent',c)).status,200);
    const again=await visit(base,'/login?next=/app/workpad',c);assert.equal(again.status,303);assert.equal(again.headers.get('location'),'/app/workpad');
  });
  await t.test('the API needs a session, while signing in, share links and health stay open',async()=>{
    const gated=['/api/notes','/api/papers','/api/agent/sessions','/api/usage/gemini','/api/v1/design','/api/entities','/api/library',
      '/api/protein-projects/'+crypto.randomUUID(),'/api/%6eotes','/api//notes','/api/notes/'];
    for(const p of gated){
      const r=await fetch(base+p);
      assert.equal(r.status,401,p);assert.match(r.headers.get('content-type'),/application\/json/,p);
      assert.equal((await r.json()).error,'Sign in to use this API.',p);
    }
    // A browser asking an API for HTML must still get the refusal, never the sign-in page.
    const asked=await visit(base,'/api/notes');assert.equal(asked.status,401);assert.doesNotMatch(await asked.text(),/<(?:form|html)/i);
    for(const [p,o] of [['/api/workpad/ocr',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}],
      ['/api/notes/blank',{method:'POST'}],['/api/notes/1',{method:'DELETE'}],
      ['/api/boards/'+crypto.randomUUID(),{method:'PUT',headers:{'content-type':'application/json'},body:'{"revision":0,"content":{"items":[],"text":""}}'}]])
      assert.equal((await fetch(base+p,o)).status,401,p);
    assert.ok('app' in await (await fetch(base+'/healthz')).json());
    assert.equal((await fetch(base+'/api/auth/status')).status,200);
    assert.notEqual((await fetch(base+'/api/shared/some-token')).status,401); // public share links keep working signed out
    const c=cookie(await enter(base,'api@lab.org','x'));
    for(const p of ['/api/notes','/api/agent/sessions?x=1','/api/v1/design'])assert.notEqual((await fetch(base+p,{headers:{cookie:c}})).status,401,p);
    assert.equal((await fetch(base+'/api/boards/'+crypto.randomUUID(),{headers:{cookie:c}})).status,404); // reaches the gateway's own board API
  });
  await t.test('a made-up cookie is not a session, and signing out ends a real one',async()=>{
    assert.equal(await isIn(base,'syntheos.session_token=forged.value'),false);
    const c=cookie(await enter(base,'out@lab.org','x'));assert.ok(await isIn(base,c));
    await fetch(base+'/api/auth/exit',{method:'POST',headers:{cookie:c}});assert.equal(await isIn(base,c),false);
    assert.equal((await fetch(base+'/api/auth/exit',{method:'POST'})).status,200);
  });
  await g.stop();
});

test('the session survives a restart, and no typed password is stored',async()=>{
  const dir=folder();let g=await start(dir);
  const c=cookie(await enter(g.base,'stay@lab.org','my-real-password-42'));await g.stop();
  for(const f of ['auth.sqlite','auth.sqlite-wal'])if(existsSync(join(dir,f)))assert.ok(!readFileSync(join(dir,f)).includes('my-real-password-42'));
  g=await start(dir);assert.ok(await isIn(g.base,c));await g.stop();
});

test('a damaged account database still lets people in and keeps them in',async()=>{
  const dir=folder();writeFileSync(join(dir,'auth.sqlite'),'this is not a database '.repeat(200));
  let g=await start(dir);assert.match(g.log(),/Better Auth is off/);
  const c=cookie(await enter(g.base,'demo@lab.org','x'));assert.match(c,/syntheos\.demo=1/);
  assert.equal((await visit(g.base,'/app/agent')).status,303);assert.equal((await visit(g.base,'/app/agent',c)).status,200);
  // The API stays closed to a caller with no cookie at all, and open to anyone the broken backend still let sign in.
  assert.equal((await fetch(g.base+'/api/notes')).status,401);
  assert.notEqual((await fetch(g.base+'/api/notes',{headers:{cookie:c}})).status,401);
  await g.stop();g=await start(dir);assert.ok(await isIn(g.base,c));await g.stop();
});

test('the app is told who signed in, and a browser cannot claim to be someone else',async()=>{
  const app=http.createServer((req,res)=>res.end(JSON.stringify(req.headers['x-syntheos-user']??null)));
  await new Promise(ok=>app.listen(0,'127.0.0.1',ok));
  try{
    const {base}=await start(folder(),app.address().port),c=cookie(await enter(base,'Ana+lab@x.org','x'));
    const ask=(path,headers)=>fetch(base+path,{headers}).then(r=>r.json());
    assert.equal(decodeURIComponent(await ask('/api/notes',{cookie:c})),'ana+lab@x.org');
    assert.equal(decodeURIComponent(await ask('/api/agent/sessions?x=1',{cookie:c,'X-Syntheos-User':'bo@x.org'})),'ana+lab@x.org');
    for(const path of ['/api/notes','/api/papers','//api/notes'])assert.notEqual(await fetch(base+path,{headers:{'X-Syntheos-User':'bo@x.org'}}).then(r=>r.text()),'"bo@x.org"',path);
    assert.equal((await fetch(base+'/api/notes',{headers:{'X-Syntheos-User':'bo@x.org'}})).status,401);
  }finally{app.close();app.closeAllConnections()}
});

test('a write must be addressed to a name this server answers to, however well its Origin agrees',async()=>{
  // Origin and Host both come from the page, so a page whose DNS name was re-pointed here sends two that match.
  const {base}=await start(folder(),undefined,{SYNTHEOS_ALLOWED_HOSTS:'lab.example.org'});
  const url=new URL(base);
  const write=(host,origin)=>new Promise((ok,fail)=>{
    const req=http.request({host:url.hostname,port:url.port,path:'/api/notes/blank',method:'POST',headers:{host,'content-type':'application/json',...(origin&&{origin})}},res=>{
      let body='';res.on('data',d=>body+=d).on('end',()=>ok({status:res.statusCode,body}))});
    req.on('error',fail);req.end('{}');
  });
  const foreign=await write('evil.test:8080','http://evil.test:8080');
  assert.equal(foreign.status,403);assert.ok(JSON.parse(foreign.body).error.includes('"evil.test:8080"'),'the answer names the host it refused');
  assert.equal((await write('localhost:8080','http://evil.test:8080')).status,403,'a foreign Origin is still refused');
  for(const host of ['localhost:18086','127.0.0.1:8080','[::1]:8080','lab.example.org'])
    assert.notEqual((await write(host,'http://'+host)).status,403,host);
  assert.notEqual((await write('evil.test:8080')).status,403,'no Origin is left alone, as the gateway\'s own proxying and the Compose checks send none');
});
