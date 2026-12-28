import {createHash,timingSafeEqual} from 'node:crypto';
import {projectExists} from './projects.mjs';

// The auth layer registers a server-side session reader. Browser headers never supply this context.
export const sessionReaders=new WeakMap();
const verifiedSession=async req=>sessionReaders.get(req)?.().catch(()=>null);
const digest=value=>createHash('sha256').update(value).digest();
const minute=60_000;

export function projectAccess(db,env=process.env){
  const projectId=(env.SYNTHEOS_PROJECT_ID||'').trim().toLowerCase();
  const code=(env.SYNTHEOS_PROJECT_CODE||'').trim();
  const password=env.SYNTHEOS_PROJECT_PASSWORD||'';
  const projectName=env.SYNTHEOS_PROJECT_NAME?.trim()||'Syntheos Research Lab';
  if((projectId||code||password)&&(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(projectId)||
      !code||code.length>128||!password||password.length>1024))
    throw new Error('Set a valid SYNTHEOS_PROJECT_ID, SYNTHEOS_PROJECT_CODE and SYNTHEOS_PROJECT_PASSWORD together.');
  const codeHash=digest(code),passwordHash=digest(password);
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_membership(
      user_id TEXT NOT NULL, project_id TEXT NOT NULL, authenticated_at TEXT NOT NULL,
      PRIMARY KEY(user_id,project_id)
    );
    CREATE TABLE IF NOT EXISTS project_session_grant(
      session_id TEXT NOT NULL, user_id TEXT NOT NULL, project_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
      PRIMARY KEY(session_id,user_id,project_id)
    );
  `);
  const membership=db.prepare(`INSERT INTO project_membership VALUES(?,?,?)
    ON CONFLICT(user_id,project_id) DO UPDATE SET authenticated_at=excluded.authenticated_at`);
  const grant=db.prepare('INSERT OR REPLACE INTO project_session_grant VALUES(?,?,?,?)');
  const prune=db.prepare('DELETE FROM project_session_grant WHERE expires_at<=?');
  const find=db.prepare('SELECT 1 FROM project_session_grant WHERE session_id=? AND user_id=? AND project_id=? AND expires_at>?');
  let windowStart=0;
  const attempts=new Map();

  const protects=id=>Boolean(projectId)&&id?.toLowerCase()===projectId;
  function rateLimited(req,userId){
    const now=Date.now();
    if(now-windowStart>=minute){windowStart=now;attempts.clear()}
    const keys=['user:'+userId,'ip:'+req.socket.remoteAddress];
    if(keys.some((key,i)=>(attempts.get(key)||0)>=[5,30][i]))return true;
    for(const key of keys)attempts.set(key,(attempts.get(key)||0)+1);
    return false;
  }

  // A durable membership is an audit record. Access always requires a grant for the current session.
  async function context(req,id){
    const identity=await verifiedSession(req);
    if(!identity?.user?.id||!identity.session?.id)return null;
    const {user,session}=identity;
    const normalized=id.toLowerCase();
    return {
      userId:user.id, displayName:user.name, projectId:normalized,
      hasAccess:!protects(normalized)||Boolean(find.get(session.id,user.id,normalized,Date.now()))
    };
  }

  async function join(req,res,json){
    const refuse=(status,error)=>{req.resume();return json(res,status,{error})};
    if(req.method!=='POST'){res.setHeader('Allow','POST');return refuse(405,'Use POST to join a project.')}
    const identity=await verifiedSession(req);
    const expires=Date.parse(identity?.session?.expiresAt);
    if(!identity?.user?.id||!identity.session?.id||!Number.isFinite(expires)||expires<=Date.now())
      return refuse(401,'Sign out and sign in to a personal account before joining.');
    if(!projectId)return refuse(503,'Project joining is unavailable.');
    if(rateLimited(req,identity.user.id)){
      res.setHeader('Retry-After','60');
      return refuse(429,'Too many attempts. Try again in one minute.');
    }
    if(req.headers['content-type']?.split(';')[0]!=='application/json')
      return refuse(415,'Send project credentials as JSON.');
    const chunks=[];
    let size=0;
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      size+=chunk.length;
      if(size>8192)return refuse(413,'Project credentials are too large.');
      chunks.push(chunk);
    }
    let input;
    try{input=JSON.parse(Buffer.concat(chunks).toString())}catch{return refuse(400,'Enter a project code and password.')}
    if(typeof input?.projectCode!=='string'||typeof input.password!=='string'||
       !input.projectCode.trim()||input.projectCode.length>128||!input.password||input.password.length>1024)
      return refuse(400,'Enter a project code and password.');
    const validCode=timingSafeEqual(codeHash,digest(input.projectCode.trim()));
    const validPassword=timingSafeEqual(passwordHash,digest(input.password));
    if(!validCode||!validPassword)return refuse(403,'The project code or password is incorrect.');
    if(!projectExists(projectId))return refuse(503,'The configured project is unavailable.');

    const {user,session}=identity,now=Date.now();
    if(expires<=now)return refuse(401,'Sign in again before joining.');
    db.exec('BEGIN IMMEDIATE');
    try{
      prune.run(now);
      membership.run(user.id,projectId,new Date(now).toISOString());
      grant.run(session.id,user.id,projectId,expires);
      db.exec('COMMIT');
    }catch(e){
      db.exec('ROLLBACK');
      throw e;
    }
    return json(res,200,{success:true,projectId,projectName});
  }

  return {projectId,protects,context,join};
}
