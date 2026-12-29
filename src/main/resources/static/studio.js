const studio=(()=>{
  const el=(tag,text,cls)=>make(tag,cls||null,text);
  const box=()=>el('div','','studio');
  const endpoint=s=>'/api/agent/sessions/'+encodeURIComponent(s.id);
  function button(label,action){
    const b=el('button',label,'studio-action'); b.type='button';
    b.onclick=async()=>{
      b.disabled=true;
      try{await action(b)}catch(e){b.after(el('small',e.message,'studio-error'))}
      finally{b.disabled=false}
    };
    return b;
  }
  function picker(label,items){
    const select=el('select');select.setAttribute('aria-label',label);
    items.forEach((x,i)=>select.add(new Option(x,i)));return select;
  }
  function revision(s){
    const bar=box();
    if(s.reportStale){
      bar.append(el('strong','Selection changed'),el('span','The current report still uses the earlier selection.'));
      const regenerate=button('Regenerate report',async()=>{
        const result=await requestJson(endpoint(s)+'/regenerate',{method:'POST'});
        await refreshSessions();selectSession(result.id);
      });
      regenerate.disabled=s.phase!=='complete'||!s.decisions.some(selected);
      bar.append(regenerate);
      if(!s.decisions.some(selected))bar.append(el('small','Include a paper to regenerate.'));
    }
    return bar;
  }
  const selected=d=>d.override?d.override==='include':!d.excludedBy;
  function screening(body,s){
    const rows=body.querySelectorAll('tbody tr');
    const panel=box(), detail=box(), simulation=el('details');
    simulation.append(el('summary','Explore screening criteria'));
    const count=el('b'), checks=s.criteria.map(c=>{
      const label=el('label'),check=el('input');check.type='checkbox';check.checked=true;
      label.append(check,document.createTextNode(c.name));simulation.append(label);return check;
    });
    function preview(){
      const hits=s.decisions.filter(d=>checks.every((c,i)=>!c.checked||d.verdicts[i]==='yes'));
      count.textContent=hits.length+' of '+rows.length+' meet all selected criteria · preview only';
      simulation.querySelector('ul')?.remove();
      const list=el('ul');hits.forEach(d=>list.append(el('li',d.title)));simulation.append(list);
    }
    checks.forEach(c=>c.onchange=preview);simulation.append(count);preview();
    if(checks.length)panel.append(simulation);
    body.prepend(panel);body.prepend(revision(s));
    rows.forEach((row,i)=>{
      const d=s.decisions[i],paper=s.screenedPapers?.[i]||s.candidates?.[i];
      const title=row.cells[0], outcome=row.cells[1];
      title.replaceChildren(button(d.title,()=>{
        detail.replaceChildren(el('small',d.method+' · '+(paper?.year||'')),el('h3',d.title));
        s.criteria.forEach((c,k)=>{
          detail.append(el('strong',c.name+' · '+(d.verdicts[k]||'—')));
          if(d.passages?.[k])detail.append(el('blockquote',d.passages[k]));
        });
        detail.append(el('p',paper?.abstractText||paper?.conclusionText||'No abstract available.'));
        if(paper)detail.append(button('Open source',()=>inspect(paper,'','Screened paper')));
        panel.append(detail);detail.scrollIntoView({block:'nearest'});
      }));
      outcome.className='studio-cell';
      outcome.textContent=d.override?'Researcher · '+d.override:d.excludedBy==='Held'?'Undecided':outcome.textContent;
      if(s.screenedPapers?.length===rows.length||s.candidates?.length===rows.length){
        const sel=picker('Change decision for '+d.title,['Original','Include','Exclude']);
        sel.value=String(['','include','exclude'].indexOf(d.override||''));
        sel.onchange=async()=>{
          sel.disabled=true;
          try{
            const updated=await requestJson(endpoint(s)+'/decision?index='+i+'&choice='+['','include','exclude'][sel.value],{method:'POST'});
            if(state.session?.id===s.id){state.session=updated;renderCanvas()}
          }catch(e){sel.disabled=false;outcome.append(el('small',e.message))}
        };outcome.append(sel);
      }
    });
  }

  function notebook(s,host){
    const key='syntheos:notes:'+s.id;
    const notes=JSON.parse(localStorage.getItem(key)||'[]');
    const draw=()=>{
      host.replaceChildren(el('strong','Evidence notebook · '+notes.length));
      notes.forEach((n,i)=>{
        const item=el('section');item.append(el('blockquote',n.quote),el('small',n.title+' · '+n.key),
          button('Remove',()=>{notes.splice(i,1);save()}));host.append(item);
      });
      if(notes.length)host.append(button('Download notes',()=>{
        const a=el('a');a.download='evidence.md';
        a.href=URL.createObjectURL(new Blob([notes.map(n=>'## '+n.title+'\n\n> '+n.quote+'\n\n'+n.key).join('\n\n')],{type:'text/markdown'}));
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      }));
      const choices=s.sources.flatMap(p=>(p.insights||[]).filter(i=>i.evidence&&[p.abstractText,p.conclusionText,p.fullText].some(t=>t?.includes(i.evidence))).map(i=>({title:p.title,key:keyOf(p),quote:i.evidence})));
      for(const p of s.sources)if(p.abstractText)choices.push({title:p.title,key:keyOf(p),quote:p.abstractText});
      const list=picker('Source passage',choices.map(n=>n.title+' · '+n.quote.slice(0,65)));
      if(!choices.length){host.append(el('p','No source passages available.'));return}
      const excerpt=el('blockquote',choices[0].quote);list.onchange=()=>excerpt.textContent=choices[list.value].quote;
      host.append(list,excerpt,button('Pin passage',()=>{
        const n=choices[list.value];if(!notes.some(x=>x.quote===n.quote&&x.title===n.title)){notes.push(n);save()}
      }),el('small','Saved in this browser.'));
    };
    function save(){localStorage.setItem(key,JSON.stringify(notes));draw()}
    draw();
  }
  function explore(view,s,findings){
    const deck=box(),nav=el('div','','studio-nav'),content=box();
    const sources=s.sources;
    function timeline(){
      const years=new Map();
      for(const p of sources){const year=String(p.year||'Unknown');if(!years.has(year))years.set(year,[]);years.get(year).push(p)}
      for(const [year,papers] of [...years].sort()){
        const group=el('details'),heading=el('summary',year+'   ·   '+papers.length+' studies');
        const meter=el('meter');meter.max=sources.length;meter.value=papers.length;heading.append(meter);group.append(heading);
        papers.forEach(p=>group.append(button(p.title,()=>inspect(p,'','Publication timeline'))));content.append(group);
      }
    }
    function map(){
      content.append(el('small','Choose a source to trace its use in the report.'));
      for(const ref of s.report?.references||[]){
        const hits=findings.filter(f=>f.block>=0&&f.cites.includes(ref.number));
        const group=el('details');group.append(el('summary','['+ref.number+'] '+ref.title+' · '+hits.length+' findings'));
        hits.forEach(f=>group.append(button(f.text,()=>{f.node.scrollIntoView({block:'center'});f.node.classList.add('studio-focus');setTimeout(()=>f.node.classList.remove('studio-focus'),2200)})));
        content.append(group);
      }
    }
    function compare(){
      const grid=el('div','','studio-pair');
      [0,1].forEach(i=>{
        const col=el('section'),select=picker('Study '+(i+1),sources.map(p=>p.title)),details=el('div');
        select.selectedIndex=i;
        function show(){
          const p=sources[select.value];details.replaceChildren(el('b',p.title),el('small',[p.year,p.venue].join(' · ')),el('p',p.abstractText||'No abstract'));
          for(const x of p.insights||[])if(x.evidence)details.append(el('strong',x.field),button(x.evidence,()=>inspect(p,x.evidence,x.field)));
        }
        select.onchange=show;show();col.append(select,details);grid.append(col);
      });content.append(grid);
    }
    for(const [name,run] of [['Citations',s.report&&map],['Timeline',timeline],['Compare',sources.length>1&&compare],['Notebook',()=>notebook(s,content)]]){
      if(run)nav.append(button(name,b=>{
        const active=b.getAttribute('aria-pressed')==='true';
        [...nav.children].forEach(x=>x.setAttribute('aria-pressed','false'));content.replaceChildren();
        if(!active){b.setAttribute('aria-pressed','true');run()}
      }));
    }
    nav.append(button('Protein Lab',async()=>{
      content.replaceChildren();
      const projects=await requestJson('/api/protein-projects');
      content.append(button('Start a project from this report',()=>location.href='/app/protein-research?report='+encodeURIComponent(s.id)));
      if(!projects.length)return;
      const project=picker('Protein Lab project',projects.map(p=>p.title)),stage=picker('Protein Lab stage',labStages);
      const row=el('div','','studio-nav');row.append(project,stage,button('Link to stage',async()=>{
        const query=new URLSearchParams({project:projects[project.value].id,stage:stage.value});
        await requestJson(endpoint(s)+'/lab?'+query,{method:'POST'});
        location.href='/app/protein-research?'+query;
      }));content.append(row);
    }));
    deck.append(nav,content);view.prepend(deck);
  }
  function visualStudio(view,s){
    const findings=[],report=s.report;
    const gallery=el('div','','studio-gallery');
    function show(v){
      const card=el('figure'),caption=el('figcaption'),stage=el('div');
      caption.append(el('small',v.kind==='video'?'Conceptual video':'AI generated conceptual visual · '+v.kind),el('p',v.finding));
      appendMarks(caption,v.cites);card.append(stage,caption);gallery.prepend(card);
      let attempts=0;
      function paint(data){
        if(data.status==='completed'){
          const media=el(v.kind==='video'?'video':'img');
          if(v.kind==='video'){media.controls=true;media.playsInline=true}else media.alt=v.finding;
          media.src=data.url;
          const link=el('a','Open original');link.href=data.url;link.target='_blank';link.rel='noopener noreferrer';
          stage.replaceChildren(media,link);
          if(data.origin){
            const details=el('details');details.append(el('summary','File details'),el('small',data.origin));stage.append(details);
          }
          if(v.kind==='storyboard'&&data.url.startsWith('/api/')){
            stage.append(button('Make storyboard video',async()=>{
              const film=await requestJson(endpoint(s)+'/visuals/'+v.id+'/film',{method:'POST'});
              s.visuals.push(film);show(film).scrollIntoView({block:'center'});
            }));
          }
          return;
        }
        if(data.status==='failed'){
          stage.replaceChildren(el('span','Video unavailable. Check the local renderer and FFmpeg.'),
            button('Retry video',async()=>{
              const next=await requestJson(endpoint(s)+'/visuals/'+v.id+'/retry',{method:'POST'});
              attempts=0;Object.assign(v,next);paint(v);
            }));return;
        }
        stage.textContent=data.status==='rendering'?'Rendering video…':'Video · '+data.status+' · '+(data.progress||0)+'%';
        const poll=async()=>{
          if(!card.isConnected)return;
          try{
            const next=await requestJson(endpoint(s)+'/visuals/'+v.id);
            Object.assign(v,next);paint(v);
          }catch(e){stage.replaceChildren(el('span',e.message),button('Resume video',poll))}
        };
        if(++attempts<=600)setTimeout(poll,data.status==="rendering"?4000:2000);
        else stage.append(button('Check again',()=>{attempts=0;return poll()}));
      }
      paint(v);return card;
    }
    if(report){
      const add=(node,blocks,section,block)=>{
        const cites=[...new Set(blocks.flatMap(b=>[...b.cites,...b.rows.flatMap(r=>r.cites)]))];
        if(!cites.length)return;
        const text=blocks.flatMap(b=>[b.cites.length?b.text:'',...b.rows.filter(r=>r.cites.length).map(r=>r.cells.join(' · '))]).filter(Boolean).join(' ');
        const f={node,text,section,block,cites};findings.push(f);
        node.append(button(block<0?'Visualize section':'Visualize',()=>{
          view.querySelector('.studio-create')?.remove();
          const editor=box();editor.classList.add('studio-create');
          const style=picker('Visual style',['Editorial','Watercolor','Cutaway']);
          const head=el('div','','studio-nav');
          head.append(el('b','Create a visual'),style,button('Close',()=>editor.remove()));
          const preview=el('p',text);appendMarks(preview,cites);
          const formats=el('div','','studio-formats'),status=el('small');status.role='status';
          const video=el('details'),route=el('select'),scene=el('textarea');
          route.setAttribute('aria-label','Video service');
          for(const [label,value] of [['Automatic · Agnes then free LTX','auto'],['Agnes high quality · 1080P (about $0.04 per second)','hq'],['Free LTX only','free'],['Local only · Wan','local']])route.add(new Option(label,value));
          const length=el('select');length.setAttribute('aria-label','Video length');
          for(let n=4;n<=12;n++)length.add(new Option(n+' seconds',String(n)));
          length.value='8';
          const quality=el('select');quality.setAttribute('aria-label','Image size');
          for(const [label,value] of [['Standard · 2K','2K'],['Draft · 1K','1K'],['Large · 3K','3K'],['Print · 4K','4K']])quality.add(new Option(label,value));
          scene.setAttribute('aria-label','Video prompt');scene.rows=3;scene.maxLength=600;
          const suggest=()=>style.selectedOptions[0].text+' conceptual science illustration, slow camera movement, no text or charts. '+text.slice(0,470);
          scene.value=suggest();style.onchange=()=>{if(!scene.dataset.edited)scene.value=suggest()};
          scene.oninput=()=>scene.dataset.edited='yes';
          route.onchange=()=>scene.hidden=route.value==='local';
          video.append(el('summary','Video service and prompt'),route,length,scene);
          const privacy=el('small','Automatic video sends the prompt to Agnes, then to the public LTX service if needed. Edit it first or choose local only for private material.');
          route.addEventListener('change',()=>privacy.textContent=route.value==='local'?'Local generation can take several minutes.':route.value==='free'?'Only the video prompt is sent to the public LTX service. Free quota applies.':route.value==='hq'?'High quality sends the prompt to Agnes only. If Agnes fails you can retry with the free renderer.':'Automatic video tries Agnes, then the public LTX service. Edit the prompt before sending private material.');
          for(const [kind,label,desc] of [['illustration','Illustration','One scene'],['storyboard','Storyboard','Three panels'],['video','Short video','4 to 12 seconds']]){
            const action=button(label,async()=>{
              status.textContent='Creating '+kind+'…';
              const query=new URLSearchParams({kind,section,block,style:style.selectedOptions[0].text});
              let v;
              const body=new URLSearchParams();
              if(kind==='video'){
                if(route.value!=='local'&&!scene.value.trim()){status.textContent='Enter a video prompt.';video.open=true;return}
                body.set('videoRoute',route.value);body.set('videoPrompt',route.value==='local'?'':scene.value.trim());body.set('seconds',length.value);
              }else query.set('size',quality.value);
              try{v=await requestJson(endpoint(s)+'/visuals?'+query,{method:'POST',body})}
              catch(e){status.textContent=e.message;return}
              if(state.session?.id!==s.id)return;
              s.visuals.push(v);editor.remove();
              if(view.isConnected)show(v).scrollIntoView({block:'center'});
            });
            action.append(el('small',desc));formats.append(action);
          }
          editor.append(head,preview,quality,video,privacy,formats,status);node.after(editor);editor.scrollIntoView({block:'nearest'});
        }));
      };
      const paras=[...view.children].filter(n=>n.tagName==='P');
      let i=0;
      add(paras[i++],[report.headline],-2,0);
      report.abstractBlocks.forEach((b,j)=>add(paras[i++],[b],-1,j));
      const headings=[...view.querySelectorAll('h2')];
      const abstract=headings.find(h=>h.textContent==='Abstract');if(abstract)add(abstract,report.abstractBlocks,-1,-1);
      const sections=headings.slice(-report.sections.length-1,-1);
      report.sections.forEach((sec,k)=>{
        const heading=sections[k];if(!heading)return;
        add(heading,sec.blocks,k,-1);
        let next=heading.nextElementSibling;
        sec.blocks.forEach((b,j)=>{
          if(b.columns.length)return;
          while(next&&next.tagName!=='P'&&next.tagName!=='H2')next=next.nextElementSibling;
          if(next?.tagName==='P'){add(next,[b],k,j);next=next.nextElementSibling}
        });
      });
      view.append(gallery);(s.visuals||[]).forEach(show);
    }
    if(s.sources.length)explore(view,s,findings);
    view.prepend(revision(s));
  }
  return {mount(body,s,type){
    if(type==='screen')screening(body,s);
    if(type==='report')visualStudio(body.querySelector('article'),s);
  }};
})();
