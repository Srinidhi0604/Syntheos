// Demo sign-in in front of the gateway. Loaded with `node --import ./platform/auth.mjs platform/server.mjs`, so server.mjs stays untouched.
// Better Auth keeps the users and sessions. Every failure here lets people in: a demo must never lock its owner out.
// shortcut: any email and password is accepted, so the session is real but the password is not. Replace enter() with real credential checks before hosting this.
import http from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {crossSite} from './same-site.mjs';

const HOME='/workspace',YEAR=60*60*24*365,MARKER='syntheos.demo';
const APP=/^\/(?:workspace|app|search|routines|imports|ingest|admin)(?:\/|$)/;
// The only API a signed-out caller may reach: signing in itself, and the share links a collaborator opens without an account.
const OPEN=/^\/api\/(?:auth|shared)(?:\/|$)/;
const page=readFileSync(new URL('../src/main/resources/templates/login.html',import.meta.url));
// The typed password is only checked for being there. Better Auth is given this constant instead, so nobody's real password is ever stored.
const PASSWORD='syntheos-demo-sign-in';

async function setup(){
  const {betterAuth}=await import('better-auth');
  const {getMigrations}=await import('better-auth/db/migration');
  const {DatabaseSync}=await import('node:sqlite');
  const dir=resolve(process.env.PLATFORM_DATA||'data/platform');mkdirSync(dir,{recursive:true});
  const file=resolve(dir,'auth-secret');
  let secret=existsSync(file)?readFileSync(file,'utf8').trim():'';
  if(secret.length<32)writeFileSync(file,secret=randomBytes(32).toString('hex'),{mode:0o600});
  const database=new DatabaseSync(resolve(dir,'auth.sqlite'));
  database.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=2000');
  const auth=betterAuth({
    database,secret,baseURL:'http://localhost:8080',
    emailAndPassword:{enabled:true,password:{hash:async()=>'demo',verify:async()=>true}},
    session:{expiresIn:YEAR},
    rateLimit:{enabled:false},telemetry:{enabled:false},
    advanced:{cookiePrefix:'syntheos',useSecureCookies:false},
  });
  await (await getMigrations(auth.options)).runMigrations();
  return auth;
}
const auth=await setup().catch(e=>{console.error('Better Auth is off, using the plain demo cookie:',e.message);return null});

const has=(req,name)=>(req.headers.cookie||'').split(/;\s*/).some(c=>c.startsWith(name+'=')&&c.length>name.length+1);
async function signedIn(req){
  if(has(req,MARKER))return true;
  if(!has(req,'syntheos.session_token'))return false;
  try{return !!await auth.api.getSession({headers:new Headers({cookie:req.headers.cookie})})}catch{return true}
}
/** Session cookies for this email, creating the account on first use. */
async function enter(name){
  const plain=createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0,32)+'@demo.local';
  // The second address covers names Better Auth does not accept as an email. The second sign-in covers two first visits racing each other.
  for(const email of [name.toLowerCase(),plain])for(const way of ['signInEmail','signUpEmail','signInEmail']){
    const r=await auth?.api[way]({body:{email,password:PASSWORD,...(way==='signUpEmail'&&{name:name.slice(0,80)})},asResponse:true}).catch(()=>null);
    const cookies=r?.ok?r.headers.getSetCookie():[];
    if(cookies.length)return cookies;
  }
  return [`${MARKER}=1; Path=/; Max-Age=${YEAR}; HttpOnly; SameSite=Lax`];
}
/** Only ever a path on this site, and never back to the sign-in page. */
function safe(next){
  if(typeof next!=='string'||!next.startsWith('/'))return HOME;
  try{
    const u=new URL(next,'http://here');
    if(u.origin==='http://here'&&!/^\/(?:\/|login(?:\/|$)|api\/)/.test(u.pathname))return u.pathname+u.search+u.hash;
  }catch{}
  return HOME;
}
function send(res,status,headers,body){res.writeHead(status,{'cache-control':'no-store',...headers});res.end(body)}
const json=(res,status,value,headers)=>send(res,status,{'content-type':'application/json',...headers},JSON.stringify(value));
async function read(req){
  const parts=[];let size=0;
  for await(const part of req)if((size+=part.length)<=65536)parts.push(part); // keep draining, so the browser still gets its answer
  if(size>65536)return null;
  const text=Buffer.concat(parts).toString();
  if(!req.headers['content-type']?.startsWith('application/json'))return Object.fromEntries(new URLSearchParams(text));
  try{return Object(JSON.parse(text))}catch{return null}
}
/** True when the request was answered here. */
async function route(req,res){
  const url=new URL(req.url,'http://here'),path=url.pathname.replace(/(.)\/$/,'$1');
  if(path==='/api/auth/enter'&&req.method==='POST'){
    const form=!req.headers['content-type']?.startsWith('application/json'),body=await read(req);
    const email=typeof body?.email==='string'?body.email.trim():'';
    if(!email||typeof body.password!=='string'||!body.password)
      return form?send(res,303,{location:'/login'}):json(res,400,{message:'Enter an email and a password.'}),true;
    const cookie=await enter(email),to=safe(body.next);
    form?send(res,303,{location:to,'set-cookie':cookie}):json(res,200,{to},{'set-cookie':cookie});
    return true;
  }
  if(path==='/api/auth/exit'&&req.method==='POST'){
    req.resume();
    await auth?.api.signOut({headers:new Headers({cookie:req.headers.cookie||''})}).catch(()=>{});
    json(res,200,{},{'set-cookie':[MARKER,'syntheos.session_token','syntheos.session_data'].map(n=>n+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')});
    return true;
  }
  // The rest of the API needs a session, answered as JSON: an API client must never be handed the sign-in page.
  // Decoded and with repeated slashes collapsed, because that is the form server.mjs and Spring match on.
  let api=path;try{api=decodeURIComponent(path).replace(/\/+/g,'/')}catch{}
  // A foreign write passes through unanswered so the gateway refuses it with its own 403, whatever the session.
  if(api.startsWith('/api/')&&!OPEN.test(api)&&!crossSite(req)&&!await signedIn(req)){
    req.resume();
    return json(res,401,{error:'Sign in to use this API.'}),true;
  }
  if(req.method!=='GET')return false;
  if(path==='/api/auth/status')return json(res,200,{in:await signedIn(req)}),true;
  if(path==='/login'){
    if(await signedIn(req))send(res,303,{location:safe(url.searchParams.get('next'))});
    else send(res,200,{'content-type':'text/html; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'same-origin',
      'content-security-policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'"},page);
    return true;
  }
  // Only page visits are sent to sign in; scripts and health checks pass. A very long address passes too, as it would not fit in ?next=.
  const visit=(req.headers['sec-fetch-dest']??(req.headers.accept?.includes('text/html')?'document':''))==='document';
  if(!visit||!APP.test(path)||req.url.length>4000||await signedIn(req))return false;
  send(res,303,{location:'/login?next='+encodeURIComponent(req.url)});
  return true;
}
const create=http.createServer;
const USER='x-syntheos-user';
/** Tells the app who is signed in, for the pages that keep things private. A copy sent by the browser is always removed. */
async function identify(req){
  delete req.headers[USER];
  if(!/^\/(?:api\/(?:notes|agent)|app|workspace|agent|reports|reviews)(?:[/?]|$)/.test(req.url)||!has(req,'syntheos.session_token'))return;
  const email=(await auth?.api.getSession({headers:new Headers({cookie:req.headers.cookie})}).catch(()=>null))?.user?.email;
  if(email)req.headers[USER]=encodeURIComponent(email);
}
http.createServer=handler=>create((req,res)=>identify(req).then(()=>route(req,res)).then(done=>done||handler(req,res),e=>{
  console.error('Sign-in layer failed, passing the request on:',e.message);
  res.headersSent?res.destroy():handler(req,res);
}));
