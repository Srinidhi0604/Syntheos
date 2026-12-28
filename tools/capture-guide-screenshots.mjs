// Capture real Syntheos pages with a temporary Chrome profile; never synthesize UI.
import {spawn,execFileSync} from 'node:child_process';
import {readFile,mkdir,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
const base=process.env.SYNTHEOS_BASE||'http://localhost:8080';
const output=resolve('src/main/resources/static/guide-screenshots');
const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const profile=await mkdtemp(join(tmpdir(),'syntheos-guide-'));
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--use-gl=angle','--use-angle=swiftshader','about:blank'],{windowsHide:true,stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws;
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break}catch{await sleep(200)}}
 if(!port)throw Error('Chrome did not start');
 const targets=await fetch('http://127.0.0.1:'+port+'/json').then(r=>r.json());
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}))});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 async function navigate(path){await send('Page.navigate',{url:base+path});for(let i=0;i<240;i++){await sleep(200);if(await evaluate(`document.readyState==='complete'&&location.pathname===${JSON.stringify(new URL(base+path).pathname)}`))break}await sleep(1600);await evaluate('document.fonts.ready.then(()=>true)')}
 if(process.env.GUIDE_VERIFY){
  await navigate('/resources');
  const manifest=await fetch(base+'/guide-screenshots/manifest.json').then(r=>r.json());
  for(const entry of manifest){
   await evaluate(`location.hash=${JSON.stringify(entry.topic)}`);await sleep(300);
   const loaded=await evaluate(`(async()=>{const img=document.querySelector('.guide-reference img');if(!img)throw Error('Missing reference image');await img.decode();return img.naturalWidth===1440&&document.querySelectorAll('.guide-reference').length===1})()`);
   if(!loaded)throw Error('Screenshot failed: '+entry.topic);
   const annotated=await evaluate(`(()=>{const markers=[...document.querySelectorAll('.guide-shot-marker')];const keys=[...document.querySelectorAll('.guide-shot-key li')];return markers.length>=3&&markers.length===keys.length&&markers.every((m,i)=>m.textContent===String(i+1)&&m.getAttribute('href')==='#'+keys[i].id)})()`);
   if(!annotated)throw Error('Screenshot marker/key mismatch: '+entry.topic);
  }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(300);
  if(await evaluate('document.documentElement.scrollWidth>innerWidth'))throw Error('Mobile horizontal overflow');
  console.log('PASS: all '+manifest.length+' guide screenshots render with matching numbered markers and keys; mobile layout fits.');
 }else{
 await navigate('/login');
 // A dedicated documentation account: no existing user's credentials or session are used.
 const account={email:'guide-'+randomBytes(5).toString('hex')+'@example.org',password:randomBytes(24).toString('base64url')};
 const status=await evaluate(`fetch('/api/auth/email/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(account)})}).then(r=>r.status)`);
 if(status!==200)throw Error('Documentation sign-in failed: '+status);
 await mkdir(output,{recursive:true});
 const routes=[['start','/workspace'],['agent','/app/agent'],['search','/search'],['imports','/app/add-papers'],['library','/app/library'],['compare','/app/compare'],['reports','/app/reports'],['reviews','/app/reviews'],['notes','/app/notes'],['routines','/routines'],['structures','/app/proteins?id=1UBQ&source=pdb'],['evidence','/app/protein-research'],['mapping','/app/proteins?id=P0CG47&source=af'],['lab','/app/protein-research'],['workpad','/app/workpad'],['benchmarks','/app/benchmarks'],['dossier','/app/dossier'],['team','/admin'],['help','/resources']];
 const records=process.env.GUIDE_TOPICS?JSON.parse(await readFile(join(output,'manifest.json'),'utf8')):[];
 for(const [topic,path] of routes){
  if(process.env.GUIDE_TOPICS&&!process.env.GUIDE_TOPICS.split(',').includes(topic))continue;
  await navigate(path);
  if(['structures','mapping'].includes(topic))await sleep(10000);
  if(topic==='mapping'){
   await evaluate(`document.querySelector('#strip [data-i="10"]')?.click()`);await sleep(2500);
  }
  if(topic==='evidence'){
   await evaluate(`if(document.getElementById('labProject'))document.getElementById('labProject').open=true;document.getElementById('setup').open=true;document.querySelector('#projectForm [name=title]').value='Guide example — ubiquitin evidence';document.querySelector('#projectForm [name=protein]').value='P0CG47';document.querySelector('#projectForm [name=question]').value='Documentation example: inspect existing source passages.';document.getElementById('projectForm').requestSubmit()`);
   for(let i=0;i<40;i++){await sleep(500);if(await evaluate(`!!document.querySelector('#desk button')`))break}
   await evaluate(`Array.from(document.querySelectorAll('#desk button')).find(b=>b.textContent==='Review diffs')?.click();document.getElementById('desk').scrollIntoView({block:'start'})`);await sleep(2500);
  }
  const info=await evaluate('({title:document.title,path:location.pathname,text:document.body.innerText.slice(0,100)})');
  if(info.path==='/login'||!info.title)throw Error('Unauthenticated or empty page: '+path);
  const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  await writeFile(join(output,topic+'.png'),Buffer.from(shot.data,'base64'));
  const previous=records.findIndex(r=>r.topic===topic);if(previous>=0)records.splice(previous,1);
  records.push({topic,source:base+path,title:info.title,commit,capturedAt:new Date().toISOString(),viewport:{width:1440,height:1000}});
  console.log('Captured '+topic+': '+info.title);
 }
 await writeFile(join(output,'manifest.json'),JSON.stringify(records,null,2)+'\n');
 console.log('Saved '+records.length+' real project screenshots.');
 }
}finally{ws?.close();chrome.kill();await sleep(500);await rm(profile,{recursive:true,force:true}).catch(()=>{});}
