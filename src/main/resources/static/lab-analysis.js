// Shared Protein Lab tools. Only the user's explicit paper links enter workspaceView.
const LabAnalysis=(()=>{
  'use strict';
  const math=LabComparison;
  const add=(p,t,text,cls)=>{const e=Shell.el(t,cls,text);p.append(e);return e};
  const row=p=>add(p,'div',null,'v-row');
  const hint=(p,text)=>add(p,'p',text,'v-help');
  const button=(p,label,fn)=>{const b=add(p,'button',label,'btn');b.type='button';b.onclick=fn;return b};
  function field(p,label,type='text'){
    const box=add(p,'label',label),input=add(box,type==='select'?'select':'input');
    if(type!=='select')input.type=type;
    return input;
  }
  const status=p=>{const h=hint(p,'');h.setAttribute('role','status');return h};
  function canvas(p,w,h,label){
    const c=add(p,'canvas');c.width=w;c.height=h;c.tabIndex=0;c.setAttribute('aria-label',label);
    return c;
  }
  function point(c,e){
    const b=c.getBoundingClientRect();
    return [(e.clientX-b.left)/b.width*c.width,(e.clientY-b.top)/b.height*c.height];
  }
  function download(p,c,name){
    button(p,'Save plot',()=>{const a=document.createElement('a');a.href=c.toDataURL();a.download=name+'.png';a.click()});
  }
  function readFile(parent,label,accept,limit,consume){
    const input=field(parent,label,'file');input.accept=accept;
    const note=status(parent);
    input.onchange=async()=>{
      const f=input.files[0];if(!f)return;
      input.disabled=true;
      try{
        if(f.size>limit)throw Error('File exceeds '+Math.round(limit/1048576)+' MB.');
        const text=await f.text();if(!parent.isConnected)return;
        consume(text,f.name);note.textContent='';
      }catch(e){note.textContent=e.message}
      finally{input.value='';input.disabled=false}
    };
  }
  let previous;
  const request=new URLSearchParams(location.search);
  let requestedPanel=request.get('panel'),secondId=request.get('second');
  function mount(ctx){
    if(previous?.stage===ctx.stage&&previous.rows===ctx.rows&&previous.project===ctx.project&&
      previous.id===ctx.id&&previous.acc===ctx.acc&&(ctx.stage!==2||previous.name===ctx.name))return;
    previous=ctx;
    const root=document.getElementById('labAnalysis');root.replaceChildren();
    const tools=[
      [['3D comparison',compare],['DSF traces & experiment files',(box,context)=>{
        traces(box,context);
        const drop=add(box,'div');drop.id='labDrop';
        experiment(drop,context,(text,name)=>box.showTrace(text,name));
      }]],
      [['Mass spectrum',LabSignals.spectrum]],
      [['Paper evidence',literature]],
      [['PAE map',pae]],
      []
    ][ctx.stage];
    root.hidden=!tools.length;
    for(const [name,make] of tools){
      const detail=add(root,'details');add(detail,'summary',name);
      const box=add(detail,'div',null,'la-panel');
      detail.ontoggle=()=>{
        if(detail.open&&!box.childElementCount)make(box,ctx);
      };
      if(requestedPanel===name&&ctx.rows.length){
        requestedPanel=null;
        detail.open=true;
        requestAnimationFrame(()=>detail.scrollIntoView({block:'start'}));
      }
      if(name==='3D comparison'&&ctx.second&&ctx.rows.length)detail.open=true;
    }
  }
  function literature(box,ctx){
    add(box,'h3','Find measurement mentions in library text');
    hint(box,'Search Tm, kcat/Km, pH or expression host mentions. Highlighted numbers may include references or figure labels. Check each quote before linking it. Scanned pages require extracted text.');
    if(ctx.local){hint(box,'Close the private preview to link published evidence to a public structure.');return}
    const controls=row(box),input=field(controls,'Protein name, accession or PDB ID');
    input.maxLength=80;input.value=(ctx.name||ctx.acc||ctx.id).slice(0,80);
    const action=button(controls,'Search library',search),progress=status(box),result=add(box,'div');
    input.oninput=()=>{result.replaceChildren();progress.textContent=''};
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(!action.disabled)search()}};
    async function search(){
      const term=input.value.trim();
      result.replaceChildren();
      if(term.length<3){progress.textContent='Enter at least three characters.';return}
      action.disabled=input.disabled=true;progress.textContent='Reading saved library text…';
      try{
        const terms=term===input.defaultValue?[...new Set([term,ctx.acc,ctx.pdb].filter(Boolean))]:[term];
        let info;
        for(const candidate of terms){
          const res=await fetch('/api/structures/library-passages?target='+encodeURIComponent(candidate),{signal:AbortSignal.timeout(20000)});
          if(!res.ok)throw Error('Library search failed (HTTP '+res.status+'). Check the name or identifier.');
          info=await res.json();
          if(!box.isConnected)return;
          if(info.matchedPapers)break;
        }
        progress.textContent=info.matchedPapers+' matching papers · '+info.fullTexts+' with full text · '+info.passages.length+' passages'+(info.limited?' (limited sample)':'');
        if(!info.passages.length){hint(result,'Try another name used by the paper, or import a searchable PDF in Library.');return}
        const filter=field(result,'Topic','select');
        for(const t of new Set(['All',...info.passages.map(p=>p.topic)]))filter.add(new Option(t,t));
        const list=add(result,'div',null,'la-list');
        filter.onchange=()=>{
          list.replaceChildren();
          for(const p of info.passages.filter(p=>filter.value==='All'||filter.value===p.topic)){
            const card=add(list,'article');
            add(card,'strong',p.title||p.doi||'Untitled paper');
            hint(card,[p.topic,p.field,'character '+(p.offset+1),p.nearby?'Target in passage':'Target elsewhere in paper'].join(' · '));
            const quote=add(card,'blockquote');
            for(const part of p.quote.split(/(\bT[ _-]?m\b|melting temperature|k[ _]?cat\s*[/⁄]\s*k[ _]?m|catalytic efficiency|\bpH\b|expression host|expressed in|host organism|\d+(?:[.,]\d+)?)/ig))
              if(part)add(quote,part.match(/^(?:\d|T[ _-]?m$|melting temperature$|k[ _]?cat|catalytic efficiency$|pH$|expression host$|expressed in$|host organism$)/i)?'mark':'span',part);
            const bottom=row(card);
            if(/^10\.\d+\//.test(p.doi)){
              const a=add(bottom,'a',p.doi);a.href='https://doi.org/'+p.doi;a.target='_blank';a.rel='noopener noreferrer';
            }
            if(!ctx.rows.length)continue;
            const feedback=status(card);
            const link=button(bottom,'Link to 3D selection',()=>{
              const items=ctx.selection();
              if(!items.length||items.some((r,i)=>ctx.rows[items[0].index+i]!==r)){
                feedback.textContent='Select a single residue or a continuous range in the viewer first.';return;
              }
              const start=items[0].resi,end=items.at(-1).resi;
              const confirm=row(card);link.disabled=true;
              add(confirm,'span','Your link to '+ctx.id+' '+ctx.chain+' '+start+'–'+end);
              button(confirm,'Pin quote',()=>{
                ctx.pin({start,end,kind:'Paper',label:'Researcher link · '+p.topic+' · '+(p.title||term)+' · '+p.field+' '+(p.offset+1),quote:p.quote,doi:p.doi||''});
                confirm.remove();link.disabled=false;
                feedback.textContent='Added to Pinned Annotations. ';
                if(ctx.needsBrief()){
                  feedback.append('Save the project brief to keep this pin. ');
                  button(feedback,'Open brief',()=>{
                    const brief=document.getElementById('setup');document.getElementById('labProject').open=true;
                    brief.open=true;brief.scrollIntoView({block:'center'});
                  });
                }else feedback.append('Save view to keep this revision.');
              });
              button(confirm,'Cancel',()=>{confirm.remove();link.disabled=false});
            });
          }
        };
        filter.onchange();
      }catch(e){progress.textContent=e.message}
      finally{action.disabled=input.disabled=false}
    }
    input.defaultValue=input.value;
    if(input.value)search();
  }
  function compare(box,ctx){
    add(box,'h3','Superpose two chains');
    if(!ctx.rows.length){hint(box,'Choose the first structure in stage 01.');return}
    hint(box,'Reference · '+(ctx.id||ctx.localName||'Private preview')+' / chain '+(ctx.chain||'blank')+'. Choose a related chain for a global sequence match and rigid Cα fit.');
    const controls=row(box),id=field(controls,'Second PDB ID or UniProt model');
    id.placeholder='PDB or UniProt ID';id.maxLength=10;
    const fetchButton=button(controls,'Load structure',async()=>{
      const q=id.value.trim().toUpperCase(),ref=RunReview.context(new URLSearchParams({pdb:q,acc:q}));
      if(!ref.pdb&&!ref.acc){progress.textContent='Check the PDB ID or UniProt accession.';return}
      const mine=++ticket;
      fetchButton.disabled=true;progress.textContent='Fetching coordinates…';output.replaceChildren();
      try{
        const r=await fetch('/api/structures/file/'+(ref.pdb?'pdb/':'af/')+q+'.pdb',{signal:AbortSignal.timeout(30000)});
        if(!r.ok)throw Error('Structure unavailable (HTTP '+r.status+').');
        const text=await r.text();if(mine===ticket&&box.isConnected)load(text,q);
      }catch(e){if(mine===ticket)progress.textContent=e.message}
      finally{fetchButton.disabled=false}
    });
    let ticket=0;
    if(ctx.pdb&&ctx.acc)button(box,'Compare with AlphaFold '+ctx.acc,()=>{
      id.value=ctx.acc;fetchButton.click();
    });
    readFile(box,'Or open a local PDB in this tab','.pdb,.ent',LabReview.previewLimit,(text,name)=>{
      ++ticket;load(LabReview.coordinates(text,true),name,true);
    });
    const progress=status(box),output=add(box,'div');
    if(ctx.second)load(ctx.second.text,ctx.second.name,true);
    else if(!ctx.local&&secondId&&/^[a-z0-9]{4,10}$/i.test(secondId)){
      id.value=secondId;secondId=null;fetchButton.click();
    }
    function load(text,name,privateFile=false){
      const model=LabMath.parse(text);
      output.replaceChildren();
      if(!model.chains.size)throw Error('No recognized ATOM records.');
      progress.textContent=name;
      const chain=field(output,'Comparison chain','select');
      for(const [k,rs] of model.chains)chain.add(new Option((k||'Blank')+' · '+rs.length+' residues',k));
      const result=add(output,'div');
      let request=0;
      chain.onchange=async()=>{
        const mine=++request;
        result.replaceChildren();
        try{
          const a=ctx.rows,b=model.chains.get(chain.value),pairs=math.align(a,b);
          const pending=hint(result,'Matching Cα positions…');
          const fit=await LabOverlay.fit(pairs,ctx,text,chain.value,privateFile);
          if(mine!==request||!result.isConnected)return;
          pending.textContent=fit.method;
          const identity=pairs.filter(([x,y])=>x.aa===y.aa).length;
          const percent=(n,d)=>(100*n/d).toFixed(1)+'%';
          const grid=add(result,'div',null,'la-stats');
          for(const [label,value] of [['Cα RMSD',fit.rmsd.toFixed(3)+' Å'],['Pairs',pairs.length],['Pair identity',percent(identity,pairs.length)],['Coverage A / B',percent(pairs.length,a.length)+' / '+percent(pairs.length,b.length)]]){
            const cell=add(grid,'div');add(cell,'small',label);add(cell,'strong',value);
          }
          hint(result,'All aligned known Cα pairs, including substitutions. Gaps and missing coordinates are omitted. Check correspondence carefully for low identity, repeats or fragments.');
          const legend=row(result);
          add(legend,'b','● '+(ctx.id||'Local')+' '+ctx.chain,'la-first');
          add(legend,'b','● '+name+' '+chain.value,'la-second');
          const scene=add(result,'div');
          const pick=field(result,'Aligned positions · select to highlight the reference in 3D','select');
          pairs.forEach(([r,s],i)=>pick.add(new Option(r.aa+r.resi+' ↔ '+s.aa+s.resi+'   /   '+fit.distances[i].toFixed(2)+' Å',i)));
          pick.selectedIndex=-1;
          const details=add(result,'details');add(details,'summary','Independent trace view and PNG');
          const c=canvas(details,860,490,'Rotatable Cα traces. Use arrow keys to rotate.');
          const actions=row(details);
          const plot=overlay(c,a,b,fit);
          LabOverlay.mount(scene,ctx,text,chain.value,pairs,fit,pick,pair=>{ctx.focus([pair[0]]);plot(pair)});
          button(actions,'Reset rotation',()=>plot(pairs[pick.selectedIndex],true));download(actions,c,'superposition');
          hint(result,'Distances describe this fit only. No activity or stability is inferred.');
        }catch(e){if(mine===request){result.replaceChildren();hint(result,e.message)}}
      };
      chain.onchange();
    }
  }
  const tone=(light,dark)=>document.documentElement.dataset.theme==='dark'?dark:light;
  function onTheme(el,redraw){
    addEventListener('themechange',function again(){if(el.isConnected)redraw();else removeEventListener('themechange',again)});
  }
  function overlay(c,a,b,fit){
    const g=c.getContext('2d');
    const lines=[a,b].map((rows,j)=>rows.filter(r=>r.xyz).map(r=>{
      const coord=j?fit.transform(r.xyz):r.xyz;
      return {r,p:coord.map((x,i)=>x-fit.center[i])};
    }));
    const scale=214/Math.max(1,...lines.flat().map(({p})=>Math.hypot(...p)));
    let yaw=.18,pitch=-.2,start,chosen;
    function draw(){
      g.fillStyle=tone('#f5f9f8','#10201c');g.fillRect(0,0,c.width,c.height);
      const colors=tone(['#087362','#9a4cb9'],['#5ccfb4','#d593ee']);
      const segments=[];
      for(const [j,line] of lines.entries()){
        let last;
        for(const {r,p:[x,y,z]} of line){
          const depth=x*Math.sin(yaw)+z*Math.cos(yaw);
          const pos=[430+scale*(x*Math.cos(yaw)-z*Math.sin(yaw)),245-scale*(y*Math.cos(pitch)-depth*Math.sin(pitch)),depth*Math.cos(pitch)+y*Math.sin(pitch)];
          if(last&&last.r.index===r.index-1&&Math.hypot(...r.xyz.map((x,i)=>x-last.r.xyz[i]))<4.6)segments.push({a:last.pos,b:pos,j});
          if(chosen?.[j]===r)segments.push({a:pos,b:pos,j,mark:true});
          last={r,pos};
        }
      }
      g.lineCap='round';
      for(const s of segments.sort((a,b)=>Number(!!a.mark)-Number(!!b.mark)||a.b[2]-b.b[2])){
        g.globalAlpha=s.mark?1:.78;g.strokeStyle=s.mark?'#d78913':colors[s.j];
        g.lineWidth=s.mark?17:s.j?3:6;g.beginPath();g.moveTo(s.a[0],s.a[1]);g.lineTo(s.b[0],s.b[1]);g.stroke();
      }
      g.globalAlpha=1;
    }
    c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);start=[e.clientX,e.clientY,yaw,pitch]};
    c.onpointermove=e=>{if(start){yaw=start[2]+(e.clientX-start[0])*.014;pitch=start[3]+(e.clientY-start[1])*.014;draw()}};
    c.onlostpointercapture=()=>start=null;
    c.onkeydown=e=>{if(!e.key.startsWith('Arrow'))return;e.preventDefault();yaw+=e.key==='ArrowLeft'?-.12:e.key==='ArrowRight'?.12:0;pitch+=e.key==='ArrowUp'?-.12:e.key==='ArrowDown'?.12:0;draw()};
    draw();onTheme(c,draw);return (pair,reset)=>{chosen=pair;if(reset){yaw=.18;pitch=-.2}draw()};
  }
  function pae(box,ctx){
    add(box,'h3','Predicted aligned error');
    hint(box,'PAE describes relative placement. A high local confidence score can coexist with uncertainty between regions.');
    if(ctx.local||!ctx.acc){
      hint(box,'PAE requires an AlphaFold model. Search for a UniProt accession in Target & samples.');
      return;
    }
    const progress=status(box),out=add(box,'div');
    async function fetchMap(){
      retry.disabled=true;progress.textContent='Reading the AlphaFold DB matrix for '+ctx.acc+'…';
      try{
        const r=await fetch('/api/structures/pae/'+ctx.acc,{signal:AbortSignal.timeout(32000)});
        if(!r.ok)throw Error('No matching PAE file available (HTTP '+r.status+').');
        const matrix=math.matrix(await r.json(),ctx.pdb?null:ctx.rows);
        if(!box.isConnected)return;
        progress.textContent=ctx.acc+' · '+matrix.length+' × '+matrix.length+' residue pairs · AlphaFold DB';
        out.replaceChildren();
        if(ctx.pdb)hint(out,'Axes use AlphaFold sequence positions for this accession. The experimental chain remains in the 3D viewer.');
        retry.hidden=true;heatmap(out,ctx,matrix);
      }catch(e){progress.textContent=e.message;retry.disabled=false}
    }
    const retry=button(box,'Retry',fetchMap);
    fetchMap();
  }
  function heatmap(p,ctx,matrix){
    const n=matrix.length,c=canvas(p,680,680,'PAE map. Use arrow keys and Enter to select a pair.'),
      g=c.getContext('2d'),image=document.createElement('canvas');
    image.width=image.height=n;
    const buffer=image.getContext('2d'),pixels=buffer.createImageData(n,n);
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const k=4*(i*n+j),t=Math.min(1,matrix[i][j]/32);
      pixels.data[k]=6+239*t;pixels.data[k+1]=82+166*t;pixels.data[k+2]=72+154*t;pixels.data[k+3]=255;
    }
    buffer.putImageData(pixels,0,0);
    const scale=add(p,'div',null,'la-scale');
    add(scale,'span','0 Å');add(scale,'i');add(scale,'span','32+ Å');
    const readout=status(p);
    const form=row(p),aligned=field(form,'Align on (row)','number'),scored=field(form,'Evaluate (column)','number');
    for(const el of [aligned,scored]){el.min=1;el.max=n;el.step=1}
    let i=0,j=0;
    function draw(a,b){
      i=Math.max(0,Math.min(n-1,a));j=Math.max(0,Math.min(n-1,b));
      aligned.value=i+1;scored.value=j+1;
      g.fillStyle=tone('#fff','#10201c');g.fillRect(0,0,680,680);g.imageSmoothingEnabled=n>600;
      g.drawImage(image,60,20,600,600);
      g.fillStyle=tone('#284f46','#cfe3dc');g.font='16px system-ui';g.textAlign='center';
      g.fillText('Evaluated residue →',360,663);
      g.save();g.translate(18,320);g.rotate(-Math.PI/2);g.fillText('Alignment residue',0,0);g.restore();
      for(const x of [0,.25,.5,.75,1]){
        const label=Math.round(x*(n-1))+1;
        g.fillText(label,60+600*x,641);g.fillText(label,39,26+592*x);
      }
      const x=60+(j+.5)*600/n,y=20+(i+.5)*600/n;
      g.strokeStyle='#cc5a27';g.lineWidth=2;g.beginPath();g.moveTo(x,20);g.lineTo(x,620);g.moveTo(60,y);g.lineTo(660,y);g.stroke();
      readout.textContent='Aligned on '+(i+1)+' → error at '+(j+1)+' = '+matrix[i][j]+' Å · reverse = '+matrix[j][i]+' Å';
    }
    hint(p,(ctx.pdb?'Click a pair to read its predicted error. ':'Click a pair or drag a rectangle to highlight both spans. ')+
      'Below 5 Å indicates low predicted error, above 15 Å high uncertainty.');
    const focus=()=>{if(!ctx.pdb)ctx.focus([...new Set([ctx.rows[i],ctx.rows[j]])])};
    let start;
    function at(e){
      const [x,y]=point(c,e);
      if(!start&&(x<60||x>=660||y<20||y>=620))return;
      draw(Math.floor((y-20)*n/600),Math.floor((x-60)*n/600));
      if(!start)return [i,j];
      const a=Math.min(start[0],i),b=Math.max(start[0],i),d=Math.min(start[1],j),f=Math.max(start[1],j);
      if(!ctx.pdb&&(a!==b||d!==f)){
        const rect=[60+600*d/n,20+600*a/n,600*(f-d+1)/n,600*(b-a+1)/n];
        g.fillStyle='#fda43440';g.fillRect(...rect);g.strokeRect(...rect);
        readout.textContent='Align on '+(a+1)+'–'+(b+1)+' · evaluate '+(d+1)+'–'+(f+1);
      }
      return [a,b,d,f];
    }
    c.onpointerdown=e=>{if(e.button===0&&!start){start=at(e);if(start)c.setPointerCapture(e.pointerId)}};
    c.onpointermove=e=>{if(!start||c.hasPointerCapture(e.pointerId))at(e)};
    c.onpointerup=e=>{
      if(!start||!c.hasPointerCapture(e.pointerId))return;
      const [a,b,d,f]=at(e);start=null;
      ctx.focus([...new Set([...ctx.rows.slice(a,b+1),...ctx.rows.slice(d,f+1)])]);
    };
    c.onlostpointercapture=()=>start=null;
    c.onkeydown=e=>{
      if(e.key==='Enter'){focus();return}
      if(!e.key.startsWith('Arrow'))return;
      e.preventDefault();draw(i+(e.key==='ArrowDown')-(e.key==='ArrowUp'),j+(e.key==='ArrowRight')-(e.key==='ArrowLeft'));
    };
    aligned.onchange=scored.onchange=()=>draw(Math.round(+aligned.value)-1,Math.round(+scored.value)-1);
    if(!ctx.pdb)button(form,'Show pair in 3D',focus);
    download(form,c,'PAE-'+ctx.acc);draw(0,0);onTheme(c,()=>draw(i,j));
  }
  function experiment(drop,ctx,trace){
    const bar=row(drop);add(bar,'strong','Experiment files');
    const input=add(drop,'input');input.type='file';input.accept='.csv,.tsv,.txt,.png,.pdb,.ent';input.hidden=true;input.multiple=true;
    button(bar,'Choose file',()=>input.click());
    hint(drop,'Drop a CSV trace, a PNG gel or two PDB files for comparison. Files stay in this browser.');
    const info=status(drop),preview=add(drop,'div');
    function show(img,name){
      preview.replaceChildren();add(preview,'strong',name);preview.append(img);
      const notes=field(preview,'Visual observation · temporary note');
      notes.placeholder='Record a visible feature or lane label';
      button(preview,'Dismiss',()=>preview.replaceChildren());
    }
    button(bar,'Sample image',()=>{
      const c=canvas(preview,640,240,'Illustrative lane diagram'),g=c.getContext('2d');
      const lanes=()=>{g.fillStyle=tone('#e4eaf2','#16232f');g.fillRect(0,0,640,240);g.fillStyle=tone('#425577','#aec2e8');
      for(const [i,y] of [[0,45],[0,85],[0,150],[0,195],[1,65],[2,100],[2,165],[3,65],[4,125],[5,182]])g.fillRect(i*100+42,y,60,8)};
      lanes();onTheme(c,lanes);
      show(c,'Illustration only · synthetic lanes');
    });
    async function open(files){
      const f=files[0];
      if(!f)return;
      info.textContent='';
      try{
        if(files.length>1||/\.(pdb|ent)$/i.test(f.name)){
          if(files.length!==2||files.some(file=>!(/\.(pdb|ent)$/i.test(file.name))||file.size>LabReview.previewLimit))
            throw Error('Select two PDB or ENT files up to 12 MB each, or one experiment file.');
          const [first,second]=await Promise.all(files.map(async file=>{
            const text=LabReview.coordinates(await file.text(),true);
            return {name:file.name,text,model:LabMath.parse(text)};
          }));
          if(drop.isConnected)ctx.preview({...first,second});
          return;
        }
        if(/\.(csv|tsv|txt)$/i.test(f.name)){
          if(f.size>5242880)throw Error('CSV limit is 5 MB.');
          const text=await f.text();
          if(drop.isConnected)trace(text,f.name);
          return;
        }
        const h=new DataView(await f.slice(0,24).arrayBuffer());
        if(f.type!=='image/png'||f.size>8388608||h.byteLength<24||h.getUint32(0)!==0x89504e47||h.getUint32(4)!==0x0d0a1a0a||
          h.getUint32(16)*h.getUint32(20)>16000000)throw Error('Use CSV, TSV or a PNG up to 8 MB and 16 megapixels.');
        const img=new Image();img.alt='Local gel image';
        img.src=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(f)});
        await img.decode();show(img,f.name);
      }catch(e){info.textContent=e.message||'Cannot read this file.'}
    }
    input.onchange=()=>{open([...input.files]);input.value=''};
    drop.ondragover=e=>e.preventDefault();drop.ondrop=e=>{e.preventDefault();open([...e.dataTransfer.files])};
  }
  function traces(box,ctx){
    add(box,'h3','Fluorescence trace viewer');
    hint(box,'Choose a CSV or TSV with one temperature column and one or more signal columns. The file stays in this tab. Reopen it after changing structures.');
    LabSignals.presets(box,ctx);
    box.showTrace=(text,name)=>{
      out.replaceChildren();
      const {labels,data}=math.csv(text);
      hint(out,name+' · '+data.length+' readings');
      LabSignals.multi(out,labels,data);
      add(out,'h4','Single channel detail');
      const form=row(out),x=field(form,'Temperature','select'),y=field(form,'Signal','select'),mode=field(form,'Display','select');
      labels.forEach((s,k)=>{x.add(new Option(s,k));y.add(new Option(s,k))});
      x.selectedIndex=Math.max(0,labels.findIndex(s=>/temp/i.test(s)));y.selectedIndex=x.selectedIndex===0?1:0;
      mode.add(new Option('Raw','raw'));mode.add(new Option('Normalized 0–1','normalize'));
      const panel=add(out,'div');
      function plot(){
        panel.replaceChildren();
        try{
          const points=math.series(data,+x.value,+y.value,mode.value==='normalize');
          const c=canvas(panel,900,440,'Instrument trace. Arrow keys move between readings.'),g=c.getContext('2d');
          const values=points.map(v=>v[1]),lo=Math.min(...values),hi=Math.max(...values),a=points[0][0],b=points.at(-1)[0];
          const X=t=>104+750*(t-a)/(b-a),Y=v=>hi===lo?205:366-320*(v-lo)/(hi-lo);
          const readout=status(panel),fmt=v=>Number(v.toPrecision(5)).toString();
          let k=0;
          function draw(index){
            k=Math.max(0,Math.min(points.length-1,index));
            g.fillStyle=tone('#f7fbfa','#10201c');g.fillRect(0,0,c.width,c.height);g.font='18px system-ui';g.fillStyle=tone('#294d45','#cfe3dc');
            g.textAlign='left';g.fillText(labels[+y.value]+(mode.value==='normalize'?' · normalized':''),104,27,735);
            for(let i=0;i<=4;i++){
              g.strokeStyle=tone('#d3e1df','#2b423c');g.lineWidth=1;g.beginPath();g.moveTo(104,46+i*80);g.lineTo(854,46+i*80);g.stroke();
              g.textAlign='right';if(lo!==hi||i===2)g.fillText(fmt(hi-(hi-lo)*i/4),95,52+i*80,90);
              g.textAlign='center';g.fillText(fmt(a+(b-a)*i/4),104+i*187.5,392,90);
            }
            g.fillText(labels[+x.value],477,425,740);
            g.strokeStyle=tone('#087365','#5ccfb4');g.lineWidth=3;g.beginPath();
            for(const [t,v] of points)g.lineTo(X(t),Y(v));
            g.stroke();const [t,v]=points[k];g.fillStyle='#c55c24';g.beginPath();g.arc(X(t),Y(v),7,0,Math.PI*2);g.fill();
            readout.textContent='Reading '+(k+1)+' · '+labels[+x.value]+' = '+t+' · '+labels[+y.value]+' = '+fmt(v);
          }
          c.onpointermove=e=>{
            const t=a+(point(c,e)[0]-104)*(b-a)/750;
            let l=0,r=points.length-1;
            while(l<r){const m=(l+r)>>1;if(points[m][0]<t)l=m+1;else r=m}
            if(l&&t-points[l-1][0]<points[l][0]-t)l--;
            if(l!==k)draw(l);
          };
          c.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();draw(k+(e.key==='ArrowRight'?1:-1))}};
          draw(0);onTheme(c,()=>draw(k));hint(panel,'Normalization uses the selected trace minimum and maximum. The marker shows a recorded point. No melting temperature is assigned.');
          download(panel,c,'fluorescence');
        }catch(e){hint(panel,e.message)}
      }
      x.onchange=y.onchange=mode.onchange=plot;plot();
    };
    const out=add(box,'div');
  }
  return {mount};
})();
