// Which writes are cross-site, shared by the gateway and the sign-in layer so the sign-in layer cannot answer 401 where the gateway answers 403.
/** Names this server answers to. The Origin check compares two things the requesting page controls, so on its own it passes a
 *  page whose DNS name was re-pointed at this machine. localhost and the loopback addresses are always ours, core is the Compose
 *  service name, and a deployment under another name lists it in SYNTHEOS_ALLOWED_HOSTS. A port is not part of the name. */
const core=new URL(process.env.CORE_URL||'http://127.0.0.1:8081');
export const hostName=h=>String(h??'').trim().toLowerCase().replace(/:\d+$/,'');
export const allowedHosts=new Set(['localhost','127.0.0.1','[::1]','core',core.hostname,...(process.env.SYNTHEOS_ALLOWED_HOSTS||'').split(',')].map(hostName).filter(Boolean));
/** '' for a request to answer normally, else why a write is refused: 'origin' (another site) or 'host' (a name this server does not answer to).
 *  A request with no Origin (curl, a tool) is left alone. */
export function crossSite(req){
  if(['GET','HEAD','OPTIONS'].includes(req.method)||!req.headers.origin)return '';
  let sameSite=false;
  try{sameSite=new URL(req.headers.origin).host===req.headers.host}catch{}
  if(!sameSite)return 'origin';
  return allowedHosts.has(hostName(req.headers.host))?'':'host';
}
