import {randomUUID} from 'node:crypto';
import {WebSocket,WebSocketServer} from 'ws';
import topology from '../src/main/resources/static/workpad-topology.js';
import {readSession} from './session.mjs';
import {allowedHosts,hostName} from './same-site.mjs';

const uuid='[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const listing=new RegExp('^/api/orgs/('+uuid+')/boards$','i');
const opening=new RegExp('^/api/shared-boards/('+uuid+')$','i');
const socketPath=new RegExp('^/api/shared-boards/('+uuid+')/socket$','i');
const maxBytes=4_000_000;
const palette=['#14795f','#205db3','#9a44a1','#9a441c','#87700b','#b53865'];
const key=id=>'shared:'+id; // Project board routes accept UUIDs only.
const str=(v,max)=>typeof v==='string'&&v.length<=max;
const id=v=>str(v,60)&&/^[\w.-]+$/.test(v);
const num=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const xy=v=>num(v,-100000,100000);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const color=v=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v);
const order=v=>v==null||Number.isSafeInteger(v)&&v>0;
const fields=(v,names)=>Object.fromEntries(names.filter(k=>Object.hasOwn(v,k)).map(k=>[k,v[k]]));

function block(v,objectId){
  if(v.id!==objectId||typeof v.kind!=='string'||!Object.hasOwn(topology.kinds,v.kind)||!str(v.label,80)||
     !num(v.x,0,100000)||!num(v.y,0,100000)||v.down!=null&&typeof v.down!=='boolean'||
     v.angle!=null&&!num(v.angle,-360,360))return;
  const out=fields(v,['id','kind','label','x','y','down','angle']);
  if(v.ref!=null){
    if(!object(v.ref)||!str(v.ref.start,6)||!str(v.ref.end,6)||!str(v.ref.kind,12))return;
    out.ref=fields(v.ref,['start','end','kind']);
  }
  if(v.ends!=null){
    if(!Array.isArray(v.ends)||v.ends.length!==2||!v.ends.every(x=>str(x,10)))return;
    out.ends=v.ends;
  }
  return out;
}
function link(v,objectId){
  if(!id(v.from))return;
  if(objectId===v.from+':next'&&id(v.to)&&v.to!==v.from)return {from:v.from,to:v.to};
  if(objectId===v.from+':anchors'&&Array.isArray(v.anchors)&&v.anchors.length===2&&
     v.anchors.every(x=>id(x)&&x!==v.from))return {from:v.from,anchors:v.anchors};
}
function label(v){
  if(v.type!=='label'||!str(v.text,2000)||!xy(v.x)||!xy(v.y)||!color(v.color)||
     !num(v.size,1,200)||!order(v.order))return;
  if(v.href!=null&&(!str(v.href,2048)||!v.href.startsWith('/app/proteins?')&&!v.href.startsWith('https://doi.org/10.')))return;
  return fields(v,['type','text','x','y','color','size','href','order']);
}
function stroke(v){
  if(v.type!=='stroke'||!['pen','eraser'].includes(v.tool)||!color(v.color)||!num(v.width,1,200)||!order(v.order)||
     !Array.isArray(v.points)||!v.points.length||v.points.length>20000||
     !v.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(xy)))return;
  return fields(v,['type','tool','color','width','points','order']);
}
function meta(v){
  if(!topology.valid({...v,nodes:[]}))return;
  return {...fields(v,['claim','target','evidence']),source:v.source&&fields(v.source,['pdb','acc','chain'])};
}
const kinds={block,link,label,stroke,meta};
function operation(op){
  if(!object(op)||typeof op.kind!=='string'||!Object.hasOwn(kinds,op.kind))return;
  if(op.kind==='meta'?op.id!=='topology':op.kind==='link'?
    !str(op.id,68)||!/^[\w.-]{1,60}:(next|anchors)$/.test(op.id):!id(op.id))return;
  const value=op.value===null?null:object(op.value)&&kinds[op.kind](op.value,op.id);
  if(value===null||value)return {kind:op.kind,id:op.id,value};
}
const objectKey=op=>op.kind+':'+op.id;
function apply(objects,ops){
  const next=new Map(objects.map(op=>[objectKey(op),op]));
  for(const op of ops){
    const k=objectKey(op);
    if(op.value===null||op.kind==='link')next.delete(k);
    if(op.value!==null)next.set(k,op);
  }
  return [...next.values()];
}
function validSize(objects){
  let blocks=0,ink=0;
  for(const {kind} of objects){
    if(kind==='block')blocks++;
    if(kind==='stroke'||kind==='label')ink++;
  }
  return blocks<=2000&&ink<=10000&&objects.length<=16001;
}
function validOrigin(req){
  if(!allowedHosts.has(hostName(req.headers.host)))return false;
  if(!req.headers.origin)return true; // WebSocket tools can omit Origin. Browsers send it.
  try{
    const origin=new URL(req.headers.origin);
    return ['http:','https:'].includes(origin.protocol)&&origin.host===req.headers.host;
  }catch{return false}
}
const responses={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',503:'Service Unavailable'};
function reject(socket,status){
  if(socket.writable)socket.end('HTTP/1.1 '+status+' '+responses[status]+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}
function send(ws,body){
  if(ws.readyState!==WebSocket.OPEN)return;
  if(ws.bufferedAmount>2*maxBytes){ws.terminate();return}
  ws.send(body);
}

export function sharedBoards(db,{latest,insert,membership}){
  db.exec(`CREATE TABLE IF NOT EXISTS shared_board(id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES org(id),title TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS shared_board_org ON shared_board(org_id,title,id)`);
  const find=db.prepare('SELECT id,org_id AS orgId,title FROM shared_board WHERE id=?');
  const list=db.prepare('SELECT id,org_id AS orgId,title FROM shared_board WHERE org_id=? ORDER BY title,id');
  const add=db.prepare('INSERT INTO shared_board VALUES(?,?,?)');
  const current=board=>{
    const row=latest.get(key(board.id));
    return {board,revision:row?.revision||0,objects:row?JSON.parse(row.content):[]};
  };
  function persist(board,ops){
    db.exec('BEGIN IMMEDIATE');
    try{
      const old=current(board),objects=apply(old.objects,ops),content=JSON.stringify(objects);
      if(!validSize(objects)||Buffer.byteLength(content)>maxBytes){db.exec('ROLLBACK');return null}
      const revision=old.revision+1;
      insert.run(key(board.id),revision,new Date().toISOString(),content);
      db.exec('COMMIT');
      return revision;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const canOpen=(identity,orgId)=>identity?.user?.id&&Date.parse(identity?.session?.expiresAt)>Date.now()&&membership(orgId,identity.user);

  async function handle(req,res,path,json){
    const orgId=listing.exec(path)?.[1].toLowerCase(),boardId=opening.exec(path)?.[1].toLowerCase();
    const refuse=(status,error)=>{req.resume();return json(res,status,{error})};
    if(!orgId&&!boardId)return refuse(404,'Board route unavailable.');
    const identity=await readSession(req);
    if(!identity?.user)return refuse(401,'Sign in to use shared boards.');
    const board=boardId&&find.get(boardId);
    if(boardId&&!board)return refuse(404,'Board unavailable.');
    if(!canOpen(identity,orgId||board.orgId))return refuse(403,'Join this organization to access its boards.');
    if(req.method==='GET')return json(res,200,orgId?list.all(orgId):current(board));
    if(!orgId||req.method!=='POST'){
      res.setHeader('Allow',orgId?'GET, POST':'GET');
      return refuse(405,'Unsupported board request.');
    }
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return refuse(415,'Send the board title as JSON.');
    const chunks=[];
    let size=0;
    for await(const chunk of req){
      size+=chunk.length;
      if(size<=8192)chunks.push(chunk);
    }
    if(size>8192)return refuse(413,'Board title is too large.');
    let input;
    try{input=JSON.parse(Buffer.concat(chunks).toString())}catch{return refuse(400,'Enter a board title.')}
    const title=typeof input?.title==='string'&&input.title.trim();
    if(!title||title.length>160)return refuse(400,'Enter a board title of 1 to 160 characters.');
    const fresh=await readSession(req,{fresh:true});
    if(!fresh?.user)return refuse(401,'Sign in to create a board.');
    if(!canOpen(fresh,orgId))return refuse(403,'Join this organization to create a board.');
    const newBoard={id:randomUUID(),orgId,title};
    add.run(newBoard.id,orgId,title);
    return json(res,201,newBoard);
  }

  const wss=new WebSocketServer({noServer:true,maxPayload:maxBytes});
  const rooms=new Map();
  const online=room=>[...room.peers].filter(p=>p.ready&&p.ws.readyState===WebSocket.OPEN);
  const presence=peers=>peers.map(p=>({id:p.id,name:p.name,color:p.color,cursor:p.cursor}));
  async function authorized(peer){
    if(peer.ws.readyState!==WebSocket.OPEN)return false;
    const identity=await readSession(peer.req,{fresh:true});
    if(identity?.session?.id===peer.sessionId&&canOpen(identity,peer.board.orgId))return true;
    peer.ws.close(1008,'Board access ended');
    return false;
  }
  async function authorizedPeers(room){
    const peers=online(room);
    const allowed=await Promise.all(peers.map(authorized));
    return peers.filter((p,i)=>allowed[i]&&p.ws.readyState===WebSocket.OPEN);
  }
  async function broadcast(room,message){
    const peers=await authorizedPeers(room);
    const body=JSON.stringify(message??{type:'presence',presence:presence(peers)});
    peers.forEach(p=>send(p.ws,body));
  }
  // A board's snapshots, writes, and acknowledgments are ordered even while checking sessions.
  function enqueue(room,peer,action){
    room.queue=room.queue.then(action).catch(e=>{
      console.error('Shared board operation failed',e.code||e.name);
      peer.ws.close(1011,'Board unavailable');
    });
  }
  function connect(ws,req,board,identity){
    let room=rooms.get(board.id);
    if(!room){room={queue:Promise.resolve(),peers:new Set()};rooms.set(board.id,room)}
    const used=new Set([...room.peers].map(p=>p.color));
    const peer={ws,req,board,sessionId:identity.session.id,id:randomUUID(),name:identity.user.name||identity.user.email,
      color:palette.find(c=>!used.has(c))||palette[room.peers.size%palette.length],cursor:null,alive:true,ready:false};
    room.peers.add(peer);
    ws.on('error',()=>ws.terminate());
    ws.on('pong',()=>{peer.alive=true});
    ws.on('close',()=>{
      room.peers.delete(peer);
      if(room.peers.size)enqueue(room,peer,()=>broadcast(room));
      else rooms.delete(board.id);
    });
    enqueue(room,peer,async()=>{
      peer.ready=true;
      const peers=await authorizedPeers(room);
      if(!peers.includes(peer))return;
      const members=presence(peers);
      send(ws,JSON.stringify({type:'snapshot',...current(board),selfId:peer.id,presence:members}));
      const arrived=JSON.stringify({type:'presence',presence:members});
      for(const other of peers)if(other!==peer)send(other.ws,arrived);
    });
    let lastCursor=0,pending=0,pendingBytes=0;
    ws.on('message',(raw,binary)=>{
      if(binary){ws.close(1003,'Use JSON');return}
      if(pending>=128||pendingBytes+raw.length>2*maxBytes){ws.close(1008,'Too many messages');return}
      let input;
      try{input=JSON.parse(raw.toString())}catch{ws.close(1007,'Invalid JSON');return}
      if(input?.type==='cursor'){
        const now=Date.now();
        if(input.cursor!==null&&now-lastCursor<30)return;
        lastCursor=now;
      }
      const bytes=raw.length;
      pending++;
      pendingBytes+=bytes;
      enqueue(room,peer,async()=>{
        try{
          if(!peer.ready||!await authorized(peer))return;
          if(input?.type==='cursor'){
            const c=input.cursor;
            if(c===null||xy(c?.x)&&xy(c?.y)){peer.cursor=c&&{x:c.x,y:c.y};await broadcast(room)}
            return;
          }
          if(input?.type!=='ops'||!Number.isSafeInteger(input.clientSeq)||input.clientSeq<0){
            ws.close(1008,'Invalid message');return;
          }
          const error=message=>send(ws,JSON.stringify({type:'error',clientSeq:input.clientSeq,message}));
          const ops=Array.isArray(input.ops)&&input.ops.length>0&&input.ops.length<=20000&&input.ops.map(operation);
          if(!ops||ops.some(op=>!op))return error('Invalid board edit.');
          const revision=persist(board,ops);
          if(revision===null)return error('This board exceeds its size limit.');
          await broadcast(room,{type:'ops',ops,revision,clientSeq:input.clientSeq,senderId:peer.id});
        }finally{pending--;pendingBytes-=bytes}
      });
    });
  }
  const heartbeats=setInterval(()=>{
    for(const room of rooms.values())for(const peer of room.peers){
      if(!peer.alive){peer.ws.terminate();continue}
      peer.alive=false;
      authorized(peer).then(ok=>{if(ok&&peer.ws.readyState===WebSocket.OPEN)peer.ws.ping()},()=>peer.ws.close(1011,'Board unavailable'));
    }
  },20000);
  heartbeats.unref();
  async function upgrade(req,socket,head){
    const onError=()=>socket.destroy();
    socket.on('error',onError);
    const boardId=socketPath.exec(req.url)?.[1].toLowerCase();
    if(!boardId)return reject(socket,404);
    if(!validOrigin(req))return reject(socket,403);
    socket.pause();
    try{
      const identity=await readSession(req,{fresh:true});
      if(!socket.writable)return;
      if(!identity?.user)return reject(socket,401);
      const board=find.get(boardId);
      if(!board)return reject(socket,404);
      if(!canOpen(identity,board.orgId))return reject(socket,403);
      wss.handleUpgrade(req,socket,head,ws=>{
        socket.removeListener('error',onError);
        connect(ws,req,board,identity);
        socket.resume();
      });
    }catch(e){console.error('Shared board connection failed',e.code||e.name);reject(socket,503)}
  }
  return {handle,upgrade};
}
