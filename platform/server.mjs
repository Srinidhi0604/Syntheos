import topology from '../src/main/resources/static/workpad-topology.js';
import {projectApi,projectExists} from './projects.mjs';
import {ocr as recognize} from './ocr.mjs';
import {servePage} from './pages.mjs';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,createReadStream,statSync} from 'node:fs';
import {extname,resolve} from 'node:path';
import {pipeline} from 'node:stream';

const core=new URL(process.env.CORE_URL||'http://127.0.0.1:8081');
const worker=new URL(process.env.WORKER_URL||'http://127.0.0.1:8000');
const data=process.env.PLATFORM_DATA||'data/platform';
/** Names this server answers to. The Origin check below compares two things the requesting page controls, so on its own it passes a
 *  page whose DNS name was re-pointed at this machine. localhost and the loopback addresses are always ours, core is the Compose
 *  service name, and a deployment under another name lists it in SYNTHEOS_ALLOWED_HOSTS. A port is not part of the name. */
const hostName=h=>String(h??'').trim().toLowerCase().replace(/:\d+$/,'');
const allowedHosts=new Set(['localhost','127.0.0.1','[::1]','core',core.hostname,...(process.env.SYNTHEOS_ALLOWED_HOSTS||'').split(',')].map(hostName).filter(Boolean));
mkdirSync(data,{recursive:true});
const db=new DatabaseSync(resolve(data,'workspace.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS board(project TEXT, revision INTEGER, saved TEXT, content TEXT,
 PRIMARY KEY(project,revision))`);
const latest=db.prepare('SELECT * FROM board WHERE project=? ORDER BY revision DESC LIMIT 1');
const insert=db.prepare('INSERT INTO board VALUES(?,?,?,?)');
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
const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.json':'application/json','.pdb':'text/plain'};
const assets=resolve('src/main/resources/static');
let ocr=[];
async function handle(req,res){
  const path=req.url.split('?')[0];
  if(!/^\/(?!\/)/.test(path))return json(res,400,{});
  // A write asked for by another site is never the user's intent: forms and multipart posts carry no token,
  // so the browser's own Origin is what separates them. A request with no Origin (curl, a tool) is left alone.
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin){
    let sameSite=false;
    try{sameSite=new URL(req.headers.origin).host===req.headers.host}catch{}
    if(!sameSite)return json(res,403,{error:'Cross-site request blocked'});
    if(!allowedHosts.has(hostName(req.headers.host)))
      return json(res,403,{error:`Cross-site request blocked: this server does not answer to the host "${req.headers.host}". Add it to SYNTHEOS_ALLOWED_HOSTS if it is yours.`});
  }
  if(req.method==='GET'&&servePage(path,res))return;
  if(path==='/healthz'){
    const ready=async url=>fetch(url,{signal:AbortSignal.timeout(2400)}).then(r=>{r.body?.cancel();return r.ok}).catch(()=>false);
    const [app,benchmarks]=await Promise.all([ready(core+'app/workpad'),ready(worker+'healthz')]);
    const now=Date.now();
    const used=ocr.filter(t=>now-t<60000).length;
    return json(res,app?200:503,{app,benchmarks,boards:db.prepare('SELECT 1 AS ok').get().ok===1,
      ocr:{configured:!!process.env.SYNTHEOS_OCR_URL?.trim(),remaining:6-used,limit:6}});
  }
  const match=path.match(/^\/api\/boards\/([0-9a-f-]{36})(?:\/(history|\d+))?$/i);
  // Project ids are matched without case elsewhere, so the same board reached by a differently cased id
  // must be the same row, not a second history of its own.
  if(match)return board(req,res,match[1].toLowerCase(),match[2]);
  let normalized;
  try{normalized=decodeURIComponent(path).replace(/\/+/g,'/')}catch{return json(res,400,{})}
  if(/^\/api\/(protein-projects|scientific-review)(?:[;/]|$)/.test(normalized))
    return projectApi(req,res,normalized,json);
  if(/^\/api\/workpad\/ocr(?:[;\/]|$)/.test(normalized)&&req.method==='POST'){
    ocr=ocr.filter(t=>Date.now()-t<60000);
    if(ocr.length>=6){res.setHeader('Retry-After','60');return json(res,429,{error:'OCR limit reached. Retry in one minute.'})}
    ocr.push(Date.now());
    if(normalized!=='/api/workpad/ocr')return json(res,404,{});
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(res,415,{});
    return recognize(req,res,json);
  }
  const type=Object.hasOwn(types,extname(path))?types[extname(path)]:null;
  if(req.method==='GET'&&type&&/^\/[a-zA-Z0-9_./-]+$/.test(path)&&!path.includes('..')&&!req.headers.range){
    const file=assets+path,stat=statSync(file,{throwIfNoEntry:false});
    if(stat?.isFile()){
      res.writeHead(200,{'content-type':type,'content-length':stat.size,'cache-control':'no-cache','x-content-type-options':'nosniff'});
      return pipeline(createReadStream(file),res,()=>{});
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
http.createServer((req,res)=>handle(req,res).catch(err=>{
  console.error('Gateway request failed',err.code||err.name);
  if(!res.headersSent)json(res,503,{error:'Service unavailable'});else res.destroy();
})).listen(Number(process.env.PORT||8080),process.env.BIND||'127.0.0.1');
