// Loaded with `node --import ./platform/auth.mjs platform/server.mjs`.
import {randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {posix,resolve} from 'node:path';
import {crossSite} from './same-site.mjs';
import {configureAuth,readSession,rememberSession} from './session.mjs';
import {accountEmail,validPassword} from './credentials.mjs';

const HOME='/workspace',USER='x-syntheos-user';
const APP=/^\/(?:workspace|app|search|routines|imports|ingest|admin|reports|reviews)(?:\/|$)/;
export const FORM_WRITE=/^\/(?:agent\/(?:ask|remove)|library\/(?:add|remove)|reports\/create|reviews\/(?:create|screen)|routines\/(?:create|run|toggle)|imports\/(?:extract|publishers|reparse|resolve|retry)|app\/add-papers|ingest|imports|save|search\/history\/(?:clear|remove))$/;
const OPEN=/^\/api\/(?:auth|shared)(?:\/|$)/;
const IDENTITY=/^\/(?:api\/(?:notes|agent)|app|workspace|agent|reports|reviews)(?:\/|$)/;
const page=readFileSync(new URL('../src/main/resources/templates/login.html',import.meta.url),'utf8');
const hostedURL=process.env.RENDER_EXTERNAL_URL;
const secure=hostedURL?.startsWith('https://')||false;
const cookiePrefix=(secure?'__Secure-':'')+'syntheos.personal.';
const token=cookiePrefix+'session_token',usernameDomain='@accounts.syntheos.local';
const retiredCookies=['syntheos.demo','syntheos.session_token','syntheos.session_data'];
const cookies=[token,cookiePrefix+'session_data',cookiePrefix+'dont_remember'];
const clear=names=>names.map(name=>name+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'+(secure?'; Secure':''));

async function setup(){
  const {betterAuth}=await import('better-auth');
  const {getMigrations}=await import('better-auth/db/migration');
  const {DatabaseSync}=await import('node:sqlite');
  const dir=resolve(process.env.PLATFORM_DATA||'data/platform');mkdirSync(dir,{recursive:true});
  const file=resolve(dir,'personal-auth-secret');
  let secret=existsSync(file)?readFileSync(file,'utf8').trim():'';
  if(secret.length<32)writeFileSync(file,secret=randomBytes(32).toString('hex'),{mode:0o600});
  const database=new DatabaseSync(resolve(dir,'personal-auth.sqlite'));
  database.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=2000');
  const auth=betterAuth({
    database,secret,baseURL:hostedURL||'http://localhost:8080',
    emailAndPassword:{enabled:true,minPasswordLength:12,maxPasswordLength:128},
    session:{expiresIn:60*60*24*7},
    rateLimit:{enabled:false},telemetry:{enabled:false},
    advanced:{cookiePrefix:'syntheos.personal',useSecureCookies:secure}
  });
  await (await getMigrations(auth.options)).runMigrations();
  const user=database.prepare('SELECT id,email,name FROM user WHERE email=?');
  return {auth,user};
}
const account=await setup().catch(error=>{
  console.error('Account sign-in is unavailable:',error.code||error.name);
  return null;
});
const hasToken=req=>(req.headers.cookie||'').split(/;\s*/).some(cookie=>cookie.startsWith(token+'=')&&cookie.length>token.length+1);
const sessionHeaders=req=>new Headers({cookie:req.headers.cookie||''});

async function lookup(req){
  if(!account||!hasToken(req))return null;
  return account.auth.api.getSession({headers:sessionHeaders(req),query:{disableCookieCache:true,disableRefresh:true}});
}
const findAccount=email=>account?.user.get(email);
async function ensureSeedAccount({email,password,name}){
  if(!account)throw new Error('Demo owner account seed requires an available account database.');
  // An existing email may receive ownership only when the supplied password authenticates it.
  const register=!findAccount(email);
  const result=await account.auth.api[register?'signUpEmail':'signInEmail']({body:{email,password,...(register&&{name})},asResponse:true});
  await result.body?.cancel();
  const user=findAccount(email);
  if(!result.ok||!user)throw new Error('Could not seed the demo owner account with these credentials.');
  return user;
}

function safe(next){
  if(typeof next!=='string'||!next.startsWith('/'))return HOME;
  try{
    const url=new URL(next,'http://here');
    if(url.origin==='http://here'&&!/^\/(?:\/|login(?:\/|$)|api\/)/.test(url.pathname))return url.pathname+url.search+url.hash;
  }catch{}
  return HOME;
}
function send(res,status,headers,body){res.writeHead(status,{'cache-control':'no-store',...headers});res.end(body)}
const json=(res,status,value,headers)=>send(res,status,{'content-type':'application/json',...headers},JSON.stringify(value));
async function read(req){
  const parts=[];
  let size=0;
  for await(const part of req){
    size+=part.length;
    if(size<=8192)parts.push(part);
  }
  if(size>8192)return null;
  const text=Buffer.concat(parts).toString();
  if(req.headers['content-type']?.split(';')[0]!=='application/json')return Object.fromEntries(new URLSearchParams(text));
  try{return JSON.parse(text)}catch{return null}
}
const errors={
  username:'Use a 3–32 character username starting with a letter or number.',
  email:'Enter a valid email address.',
  password:'Use a password of 12–128 characters.',
  credentials:'The email address or password is incorrect.',
  taken:'That account is unavailable.',
  limited:'Too many attempts. Try again in one minute.',
  offline:'Sign-in is temporarily unavailable.'
};
const escapeAttr=value=>value.replace(/[&"<>]/g,char=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'})[char]);
function loginPage(url){
  const error=url.searchParams.get('error'),register=url.searchParams.get('mode')==='up';
  const next=escapeAttr(safe(url.searchParams.get('next')));
  let note=0;
  const html=page.replaceAll('<p class="note" role="alert"></p>',original=>
    Object.hasOwn(errors,error)&&note++===Number(register)?'<p class="note" role="alert">'+errors[error]+'</p>':original)
    .replaceAll('<p class="note"',`<input type="hidden" name="next" value="${next}"><p class="note"`);
  return register?html.replace('data-mode="in"','data-mode="up"')
    .replace('aria-labelledby="inTitle">','aria-labelledby="inTitle" inert>')
    .replace('aria-labelledby="upTitle" inert>','aria-labelledby="upTitle">')
    .replace('class="hello hello-in"><a class="brand" href="/"','class="hello hello-in" aria-hidden="true"><a class="brand" href="/" tabindex="-1"')
    .replace('class="hello hello-up" aria-hidden="true"><a class="brand" href="/" tabindex="-1"','class="hello hello-up"><a class="brand" href="/"'):html;
}
const attempts=new Map();
let loginWindow=0;
async function signIn(req,res,register,legacy){
  const form=req.headers['content-type']?.split(';')[0]!=='application/json';
  let next=safe(new URL(req.url,'http://here').searchParams.get('next'));
  const reply=(status,error)=>{
    req.resume();
    return form?send(res,303,{location:'/login?'+new URLSearchParams({error,mode:register?'up':'in',next})}):
      json(res,status,{message:errors[error]});
  };
  if(!account)return reply(503,'offline');
  const now=Date.now(),ip=req.socket.remoteAddress;
  if(now-loginWindow>=60_000){loginWindow=now;attempts.clear()}
  const count=attempts.get(ip)||0;
  if(count>=20){res.setHeader('Retry-After','60');return reply(429,'limited')}
  attempts.set(ip,count+1);
  const body=await read(req),password=body?.password;
  next=safe(body?.next??next);
  const username=typeof body?.username==='string'?body.username.trim().toLowerCase():'';
  if(legacy&&!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username))return reply(400,'username');
  const email=legacy?username+usernameDomain:accountEmail(body?.email);
  if(!email)return reply(400,'email');
  if(!validPassword(password))return reply(400,'password');
  if(register&&!legacy&&email.endsWith(usernameDomain))return reply(409,'taken');
  let result;
  try{
    result=await account.auth.api[register?'signUpEmail':'signInEmail']({
      body:{email,password,...(register&&{name:legacy?username:email})},asResponse:true
    });
  }catch{return reply(503,'offline')}
  await result.body?.cancel();
  if(!result.ok){
    if(result.status>=500)return reply(503,'offline');
    return register?reply(409,'taken'):reply(401,'credentials');
  }
  const issued=result.headers.getSetCookie();
  if(!issued.some(cookie=>cookie.startsWith(token+'=')))return reply(503,'offline');
  const headers={'set-cookie':[...issued,...clear(retiredCookies)]};
  return form?send(res,303,{...headers,location:next}):json(res,200,{to:next},headers);
}

function pathname(target){
  const raw=target.split('?')[0];
  try{return posix.normalize(decodeURIComponent(raw).replaceAll('\\','/').replace(/;[^/]*/g,'')).replace(/(.)\/$/,'$1')}
  catch{return raw}
}
const entry=/^\/api\/auth\/(?:enter|(?:email|personal)\/(?:enter|register))$/;
async function route(req,res,path,url){
  if(req.method==='POST'&&(entry.test(path)||path==='/api/auth/exit')&&crossSite(req)){
    req.resume();json(res,403,{message:'Cross-site request blocked.'});return true;
  }
  if(req.method==='POST'&&entry.test(path)){
    await signIn(req,res,path.endsWith('/register'),path.includes('/personal/'));
    return true;
  }
  if(req.method==='POST'&&path==='/api/auth/exit'){
    req.resume();
    if(hasToken(req)){
      const result=await account?.auth.api.signOut({headers:sessionHeaders(req),asResponse:true});
      await result?.body?.cancel();
      if(!result?.ok){json(res,503,{message:errors.offline});return true}
    }
    json(res,200,{},{'set-cookie':clear([...retiredCookies,...cookies])});
    return true;
  }
  // Let the gateway return its normal 403 for foreign writes, even when signed out.
  const privateApi=path.startsWith('/api/')&&!OPEN.test(path)&&!crossSite(req);
  const adminWrite=path.startsWith('/admin/')&&req.method==='POST';
  const formWrite=req.method==='POST'&&FORM_WRITE.test(path)&&!crossSite(req);
  if((privateApi||adminWrite||formWrite)&&!await readSession(req)){
    req.resume();json(res,401,{error:'Sign in to use this API.'});return true;
  }
  if(req.method!=='GET')return false;
  if(path==='/api/auth/status'){
    const user=(await readSession(req))?.user;
    json(res,200,{in:Boolean(user),user:user?{id:user.id,displayName:user.name}:null});return true;
  }
  if(path==='/login'){
    if(await readSession(req))send(res,303,{location:safe(url.searchParams.get('next'))});
    else send(res,200,{'content-type':'text/html; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'same-origin',
      'content-security-policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'"},loginPage(url));
    return true;
  }
  // Workpad opens unsigned for browser-local drawing. Its shared-board APIs verify the session.
  const hostedWorkspace=hostedURL&&/^\/(?:library|agent|comparison\.csv|references\.bib)(?:\/|$)/.test(path);
  if((!APP.test(path)&&!hostedWorkspace)||path==='/app/workpad'||await readSession(req))return false;
  send(res,303,{location:'/login?next='+encodeURIComponent(req.url.length<=4000?req.url:HOME)});
  return true;
}
function wrap(handler){return async (req,res)=>{
  delete req.headers[USER];
  let session;
  rememberSession(req,()=>session??=lookup(req));
  try{
    const path=pathname(req.url),url=new URL(req.url,'http://here');
    if(await route(req,res,path,url))return;
    if(IDENTITY.test(path)){
      const user=(await readSession(req))?.user;
      if(user)req.headers[USER]=encodeURIComponent('personal:'+user.id);
    }
    return handler(req,res);
  }catch(error){
    console.error('Sign-in request failed:',error.code||error.name);
    if(res.headersSent)res.destroy();
    else json(res,503,{error:errors.offline});
  }
}}
configureAuth({read:lookup,findAccount,seed:ensureSeedAccount,wrap});
