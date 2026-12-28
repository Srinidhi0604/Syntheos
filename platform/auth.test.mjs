// Runs the real gateway with the sign-in layer on spare ports and throwaway data. No main application is needed.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {FORM_WRITE} from './auth.mjs';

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
const credential=(base,mode,email,password,next,headers={})=>fetch(base+'/api/auth/email/'+mode,{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({email,password,next})
});
const password='valid-personal-passphrase';
const enter=(base,email,pass=password,next)=>credential(base,'enter',email,pass,next);
async function register(base,email,pass=password){
  const response=await credential(base,'register',email,pass);
  assert.equal(response.status,200,await response.clone().text());
  return cookie(response);
}
const personal=(base,mode,username,password,headers={})=>fetch(base+'/api/auth/personal/'+mode,{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({username,password})
});
const cookie=r=>r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
const isIn=(base,c)=>fetch(base+'/api/auth/status',{headers:{cookie:c}}).then(r=>r.json()).then(s=>s.in);
const visit=(base,path,c='')=>fetch(base+path,{redirect:'manual',headers:{accept:'text/html',cookie:c}});

test('joining a shared project requires credentials in each verified personal session',async t=>{
  const dir=folder(),projectId='aee2c5ad-89d4-4db4-9cd7-8faa2bc0109e';
  const legacyId='663d74c0-e14b-4338-868f-8f76cfe30b4b';
  const fixture={id:projectId,title:'Shared lab',protein:'1LYZ',entries:[],revision:1,updated:new Date().toISOString()};
  mkdirSync(join(dir,'projects'));
  writeFileSync(join(dir,'projects',projectId+'.json'),JSON.stringify(fixture));
  writeFileSync(join(dir,'projects',legacyId+'.json'),JSON.stringify({...fixture,id:legacyId,title:'Local project',protein:'1CRN'}));
  const projectCode='SYN-TEST',password='test-project-secret';
  const g=await start(dir,undefined,{SYNTHEOS_PROJECT_ID:projectId,SYNTHEOS_PROJECT_CODE:projectCode,SYNTHEOS_PROJECT_PASSWORD:password});
  t.after(()=>g.stop());
  const call=(path,c='',method='GET',body)=>fetch(g.base+path,{method,headers:{
    cookie:c,...(body===undefined?{}:{'content-type':'application/json'})
  },body:body===undefined?undefined:JSON.stringify(body)});
  const accountPassword='personal-test-passphrase';
  const signIn=async (username,mode='register')=>{
    const response=await personal(g.base,mode,username,accountPassword);
    assert.equal(response.status,200,await response.clone().text());
    const c=cookie(response);
    assert.match(c,/syntheos\.personal\.session_token=/);
    return c;
  };
  const alice=await signIn('alice'),bob=await signIn('bob');
  const project='/api/protein-projects/'+projectId,board='/api/boards/'+projectId;
  const joinProject=(c,secret=password)=>call('/api/projects/join',c,'POST',{projectCode,password:secret});
  const access=c=>call('/api/projects/'+projectId+'/access',c).then(r=>r.json());
  const demo='syntheos.demo=1';
  assert.match(await call('/app/protein-research',alice).then(r=>r.text()),/<dialog id="joinProjectDialog"/);
  assert.equal((await joinProject('')).status,401);
  assert.equal((await joinProject(demo)).status,401);
  assert.equal((await joinProject('syntheos.session_token=forged; '+demo)).status,401);
  assert.equal((await joinProject(alice,'wrong')).status,403);
  assert.equal((await access(alice)).hasAccess,false);
  for(const path of [project,project+'/revisions',board,board+'/history',board+'/1','/api/scientific-review/'+projectId]){
    assert.equal((await call(path,demo)).status,401,path);
    assert.equal((await call(path,bob)).status,403,path);
  }
  assert.equal((await call(project,bob,'PUT',fixture)).status,403);
  assert.equal((await call(board,bob,'PUT',{})).status,403);
  assert.equal((await call('/api//protein-projects;v=1/'+projectId.toUpperCase(),demo)).status,401);
  assert.equal((await call('/api/agent/sessions/test/lab?stage=0&project='+projectId,bob,'POST')).status,403);
  assert.deepEqual((await call('/api/protein-projects',bob).then(r=>r.json())).map(p=>p.id),[legacyId]);
  assert.equal((await call('/api/protein-projects/'+legacyId,bob)).status,200);
  assert.deepEqual(await call('/api/protein-projects/overview/1LYZ',bob).then(r=>r.json()),[]);

  for(const c of [alice,bob]){
    const joined=await joinProject(c);
    assert.equal(joined.status,200);
    assert.deepEqual(await joined.json(),{success:true,projectId,projectName:'Syntheos Research Lab'});
    assert.deepEqual(await call(project,c).then(r=>r.json()),{...fixture,reviews:[]});
    assert.equal((await access(c)).hasAccess,true);
  }
  const first=await access(alice),second=await access(bob);
  assert.notEqual(first.userId,second.userId);
  assert.equal(first.displayName,'alice');
  assert.equal((await call(board,alice,'PUT',{revision:0,content:{items:[],text:'Shared board'}})).status,201);
  assert.equal((await call(board,bob).then(r=>r.json())).content.text,'Shared board');

  const emailAlice=cookie(await enter(g.base,'alice@accounts.syntheos.local',accountPassword));
  assert.equal((await call(project,emailAlice)).status,403);
  const newAliceSession=await signIn('alice','enter');
  assert.equal((await access(newAliceSession)).userId,first.userId);
  assert.equal((await access(newAliceSession)).hasAccess,false);
  assert.equal((await call(project,newAliceSession)).status,403);
  for(let i=0;i<3;i++)assert.equal((await joinProject(newAliceSession,'wrong')).status,403);
  const limited=await joinProject(newAliceSession);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('retry-after'),'60');
  assert.equal((await call('/api/auth/exit',bob,'POST')).status,200);
  assert.equal((await call(project,bob+'; '+demo)).status,401);

  const db=new DatabaseSync(join(dir,'workspace.sqlite'),{readOnly:true});
  try{
    const rows=db.prepare('SELECT * FROM project_membership WHERE project_id=?').all(projectId);
    assert.deepEqual(new Set(rows.map(row=>row.user_id)),new Set([first.userId,second.userId]));
    assert.ok(rows.every(row=>Number.isFinite(Date.parse(row.authenticated_at))));
  }finally{db.close()}
});

test('existing personal credentials and their identities persist across restarts',async t=>{
  const dir=folder();
  let g=await start(dir);
  t.after(()=>g.stop());
  assert.equal((await personal(g.base,'register','bad name',password)).status,400);
  assert.equal((await personal(g.base,'register','researcher','short')).status,400);
  assert.equal((await personal(g.base,'register','researcher',password,{origin:'https://elsewhere.example'})).status,403);
  const registration=await personal(g.base,'register','Researcher',password);
  assert.equal(registration.status,200,await registration.clone().text());
  const first=cookie(registration);
  const identity=c=>fetch(g.base+'/api/auth/status',{headers:{cookie:c}}).then(r=>r.json());
  const account=(await identity(first)).user;
  assert.equal(account.displayName,'researcher');
  assert.ok(account.id);
  assert.equal((await personal(g.base,'register','researcher','different-passphrase')).status,409);
  assert.equal((await personal(g.base,'enter','researcher','different-passphrase')).status,401);
  await g.stop();
  g=await start(dir);
  assert.deepEqual((await identity(first)).user,account);
  const login=await enter(g.base,'Researcher@accounts.syntheos.local');
  assert.equal(login.status,200);
  const current=cookie(login);
  assert.deepEqual((await identity(current)).user,account);
  await fetch(g.base+'/api/auth/exit',{method:'POST',headers:{cookie:current}});
  assert.equal(await isIn(g.base,current),false);
});

test('email registration creates a hashed credential and login verifies it',async t=>{
  const dir=folder();
  let g=await start(dir);
  t.after(()=>g.stop());
  const html=await fetch(g.base+'/login').then(response=>response.text());
  assert.match(html,/action="\/api\/auth\/email\/enter"/);
  assert.match(html,/action="\/api\/auth\/email\/register"/);
  for(const email of ['','researcher','@lab.org','a@@lab.org','a@-lab.org','a..b@lab.org']){
    assert.equal((await enter(g.base,email)).status,400,email);
  }
  assert.equal((await enter(g.base,'a@lab.org','')).status,400);
  assert.equal((await enter(g.base,'a@lab.org')).status,401);
  assert.equal((await credential(g.base,'register','Research+trial@example.org',password,'/',{origin:'https://elsewhere.example'})).status,403);
  const first=await register(g.base,'Research+trial@example.org');
  const status=c=>fetch(g.base+'/api/auth/status',{headers:{cookie:c}}).then(r=>r.json());
  for(const fake of ['','syntheos.demo=1','syntheos.session_token=forged.value','syntheos.personal.session_token=forged; syntheos.demo=1'])
    assert.deepEqual(await status(fake),{in:false,user:null});
  const identity=await status(first);
  assert.equal(identity.user.displayName,'research+trial@example.org');
  assert.ok(identity.user.id);
  assert.equal((await enter(g.base,'Research+trial@example.org','a different password')).status,401);
  const login=await enter(g.base,'Research+trial@example.org');
  assert.equal(login.status,200);
  const issued=login.headers.getSetCookie().find(header=>header.startsWith('syntheos.personal.session_token='));
  assert.match(issued,/HttpOnly/i);
  assert.match(issued,/SameSite=Lax/i);
  assert.deepEqual(await status(cookie(login)),identity);
  const db=new DatabaseSync(join(dir,'personal-auth.sqlite'),{readOnly:true});
  try{
    const stored=db.prepare('SELECT password FROM account').get().password;
    assert.ok(stored&&stored!==password&&stored!=='demo');
  }finally{db.close()}
  await g.stop();
  g=await start(dir);
  assert.deepEqual(await status(first),identity);
  await fetch(g.base+'/api/auth/exit',{method:'POST',headers:{cookie:first}});
  assert.equal(await isIn(g.base,first),false);
});

test('sign-in forms and redirects preserve the workspace and gate private APIs',async t=>{
  const {base,stop}=await start(folder());
  t.after(stop);
  const email='form@lab.org',destination='/app/workpad?shared=some-id';
  for(const body of ['','{','null','[]','"x"','x'.repeat(200000)]){
    const response=await fetch(base+'/api/auth/email/enter',{method:'POST',headers:{'content-type':'application/json'},body});
    assert.equal(response.status,400);
  }
  const form=await fetch(base+'/api/auth/email/register',{method:'POST',redirect:'manual',body:new URLSearchParams({email,password,next:destination})});
  assert.equal(form.status,303);
  assert.equal(form.headers.get('location'),destination);
  const c=cookie(form);
  assert.equal(await isIn(base,c),true);
  for(const bad of ['https://evil.com','//evil.com','/\\evil.com','/.//evil.com','javascript:alert(1)','/login','/api/auth/exit']){
    const r=await enter(base,email,password,bad);
    assert.equal((await r.json()).to,'/workspace',bad);
  }
  for(const path of ['/workspace','/app/agent?question=a%20b&mode=deep','/search?q=x','/admin']){
    const r=await visit(base,path);
    assert.equal(r.status,303);
    assert.equal(new URL(r.headers.get('location'),base).searchParams.get('next'),path);
  }
  for(const path of ['/login','/login/','/app/workpad'])assert.equal((await visit(base,path)).status,200,path);
  // Public, but rendered by the core: with no core running they answer 503, not a sign-in redirect.
  for(const path of ['/','/pricing'])assert.equal((await visit(base,path)).status,503,path);
  const login=await visit(base,'/login?next=/app/workpad',c);
  assert.equal(login.status,303);
  assert.equal(login.headers.get('location'),'/app/workpad');
  assert.equal((await fetch(base+'/login.js')).status,200);
  for(const path of ['/api/notes','/api/papers','/api/agent/sessions','/api/usage/gemini','/api/v1/design','/api/notes/','/api/%6eotes','/api//notes','/api/orgs']){
    const r=await visit(base,path);
    assert.equal(r.status,401,path);
    assert.match(r.headers.get('content-type'),/application\/json/,path);
  }
  assert.notEqual((await fetch(base+'/api/shared/some-token')).status,401);
  const forms=['/agent/ask','/agent/remove','/app/add-papers','/imports','/imports/extract','/ingest','/library/add','/reports/create','/reviews/create','/reviews/screen','/routines/create','/routines/run','/routines/toggle','/save','/search/history/clear','/search/history/remove'];
  for(const path of forms){
    const out=await fetch(base+path,{method:'POST',redirect:'manual'});
    assert.equal(out.status,401,path);
    assert.notEqual((await fetch(base+path,{method:'POST',redirect:'manual',headers:{cookie:c}})).status,401,path);
    assert.equal((await fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:'https://evil.example'}})).status,403,path+' cross-site');
  }
  for(const path of ['/workspace','/reports/x/download','/reviews']){
    const r=await fetch(base+path,{redirect:'manual',headers:{accept:'*/*'}});
    assert.equal(r.status,303,path);
    assert.match(r.headers.get('location'),/^\/login/,path);
  }
  for(const path of ['/app/workpad','/login','/app.css'])assert.equal((await fetch(base+path,{redirect:'manual'})).status,200,path);
  assert.equal((await fetch(base+'/api/boards/'+crypto.randomUUID(),{headers:{cookie:c}})).status,404);
});

test('a damaged account database keeps gated routes closed',async t=>{
  const dir=folder();
  writeFileSync(join(dir,'personal-auth.sqlite'),'this is not a database '.repeat(200));
  const g=await start(dir);
  t.after(()=>g.stop());
  assert.match(g.log(),/Account sign-in is unavailable/);
  assert.equal((await enter(g.base,'demo@lab.org')).status,503);
  assert.equal(await isIn(g.base,'syntheos.demo=1'),false);
  assert.equal((await visit(g.base,'/app/agent','syntheos.demo=1')).status,303);
  assert.equal((await fetch(g.base+'/api/notes',{headers:{cookie:'syntheos.demo=1'}})).status,401);
});

test('the app receives the verified identity without accepting a browser-supplied identity',async t=>{
  const app=http.createServer((req,res)=>res.end(JSON.stringify(req.headers['x-syntheos-user']??null)));
  await new Promise(ok=>app.listen(0,'127.0.0.1',ok));
  t.after(()=>{app.close();app.closeAllConnections()});
  const {base,stop}=await start(folder(),app.address().port);
  t.after(stop);
  const c=await register(base,'Ana+lab@x.org');
  const ask=(path,headers)=>fetch(base+path,{headers}).then(r=>r.json());
  const {user}=await ask('/api/auth/status',{cookie:c});
  const identity='personal:'+user.id;
  assert.equal(decodeURIComponent(await ask('/api/notes',{cookie:c})),identity);
  assert.equal(decodeURIComponent(await ask('/api/agent/sessions?x=1',{cookie:c,'X-Syntheos-User':'bo@x.org'})),identity);
  assert.equal((await fetch(base+'/search',{redirect:'manual',headers:{'X-Syntheos-User':'bo@x.org'}})).status,303);
  assert.equal(await ask('/search',{cookie:c,'X-Syntheos-User':'bo@x.org'}),null);
  assert.equal((await fetch(base+'/api/notes',{headers:{'X-Syntheos-User':'bo@x.org'}})).status,401);
});

test('the seeded demo owner can add registered members and members can join by ID and password',async t=>{
  const dir=folder(),env={
    SYNTHEOS_DEMO_OWNER_EMAIL:'demo-owner@example.org',
    SYNTHEOS_DEMO_OWNER_PASSWORD:password,
    SYNTHEOS_DEMO_ORG_PASSWORD:'demo organization passphrase'
  };
  let g=await start(dir,undefined,env);
  t.after(()=>g.stop());
  const owner=cookie(await enter(g.base,env.SYNTHEOS_DEMO_OWNER_EMAIL));
  const call=(path,c,body)=>fetch(g.base+path,{
    method:body?'POST':'GET',headers:{cookie:c,...(body&&{'content-type':'application/json'})},
    body:body?JSON.stringify(body):undefined
  });
  const [org]=await call('/api/orgs',owner).then(r=>r.json());
  assert.equal(org.role,'owner');
  assert.equal(org.name,'Syntheos Demo Lab');
  const path='/api/orgs/'+org.id+'/members';
  assert.equal((await call(path,owner,{email:'member@example.org'})).status,404);
  const member=await register(g.base,'member@example.org'),other=await register(g.base,'other@example.org');
  assert.equal((await call(path,member)).status,403);
  assert.equal((await call(path,owner,{email:'Member@example.org'})).status,201);
  assert.equal((await call(path,member,{email:'other@example.org'})).status,403);
  assert.equal((await call('/api/orgs/join',other,{orgId:org.id,password:'wrong organization passphrase'})).status,403);
  assert.equal((await call('/api/orgs/join',other,{orgId:org.id,password:env.SYNTHEOS_DEMO_ORG_PASSWORD})).status,200);
  assert.equal((await call(path,other).then(r=>r.json())).length,3);
  const db=new DatabaseSync(join(dir,'workspace.sqlite'),{readOnly:true});
  try{
    const stored=db.prepare('SELECT password_hash FROM org WHERE id=?').get(org.id).password_hash;
    assert.ok(stored&&!stored.includes(env.SYNTHEOS_DEMO_ORG_PASSWORD));
  }finally{db.close()}
  await g.stop();
  g=await start(dir,undefined,env);
  assert.deepEqual(await call('/api/orgs',owner).then(r=>r.json()),[org]);
  assert.deepEqual(await call('/api/orgs',member).then(r=>r.json()),[{...org,role:'member'}]);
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

test('every Spring form POST outside /api and /admin is in the sign-in gate',()=>{
  const dir=new URL('../src/main/java/dev/litreview/web/',import.meta.url);
  const missing=[];
  for(const f of readdirSync(dir).filter(f=>f.endsWith('.java'))){
    const src=readFileSync(new URL(f,dir),'utf8');
    if(/@RequestMapping\("\/api\//.test(src))continue;
    for(const m of src.matchAll(/@PostMapping\(\s*(?:value\s*=\s*)?(\{[^}]*\}|"[^"]*")/g))
      for(const [,path] of m[1].matchAll(/"([^"]*)"/g))
        if(!/^\/(?:api|admin)\//.test(path)&&!FORM_WRITE.test(path))missing.push(f+' '+path);
  }
  assert.deepEqual(missing,[]);
});
