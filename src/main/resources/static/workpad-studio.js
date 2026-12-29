// SVG drawing surface. The same renderer produces the editor and portable figures.
const WorkpadStudio=(()=>{
  'use strict';
  const T=WorkpadTopology,$=id=>document.getElementById(id),el=Shell.el;
  const uid=()=>crypto.randomUUID();
  const svg=(tag,attrs={},text)=>{
    const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(text!=null)e.textContent=text;
    return e;
  };
  function shape(parent,n,selected=false,interactive=false){
    const g=svg('g',{transform:'translate('+n.x+' '+n.y+')'});
    if(interactive){
      g.dataset.node=n.id;
      g.setAttribute('role','button');g.setAttribute('tabindex','0');
      g.setAttribute('aria-label',n.label+' '+(n.ref?n.ref.start+' to '+n.ref.end:T.kinds[n.kind]));
    }
    const add=(tag,attrs,text)=>g.append(svg(tag,attrs,text));
    const box=(x,y,width,height,fill,stroke,rx=7)=>add('rect',{x,y,width,height,rx,fill,stroke,'stroke-width':1.6});
    const text=(y,s,size=12,color='#193c40')=>add('text',{y,'font-size':size,'font-weight':600,fill:color,'paint-order':'stroke',stroke:'#fff','stroke-width':3,'stroke-linejoin':'round'},s);
    const path=(d,fill,stroke)=>add('path',{d,fill,stroke,'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round'});
    const flip=n.down?-1:1;
    const h=n.kind==='domain'?74:40;
    if(interactive)box(-47,-h,94,h*2+24,'transparent','none');
    switch(n.kind){
      case 'helix':
        box(-17,-32,34,64,'#6cceaf','#14795f',10);
        for(let y=-25;y<22;y+=13)path('M-16 '+y+' q16 14 32 3','none','#219577');
        add('ellipse',{cy:-28*flip,rx:16,ry:6,fill:'#c6f3e3',stroke:'#14795f','stroke-width':1.5});
        break;
      case 'strand':
        path('M-13 '+32*flip+'h26v'+(-42*flip)+'h10L0 '+(-36*flip)+'l-23 '+26*flip+'h10Z','#85b4f1','#3466ab');break;
      case 'loop':path('M0 32 C-55 6 55 -6 0 -32','none','#758998');break;
      case 'domain':
        add('rect',{x:-98,y:-74,width:196,height:148,rx:24,fill:'#9bb2df','fill-opacity':.09,stroke:'#7083a9','stroke-dasharray':'6 4','stroke-width':2});break;
      case 'pin':
        path('M0 27Q-33 -17 0 -23Q33 -17 0 27Z','#f79080','#ba493f');
        add('circle',{cy:-7,r:6,fill:'white'});break;
      case 'bridge':
        box(-39,-12,78,24,'#fff4bb','#cd9810',12);text(4,'S\u2013S',12,'#926108');break;
      case 'note':
        path('M-55 -39H36L55 -20V39H-55Z','#fff4c9','#d9bb5a');
        path('M36 -39V-20H55','#ffdf76','#d9bb5a');break;
    }
    if(Number.isFinite(n.angle)&&n.angle)for(const child of g.children){
      if(child.getAttribute('fill')!=='transparent')child.setAttribute('transform','rotate('+n.angle+')');
    }
    if(selected)add('rect',{x:-52,y:-45,width:104,height:115,rx:10,stroke:'#047c66','stroke-width':2,fill:'none','stroke-dasharray':'4 3'});
    const label=n.label||T.kinds[n.kind];
    const caption=n.ends?n.ends.join(' \u2013 '):n.ref?n.ref.start+' \u2013 '+n.ref.end:'';
    if(n.kind==='note'){
      const lines=label.match(/.{1,16}/gu)||[];
      lines.forEach((s,i)=>text(1-(lines.length-1)*6+i*12,s,10));
    }else{
      const y=n.kind==='bridge'?26:n.kind==='domain'?-55:50;
      if(n.kind!=='bridge'||label!==T.kinds.bridge)text(y,label.length>17?label.slice(0,16)+'\u2026':label);
      if(caption)text(y+(n.kind==='bridge'&&label===T.kinds.bridge?0:14),caption,11,'#46626b');
    }
    add('title',{},label+' '+caption);
    parent.append(g);
  }
  function paint(root,nodes,selected,interactive){
    root.replaceChildren();
    root.setAttribute('font-family','Arial, sans-serif');root.setAttribute('text-anchor','middle');
    const defs=svg('defs'),arrow=svg('marker',{id:'direction',markerWidth:7,markerHeight:7,refX:6,refY:3,orient:'auto'});
    arrow.append(svg('path',{d:'M0 0L6 3L0 6Z',fill:'#527670'}));defs.append(arrow);root.append(defs);
    const byId=new Map(nodes.map(n=>[n.id,n])),incoming=new Set(nodes.map(n=>n.next));
    for(const n of nodes)if(n.kind==='domain')shape(root,n,n.id===selected,interactive);
    for(const n of nodes){
      const b=byId.get(n.next);
      if(b){
        const f=n.down?1:-1,t=b.down?-1:1;
        const start=n.y+32*f,end=b.y+32*t;
        const dir=Math.sign(b.x-n.x)||1;
        const x1=n.x+dir*(n.kind==='loop'?0:10),x2=b.x+(n.y===b.y?-dir:dir)*(b.kind==='loop'?0:10);
        const route=n.y===b.y&&f===t?
          'C'+[n.x+52*dir,start+52*f,b.x-52*dir,end+52*t,x2,end].join(' '):
          'C'+[n.x+75*dir,start+55*f,b.x+75*dir,end+55*t,x2,end].join(' ');
        const endpoint=(p,sign,r)=>{
          const a=(Number(p.angle)||0)*Math.PI/180;
          return [p.x-sign*r*Math.sin(a),p.y+sign*r*Math.cos(a)].join(' ');
        };
        const d=n.angle||b.angle?'M'+endpoint(n,f,34)+' C'+endpoint(n,f,70)+' '+endpoint(b,t,70)+' '+endpoint(b,t,34):'M'+x1+' '+start+route;
        root.append(svg('path',{d,stroke:'#527670','stroke-width':2.2,fill:'none','marker-end':'url(#direction)'}));
      }
      if(T.pathNode(n))for(const first of [true,false])if(first?!incoming.has(n.id):!b){
        root.append(svg('text',{x:n.x-31,y:n.y+(first!==!!n.down?32:-24),fill:'#30504d','font-weight':700,'font-size':11},first?'N':'C'));
      }
      if(n.kind==='bridge'&&n.anchors){
        n.anchors.forEach((id,j)=>{
          const a=byId.get(id),x=n.x+(j?38:-38);
          root.append(svg('path',{d:'M'+x+' '+n.y+' Q'+(a.x+(j?30:-30))+' '+(n.y+35)+' '+a.x+' '+a.y,
            fill:'none',stroke:'#dfa909','stroke-width':3,'stroke-dasharray':'6 3'}));
        });
      }
    }
    for(const n of nodes)if(n.kind!=='domain')shape(root,n,n.id===selected,interactive);
  }
  function ink(root,items){
    for(const it of items){
      const color=/^#[0-9a-f]{3,8}$/i.test(it.color)?it.color:'#111827';
      if(it.type==='label')root.append(svg('text',{x:it.x,y:it.y,'font-size':+it.size||18,'text-anchor':'start','dominant-baseline':'text-before-edge',fill:color},it.text));
      else if(it.type==='stroke'&&it.points.length){
        const p=it.points;
        let d='M'+p[0].join(' ');
        for(let i=1;i<p.length-1;i++)d+='Q'+p[i].join(' ')+' '+p[i].map((v,k)=>(v+p[i+1][k])/2).join(' ');
        d+=p.length>1?'L'+p.at(-1).join(' '):'l0.01 0';
        root.append(svg('path',{d,fill:'none',stroke:it.tool==='eraser'?'white':color,'stroke-width':it.width,'stroke-linecap':'round','stroke-linejoin':'round'}));
      }
    }
  }
  function create({st,commit,setTool,save,bbox,editable,isShared}){
    const root=$('topology'),wrap=$('canvasWrap'),scroller=$('diagramScroll'),status=$('importStatus');
    const graph=()=>st.topology,nodes=()=>graph().nodes;
    let active='',linking='',drag=null,previous,previousItems,model=null,cached='',ticket=0,meta=null,ready=false;
    const current=()=>nodes().find(n=>n.id===active);
    const say=msg=>$('padNote').textContent=msg;
    const button=(txt,fn)=>{const b=el('button','wp-tool',txt);b.type='button';b.onclick=fn;return b};
    const update=(list,items=st.items)=>commit(items,{...graph(),nodes:list});
    const layout=$('projectionMode');
    let projecting=false;
    layout.onchange=()=>{
      if(!model||!graph().source)return;
      projecting=true;
      try{update(T.layout(nodes(),model,graph().source.chain,layout.value==='spatial'))}
      finally{projecting=false}
    };
    const change=patch=>update(nodes().map(n=>n.id===active?{...n,...patch}:n));
    const viewer=StructureViewer.create($('modelPreview'),{rotate:false,browserOnly:true,onResidue(atom){
      if(!ready)return;
      const chain=graph().source?.chain;
      const hit=nodes().find(n=>n.ref&&T.members(n,model,chain).some(r=>r.chain===(atom.chain||'')&&r.resi===String(atom.resi)));
      if(hit)select(hit.id,true);
      else say('No mapped block for '+atom.chain+' '+atom.resi+'. Check the selected chain.');
    }});
    new ResizeObserver(()=>{if(ready)viewer.resize()}).observe($('modelPreview'));
    function mark(){
      if(!ready)return;
      const rows=T.members(current(),model,graph().source?.chain);
      if(rows.length)viewer.highlightRange(rows);else viewer.highlight(null);
    }
    function select(id,reveal=false){
      active=id;linking='';setTool('select');draw();inspect();mark();
      if(reveal)root.querySelector('[data-node="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    $('resetPreview').onclick=()=>{select('');viewer.reset()};
    function draw(list=nodes()){
      paint(root,list,active,true);
      const mini=$('miniMap');
      paint(mini,list,active,true);
      mini.setAttribute('viewBox','0 0 '+parseFloat(wrap.style.minWidth||670)+' '+parseFloat(wrap.style.minHeight||405));
      mini.hidden=!list.length;
    }
    $('miniMap').onclick=e=>{const n=e.target.closest('[data-node]');if(n)select(n.dataset.node)};
    $('miniMap').onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();$('miniMap').onclick(e)}
    };
    function inspect(){
      const body=$('inspectorBody'),n=current();
      if(isShared&&n&&document.activeElement?.dataset.blockLabel===n.id)return;
      body.replaceChildren();
      if(!n){
        body.append(el('p','hint',nodes().length?'Select a block to rename, reclassify or link it. Drag to move.':'Pick a block or a motif. Use Select to move it, or Pen to draw.'));
        return;
      }
      const caption=n.ref?n.ref.kind+' \u00b7 '+n.ref.start+' \u2013 '+n.ref.end:n.ends?'SSBOND \u00b7 '+n.ends.join(' / '):'Schematic annotation';
      body.append(el('p','hint',caption));
      const name=el('input');name.value=n.label;name.maxLength=80;name.setAttribute('aria-label','Block label');
      name.dataset.blockLabel=n.id;
      name.onchange=()=>change({label:name.value.trim()||T.kinds[n.kind]});
      name.onkeydown=e=>{if(e.key==='Enter')name.blur()};
      if(isShared)name.onblur=()=>requestAnimationFrame(()=>{if(name.isConnected)inspect()});
      const row=el('div','ts-row'),actions=el('div','ts-row');
      body.append(name,row,actions);
      for(const [kind,label] of Object.entries(T.kinds)){
        const b=button(label,()=>{
          let list=nodes();
          if(!T.pathNode({kind}))list=[...T.remove(list,n.id),{...n,next:''}];
          update(list.map(x=>x.id===n.id?{...x,kind,label,anchors:kind==='bridge'?x.anchors:null}:x));
        });
        b.setAttribute('aria-pressed',String(n.kind===kind));row.append(b);
      }
      if(T.pathNode(n)){
        actions.append(button(n.next?'Unlink next':'Link N \u2192 C',()=>{
          if(n.next)change({next:''});
          else{linking='path';say('Click the next helix, strand or loop. Escape cancels.')}
        }),button('Flip direction',()=>change({down:!n.down})),
        button('Bridge to\u2026',()=>{linking='bridge';say('Click the second block for a schematic S\u2013S link.')}));
      }
      if(n.kind==='domain')body.append(el('p','hint','Drag the container to move the blocks whose centers are inside it.'));
      if(n.kind==='bridge'&&!n.ends){
        actions.append(button(n.anchors?'Disconnect bridge':'Connect two blocks',()=>{
          if(n.anchors)change({anchors:null});
          else{linking='startBridge';say('Choose the first helix, strand or loop.')}
        }));
      }
      actions.append(button('Delete',()=>{active='';update(T.remove(nodes(),n.id))}));
    }
    function insert(list){
      active=list[0].id;linking='';setTool('select');update([...nodes(),...list]);select(active,true);
    }
    function block(kind,x,y,label){
      return {id:uid(),kind,x:Math.max(kind==='domain'?103:65,Math.round(x)),y:Math.max(kind==='domain'?78:65,Math.round(y)),label:label||T.kinds[kind]};
    }
    function add(kind,x,y){
      if(x==null){
        let i=0;
        do{x=85+i%5*128;y=110+Math.floor(i/5)*182;i++}
        while(nodes().some(n=>Math.abs(x-n.x)<96&&Math.abs(y-n.y)<110));
      }
      insert([block(kind,x,y)]);
    }
    function stamp(name){
      const y=nodes().reduce((y,n)=>Math.max(y,n.y+180),110);
      insert(T.stamp(name,y,uid));$('motifs').open=false;
      say(name+' \u00b7 editable schematic, no residue assignments.');
    }
    for(const [i,name] of Object.keys(T.motifs).entries()){
      $('motifs').querySelector('div').append(button(name,()=>stamp(name)));
      if(i<3){
        const b=button(name,()=>stamp(name)),icon=svg('svg',{viewBox:'25 10 510 190',width:122,height:54});
        const nodes=T.stamp(name,105,uid);
        paint(icon,nodes,null,false);icon.setAttribute('viewBox','25 10 '+(128*nodes.length)+' 190');
        b.prepend(icon);$('starterMotifs').append(b);
      }
    }
    const point=e=>{const r=root.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
    for(const [kind,label] of Object.entries(T.kinds)){
      const b=button(label,()=>add(kind));
      b.textContent=({helix:'\u03b1-Helix',strand:'\u03b2-Strand',pin:'Site pin',note:'Sticky note'})[kind]||label;
      const icon=svg('svg',{viewBox:'-50 -42 100 84',width:27,height:24});
      shape(icon,{x:0,y:0,kind,label:''});icon.querySelectorAll('text').forEach(e=>e.remove());
      if(kind==='domain')icon.setAttribute('viewBox','-110 -83 220 166');
      b.prepend(icon);b.draggable=true;b.ondragstart=e=>e.dataTransfer.setData('application/x-topology',kind);
      $('palette').insertBefore(b,$('motifs'));
    }
    wrap.ondragover=e=>e.preventDefault();
    wrap.ondrop=e=>{e.preventDefault();const kind=e.dataTransfer.getData('application/x-topology');if(Object.hasOwn(T.kinds,kind))add(kind,...point(e))};
    function pick(id){
      if(linking){
        const from=current(),to=nodes().find(n=>n.id===id);
        if(linking==='startBridge'){
          if(!T.pathNode(to)){say('Choose a helix, strand or loop.');return}
          linking={first:id};say('Choose the second block.');return;
        }
        if(linking.first){
          if(!T.pathNode(to)||id===linking.first){say('Choose a different helix, strand or loop.');return}
          change({anchors:[linking.first,id]});linking='';say('Schematic S\u2013S link added.');return;
        }
        try{
          if(!T.pathNode(from)||!T.pathNode(to)||id===active)throw Error('Choose two different path blocks.');
          if(linking==='path')update(T.connect(nodes(),active,id));
          else insert([{...block('bridge',(from.x+to.x)/2,Math.min(from.y,to.y)-70),anchors:[active,id]}]);
          say('Connected.');
        }catch(e){say(e.message)}
        linking='';return;
      }
      select(id);
    }
    root.onpointerdown=e=>{
      if(e.button!==0)return;
      const id=e.target.closest('[data-node]')?.dataset.node||'',connecting=!!linking;
      pick(id);
      if(!id||connecting||!editable())return;
      const [x,y]=point(e);
      const node=current();
      const group=nodes().filter(n=>n===node||node.kind==='domain'&&Math.abs(n.x-node.x)<98&&Math.abs(n.y-node.y)<74);
      drag={x,y,group,positions:new Map()};root.setPointerCapture(e.pointerId);
    };
    root.onpointermove=e=>{
      if(!drag)return;
      const [x,y]=point(e);
      if(Math.hypot(x-drag.x,y-drag.y)<3)return;
      const snap=v=>Math.round(v/5)*5;
      const dx=Math.max(...drag.group.map(a=>(a.kind==='domain'?103:60)-a.x),snap(x-drag.x));
      const dy=Math.max(...drag.group.map(a=>(a.kind==='domain'?78:43)-a.y),snap(y-drag.y));
      drag.positions=new Map(drag.group.map(a=>[a.id,{x:a.x+dx,y:a.y+dy}]));
      draw(dragged(drag.positions));
    };
    function dragged(positions){return nodes().map(n=>positions.has(n.id)?{...n,...positions.get(n.id)}:n)}
    function cancelDrag(){if(drag){drag=null;draw()}linking=''}
    root.onpointerup=()=>{const positions=drag?.positions;drag=null;if(positions?.size)update(dragged(positions))};
    root.onpointercancel=cancelDrag;
    root.onkeydown=e=>{
      const id=e.target.closest('[data-node]')?.dataset.node;
      if(id&&['Enter',' '].includes(e.key)){e.preventDefault();pick(id)}
    };
    document.addEventListener('keydown',e=>{if(e.key==='Escape'){linking='';say('');$('motifs').open=false}});
    function beautify(stroke){
      if(!$('snapInk').checked||stroke.tool!=='pen')return false;
      const result=window.WorkpadShapes?.classify([stroke])?.elements?.[0];
      if(!result)return false;
      const b=result.bbox,kind=result.kind==='arrow'?'strand':Object.hasOwn(T.kinds,result.kind)?result.kind:'note';
      const n=block(kind,b.x+b.w/2,b.y+b.h/2,result.kind==='unknown'?'Unrecognized':null);
      active=n.id;update([...nodes(),n]);setTool('select');
      say('Select a block type in the inspector to correct this guess.');return true;
    }

    const query=$('structureQuery'),hits=$('structureHits'),source=$('structureSource'),chains=$('diagramChain');
    const key=s=>s?(s.pdb?'pdb/'+s.pdb:'af/'+s.acc):'';
    const idContext=q=>RunReview.context(new URLSearchParams({pdb:q,acc:q}));
    async function read(path,text=false){
      const res=await fetch('/api/structures/'+path,{signal:AbortSignal.timeout(30000)});
      if(!res.ok)throw Error('Structure lookup failed (HTTP '+res.status+'). Try a different ID or retry.');
      return text?res.text():res.json();
    }
    let file=null;
    async function coordinates(s){
      viewer.prepare();
      if(file?.key===key(s))return file;
      const text=await read('file/'+key(s)+'.pdb',true),parsed=LabMath.parse(text);
      if(!parsed.chains.size)throw Error('No readable protein coordinates in this file.');
      return {text,model:parsed,key:key(s)};
    }
    function menus(s){
      source.replaceChildren();chains.replaceChildren();
      source.hidden=chains.hidden=!s;
      if(!s)return;
      const pdbs=new Set([s.pdb,...(meta?.pdbIds||[])].filter(id=>id&&idContext(id).pdb));
      for(const id of pdbs)source.add(new Option('PDB '+id,id));
      if(s.acc)source.add(new Option('AlphaFold '+s.acc,''));
      source.value=s.pdb;
      for(const c of model?.chains.keys()||[s.chain])chains.add(new Option('Chain '+(c||'(blank)'),c));
      chains.value=s.chain;
    }
    function explain(s){
      const a=nodes().filter(n=>n.ref&&n.ref.kind!=='ATOM').length,b=nodes().filter(n=>n.ends).length;
      status.textContent=(s.pdb?'PDB '+s.pdb:'AlphaFold '+s.acc)+' \u00b7 chain '+(s.chain||'(blank)')+
        ' \u00b7 '+(a?a+' mapped HELIX / SHEET records':'No mapped HELIX / SHEET records')+' \u00b7 '+b+' SSBOND. Unassigned spans use observed ATOM positions.';
    }
    async function sync(s){
      const token=++ticket;
      cached=JSON.stringify(s);ready=false;model=null;meta=null;
      $('resetPreview').disabled=true;
      const host=$('modelPreview'),note=$('previewStatus');
      host.hidden=true;menus(s);
      if(!s){
        status.textContent='Use a public structure, drop a motif or draw your own schematic.';
        note.textContent='Import a structure to select residues in either view.';return;
      }
      note.textContent='Loading linked coordinates\u2026';explain(s);
      if(s.acc)read('entry/'+s.acc).then(data=>{if(token===ticket){meta=data;menus(s)}}).catch(()=>{});
      try{
        const result=await coordinates(s);if(token!==ticket)return;
        file=result;model=result.model;menus(s);
        host.style.visibility='hidden';host.hidden=false;
        await viewer.load({text:file.text,source:s.pdb?'pdb':'af',id:s.pdb||s.acc,
          kind:s.pdb?'experimental':'predicted',colour:'secondary structure'});
        if(token!==ticket)return;
        ready=true;host.style.visibility='';viewer.resize();mark();$('resetPreview').disabled=false;
        note.textContent='Select a mapped block or click a residue in chain '+(s.chain||'(blank)')+'. Layout is schematic.';
      }catch(e){
        if(token!==ticket)return;
        host.hidden=true;note.textContent='3D preview unavailable. '+e.message;
        const retry=button('Retry',()=>sync(s));note.append(retry);
      }
    }
    async function open(q,requested){
      if(!editable())return;
      closeHits();
      const token=++ticket;
      const original=graph().nodes;
      const wasLoading=!ready&&!!graph().source;
      status.textContent='Reading structure records\u2026';
      try{
        let s=requested;
        if(!s){
          let {pdb,acc}=idContext(q);
          if(!pdb&&!acc){
            if(!q)throw Error('Enter a protein name or identifier.');
            const r=await read('resolve?q='+encodeURIComponent(q));
            ({pdb,acc}=idContext(r.uniprot||r.best?.id||r.pdbIds?.[0]||''));
          }
          if(!pdb&&!acc)throw Error('No structure found. Select a UniProt match or enter a PDB ID.');
          if(acc){
            const entry=await read('entry/'+acc);
            pdb=entry.pdbIds?.find(x=>idContext(x).pdb)||'';
          }
          s={pdb,acc,chain:null};
        }
        const result=await coordinates(s);
        if(token!==ticket)return;
        if(!editable())throw Error('Wait for the shared board to reconnect, then retry the import.');
        s={...s,chain:s.chain??result.model.chains.keys().next().value};
        const imp=T.fromRecords(result.model,s.chain,uid);
        imp.nodes=T.layout(imp.nodes,result.model,s.chain,layout.value==='spatial');
        if(imp.nodes.length>2000)throw Error('This chain exceeds the 2,000-block editor limit.');
        if(original!==nodes()||nodes().length&&!confirm('Replace the current diagram with this chain? Ink and notes stay on the board. Undo restores the diagram.')){
          throw Error('Import canceled. The board has been kept.');
        }
        file=result;cached='';active=linking='';setTool('select');query.value=q;
        commit(st.items,{...graph(),target:s.pdb||s.acc,source:s,nodes:imp.nodes});
        scroller.scrollTo(0,0);
        say(imp.skipped?imp.skipped+' ranges omitted because their endpoints could not be matched.':'Choose a block to inspect it. Yellow arcs indicate SSBOND records.');
      }catch(e){
        if(token!==ticket)return;
        if(wasLoading)sync(graph().source);
        menus(graph().source);status.textContent=e.message;
      }
    }
    source.onchange=()=>open(source.value||graph().source.acc,{...graph().source,pdb:source.value,chain:null});
    chains.onchange=()=>open(query.value,{...graph().source,chain:chains.value});
    let delay,search=0;
    function closeHits(){clearTimeout(delay);search++;hits.hidden=true;hits.replaceChildren()}
    query.oninput=()=>{
      closeHits();const q=query.value.trim(),token=search;if(q.length<2)return;
      delay=setTimeout(async()=>{
        try{
          const list=await read('search?q='+encodeURIComponent(q));if(token!==search)return;
          for(const item of list.slice(0,8)){
            if(!idContext(item.accession).acc)continue;
            const b=button(item.name||item.accession,()=>open(item.accession));
            b.append(el('small','',[item.accession,item.gene,item.organism,item.pdbCount+' PDB'].filter(Boolean).join(' \u00b7 ')));
            hits.append(b);
          }
          hits.hidden=!hits.childElementCount;
        }catch{if(token===search)status.textContent='Suggestions unavailable. Press Enter to try an ID.'}
      },300);
    };
    query.onkeydown=e=>{
      if(e.key==='Enter')open(query.value.trim());
      if(e.key==='Escape')closeHits();
      if(e.key==='ArrowDown')hits.firstChild?.focus();
    };
    document.addEventListener('click',e=>{if(!e.target.closest('.ts-combo'))closeHits();if(!e.target.closest('#motifs'))$('motifs').open=false});
    $('loadStructure').onclick=()=>open(query.value.trim());
    const fields=['claim','target','evidence'];
    function links(){
      const g=graph(),target=g.target.trim().toUpperCase(),s=g.source;
      const ctx=target&&[s?.pdb,s?.acc].includes(target)?s:idContext(target);
      const valid=!!(ctx.pdb||ctx.acc),lab=$('openLab'),agent=$('testClaim');
      for(const a of [lab,agent]){a.removeAttribute('href');a.setAttribute('aria-disabled','true')}
      if(valid){
        lab.href=RunReview.url('protein-research',{...ctx,stage:0});
        lab.removeAttribute('aria-disabled');
      }
      if(g.claim.trim()&&(!target||valid)){
        const question=['Review evidence for and against this claim.',g.claim.trim(),
          valid?'Structure '+[ctx.pdb,ctx.acc,ctx.chain?'chain '+ctx.chain:''].filter(Boolean).join(' '):'',
          g.evidence.trim()].filter(Boolean).join('\n');
        agent.href='/app/agent?'+new URLSearchParams({question,mode:'deep'});agent.removeAttribute('aria-disabled');
      }
      $('claimStatus').textContent=target&&!valid?'Check the target ID.':!valid?'Link a PDB or UniProt ID for Protein Lab.':'Review the question before starting research.';
    }
    // Treat a text edit as one undo step. Shared fields publish when the edit is finished.
    for(const id of fields){
      if(isShared){
        $(id).onchange=()=>{
          if($(id).value!==graph()[id])commit(st.items,{...graph(),[id]:$(id).value});
        };
        $(id).onblur=()=>{$(id).value=graph()[id]};
        continue;
      }
      let editing=false;
      $(id).onblur=()=>{editing=false};
      $(id).oninput=()=>{
        const next={...graph(),[id]:$(id).value};
        if(!editing){editing=true;commit(st.items,next)}
        else{st.topology=next;save();links()}
      };
    }

    function render(){
      const g=graph(),list=nodes();
      if(previous===g&&previousItems===st.items)return;
      previous=g;previousItems=st.items;
      const bounds=bbox();
      const width=list.reduce((w,n)=>Math.max(w,n.x+110),Math.max(670,bounds?bounds.x+bounds.w:0));
      const height=list.reduce((h,n)=>Math.max(h,n.y+116),Math.max(405,bounds?bounds.y+bounds.h:0));
      wrap.style.minWidth=width+'px';wrap.style.minHeight=height+'px';
      $('padEmpty').hidden=!!(st.items.length||list.length);
      for(const id of fields)if($(id).value!==g[id]&&(!isShared||document.activeElement!==$(id)))$(id).value=g[id];
      links();
      if(!current())active=linking='';
      draw(drag?.positions.size?dragged(drag.positions):list);inspect();
      if(cached!==JSON.stringify(g.source)){
        if(cached!=='')query.value=g.source?.pdb||g.source?.acc||'';
        sync(g.source);
      }else if(!projecting)mark();
    }
    function figure(){
      const width=wrap.clientWidth||parseFloat(wrap.style.minWidth)||670,height=(wrap.clientHeight||parseFloat(wrap.style.minHeight)||405)+28;
      const out=svg('svg',{width,height,viewBox:'0 0 '+width+' '+height,'font-family':'Arial, sans-serif'});
      out.append(svg('rect',{width,height,fill:'#ffffff'}));
      const diagram=svg('g');paint(diagram,nodes(),null,false);out.append(diagram);ink(out,st.items);
      const s=graph().source;
      const credit=s?(s.pdb?'PDB '+s.pdb:'AlphaFold '+s.acc)+' / chain '+(s.chain||'(blank)')+' / editable schematic':'Illustrative topology / schematic';
      out.append(svg('text',{x:18,y:height-10,fill:'#547069','font-size':12},credit));
      return new Blob([new XMLSerializer().serializeToString(out)],{type:'image/svg+xml;charset=utf-8'});
    }
    async function png(limit=8192){
      // The gateway permits data: images and intentionally blocks blob: images.
      const img=new Image();
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(await figure().text());
      await img.decode();
      const scale=Math.min(2,limit/Math.max(img.width,img.height),Math.sqrt(24000000/(img.width*img.height)));
      const c=el('canvas');c.width=Math.max(1,img.width*scale);c.height=Math.max(1,img.height*scale);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      return c.toDataURL('image/png');
    }
    async function download(vector){
      try{
        const a=el('a');a.href=vector?URL.createObjectURL(figure()):await png();
        a.download='workpad.'+(vector?'svg':'png');a.click();
        if(vector)setTimeout(()=>URL.revokeObjectURL(a.href),5000);
      }catch{say('Export failed. Try SVG or a smaller board.')}
    }
    $('exportSvg').onclick=()=>download(true);
    $('downloadBtn').onclick=()=>download(false);
    function correct(shape){
      const stroke=st.items[shape.index],body=$('inspectorBody'),b=shape.bbox;
      if(stroke?.type!=='stroke')return;
      body.replaceChildren(el('p','hint','Replace the selected ink stroke'));
      for(const kind of ['helix','strand','loop','domain','delete']){
        body.append(button(T.kinds[kind]||'Delete',()=>{
          const list=[...nodes()];
          if(kind!=='delete'){
            const n=block(kind,b.x+b.w/2,b.y+b.h/2);active=n.id;list.push(n);
          }
          setTool('select');update(list,st.items.filter(item=>item!==stroke));
        }));
      }
    }
    return {render,beautify,open,png,correct,cancelDrag,
      context:()=>({model,ready,graph:graph(),active,isShared,tool:st.tool}),
      pickRows(rows){
        const ids=new Set(rows.map(r=>r.chain+':'+r.resi));
        active=nodes().find(n=>T.members(n,model,graph().source?.chain).some(r=>ids.has(r.chain+':'+r.resi)))?.id||'';
        draw();inspect();
        if(active&&root.clientWidth){const n=current();scroller.scrollTo(n.x-scroller.clientWidth/2,n.y-scroller.clientHeight/2)}
      },
      restore(g,id,tool){if(graph()!==g)commit(st.items,g);active=id;setTool(tool);draw();inspect()}
    };
  }
  return {create};
})();
