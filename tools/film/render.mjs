// Draws the lysozyme film frame by frame in headless Chrome and encodes it with FFmpeg.
//   node tools/film/render.mjs out.mp4 [sound.wav]      whole film
//   node tools/film/render.mjs --stills folder 0.5 4.1  single moments as PNG
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,readdir,mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../..'),site=join(root,'src/main/resources/static');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',FFMPEG=process.env.SYNTHEOS_FFMPEG||'ffmpeg';
const TYPE={'.html':'text/html','.js':'text/javascript','.svg':'image/svg+xml','.woff2':'font/woff2'};
const runs=join(root,'deploy/demo-seed/runs/design-runs'),run=join(runs,(await readdir(runs)).find(f=>f.startsWith('e2de6e61')));
const server=createServer(async(q,r)=>{
  const p=new URL(q.url,'http://x').pathname;
  const file=p==='/run.json'?run:p.startsWith('/film/')?join(here,p.slice(6)):join(site,p);
  try{if(p.includes('..'))throw 0;const b=await readFile(file);r.setHeader('Content-Type',TYPE[extname(file)]||'application/octet-stream');r.end(b)}catch{r.statusCode=404;r.end()}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const page=`http://127.0.0.1:${server.address().port}/film/lysozyme.html`;

async function open(){
  const profile=await mkdtemp(join(tmpdir(),'syntheos-film-'));
  const chrome=spawn(CHROME,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--hide-scrollbars','--force-color-profile=srgb','--use-angle=metal','--window-size=1920,1080','about:blank'],{stdio:'ignore'});
  const close=async()=>{const gone=new Promise(r=>chrome.once('exit',r));chrome.kill();await gone;await rm(profile,{recursive:true,force:true,maxRetries:5})};
  try{
    let port;for(let i=0;i<100&&!port;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]}catch{await new Promise(r=>setTimeout(r,100))}}
    if(!port)throw Error('Chrome did not start');
    const tab=(await fetch(`http://127.0.0.1:${port}/json`).then(r=>r.json())).find(t=>t.type==='page'),ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
    let id=0;const wait=new Map(),said=[];
    ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=wait.get(m.id);wait.delete(m.id);m.error?p[1](Error(m.error.message)):p[0](m.result)}
      else if(m.method==='Runtime.exceptionThrown')said.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')said.push(m.params.args.map(a=>a.value).join(' '))};
    const send=(method,params={})=>new Promise((r,j)=>{wait.set(++id,[r,j]);ws.send(JSON.stringify({id,method,params}))});
    const run=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
    await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:page});
    for(let i=0;!(await run('window.ready===true'));i++){if(said.length||i>150)throw Error(said.join('\n')||'the scene did not load');await new Promise(r=>setTimeout(r,100))}
    const shot=async t=>{await run(`film.draw(${t})`);if(said.length)throw Error(said.join('\n'));return Buffer.from((await send('Page.captureScreenshot',{format:'png',optimizeForSpeed:true})).data,'base64')};
    return{shot,run,close};
  }catch(e){await close();throw e}
}

const args=process.argv.slice(2);
try{
  if(args[0]==='--stills'){
    await mkdir(args[1],{recursive:true});const c=await open();
    try{console.log(JSON.stringify(await c.run('film.counts')));for(const t of args.slice(2)){await writeFile(join(args[1],`t${Number(t).toFixed(2)}.png`),await c.shot(+t));if(process.env.WHERE)console.log(t,JSON.stringify(await c.run('film.where()')))}}finally{await c.close()}
  }else{
    const film=resolve(args[0]),sound=args[1],TOTAL=600,JOBS=4,parts=await mkdtemp(join(tmpdir(),'syntheos-frames-'));let next=0,done=0;
    try{
      await Promise.all(Array.from({length:JOBS},async()=>{const c=await open();try{while(next<TOTAL){const f=next++;await writeFile(join(parts,String(f).padStart(4,'0')+'.png'),await c.shot(f/60));if(++done%100===0)console.log(done+' of '+TOTAL)}}finally{await c.close()}}));
      const enc=spawn(FFMPEG,['-y','-loglevel','error','-framerate','60','-i',join(parts,'%04d.png'),...(sound?['-i',sound,'-c:a','aac','-b:a','192k']:[]),'-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','libx264','-preset','slow','-crf','20','-maxrate','9M','-bufsize','12M','-t','10','-metadata','comment=Syntheos film, PDB 1LYZ','-movflags','+faststart',film],{stdio:'inherit'});
      if(await new Promise(r=>enc.once('exit',r)))throw Error('FFmpeg failed');
    }finally{await rm(parts,{recursive:true,force:true})}
  }
}finally{server.close()}
