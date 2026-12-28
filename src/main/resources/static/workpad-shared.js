/* Shared Workpad objects use server arrival order for writes and stable keys for local history. */
const WorkpadShared=(()=>{
  'use strict';
  const key=({kind,id})=>kind+':'+id;
  const uuid=id=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
  const same=(a,b)=>a===b||!!(a&&b&&typeof a==='object'&&typeof b==='object'&&
    Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k])));
  const apply=(objects,ops)=>{
    for(const op of ops){
      const id=key(op);
      if(op.value===null||op.kind==='link')objects.delete(id);
      if(op.value!==null)objects.set(id,op);
    }
    return objects;
  };
  function records({items,topology}){
    const {nodes,...meta}=topology,array=[];
    for(const {next,anchors,...block} of nodes){
      array.push({kind:'block',id:block.id,value:block});
      if(next)array.push({kind:'link',id:block.id+':next',value:{from:block.id,to:next}});
      if(anchors)array.push({kind:'link',id:block.id+':anchors',value:{from:block.id,anchors}});
    }
    for(const {id,...item} of items)array.push({kind:item.type,id,value:item});
    if(meta.source||meta.claim||meta.target||meta.evidence)array.push({kind:'meta',id:'topology',value:meta});
    return apply(new Map(),array);
  }
  function project(objects,T){
    const graph=T.empty(),blocks=new Map(),items=[],links=[];
    for(const {kind,id,value} of objects.values()){
      if(kind==='block')blocks.set(id,{...value,id});
      if(kind==='meta'){
        const {source,claim,target,evidence}=value;
        Object.assign(graph,{source,claim,target,evidence});
      }
      if(kind==='link')links.push(value);
      if(kind==='stroke'||kind==='label')items.push({...value,id});
    }
    const incoming=new Set();
    // Concurrent links can violate the topology's path rules. Render the newest compatible links.
    for(const {from,to,anchors} of links.reverse()){
      const block=blocks.get(from);
      if(!block)continue;
      if(anchors&&anchors.every(id=>T.pathNode(blocks.get(id))))block.anchors=anchors;
      if(!to||!T.pathNode(block)||!T.pathNode(blocks.get(to))||incoming.has(to))continue;
      let end=blocks.get(to);
      while(end&&end!==block)end=blocks.get(end.next);
      if(end===block)continue;
      block.next=to;incoming.add(to);
    }
    graph.nodes=[...blocks.values()];
    if(!graph.source)for(const block of graph.nodes){delete block.ref;delete block.ends}
    items.sort((a,b)=>(a.order??0)-(b.order??0)||(a.order&&b.order?a.id.localeCompare(b.id):0));
    return {items,topology:graph};
  }
  function diff(before,after){
    const prior=records(before),next=records(after),changes=[];
    for(const id of new Set([...prior.keys(),...next.keys()])){
      const a=prior.get(id),b=next.get(id),object=a||b;
      if(same(a,b))continue;
      const remove={kind:object.kind,id:object.id,value:null};
      changes.push({undo:a||remove,redo:b||remove});
    }
    return changes;
  }
  function matching(changes,direction,objects){
    const opposite=direction==='undo'?'redo':'undo';
    return changes.filter(change=>{
      const old=change[opposite];
      return same(objects.get(key(old))?.value??null,old.value);
    });
  }
  function create({id,topology,wrap,onState,onStatus,onError}){
    const pending=new Map(),undo=[],redo=[];
    let objects=new Map(),socket,waiting,delay=500,seq=0,order=0,ready=false,paused=false,board,selfId,cursorAt=0;
    const effective=()=>{
      const map=new Map(objects);
      for(const {ops} of pending.values())apply(map,ops);
      return map;
    };
    function publish(){
      const state=project(effective(),topology);
      order=state.items.reduce((max,item)=>Math.max(max,item.order??0),order);
      onState(state);
    }
    function presence(peers){
      const list=document.getElementById('sharedOnline'),layer=document.getElementById('sharedCursors');
      list.replaceChildren();layer.replaceChildren();
      for(const peer of peers){
        const mine=peer.id===selfId;
        const member=document.createElement('li');member.style.setProperty('--peer',peer.color);
        member.textContent=peer.name+(mine?' (you)':'');list.append(member);
        if(mine||!peer.cursor)continue;
        const label=document.createElement('span');label.className='wp-share-cursor';
        label.style.color=peer.color;label.style.left=peer.cursor.x+'px';label.style.top=peer.cursor.y+'px';
        label.textContent=peer.name;layer.append(label);
      }
      document.getElementById('sharedPresence').hidden=!peers.length;
    }
    function status(value){onStatus(value,board)}
    function reconnect(){
      if(paused)return;
      waiting=setTimeout(connect,delay);
      delay=Math.min(8000,delay*2);
    }
    function connect(){
      if(!uuid(id)){status('Read-only');onError('This shared board link is invalid.');return}
      status('Reconnecting');
      const protocol=location.protocol==='https:'?'wss:':'ws:';
      const connection=new WebSocket(protocol+'//'+location.host+'/api/shared-boards/'+id+'/socket');
      socket=connection;
      const timeout=setTimeout(()=>{if(!ready)connection.close()},10000);
      connection.onmessage=({data})=>{
        if(socket!==connection)return;
        const message=JSON.parse(data);
        if(message.type==='snapshot'){
          clearTimeout(timeout);
          ({board,selfId}=message);
          objects=apply(new Map(),message.objects);
          ready=true;delay=500;
          status('Connected');presence(message.presence);publish();
        }else if(message.type==='ops'&&ready){
          apply(objects,message.ops);
          if(message.senderId===selfId){
            const action=pending.get(message.clientSeq);
            pending.delete(message.clientSeq);
            action?.confirmed();
          }
          publish();
        }else if(message.type==='presence'&&ready){
          presence(message.presence);
        }else if(message.type==='error'){
          pending.delete(message.clientSeq);
          publish();onError(message.message||'The board rejected an edit.');
        }
      };
      connection.onclose=async({code})=>{
        clearTimeout(timeout);
        if(socket!==connection)return;
        const connected=ready,lost=!!pending.size;
        ready=false;pending.clear();presence([]);
        if(paused)return;
        status('Reconnecting');publish();
        if(lost)onError('Connection interrupted before all edits were confirmed. The board will resync.');
        if(!connected||code===1008){
          try{
            const response=await fetch('/api/shared-boards/'+id,{cache:'no-store',signal:AbortSignal.timeout(5000)});
            if(socket!==connection||paused)return;
            if([401,403,404].includes(response.status)){
              objects.clear();undo.length=redo.length=0;board=undefined;
              status('Read-only');publish();
              onError(response.status===401?'Sign in to open this shared board.':'This shared board is unavailable to your account.');
              document.getElementById('sharedSignIn').hidden=response.status!==401;
              return;
            }
          }catch{}
        }
        if(socket===connection)reconnect();
      };
    }
    function send(ops,confirmed){
      if(!ready||socket.readyState!==WebSocket.OPEN||!ops.length)return false;
      const clientSeq=++seq,message=JSON.stringify({type:'ops',clientSeq,ops});
      if(new TextEncoder().encode(message).length>4_000_000){onError('This edit exceeds the shared board size limit.');return false}
      socket.send(message);pending.set(clientSeq,{ops,confirmed});publish();
      return true;
    }
    function move(direction){
      if(!ready||pending.size)return;
      const from=direction==='undo'?undo:redo,to=direction==='undo'?redo:undo;
      while(from.length){
        const entry=from.at(-1),changes=matching(entry,direction,objects);
        if(!changes.length){from.pop();continue}
        if(changes.length!==entry.length)onError('Objects changed by collaborators were kept.');
        send(changes.map(change=>change[direction]),()=>{from.pop();to.push(changes)});
        return;
      }
      onError('Those objects have changed since your edit.');publish();
    }
    function commit(before,after){
      if(!ready)return false;
      const items=after.items.map(item=>{
        if(item.id)return item;
        order=Math.min(order+1,Number.MAX_SAFE_INTEGER);
        return {...item,id:crypto.randomUUID(),order};
      });
      const changes=diff(before,{...after,items});
      return send(changes.map(c=>c.redo),()=>{
        undo.push(changes);if(undo.length>200)undo.shift();redo.length=0;
      });
    }
    function cursor(value){
      if(ready&&socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'cursor',cursor:value}));
    }
    wrap.addEventListener('pointermove',event=>{
      if(!ready||Date.now()-cursorAt<65)return;
      cursorAt=Date.now();
      const box=wrap.getBoundingClientRect();
      cursor({x:Math.round(event.clientX-box.left),y:Math.round(event.clientY-box.top)});
    });
    wrap.addEventListener('pointerleave',()=>cursor(null));
    window.addEventListener('pagehide',()=>{
      paused=true;ready=false;pending.clear();clearTimeout(waiting);socket?.close();socket=null;
    });
    window.addEventListener('pageshow',event=>{if(event.persisted){paused=false;connect()}});
    return {connect,commit,move,editable:()=>ready,hasHistory:direction=>ready&&!pending.size&&
      (direction==='undo'?undo:redo).length>0};
  }
  function picker(id){
    const $=name=>document.getElementById(name);
    const org=$('sharedOrg'),boards=$('sharedList'),form=$('sharedCreate'),open=$('sharedOpen'),status=$('sharedListStatus');
    const request=async(url,options)=>{
      const response=await fetch(url,{cache:'no-store',...options});
      if(!response.ok)throw Object.assign(Error('Could not load shared boards.'),{status:response.status});
      return response.json();
    };
    const path=()=>'/api/orgs/'+encodeURIComponent(org.value)+'/boards';
    const boardUrl=boardId=>'/app/workpad?shared='+encodeURIComponent(boardId);
    $('sharedSignIn').href='/login?next='+encodeURIComponent(location.pathname+location.search);
    let selectedOrg,loaded=false,token=0;
    async function refresh(){
      const current=++token;
      open.removeAttribute('href');boards.replaceChildren();status.textContent='';
      form.hidden=!org.value;
      if(!org.value)return;
      try{
        const list=await request(path());
        if(current!==token)return;
        for(const board of list)boards.add(new Option(board.title,board.id));
        if(list.some(b=>b.id===id))boards.value=id;
        if(boards.value)open.href=boardUrl(boards.value);
        else status.textContent='No shared boards in this organization yet.';
      }catch(e){if(current===token)status.textContent=e.message}
    }
    org.onchange=refresh;
    boards.onchange=()=>{open.href=boardUrl(boards.value)};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!org.value)return;
      const button=form.querySelector('button'),title=$('sharedTitle').value.trim();
      if(!title)return;
      button.disabled=true;
      try{
        const created=await request(path(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});
        location.assign(boardUrl(created.id));
      }catch{status.textContent='Could not create the shared board.'}
      finally{button.disabled=false}
    };
    request('/api/orgs').then(list=>{
      loaded=true;
      if(!list.length){status.textContent='Create or join an organization in Team & usage.';return}
      for(const entry of list)org.add(new Option(entry.name,entry.id));
      $('sharedPickers').hidden=false;$('sharedSignIn').hidden=true;
      if(selectedOrg&&Array.from(org.options).some(option=>option.value===selectedOrg))org.value=selectedOrg;
      refresh();
    }).catch(e=>{
      if(e.status===401){$('sharedSignIn').hidden=false;status.textContent='Sign in to create or open an organization board.'}
      else status.textContent='Shared boards are available through the Syntheos gateway.';
    });
    return orgId=>{
      if(selectedOrg===orgId)return;
      selectedOrg=orgId;
      if(loaded&&Array.from(org.options).some(option=>option.value===orgId)){org.value=orgId;refresh()}
    };
  }
  return {apply,project,diff,matching,create,picker,same};
})();
if(typeof module!=='undefined')module.exports=WorkpadShared;
