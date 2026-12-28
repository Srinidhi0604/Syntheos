import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {accountEmail,validPassword} from './credentials.mjs';
import {ensureSeedAccount,findAccount,readSession} from './session.mjs';

const derive=promisify(scrypt),keyLength=64;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const defaultDemoId='79a003a5-54d6-4c16-9000-25ddac7a1c8f';
const orgPath=/^\/api\/orgs(?:\/(join|([0-9a-f-]{36})\/members))?$/i;
const unknownSecret=Buffer.alloc(16).toString('hex')+':'+Buffer.alloc(keyLength).toString('hex');
const nameOf=value=>typeof value==='string'&&value.trim().length<=100?value.trim():'';
async function hash(password){
  const salt=randomBytes(16).toString('hex');
  return salt+':'+(await derive(password,salt,keyLength)).toString('hex');
}
async function matches(password,stored){
  const [salt,digest]=(stored||unknownSecret).split(':');
  return timingSafeEqual(await derive(password,salt,keyLength),Buffer.from(digest,'hex'))&&Boolean(stored);
}
async function read(req){
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size<=8192)chunks.push(chunk);
  }
  if(size>8192)return null;
  try{return JSON.parse(Buffer.concat(chunks).toString())}catch{return null}
}

export function orgs(db,env=process.env){
  db.exec(`
    CREATE TABLE IF NOT EXISTS org(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_member(
      org_id TEXT NOT NULL REFERENCES org(id), user_id TEXT NOT NULL, email TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','member')), PRIMARY KEY(org_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS org_member_user ON org_member(user_id);
  `);
  const org=db.prepare('SELECT * FROM org WHERE id=?');
  const member=db.prepare('SELECT role FROM org_member WHERE org_id=? AND user_id=?');
  const myOrgs=db.prepare(`SELECT o.id,o.name,m.role FROM org o
    JOIN org_member m ON o.id=m.org_id WHERE m.user_id=? ORDER BY o.name,o.id`);
  const members=db.prepare('SELECT email,role FROM org_member WHERE org_id=? ORDER BY role DESC,email');
  const createOrg=db.prepare('INSERT INTO org VALUES(?,?,?)');
  const add=db.prepare('INSERT INTO org_member VALUES(?,?,?,?) ON CONFLICT(org_id,user_id) DO NOTHING');
  const membership=(id,user)=>user?.id?member.get(id,user.id)?.role:undefined;
  const attempts=new Map();
  let minute=0;

  async function create(id,name,password,owner){
    const passwordHash=await hash(password);
    db.exec('BEGIN IMMEDIATE');
    try{
      createOrg.run(id,name,passwordHash);
      add.run(id,owner.id,owner.email,'owner');
      db.exec('COMMIT');
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
    return {id,name,role:'owner'};
  }
  async function seed(){
    const ownerPassword=env.SYNTHEOS_DEMO_OWNER_PASSWORD,orgPassword=env.SYNTHEOS_DEMO_ORG_PASSWORD;
    if(!ownerPassword&&!orgPassword)return;
    const id=(env.SYNTHEOS_DEMO_ORG_ID||defaultDemoId).toLowerCase();
    const name=nameOf(env.SYNTHEOS_DEMO_ORG_NAME||'Syntheos Demo Lab');
    const email=accountEmail(env.SYNTHEOS_DEMO_OWNER_EMAIL||'demo-owner@example.com');
    if(!uuid.test(id)||!name||!email||!validPassword(ownerPassword)||!validPassword(orgPassword))
      throw new Error('Set a valid demo owner email, org ID and name, and both demo passwords (12–128 characters).');
    if(org.get(id))return;
    const owner=await ensureSeedAccount({email,password:ownerPassword,name:'Demo owner'});
    await create(id,name,orgPassword,owner);
  }

  function limited(req,user,action){
    const now=Date.now();
    if(now-minute>=60_000){minute=now;attempts.clear()}
    const userKey=action+':user:'+user.id,ipKey=action+':ip:'+req.socket.remoteAddress;
    if((attempts.get(userKey)||0)>=5||(attempts.get(ipKey)||0)>=20)return true;
    attempts.set(userKey,(attempts.get(userKey)||0)+1);
    attempts.set(ipKey,(attempts.get(ipKey)||0)+1);
    return false;
  }
  async function handle(req,res,path,json){
    const match=orgPath.exec(path);
    if(!match)return false;
    const [,route,orgId]=match,action=route?.toLowerCase(),id=orgId?.toLowerCase();
    const finish=(status,value)=>{req.resume();json(res,status,value);return true};
    const error=(status,message)=>finish(status,{error:message});
    const user=(await readSession(req))?.user;
    if(!user)return error(401,'Sign in to manage organizations.');
    const role=id&&membership(id,user);
    if(id&&!role)return error(403,'Only organization members can access this organization.');

    if(req.method==='GET'&&action!=='join')return finish(200,id?members.all(id):myOrgs.all(user.id));
    if(req.method!=='POST'){
      res.setHeader('Allow',action==='join'?'POST':'GET, POST');
      return error(405,'Method not allowed.');
    }
    if(id&&role!=='owner')return error(403,'Only the owner can add members.');
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return error(415,'Send a JSON request.');
    const body=await read(req);

    if(id){
      const email=accountEmail(body?.email);
      if(!email)return error(400,'Enter a valid email address.');
      const invited=findAccount(email);
      if(!invited)return error(404,'Ask this person to create an account with this email first.');
      const result=add.run(id,invited.id,email,'member');
      return finish(result.changes?201:200,{email,role:membership(id,invited)});
    }
    if(limited(req,user,action||'create')){
      res.setHeader('Retry-After','60');
      return error(429,'Too many attempts. Try again in one minute.');
    }
    const password=body?.password;
    if(!validPassword(password))return error(400,'Use an organization password of 12–128 characters.');
    if(action==='join'){
      const requested=typeof body.orgId==='string'?body.orgId.trim().toLowerCase():'';
      if(!uuid.test(requested))return error(400,'Enter a valid organization ID.');
      const record=org.get(requested);
      if(!await matches(password,record?.password_hash))return error(403,'The organization ID or password is incorrect.');
      add.run(requested,user.id,user.email,'member');
      return finish(200,{id:record.id,name:record.name,role:membership(requested,user)});
    }
    const name=nameOf(body?.name);
    if(!name)return error(400,'Enter an organization name of 1–100 characters.');
    return finish(201,await create(randomUUID(),name,password,user));
  }
  return {handle,membership,seed};
}
