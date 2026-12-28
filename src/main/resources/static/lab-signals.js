// Browser-only displays of recorded values. No automatic peak assignments.
const LabSignals=(()=>{
  const colors=['#00785d','#b54920','#5366be','#9c4082','#047f9f','#7c7022','#493b88','#bc364c','#34653f','#815244','#546678','#9e5c00'];
  const add=(p,t,label,cls)=>{const el=Shell.el(t,cls,label);p.append(el);return el};
  function button(p,label,fn){
    const el=add(p,'button',label,'btn');el.type='button';el.onclick=fn;
  }
  function svg(p,t,attrs,text){
    const el=document.createElementNS('http://www.w3.org/2000/svg',t);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    if(text!=null)el.textContent=text;
    p.append(el);return el;
  }
  const fmt=v=>String(+v.toPrecision(6));
  function select(p,label,labels){
    const s=add(add(p,'label',label),'select');
    labels.forEach((name,i)=>s.add(new Option(name,i)));
    return s;
  }
  function plot(p,xs,panels,axis,ref=null){
    const first=Math.min(xs[0],ref??Infinity),last=Math.max(xs.at(-1),ref??-Infinity);
    const pad=ref==null?0:Math.max(.5,(last-first)*.08),lo=first-pad,hi=last+pad;
    const x=v=>106+625*(v-lo)/(hi-lo||1),h=panels.length*220;
    const s=svg(p,'svg',{class:'ls-plot',viewBox:'0 0 760 '+(h+62),tabindex:0,'aria-label':axis+' · arrow keys inspect readings',fill:'#34554f','font-size':17});
    panels.forEach((lines,index)=>{
      const base=index*220+205;
      let min=ref==null?Infinity:0,max=-Infinity;
      for(const line of lines)for(const value of line.values){min=Math.min(min,value);max=Math.max(max,value)}
      const y=v=>base-(v-min)*156/(max-min||1);
      svg(s,'text',{x:106,y:base-179,'font-weight':600},lines[0].unit);
      for(const v of new Set([min,(min+max)/2,max])){
        svg(s,'path',{d:'M106 '+y(v)+'h625',stroke:'#d3e5de'});
        svg(s,'text',{x:99,y:y(v)+5,'text-anchor':'end'},fmt(v));
      }
      for(const {values,color} of lines){
        const parts=[];
        for(let i=0;i<xs.length;i++){
          const a=x(xs[i]).toFixed(2),b=y(values[i]).toFixed(2);
          parts.push(ref==null?(i?'L':'M')+a+' '+b:'M'+a+' '+base+'V'+b);
        }
        svg(s,'path',{d:parts.join(''),stroke:color,'stroke-width':2.3,fill:'none'});
      }
    });
    for(let i=0;i<=4;i++)svg(s,'text',{x:106+i*625/4,y:h+11,'text-anchor':'middle'},fmt(lo+i*(hi-lo)/4));
    svg(s,'text',{x:404,y:h+43,'text-anchor':'middle'},axis);
    if(ref!=null)svg(s,'path',{d:'M'+x(ref)+' 34V205',stroke:'#ba5a32','stroke-dasharray':'5 4','stroke-width':3});
    const marker=svg(s,'path',{stroke:'#133831','stroke-width':1.5});
    const note=add(p,'p',null,'v-help');
    let cursor=0;
    function show(k){
      cursor=k;marker.setAttribute('d','M'+x(xs[k])+' 38V'+(h-15));
      note.textContent=[axis+' '+xs[k],...panels.flat().map(line=>line.label+' '+fmt(line.values[k])),
        ...(ref==null?[]:['Δ '+fmt(xs[k]-ref)+' Da'])].join(' · ');
    }
    s.onpointermove=e=>{
      const rect=s.getBoundingClientRect(),pos=(e.clientX-rect.left)*760/rect.width;
      let a=0,b=xs.length-1;
      while(a<b){const mid=(a+b)>>1;if(x(xs[mid])<pos)a=mid+1;else b=mid}
      show(a&&pos-x(xs[a-1])<x(xs[a])-pos?a-1:a);
    };
    s.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();show(Math.max(0,Math.min(xs.length-1,cursor+(e.key==='ArrowLeft'?-1:1))));
    }};
    show(0);
    return note;
  }
  function presets(box,ctx){
    const bar=add(box,'div',null,'v-row');
    for(const n of [2,4,8])button(bar,'Synthetic · '+n+' traces',()=>{
      const rows=[['Temperature',...Array.from({length:n},(_,i)=>'Channel '+(i+1)),'Scatter']];
      for(let t=0;t<=80;t++)rows.push([t,...Array.from({length:n},(_,i)=>
        (1+.1*i+.25*Math.sin(t/14+i*.5)+.003*t).toFixed(4)),(.1+.02*Math.cos(t/8)).toFixed(4)]);
      box.showTrace(rows.map(r=>r.join(',')).join('\n'),'Synthetic display example · arbitrary units');
    });
    if(ctx.rows.length){
      const counts=['W','Y'].map(a=>ctx.rows.filter(r=>r.aa===a).length);
      add(box,'p','Observed chain · W '+counts[0]+' · Y '+counts[1]+(counts.every(n=>!n)?' · No W/Y reporters in observed coordinates. Check sequence coverage.':''),'v-help');
    }
  }
  function multi(out,labels,data){
    add(out,'h4','Overlay recorded channels');
    add(out,'p','Select up to 12 measured signals or precomputed ratios. A second recorded channel can share the horizontal cursor.','v-help');
    const controls=add(out,'div',null,'v-row'),temp=select(controls,'Horizontal axis',labels),
      aux=select(controls,'Lower panel',['Off',...labels]);
    temp.selectedIndex=Math.max(0,labels.findIndex(s=>/temp/i.test(s)));
    aux.selectedIndex=1+labels.findIndex(s=>/scatter|turbidity/i.test(s));
    const keys=add(out,'div',null,'ls-keys'),panel=add(out,'div');
    function update(){
      panel.replaceChildren();
      try{
        const chosen=Array.from(keys.querySelectorAll('input:checked'),el=>+el.value);
        if(!chosen.length||chosen.length>12)throw Error('Select 1–12 signal channels.');
        const x=+temp.value;
        const line=(i,color,unit)=>({values:LabComparison.series(data,x,i,false).map(p=>p[1]),label:labels[i],color,unit});
        const sets=[chosen.map((i,j)=>line(i,colors[j],'Recorded signal'))];
        if(+aux.value)sets.push([line(+aux.value-1,'#67728e',labels[+aux.value-1])]);
        plot(panel,data.map(r=>r[x]),sets,labels[x]);
        [...keys.children].forEach(el=>{const k=chosen.indexOf(+el.firstChild.value);el.style.color=colors[k]||''});
      }catch(e){add(panel,'p',e.message,'v-help')}
    }
    function reset(){
      keys.replaceChildren();let count=0;
      labels.forEach((name,i)=>{
        if(i===+temp.value||i===+aux.value-1)return;
        const label=add(keys,'label'),check=add(label,'input');check.type='checkbox';check.value=i;
        label.append(name);check.checked=count++<12;check.onchange=update;
      });
      update();
    }
    temp.onchange=aux.onchange=reset;reset();
  }
  const shifts=[
    ['Disulfide formation',-2.016],['Methionine oxidation',15.995],
    ['N-terminal methionine cleavage',-131.20],['Acetylation',42.04]
  ];
  function matchingShifts(delta,tolerance){
    return shifts.filter(([,mass])=>Math.abs(delta-mass)<=tolerance);
  }
  function spectrum(box,ctx){
    add(box,'h3','Intact mass · observed peaks');
    add(box,'p','Enter one neutral mass per line, or paste mass,intensity pairs. Use the same mass convention for the peaks and reference.','v-help');
    const text=add(box,'textarea',null,'ls-text');text.placeholder='mass,intensity';text.rows=3;text.setAttribute('aria-label','Masses and optional intensities');
    const fields=add(box,'div',null,'v-row');
    const ref=add(add(fields,'label','Reference mass (Da)'),'input');ref.type='number';ref.step='any';ref.min='0';
    if(ctx.mass){
      ref.value=ctx.mass.toFixed(3);
      add(box,'p','Reference starts at the calculated average mass of the observed chain.','v-help');
    }
    const tolerance=add(add(fields,'label','Shift tolerance (Da)'),'input');
    Object.assign(tolerance,{type:'number',min:'.001',max:'10',step:'any',value:'.1'});
    const out=document.createElement('div');
    function render(){
      out.replaceChildren();
      try{
        if(!(ref.valueAsNumber>0))throw Error('Enter a positive reference mass.');
        const error=tolerance.valueAsNumber;
        if(!(error>=.001&&error<=10))throw Error('Enter a shift tolerance between 0.001 and 10 Da.');
        const lines=text.value.trim().split(/\r?\n/).filter(line=>line.trim());
        if(/^mass\b/i.test(lines[0]))lines.shift();
        if(!lines.length||lines.length>5000)throw Error('Use 1–5,000 peaks.');
        const points=lines.map(s=>s.trim().split(/[,;\t]/).map(v=>v.trim()?Number(v):NaN));
        const measured=points.some(r=>r.length>1);
        if(points.some(r=>r.length!==(measured?2:1)||!r.every(Number.isFinite)||r[0]<=0||r[1]<0))
          throw Error('Use positive masses and, when supplied, a nonnegative intensity for every peak.');
        points.sort((a,b)=>a[0]-b[0]);
        const label=measured?'Intensity':'Peak marker';
        plot(out,points.map(r=>r[0]),[[{values:points.map(r=>measured?r[1]:1),label,unit:label,color:colors[0]}]],'Mass (Da)',ref.valueAsNumber);
        add(out,'p','Dashed line marks the reference. Hover or use arrow keys to inspect peaks.'+
          (measured?'':' Equal heights mark positions where no intensities were supplied.'),'v-help');
        const results=add(out,'ul',null,'ls-matches');
        for(const [mass] of points){
          const delta=mass-ref.valueAsNumber,hits=matchingShifts(delta,error);
          const change=(delta>=0?'+':'')+delta.toFixed(3)+' Da';
          add(results,'li',fmt(mass)+' Da ('+change+') · '+(hits.length?hits.map(([name])=>name).join(', '):'No listed shift within tolerance'));
        }
        add(out,'p','Mass matches are candidate explanations. Confirm the mass convention and check against experimental evidence.','v-help');
      }catch(e){add(out,'p',e.message,'v-help')}
    }
    button(box,'Plot spectrum',render);box.append(out);text.oninput=ref.oninput=tolerance.oninput=()=>out.replaceChildren();
  }
  return {presets,multi,spectrum,matchingShifts};
})();
if(typeof module!=='undefined')module.exports=LabSignals;
