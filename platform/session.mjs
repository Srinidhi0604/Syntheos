// The gateway can run without the auth preload for standalone compatibility checks.
const requests=new WeakMap();
let auth;

export function configureAuth(provider){auth=provider}

export function withAuth(handler){
  return auth?.wrap(handler)??((req,res)=>{
    delete req.headers['x-syntheos-user'];
    return handler(req,res);
  });
}

export function rememberSession(req,read){requests.set(req,read)}

export async function readSession(req,{fresh=false}={}){
  try{
    const read=fresh?null:requests.get(req);
    return (await (read?read():auth?.read(req)))??null;
  }catch{return null}
}

export function findAccount(email){return auth?.findAccount(email)}

export async function ensureSeedAccount(credentials){
  if(!auth)throw new Error('Demo account seeding requires the gateway auth preload.');
  return auth.seed(credentials);
}
