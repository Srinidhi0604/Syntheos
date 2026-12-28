import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync,renameSync,rmSync,linkSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID,randomBytes,pbkdf2,timingSafeEqual} from 'node:crypto';
import {promisify,isDeepStrictEqual} from 'node:util';

const root=resolve(process.env.PROJECT_DATA||'data/protein-projects');
const accounts=root+'/review-room/accounts';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const validName=x=>typeof x==='string'&&/^[a-z][a-z0-9_-]{2,31}$/.test(x);
const check=(ok,status=400)=>{if(!ok)throw Object.assign(new Error('Request rejected'),{status})};
const files=dir=>existsSync(dir)?readdirSync(dir):[];
const load=file=>JSON.parse(readFileSync(file,'utf8'));
const now=()=>new Date().toISOString();
function write(file,value){
  mkdirSync(dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
    renameSync(temp,file);
  }finally{rmSync(temp,{force:true})}
}
// Creates the file only if it does not exist, in one step: a hard link fails with EEXIST where rename would replace the target, and
// the record appears whole or not at all. existsSync before it is a courtesy; this is the check that holds across processes.
export function writeNew(file,value){
  mkdirSync(dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
    try{linkSync(temp,file)}catch(e){if(e.code==='EEXIST')check(false,409);throw e}
  }finally{rmSync(temp,{force:true})}
}
const fields=(obj,names)=>Object.fromEntries(names.split(' ').map(k=>[k,obj[k]??null]));
const stage=n=>Number.isInteger(n)&&n>=0&&n<=4;
const residue=x=>typeof x==='string'&&/^-?\d{1,7}[A-Za-z]?$/.test(x);
const strings=(obj,names)=>names.split(' ').every(k=>obj[k]==null||typeof obj[k]==='string');
function annotation(r){
  check(r&&strings(r,'protein source model chain residue letter kind note doi passage confidence sketch recorded end'));
  return fields(r,'protein source model chain residue letter kind note doi passage confidence sketch recorded end stage');
}
function validate(r){
  check(/^[A-Z0-9-]{4,16}$/.test(r.protein)&&
    (r.source==='af'&&r.model===r.protein||r.source==='pdb'&&/^\d[A-Z0-9]{3}$/.test(r.model))&&
    (r.stage==null||stage(r.stage))&&(r.end==null||residue(r.end))&&r.chain?.length<=8&&
    residue(r.residue)&&/^[A-Z]$/.test(r.letter)&&['Note','Question','Paper'].includes(r.kind)&&
    (r.sketch==null||r.sketch.length<=400000&&r.sketch.startsWith('data:image/png;base64,iVBORw0KGgo'))&&
    r.note?.trim()&&r.note.length<=3000&&(r.doi===''&&r.kind!=='Paper'||/^10\.\d{4,9}\/\S{1,300}$/.test(r.doi)));
  return {...r,note:r.note.trim(),recorded:now()};
}
function entries(items){
  check(Array.isArray(items)&&items.length<=2000);
  const ids=new Set(),materials=new Set(),unique=new Set();
  const result=items.map(item=>{
    check(item&&uuid(item.id)&&!ids.has(item.id.toLowerCase())&&stage(item.stage)&&
      strings(item,'source note report filename digest recorded')&&Array.isArray(item.fields)&&item.fields.length===3&&
      item.fields.every(x=>typeof x==='string')&&item.fields[0].trim()&&Array.isArray(item.links??[]));
    const e=fields(item,'id stage fields source note report filename digest recorded links');
    e.id=e.id.toLowerCase();
    ids.add(e.id);
    e.links??=[];
    if([2,3].includes(e.stage))materials.add(e.id);
    else{
      const key=e.stage+'-'+e.fields[0].trim().toLowerCase();
      check(!unique.has(key));unique.add(key);
    }
    const v=e.fields[2];
    if(v.trim()&&e.stage===1)check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(v.trim())&&Number(v)>=0&&Number(v)<=100);
    if(v.trim()&&e.stage===3)check(/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v));
    return e;
  });
  for(const e of result)check(e.links.every(k=>e.stage===4&&uuid(k)&&materials.has(k.toLowerCase())));
  return result;
}
export function projectExists(id){return uuid(id)&&existsSync(root+'/'+id.toLowerCase()+'.json')}
function read(id,revision){
  check(uuid(id));
  const file=root+'/'+id+(revision?'/'+revision:'')+'.json';
  check(existsSync(file),404);
  const p=load(file);
  p.reviews=(p.reviews??[]).map(annotation);
  for(const e of p.entries)e.links??=[];
  return p;
}
// No yield between revision check and atomic replacement. One gateway writer per volume.
function save(id,input){
  check(input.id===id&&strings(input,'title protein source report question')&&input.title?.trim()&&input.title.length<=160);
  const p=fields(input,'id revision updated title protein source report question');
  p.entries=entries(input.entries);
  const prior=projectExists(id)?read(id):null;
  p.structure=input.structure!=null?structureRef(input.structure):prior?.structure??null;
  check(p.revision===(prior?.revision??0),409);
  const view=input.workspaceView??prior?.workspaceView;
  if(view!=null){
    check(typeof view==='object'&&!Array.isArray(view));
    p.workspaceView=view;
  }
  const history=prior?.reviews??[];
  check(Array.isArray(input.reviews??[]));
  const reviews=(input.reviews??[]).map(annotation);
  if(reviews.length)check(isDeepStrictEqual(history,reviews.slice(0,history.length)),409);
  p.reviews=history.concat(reviews.slice(history.length).map(validate));
  p.title=p.title.trim();p.updated=now();p.revision++;
  check(Buffer.byteLength(JSON.stringify(p))<=4000000);
  if(prior){
    const archive=root+'/'+id+'/'+prior.revision+'.json';
    if(!existsSync(archive))write(archive,prior);
  }
  write(root+'/'+id+'.json',p);
  return p;
}
function structureRef(s){
  if(s==null)return null;
  check(typeof s==='object'&&!Array.isArray(s)&&(s.source==='af'||s.source==='pdb'));
  const kind=s.source==='af'?'predicted':'experimental';
  check(s.kind==null||s.kind===kind);
  check(typeof s.model==='string'&&/^[A-Za-z0-9_.-]{1,64}$/.test(s.model));
  check(s.internalId==null||typeof s.internalId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s.internalId));
  check(s.accession==null||typeof s.accession==='string'&&/^[A-Z0-9-]{1,16}$/.test(s.accession));
  for(const [key,max] of Object.entries({modelIdentifier:100,modelVersion:40,provider:160,name:300,chain:8,residue:16,letter:1,selectedAt:64}))
    check(s[key]==null||typeof s[key]==='string'&&s[key].length<=max);
  check(s.residue==null||/^-?[0-9]{1,7}[A-Za-z]?$/.test(s.residue));
  check(s.letter==null||/^[A-Z]$/.test(s.letter));
  return fields({...s,kind,model:s.model.trim(),selectedAt:s.selectedAt||now()},
    'source kind model internalId accession modelIdentifier modelVersion provider name chain residue letter selectedAt');
}
function projects(method,parts,input,visible){
  const [key,action,revision]=parts;
  if(!key||key==='overview'){
    check(method==='GET',405);
    const all=files(root).filter(f=>f.endsWith('.json')&&uuid(f.slice(0,-5))&&visible(f.slice(0,-5))).map(f=>read(f.slice(0,-5)));
    if(!key)return all.map(p=>fields(p,'id title updated')).sort((a,b)=>b.updated.localeCompare(a.updated));
    check(action&&parts.length===2);
    const matches=x=>x?.toUpperCase()===action.toUpperCase();
    return all.flatMap(p=>{
      const annotations=p.reviews.filter(r=>matches(r.protein));
      return annotations.length||matches(p.protein)?[{...fields(p,'id title revision'),annotations}]:[];
    });
  }
  const id=key.toLowerCase();
  check(uuid(id));
  if(method==='PUT'&&parts.length===1)return save(id,input);
  check(method==='GET',405);
  if(parts.length===1)return read(id);
  check(action==='revisions'&&parts.length<=3,404);
  if(revision){check(/^\d+$/.test(revision));return read(id,revision)}
  read(id);
  return files(root+'/'+id).filter(f=>/^\d+\.json$/.test(f)).map(parseRevision=>Number(parseRevision.slice(0,-5))).sort((a,b)=>b-a);
}

const sessions=new Map(),derive=promisify(pbkdf2);
const accountFile=name=>accounts+'/user-'+name+'.json';
async function account(res,token,mode,{name,password}){
  if(mode!=='logout'){
    check(validName(name)&&typeof password==='string'&&password.length>=12&&password.length<=200);
    const file=accountFile(name),register=mode==='register';
    if(register)check(!existsSync(file),409);
    else check(mode==='login'&&existsSync(file),401);
    const record=register?{salt:randomBytes(16).toString('base64')}:load(file);
    const hash=await derive(password,Buffer.from(record.salt,'base64'),600000,32,'sha256');
    if(register){
      writeNew(file,{...record,hash:hash.toString('base64')});
    }else check(timingSafeEqual(hash,Buffer.from(record.hash,'base64')),401);
  }
  sessions.delete(token);
  const next=mode==='logout'?'':randomBytes(32).toString('hex');
  if(next)sessions.set(next,{name,expires:Date.now()+1800000});
  res.setHeader('Set-Cookie','review='+next+'; Path=/api/scientific-review; HttpOnly; SameSite=Strict'+(next?'':'; Max-Age=0'));
}
function review(req,res,parts,input){
  const token=req.headers.cookie?.match(/(?:^|;\s*)review=([a-f0-9]{64})(?:;|$)/)?.[1];
  for(const [k,v] of sessions)if(v.expires<=Date.now())sessions.delete(k);
  if(parts[0]==='account'){
    check(req.method==='POST'&&parts.length===2,405);
    return account(res,token,parts[1],input);
  }
  check(parts.length===1&&uuid(parts[0]));
  const id=parts[0].toLowerCase(),session=sessions.get(token),user=session?.name||'';
  if(session)session.expires=Date.now()+1800000;
  const p=read(id),file=root+'/review-room/events/'+id+'.json';
  const events=existsSync(file)?load(file):[];
  if(req.method==='POST'){
    check(user,401);
    const {revision,type,text}=input;
    check(typeof text==='string'&&text.trim()&&text.length<=3000);
    check(revision===p.revision,409);
    let reviewer=null,request=null;
    if(type==='Request'){
      reviewer=input.reviewer;
      check(validName(reviewer)&&user!==reviewer&&existsSync(accountFile(reviewer)));
    }else if(['Accept','Changes requested','Inconclusive'].includes(type)){
      const parent=events.find(e=>e.type==='Request'&&e.id===input.request&&e.revision===revision);
      check(parent);check(user===parent.reviewer&&user!==parent.author,403);
      check(!events.some(e=>e.request===parent.id),409);
      request=parent.id;
    }else check(type==='Comment');
    events.push({id:randomUUID(),revision,type,author:user,reviewer,text:text.trim(),request,time:now()});
    write(file,events);
  }else check(req.method==='GET',405);
  const users=user?files(accounts).filter(f=>f.startsWith('user-')&&f.endsWith('.json')).map(f=>f.slice(5,-5)).filter(validName).sort():[];
  return {user,users,events};
}
export async function projectApi(req,res,path,json,visible=()=>true){
  try{
    const [,group,...parts]=path.slice(1).split('/');
    let input;
    if(['POST','PUT'].includes(req.method)){
      check(req.headers['content-type']?.split(';')[0]==='application/json',415);
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;check(size<=4000000,413);chunks.push(chunk)}
      try{input=JSON.parse(Buffer.concat(chunks).toString())}catch{check(false)}
      check(input&&typeof input==='object'&&!Array.isArray(input));
    }
    const value=group==='protein-projects'?projects(req.method,parts,input,visible):await review(req,res,parts,input);
    res.setHeader('X-Syntheos-Handler','node');
    json(res,200,value);
  }catch(e){
    if(!e.status)throw e;
    json(res,e.status,{status:e.status});
  }
}
