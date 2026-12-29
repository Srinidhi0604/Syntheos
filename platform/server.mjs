import topology from '../src/main/resources/static/workpad-topology.js';
import {projectApi,projectExists} from './projects.mjs';
import {projectAccess} from './project-access.mjs';
import {agentComparison} from './agent-comparison.mjs';
import {withAuth} from './session.mjs';
import {orgs} from './orgs.mjs';
import {sharedBoards} from './shared-boards.mjs';
import {ocr as recognize} from './ocr.mjs';
import {servePage} from './pages.mjs';
import {crossSite} from './same-site.mjs';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {extname,resolve,posix} from 'node:path';
import {pipeline} from 'node:stream';

const core=new URL(process.env.CORE_URL||'http://127.0.0.1:8081');
const worker=new URL(process.env.WORKER_URL||'http://127.0.0.1:8000');
const data=process.env.PLATFORM_DATA||'data/platform';
mkdirSync(data,{recursive:true});
const db=new DatabaseSync(resolve(data,'workspace.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS board(project TEXT, revision INTEGER, saved TEXT, content TEXT,
 PRIMARY KEY(project,revision))`);
const latest=db.prepare('SELECT * FROM board WHERE project=? ORDER BY revision DESC LIMIT 1');
const insert=db.prepare('INSERT INTO board VALUES(?,?,?,?)');
const access=projectAccess(db);
const organisations=orgs(db);
await organisations.seed();
const shared=sharedBoards(db,{latest,insert,membership:organisations.membership});
function json(res,status,value){
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify(value));
}
async function board(req,res,project,revision){
  const row=latest.get(project);
  if(req.method==='GET'){
    if(revision==='history')return json(res,200,db.prepare('SELECT revision,saved FROM board WHERE project=? ORDER BY revision DESC').all(project));
    const item=revision?db.prepare('SELECT * FROM board WHERE project=? AND revision=?').get(project,Number(revision)):row;
    return item?json(res,200,{...item,content:JSON.parse(item.content)}):json(res,404,{error:'No saved board'});
  }
  if(revision||req.method!=='PUT')return json(res,405,{});
  if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(res,415,{});
  const chunks=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;if(size>4000000)return json(res,413,{error:'Board exceeds 4 MB'});
    chunks.push(chunk);
  }
  let payload;
  try{payload=JSON.parse(Buffer.concat(chunks).toString())}catch{return json(res,400,{})}
  const b=payload?.content;
  if((b?.topology!=null&&!topology.valid(b.topology))||!Array.isArray(b?.items)||b.items.length>10000||typeof b.text!=='string'||b.text.length>50000||
    b.items.some(i=>!i||!Number.isFinite(i.width??1)||typeof i.color!=='string'||
    (i.type==='stroke'?!Array.isArray(i.points)||i.points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)):
    i.type!=='label'||typeof i.text!=='string'||!Number.isFinite(i.x)||!Number.isFinite(i.y))))return json(res,400,{error:'Invalid board'});
  if(!projectExists(project))return json(res,404,{error:'Project unavailable'});
  const receipt=b.receipt;
  if(receipt!=null&&(
    receipt.path!=='/api/workpad/stream'||!['complete','partial'].includes(receipt.state)||
    typeof receipt.started!=='string'||!Number.isFinite(Date.parse(receipt.started))||
    !Array.isArray(receipt.records)||!receipt.records.length||receipt.records.length>512||
    receipt.records.some(r=>typeof r?.raw!=='string'||typeof r.title!=='string'||
      typeof r.received!=='string'||!Number.isFinite(Date.parse(r.received)))
  ))return json(res,400,{error:'Invalid evidence receipt'});
  const current=latest.get(project)?.revision||0;
  if(payload.revision!==current)return json(res,409,{error:'Another board revision exists. Reload before saving.'});
  const saved=new Date().toISOString();
  insert.run(project,current+1,saved,JSON.stringify(b));
  json(res,201,{revision:current+1,saved});
}
const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.mmd':'text/plain; charset=utf-8','.json':'application/json','.pdb':'text/plain'};
const assets=resolve('src/main/resources/static');
let ocr=[];
async function handle(req,res){
  const path=req.url.split('?')[0];
  if(!/^\/(?!\/)/.test(path))return json(res,400,{});
  // A write asked for by another site is never the user's intent: forms and multipart posts carry no token,
  // so the browser's own Origin is what separates them. A request with no Origin (curl, a tool) is left alone.
  const refused=crossSite(req);
  if(refused==='origin')return json(res,403,{error:'Cross-site request blocked'});
  if(refused==='host')
    return json(res,403,{error:`Cross-site request blocked: this server does not answer to the host "${req.headers.host}". Add it to SYNTHEOS_ALLOWED_HOSTS if it is yours.`});
  // The Chance Line now lives in the benchmarks page; old links and the dossier's source link still land there.
  if(req.method==='GET'&&path==='/app/chance-line'){res.writeHead(302,{location:'/app/benchmarks?view=accuracy'});return res.end()}
  if(req.method==='GET'&&servePage(path,res))return;
  if(path==='/healthz'){
    const ready=async url=>fetch(url,{signal:AbortSignal.timeout(2400)}).then(r=>{r.body?.cancel();return r.ok}).catch(()=>false);
    const [app,benchmarks]=await Promise.all([ready(core+'app/workpad'),ready(worker+'healthz')]);
    const now=Date.now();
    const used=ocr.filter(t=>now-t<60000).length;
    return json(res,app?200:503,{app,benchmarks,boards:db.prepare('SELECT 1 AS ok').get().ok===1,
      ocr:{configured:!!process.env.SYNTHEOS_OCR_URL?.trim(),remaining:6-used,limit:6}});
  }
  let decoded;
  try{decoded=decodeURIComponent(path)}catch{return json(res,400,{})}
  // Match project routes before proxying. Spring also resolves path segments and matrix parameters.
  const normalized=posix.normalize(decoded.replaceAll('\\','/').replace(/;[^/]*/g,'')).replace(/(.)\/$/,'$1');
  if(/^\/api\/shared-boards(?:\/|$)/.test(normalized)||/^\/api\/orgs\/[^/]+\/boards(?:\/|$)/.test(normalized))
    return shared.handle(req,res,normalized,json);
  if(/^\/api\/orgs(?:\/|$)/.test(normalized)){
    if(await organisations.handle(req,res,normalized,json))return;
    req.resume();
    return json(res,404,{error:'Organization route unavailable.'});
  }
  if(normalized==='/api/agent/local-comparison')return agentComparison(req,res,json);
  if(normalized==='/api/projects/join')return access.join(req,res,json);
  const status=normalized.match(/^\/api\/projects\/([0-9a-f-]{36})\/access$/i);
  if(status&&req.method==='GET'){
    const context=await access.context(req,status[1]);
    if(!context)return json(res,401,{error:'Sign in to check project access.'});
    if(!access.protects(status[1])&&!projectExists(status[1]))return json(res,404,{error:'Project unavailable'});
    return json(res,200,context);
  }
  const match=normalized.match(/^\/api\/boards\/([0-9a-f-]{36})(?:\/(history|\d+))?$/i);
  if(match){
    const id=match[1].toLowerCase();
    if(access.protects(id)&&!(await access.context(req,id))?.hasAccess)
      return json(res,403,{error:'Join this project to access its board.'});
    return board(req,res,match[1].toLowerCase(),match[2]);
  }
  if(/^\/api\/(protein-projects|scientific-review)(?:\/|$)/.test(normalized)){
    const id=normalized.split('/')[3];
    const joined=access.projectId&&(await access.context(req,access.projectId))?.hasAccess;
    if(access.protects(id)&&!joined)return json(res,403,{error:'Join this project to access it.'});
    return projectApi(req,res,normalized,json,id=>!access.protects(id)||joined);
  }
  if(access.projectId&&req.method==='POST'&&/^\/api\/agent\/sessions\/[^/]+\/lab$/.test(normalized)){
    // The core accepts form parameters as well as query parameters. Use only the existing query-only handoff.
    const ids=new URL(req.url,'http://gateway').searchParams.getAll('project');
    if(ids.length!==1||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(ids[0])||
       Number(req.headers['content-length']||0)!==0||req.headers['transfer-encoding'])
      return json(res,400,{error:'Supply one project UUID in the query string.'});
    if(access.protects(ids[0])&&!(await access.context(req,ids[0]))?.hasAccess)
      return json(res,403,{error:'Join this project before linking a report.'});
  }
  const ocrPath=decoded.replace(/\/+/g,'/');
  if(/^\/api\/workpad\/ocr(?:[;\/]|$)/.test(ocrPath)&&req.method==='POST'){
    ocr=ocr.filter(t=>Date.now()-t<60000);
    if(ocr.length>=6){res.setHeader('Retry-After','60');return json(res,429,{error:'OCR limit reached. Retry in one minute.'})}
    ocr.push(Date.now());
    if(ocrPath!=='/api/workpad/ocr')return json(res,404,{});
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(res,415,{});
    return recognize(req,res,json);
  }
  const type=Object.hasOwn(types,extname(path))?types[extname(path)]:null;
  if(req.method==='GET'&&type&&/^\/[a-zA-Z0-9_./-]+$/.test(path)&&!path.includes('..')&&!req.headers.range){
    const file=assets+path;
    const info=await stat(file).catch(()=>null);
    if(info?.isFile()){
      const acceptsGzip=(req.headers['accept-encoding']||'').split(',').some(item=>{
        const [name,q='q=1']=item.trim().split(/\s*;\s*/);
        return name.toLowerCase()==='gzip'&&Number(q.slice(2))>0;
      });
      const compressed=acceptsGzip&&info.size>=1024&&await stat(file+'.gz').catch(()=>null);
      const gzip=compressed?.isFile?.()&&compressed.mtimeMs>=info.mtimeMs;
      const entry=gzip?compressed:info;
      const tag='W/"'+entry.size+'-'+entry.mtimeMs+'-'+(gzip?'gz':'raw')+'"';
      const headers={'cache-control':'no-cache',etag:tag,vary:'Accept-Encoding'};
      if(req.headers['if-none-match']?.split(/,\s*/).includes(tag)){
        res.writeHead(304,headers);return res.end();
      }
      if(gzip)headers['content-encoding']='gzip';
      res.writeHead(200,{...headers,'content-type':type,'content-length':entry.size,'x-content-type-options':'nosniff'});
      return pipeline(createReadStream(gzip?file+'.gz':file),res,()=>{});
    }
  }
  const target=path.startsWith('/api/v1/')?worker:core;
  const headers={...req.headers};
  for(const key of ['connection','upgrade','proxy-authorization','forwarded','x-forwarded-host','x-forwarded-proto'])delete headers[key];
  if(target===worker){delete headers.cookie;delete headers.authorization}
  const upstream=http.request({hostname:target.hostname,port:target.port,method:req.method,path:req.url,headers},response=>{
    res.writeHead(response.statusCode,response.headers);
    res.flushHeaders();
    pipeline(response,res,()=>{});
  });
  upstream.on('error',()=>{if(!res.headersSent)json(res,503,{error:target===worker?'Benchmark service unavailable':'Application is starting'});else res.destroy()});
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}
const server=http.createServer(withAuth((req,res)=>handle(req,res).catch(err=>{
  console.error('Gateway request failed',err.code||err.name);
  if(!res.headersSent)json(res,503,{error:'Service unavailable'});else res.destroy();
})));
server.on('upgrade',shared.upgrade);
server.listen(Number(process.env.PORT||8080),process.env.BIND||'127.0.0.1');
