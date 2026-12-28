// Aligned display copies only. Original residue identifiers remain in the pair objects.
const LabOverlay=(()=>{
  const add=(p,t,label,cls)=>{const e=Shell.el(t,cls,label);p.append(e);return e};
  function pdb(text,chain,letter,transform){
    const lines=[];
    for(const s of text.split(/\r?\n/)){
      if(s.startsWith('ENDMDL'))break;
      if(!s.startsWith('ATOM  ')||s[21]?.trim()!==chain||!' A1'.includes(s[16]))continue;
      const xyz=[30,38,46].map(i=>s.slice(i,i+8).trim());
      if(xyz.some(x=>!x||!Number.isFinite(+x)))continue;
      const fields=transform(xyz.map(Number)).map(v=>v.toFixed(3).padStart(8));
      if(fields.some(v=>v.length!==8))throw Error('Coordinates exceed the PDB format.');
      lines.push(s.slice(0,21)+letter+s.slice(22,30)+fields.join('')+s.slice(54,80));
    }
    return lines;
  }
  async function fit(pairs,ctx,text,chain,privateFile){
    const result=LabComparison.fit(pairs);
    if(ctx.local||privateFile)return {...result,method:'Private browser fit'};
    try{
      const display_chains=[pdb(ctx.text,ctx.chain,'A',p=>p),pdb(text,chain,'B',p=>p)];
      const res=await fetch('/api/v1/superpose',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({pairs:pairs.map(pair=>pair.map(r=>r.xyz)),display_chains}),signal:AbortSignal.timeout(20000)});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!Number.isFinite(data.rmsd)||Math.abs(data.rmsd-result.rmsd)>1e-5||data.distances.length!==pairs.length||
        data.distances.some((x,i)=>!Number.isFinite(x)||Math.abs(x-result.distances[i])>1e-4))
        throw Error('Fit disagreement');
      const transform=p=>data.translation.map((t,i)=>t+p.reduce((s,v,j)=>s+v*data.rotation[j][i],0));
      return {...result,...data,transform,method:'Biopython · checked against the browser fit'};
    }catch(e){
      if(e.message==='Fit disagreement')throw Error('The two fits disagree. Check the paired coordinates.');
      return {...result,method:'Browser fit · worker unavailable'};
    }
  }
  let host,viewer,generation=0;
  function mount(parent,ctx,text,chain,pairs,fit,select,pick){
    const ticket=++generation;
    const lookup=[new Map(),new Map()];
    pairs.forEach((pair,i)=>pair.forEach((r,j)=>lookup[j].set(r.resi,i)));
    const top=Math.max(.01,...fit.distances);
    const heat=d=>{const t=Math.min(1,d/top);return (Math.round(55+167*t)<<16)+(Math.round(149-100*t)<<8)+Math.round(190-139*t)};
    if(!host){
      host=Shell.el('div','la-overlay');
      viewer=StructureViewer.create(host,{rotate:false,browserOnly:true,onResidue:a=>host.pick?.(a)});
      new ResizeObserver(()=>{if(host.clientWidth)viewer.resize()}).observe(host);
    }
    host.pick=null;parent.append(host);host.style.visibility='hidden';
    const info=add(parent,'p','Drawing two chains…','v-help');
    const scale=add(parent,'div',null,'la-diff-scale');
    add(scale,'b','A · Reference');add(scale,'span','B · 0 Å');add(scale,'i');add(scale,'span',top.toFixed(2)+' Å');
    const actions=add(parent,'div',null,'v-row');
    const reset=add(actions,'button','Reset overlay','btn');reset.type='button';
    let ready=false;
    reset.onclick=()=>{if(ready){viewer.highlight(null);viewer.reset()}};
    const save=add(actions,'button','Download aligned PDB','btn');save.type='button';save.disabled=true;
    async function load(){
      try{
        const a=pdb(ctx.text,ctx.chain,'A',p=>p),b=pdb(text,chain,'B',fit.transform);
        if(!a.length||!b.length||a.length+b.length>99999)throw Error('Unsupported PDB size');
        const records=[...a,...b].map((line,i)=>line.slice(0,6)+String(i+1).padStart(5)+line.slice(11));
        records.splice(a.length,0,'TER');
        const file=fit.pdb||'REMARK   1 DISPLAY COPY A REFERENCE B ALIGNED. FIRST MODEL ATOM RECORDS ONLY\n'+records.join('\n')+'\nEND\n';
        save.disabled=false;save.onclick=()=>{
          const link=document.createElement('a');link.download='aligned-chains.pdb';
          link.href=URL.createObjectURL(new Blob([file],{type:'text/plain'}));link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),3000);
        };
        host.hidden=false;
        const loaded=await viewer.load({text:file,id:'PAIR',source:'pdb',kind:'experimental',colour:'chain'});
        if(!loaded||ticket!==generation)return;
        const ic=viewer.instance;
        if(ic.mol){
          await ic.tint(ic.rows.map(r=>{
            const i=lookup[1].get(String(r.resi));
            return {...r,color:r.chain==='A'?0x0c7968:i==null?0xb5bfbd:heat(fit.distances[i])};
          }));
        }else{
        const seen=new Set();
        for(const [serial,atom] of Object.entries(ic.atoms)){
          const j=atom.chain==='A'?0:1,i=lookup[j].get(String(atom.resi));
          seen.add(atom.chain);
          atom.color=atom.color.clone();atom.color.setHex(!j?0x0c7968:i==null?0xb5bfbd:heat(fit.distances[i]));
          ic.atomPrevColors[serial]=atom.color;
        }
        if(!seen.has('A')||!seen.has('B'))throw Error('One chain missing');
        ic.drawCls.draw();
        }
        ready=true;host.style.visibility='';viewer.resize();
        info.textContent='Green reference · blue to red moving chain · gray unmatched. Click either model or a spike to zoom.';
        host.pick=a=>{const i=lookup[a.chain==='A'?0:1].get(String(a.resi));if(i!=null)choose(i)};
        if(select.selectedIndex>=0)zoom(select.selectedIndex);
      }catch{
        if(ticket===generation){host.hidden=true;info.textContent='3D overlay unavailable. Use the paired distances or the trace view.'}
      }
    }
    const chart=add(parent,'canvas');chart.width=940;chart.height=226;chart.tabIndex=0;
    chart.setAttribute('aria-label','Cα displacement in angstroms by aligned pair. Use arrows and Enter.');
    const readout=add(parent,'strong',null,'la-readout');
    let cursor=0;
    function plot(i){
      cursor=i;const g=chart.getContext('2d'),n=pairs.length,x=k=>64+854*(k+.5)/n;
      const dark=document.documentElement.dataset.theme==='dark';
      g.fillStyle=dark?'#10201c':'#f5f9f8';g.fillRect(0,0,940,226);g.font='18px system-ui';g.fillStyle=dark?'#cfe3dc':'#255849';
      g.fillText('Cα displacement (Å)   /   aligned pair index',60,25);
      g.fillText(top.toFixed(2),4,56,52);g.fillText('0',30,185);
      g.fillText('1',60,213);g.fillText(n,875,213);
      const gradient=g.createLinearGradient(0,47,0,184);
      gradient.addColorStop(0,'#de3133');gradient.addColorStop(1,'#3795be');
      g.beginPath();g.moveTo(x(0),184);
      fit.distances.forEach((d,k)=>g.lineTo(x(k),184-137*d/top));
      g.lineTo(x(n-1),184);g.strokeStyle=gradient;g.lineWidth=2;g.stroke();
      g.fillStyle=gradient;g.globalAlpha=.38;g.fill();g.globalAlpha=1;
      g.strokeStyle=dark?'#e8f3ef':'#142f32';g.lineWidth=2;g.strokeRect(x(i)-3,37,6,150);
      readout.textContent='Pair '+(i+1)+' · '+select.options[i].text;
    }
    function zoom(i){
      if(!ready||ticket!==generation)return;
      const neighborhood=pairs.slice(Math.max(0,i-3),i+4).flatMap(pair=>pair.map((r,j)=>({chain:j?'B':'A',resi:r.resi})));
      viewer.highlightRange(neighborhood);viewer.instance.transformCls.zoominSelection();
      viewer.highlightRange(pairs[i].map((r,j)=>({chain:j?'B':'A',resi:r.resi})));
    }
    function choose(i){plot(i);select.selectedIndex=i;pick(pairs[i]);zoom(i)}
    const index=e=>Math.max(0,Math.min(pairs.length-1,Math.floor((e.offsetX/chart.clientWidth*940-64)*pairs.length/854)));
    chart.onpointermove=e=>plot(index(e));chart.onclick=e=>choose(index(e));
    chart.onkeydown=e=>{if(['ArrowLeft','ArrowRight','Enter'].includes(e.key)){
      e.preventDefault();choose(Math.max(0,Math.min(pairs.length-1,cursor+(e.key==='ArrowRight')-(e.key==='ArrowLeft'))));
    }};
    select.onchange=()=>choose(select.selectedIndex);
    plot(0);load();
    addEventListener('themechange',function again(){if(chart.isConnected)plot(cursor);else removeEventListener('themechange',again)});
  }
  return {fit,mount};
})();
