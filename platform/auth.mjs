// Demo sign-in in front of the gateway. Loaded with `node --import ./platform/auth.mjs platform/server.mjs`, so server.mjs stays untouched.
// Better Auth keeps the users and sessions. Every failure here lets people in: a demo must never lock its owner out.
// shortcut: any email and password is accepted, so the session is real but the password is not. Replace enter() with real credential checks before hosting this.
import http from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {crossSite} from './same-site.mjs';
import {sessionReaders} from './project-access.mjs';

const HOME='/workspace',YEAR=60*60*24*365,MARKER='syntheos.demo';
const APP=/^\/(?:workspace|app|search|routines|imports|ingest|admin)(?:\/|$)/;
// The only API a signed-out caller may reach: signing in itself, and the share links a collaborator opens without an account.
const OPEN=/^\/api\/(?:auth|shared)(?:\/|$)/;
const page=readFileSync(new URL('../src/main/resources/templates/login.html',import.meta.url),'utf8');
// The typed password is only checked for being there. Better Auth is given this constant instead, so nobody's real password is ever stored.
const PASSWORD='syntheos-demo-sign-in';

async function setup(demo){
  const {betterAuth}=await import('better-auth');
  const {getMigrations}=await import('better-auth/db/migration');
  const {DatabaseSync}=await import('node:sqlite');
  const dir=resolve(process.env.PLATFORM_DATA||'data/platform');mkdirSync(dir,{recursive:true});
  const file=resolve(dir,demo?'auth-secret':'personal-auth-secret');
  let secret=existsSync(file)?readFileSync(file,'utf8').trim():'';
  if(secret.length<32)writeFileSync(file,secret=randomBytes(32).toString('hex'),{mode:0o600});
  const database=new DatabaseSync(resolve(dir,demo?'auth.sqlite':'personal-auth.sqlite'));
  database.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=2000');
  const auth=betterAuth({
    database,secret,baseURL:'http://localhost:8080',
    emailAndPassword:demo?{enabled:true,password:{hash:async()=>'demo',verify:async()=>true}}:
      {enabled:true,minPasswordLength:12,maxPasswordLength:128},
    session:{expiresIn:demo?YEAR:60*60*24*7},
    rateLimit:{enabled:false},telemetry:{enabled:false},
    advanced:{cookiePrefix:demo?'syntheos':'syntheos.personal',useSecureCookies:false},
  });
  await (await getMigrations(auth.options)).runMigrations();
  return auth;
}
const [auth,personal]=await Promise.all([
  setup(true).catch(e=>{console.error('Better Auth is off, using the plain demo cookie:',e.message);return null}),
  setup(false).catch(e=>{console.error('Personal sign-in is unavailable:',e.code||e.name);return null})
]);

const has=(req,name)=>(req.headers.cookie||'').split(/;\s*/).some(c=>c.startsWith(name+'=')&&c.length>name.length+1);
const PERSONAL='syntheos.personal.session_token';
const demoCookies=[MARKER,'syntheos.session_token','syntheos.session_data'];
const personalCookies=[PERSONAL,'syntheos.personal.session_data','syntheos.personal.dont_remember'];
const clear=names=>names.map(n=>n+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
async function signedIn(req){
  if(has(req,PERSONAL))return Boolean(await sessionReaders.get(req)().catch(()=>null));
  if(has(req,MARKER))return true;
  if(!has(req,'syntheos.session_token'))return false;
  try{return !!await sessionReaders.get(req)()}catch{return true}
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
const attempts=new Map();
let loginWindow=0;
const personalErrors={
  invalid:'Use a 3–32 character username starting with a letter or number and a password of 12–128 characters.',
  email:'Enter a valid email address and a password.',
  credentials:'The username or password is incorrect.',
  taken:'That username is unavailable.',
  limited:'Too many attempts. Try again in one minute.',
  offline:'Personal sign-in is temporarily unavailable.'
};
function loginPage(url){
  const error=url.searchParams.get('error');
  if(!Object.hasOwn(personalErrors,error))return page;
  const register=url.searchParams.get('mode')==='up';
  let note=0;
  const html=page.replaceAll('<p class="note" role="alert"></p>',original=>
    note++===Number(register)?'<p class="note" role="alert">'+personalErrors[error]+'</p>':original);
  return register?html.replace('data-mode="in"','data-mode="up"')
    .replace('aria-labelledby="inTitle">','aria-labelledby="inTitle" inert>')
    .replace('aria-labelledby="upTitle" inert>','aria-labelledby="upTitle">')
    .replace('class="hello hello-in"><a class="brand" href="/"','class="hello hello-in" aria-hidden="true"><a class="brand" href="/" tabindex="-1"')
    .replace('class="hello hello-up" aria-hidden="true"><a class="brand" href="/" tabindex="-1"','class="hello hello-up"><a class="brand" href="/"'):html;
}
function validEmail(value){
  const [local,domain,extra]=value.split('@');
  return value.length<=254&&extra===undefined&&local.length<=64&&
    /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)&&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(domain??'');
}
async function personalSignIn(req,res,register){
  const form=!req.headers['content-type']?.startsWith('application/json');
  const reply=(status,error)=>{
    req.resume();
    if(!form)return json(res,status,{message:personalErrors[error]});
    const next=new URL(req.url,'http://here').searchParams.get('next');
    return send(res,303,{location:'/login?'+new URLSearchParams({error,mode:register?'up':'in',next:safe(next)})});
  };
  if(!personal)return reply(503,'offline');
  const now=Date.now(),ip=req.socket.remoteAddress;
  if(now-loginWindow>=60_000){loginWindow=now;attempts.clear()}
  const count=attempts.get(ip)||0;
  if(count>=20){res.setHeader('Retry-After','60');return reply(429,'limited')}
  attempts.set(ip,count+1);
  const body=await read(req);
  const username=typeof body?.username==='string'?body.username.trim().toLowerCase():'';
  const password=body?.password;
  if(!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username)||typeof password!=='string'||password.length<12||password.length>128)
    return reply(400,'invalid');
  const email=username+'@accounts.syntheos.local';
  let result;
  try{
    result=await personal.api[register?'signUpEmail':'signInEmail']({
      body:{email,password,...(register&&{name:username})},asResponse:true
    });
  }catch{return reply(503,'offline')}
  if(!result.ok){
    if(result.status>=500)return reply(503,'offline');
    return register?reply(409,'taken'):reply(401,'credentials');
  }
  const cookies=result.headers.getSetCookie();
  if(!cookies.some(cookie=>cookie.startsWith(PERSONAL+'=')))return reply(503,'offline');
  const to=safe(body.next),headers={'set-cookie':[...cookies,...clear(demoCookies)]};
  return form?send(res,303,{...headers,location:to}):json(res,200,{to},headers);
}
/** True when the request was answered here. */
async function route(req,res){
  const url=new URL(req.url,'http://here'),path=url.pathname.replace(/(.)\/$/,'$1');
  if(req.method==='POST'&&/^\/api\/auth\/(?:enter|exit|email\/enter|personal\/(?:enter|register))$/.test(path)&&crossSite(req)){
    req.resume();json(res,403,{message:'Cross-site request blocked.'});return true;
  }
  if(req.method==='POST'&&(path==='/api/auth/personal/enter'||path==='/api/auth/personal/register')){
    await personalSignIn(req,res,path.endsWith('/register'));
    return true;
  }
  if(req.method==='POST'&&(path==='/api/auth/enter'||path==='/api/auth/email/enter')){
    const form=!req.headers['content-type']?.startsWith('application/json'),body=await read(req);
    const identifier=body?.email??body?.username;
    const email=typeof identifier==='string'?identifier.trim():'';
    if(path==='/api/auth/email/enter'&&(!validEmail(email)||typeof body?.password!=='string'||!body.password)){
      const params=new URLSearchParams({error:'email',mode:body?.mode==='up'?'up':'in',next:safe(body?.next)});
      return form?send(res,303,{location:'/login?'+params}):json(res,400,{message:personalErrors.email}),true;
    }
    if(!email||typeof body.password!=='string'||!body.password)
      return form?send(res,303,{location:'/login'}):json(res,400,{message:'Enter an email and a password.'}),true;
    const cookie=[...await enter(email),...clear(personalCookies)],to=safe(body.next);
    form?send(res,303,{location:to,'set-cookie':cookie}):json(res,200,{to},{'set-cookie':cookie});
    return true;
  }
  if(path==='/api/auth/exit'&&req.method==='POST'){
    req.resume();
    const headers=new Headers({cookie:req.headers.cookie||''});
    await Promise.all([auth,personal].map(instance=>instance?.api.signOut({headers}).catch(()=>{})));
    json(res,200,{},{'set-cookie':clear([...demoCookies,...personalCookies])});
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
  if(path==='/api/auth/status'){
    const active=await signedIn(req);
    const user=active?(await sessionReaders.get(req)().catch(()=>null))?.user:null;
    return json(res,200,{in:active,user:user?{id:user.id,displayName:user.name}:null}),true;
  }
  if(path==='/login'){
    if(await signedIn(req))send(res,303,{location:safe(url.searchParams.get('next'))});
    else send(res,200,{'content-type':'text/html; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'same-origin',
      'content-security-policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'"},loginPage(url));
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
  if(!/^\/(?:api\/(?:notes|agent)|app|workspace|agent|reports|reviews)(?:[/?]|$)/.test(req.url))return;
  const session=await sessionReaders.get(req)().catch(()=>null);
  if(session?.user)req.headers[USER]=encodeURIComponent(has(req,PERSONAL)?'personal:'+session.user.id:session.user.email);
}
http.createServer=handler=>create((req,res)=>{
  let session;
  sessionReaders.set(req,()=>session??=(async()=>{
    const instance=has(req,PERSONAL)?personal:has(req,'syntheos.session_token')?auth:null;
    if(instance===null&&!has(req,PERSONAL)&&has(req,'syntheos.session_token'))throw Error('Demo authentication is unavailable');
    return instance?instance.api.getSession({headers:new Headers({cookie:req.headers.cookie})}):null;
  })());
  return identify(req).then(()=>route(req,res)).then(done=>done||handler(req,res),e=>{
    console.error('Sign-in layer failed, passing the request on:',e.message);
    res.headersSent?res.destroy():handler(req,res);
  });
});
