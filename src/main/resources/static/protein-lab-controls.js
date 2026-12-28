// Interactive views of one observed chain. Filters never rewrite the coordinate model.
const LabDisplay=(()=>{
  'use strict';
  const labels=['Sequence profile','Charge comparison','Distance ruler','Coordinate profile','Residue distribution'];
  const names=['All residues','Cysteines','Lysines','Tyrosines','Aromatics W/Y','Recorded SSBOND','Pinned regions'];
  const scopes=['Whole chain','Pinned regions','Outside pins','Recorded helices','Recorded sheets'];
  const aa=r=>r.aa+r.resi;
  const digits=x=>Number(x.toFixed(2));
  const signed=x=>(x>0?'+':'')+x.toFixed(3);
  function limits(values){
    const ok=values.filter(Number.isFinite);
    if(!ok.length)return null;
    const min=Math.floor(Math.min(...ok)),max=Math.ceil(Math.max(...ok));
    return {min,max:max===min?min+1:max,start:Math.round((min+max)*5)/10};
  }
  function settings(v,rows,kind){
    const [a,b,c,d,e]=labels.map((_,i)=>v.display?.[i]||{});
    const clamp=(x,min,max,fallback)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):fallback;
    const valid=(x,options)=>options.includes(x)?x:options[0];
    const bounds=limits(rows.map(r=>r.b));
    const ruler=Array.isArray(c.ruler)&&c.ruler.length===2&&c.ruler.every(n=>rows.some(r=>r.resi===n))?c.ruler:null;
    const end=Math.max(1,rows.length),start=clamp(Math.round(a.start),1,end,1);
    const scale=valid(a.scale,LabMath.scaleNames),[min,max]=LabMath.scaleRange(scale);
    return [
      {scale,width:valid(a.width,[7,5,9,11,13,15,17,19,21]),cut:clamp(a.cut,min,max,0.5),start,end:clamp(Math.round(a.end),start,end,end)},
      {reference:clamp(b.reference,3,11,6)},
      {radius:clamp(c.radius,4,15,6),contact:clamp(c.contact,3.5,10,6),ruler},
      {cut:bounds?clamp(d.cut,bounds.min,bounds.max,bounds.start):0,below:typeof d.below==='boolean'?d.below:kind==='af'},
      {group:valid(e.group,names),scope:valid(e.scope,scopes)}
    ];
  }
  function distribution(rows,pinned,s){
    const group=[()=>true,r=>r.aa==='C',r=>r.aa==='K',r=>r.aa==='Y',r=>'WY'.includes(r.aa),r=>r.bond,r=>pinned.has(r)];
    const scope=[()=>true,r=>pinned.has(r),r=>!pinned.has(r),r=>r.ss==='HELIX',r=>r.ss==='SHEET'];
    const subset=rows.filter(scope[scopes.indexOf(s.scope)]);
    return {subset,groups:group.map(fn=>subset.filter(fn))};
  }
  function profileView(rows,s){
    const values=LabMath.profile(rows,s.width,s.scale).map((n,i)=>i+1<s.start||i+1>s.end?null:n);
    return {values,...LabMath.filter(rows,values,s.cut)};
  }
  function summary(v,rows,kind,stats,pinned){
    if(!rows.length)return [];
    const [a,b,c,d,e]=settings(v,rows,kind);
    const profile=profileView(rows,a),coord=LabMath.filter(rows,rows.map(r=>r.b),d.cut,d.below);
    const {groups,subset}=distribution(rows,pinned,e);
    const points=c.ruler?.map(n=>rows.find(r=>r.resi===n));
    const span=points&&LabMath.distance(...points);
    const field=kind==='af'?'AlphaFold pLDDT':kind==='local'?'Local B column':'Mean ATOM B-factor';
    return [
      a.scale+' / window '+a.width+' / '+aa(rows[a.start-1])+' to '+aa(rows[a.end-1])+' / '+profile.hits.length+' of '+profile.count+' window centres above '+a.cut,
      stats?'Reference pH '+b.reference+' to pH '+v.ph+' / theoretical charge change '+signed(stats.charge(v.ph)-stats.charge(b.reference)):'Charge unavailable for this chain',
      'C-alpha viewing radius '+c.radius+' \u00c5 / inter-chain display cutoff '+c.contact+' \u00c5 in this file'+
        (span!=null?' / '+points.map(aa).join(' to ')+' / '+span.toFixed(2)+' \u00c5':''),
      field+' / '+coord.hits.length+' of '+coord.count+' '+(d.below?'below ':'above ')+d.cut+' ('+coord.percent+')',
      e.scope+' / '+e.group+' / '+groups[names.indexOf(e.group)].length+' of '+subset.length+' observed residues'
    ];
  }
  function create({host,stage,v,rows,kind,stats,pinned,multi,chart,add,block,button,msg,touch,select,choose,overlay,reset}){
    const s=settings(v,rows,kind)[stage];
    const box=block(host,labels[stage]);box.classList.add('lab-live');
    const heading=box.querySelector('h3');
    heading.classList.add('live-heading');
    button(heading,'Reset controls',reset);
    const field=(parent,label)=>{
      const el=add(parent,'label',null,'live-field');add(el,'span',label);return el;
    };
    const pair=p=>add(p,'div',null,'live-pair');
    const note=()=>add(box,'div',null,'live-note');
    function save(){
      v.display={...v.display,[stage]:{...s}};touch();
    }
    function slider(parent,label,value,min,max,step,change,format=String){
      const wrap=field(parent,label),readout=add(wrap,'b',format(value)),input=add(wrap,'input');
      Object.assign(input,{type:'range',min,max,step,value});
      input.setAttribute('aria-label',label);
      function sync(){readout.textContent=format(+input.value);input.setAttribute('aria-valuetext',readout.textContent)}
      sync();
      input.oninput=()=>{sync();change(+input.value);save()};
      input.setDisplay=n=>{input.value=n;sync()};
      return input;
    }
    function menu(parent,label,value,options,change){
      const select=add(field(parent,label),'select');
      select.setAttribute('aria-label',label);
      for(const item of options)select.add(new Option(item,item));
      select.value=value;
      select.onchange=()=>{change(select.value);save()};
      return select;
    }
    const reveal=items=>select(items,true);
    function result(parent,found,caption){
      parent.replaceChildren();
      add(parent,'strong',found.count?found.hits.length+' / '+found.count+'  \u00b7  '+found.percent:'No values');
      add(parent,'span',caption);
      button(parent,'Show in 3D',()=>reveal(found.hits)).disabled=!found.hits.length;
    }
    if(stage===0){
      const grid=pair(box);
      menu(grid,'Scale',s.scale,LabMath.scaleNames,value=>{
        s.scale=value;
        const [min,max]=LabMath.scaleRange(value);
        cut.min=min;cut.max=max;
        const range=limits(profileView(rows,s).values);
        cut.setDisplay(range?.start??0);
        s.cut=Number(cut.value);draw(true);
      });
      slider(grid,'Window',s.width,5,21,2,n=>{s.width=n;draw(true)},n=>n+' residues');
      const plot=add(box,'div'),caption=note();
      const cut=slider(box,'Peak threshold',s.cut,...LabMath.scaleRange(s.scale),.01,n=>{s.cut=n;draw(true)},n=>n.toFixed(2));
      const range=pair(box);
      const fmt=n=>aa(rows[n-1]);
      const first=slider(range,'First position',s.start,1,rows.length,1,n=>{
        s.start=n;if(n>s.end){s.end=n;last.setDisplay(n)}draw(true);
      },fmt);
      const last=slider(range,'Last position',s.end,1,rows.length,1,n=>{
        s.end=n;if(n<s.start){s.start=n;first.setDisplay(n)}draw(true);
      },fmt);
      function draw(live){
        const f=profileView(rows,s);
        plot.replaceChildren();
        const direction=s.scale==='Hopp-Woods'?'Higher values indicate greater hydrophilicity.':'Higher values indicate greater hydrophobicity.';
        chart(s.scale,f.values,i=>aa(rows[i]),i=>reveal(rows.slice(i-(s.width-1)/2,i+(s.width+1)/2)),
          direction+' The range filters window centres. Sequence gaps are blank.',null,{parent:plot,threshold:s.cut});
        result(caption,f,'Window centres above '+s.cut.toFixed(2));
        if(live||v.display?.[stage])select(f.hits);
      }
      draw(false);
      msg(box,'The range changes the display only. Surface exposure cannot be inferred from this curve alone.');
    }
    if(stage===1&&stats){
      const values=Array.from({length:101},(_,i)=>stats.charge(2+i/10));
      const move=chart('Net charge vs. pH',values,i=>'pH '+(2+i/10).toFixed(1),i=>{
        ph.value=2+i/10;ph.oninput();
      },'Theoretical sequence estimate using EMBOSS pKa values. Folded-state shifts are omitted. Shading shows pI \u00b1 1.0.',(stats.pi-2)*10,{parent:box});
      const grid=pair(box),fmt=n=>n.toFixed(1);
      const ph=slider(grid,'Explore pH',v.ph,3,11,.1,n=>{v.ph=n;draw()},fmt);
      const ref=slider(grid,'Reference pH',s.reference,3,11,.1,n=>{s.reference=n;draw()},fmt);
      const out=add(ph.parentNode,'output'),base=add(ref.parentNode,'output');
      const caption=note();
      function draw(){
        const left=stats.charge(s.reference),right=stats.charge(v.ph);
        move((v.ph-2)*10);move.compare((s.reference-2)*10);
        out.textContent='Net charge '+right.toFixed(3);
        base.textContent='Net charge '+left.toFixed(3);
        caption.replaceChildren();add(caption,'strong','\u0394 charge '+signed(right-left));
        add(caption,'span','Distance from pI '+Math.abs(v.ph-stats.pi).toFixed(3));
        button(caption,'Set reference',()=>{ref.value=ph.value;ref.oninput()});
      }
      draw();
      const ends=add(box,'div',null,'v-row');
      button(ends,'First observed residue',()=>reveal([rows[0]]));
      button(ends,'Last observed residue',()=>reveal([rows.at(-1)]));
      msg(box,'The dashed marker shows the reference. Both readings use the same observed chain.');
    }
    if(stage===2){
      let selected=[];
      const grid=multi?pair(box):box;
      const fmt=n=>n.toFixed(1)+' \u00c5';
      slider(grid,'Viewing radius',s.radius,4,15,.5,n=>{s.radius=n;draw()},fmt);
      if(multi)slider(grid,'Inter-chain cutoff',s.contact,3.5,10,.5,n=>{s.contact=n;contacts()},fmt);
      const caption=note(),detail=msg(box,''),contactInfo=msg(box,'');
      const cells=Array.from(host.querySelectorAll('[data-index]'));
      const saved=add(box,'div',null,'v-row');
      function showSaved(){
        saved.replaceChildren();
        if(!s.ruler)return;
        const [a,b]=s.ruler.map(n=>rows.find(r=>r.resi===n));
        button(saved,'Show span '+aa(a)+' to '+aa(b),()=>reveal(rows.slice(a.index,b.index+1)));
        button(saved,'Forget span',()=>{s.ruler=null;save();showSaved()});
      }
      showSaved();
      function contacts(){
        if(!multi)return;
        let count=0;
        rows.forEach((r,i)=>{
          const near=r.nearestChain<=s.contact;
          cells[i].classList.toggle('contact',near);
          if(near)count++;
        });
        contactInfo.textContent=count+' residues with a C\u03b1 from another chain within '+fmt(s.contact)+' in this coordinate file. Violet borders mark these positions.';
      }
      function draw(){
        const origin=selected[0],end=selected.at(-1);
        caption.replaceChildren();detail.textContent='';
        if(!origin?.xyz){
          caption.textContent=origin?'Missing C\u03b1 coordinates at this position.':'Choose a residue on the ribbon or 3D view. Shift-select a second point to measure the span.';
          overlay(selected);return;
        }
        const shell=rows.filter(r=>r!==origin&&r.xyz&&LabMath.distance(origin,r)<=s.radius);
        add(caption,'strong',aa(origin)+' \u00b7 '+shell.length+' nearby');
        add(caption,'span','Within '+fmt(s.radius)+' on this chain');
        if(origin!==end){
          const d=LabMath.distance(origin,end);
          add(caption,'b',aa(origin)+' to '+aa(end)+' / '+(d==null?'unavailable':d.toFixed(2)+' \u00c5'));
          if(d!=null)button(caption,'Keep span',()=>{s.ruler=[origin.resi,end.resi];save();showSaved()});
        }
        detail.textContent='Straight-line C\u03b1 distances. The yellow outline includes the viewing radius. Only the selected ribbon range is annotated.';
        overlay([...new Set([...selected,...shell])]);
      }
      contacts();
      return items=>{selected=items;draw()};
    }
    if(stage===3){
      const values=rows.map(r=>r.b),bounds=limits(values);
      if(!bounds){msg(box,'No B-column values recorded for this chain.');return}
      const af=kind==='af',title=af?'AlphaFold pLDDT':kind==='local'?'Local file / Mean ATOM B column':'Mean ATOM B-factor / \u00c5\u00b2';
      const grid=pair(box);
      menu(grid,'Show values',s.below?'Below':'Above',['Above','Below'],n=>{s.below=n==='Below';draw(true)});
      slider(grid,af?'pLDDT cutoff':'B-column cutoff',s.cut,bounds.min,bounds.max,.1,n=>{s.cut=n;draw(true)},n=>n.toFixed(1));
      const plot=add(box,'div'),caption=note();
      function draw(live){
        const found=LabMath.filter(rows,values,s.cut,s.below);
        plot.replaceChildren();
        chart(title,values,i=>aa(rows[i]),i=>choose(i,false),
          af?'Lower values indicate lower local model confidence.':kind==='local'?'Read the B column according to your file documentation.':'Mean per residue across recorded ATOM values. Interpretation depends on the experiment.',
          null,{parent:plot,threshold:s.cut,below:s.below});
        result(caption,found,'Recorded values '+(s.below?'below ':'above ')+s.cut.toFixed(1));
        if(live||v.display?.[stage])select(found.hits);
      }
      draw(false);
    }
    if(stage===4){
      const grid=pair(box);
      const group=menu(grid,'Residue group',s.group,names,value=>{s.group=value;draw(true)});
      menu(grid,'Compare within',s.scope,scopes,value=>{s.scope=value;draw(true)});
      const bars=add(box,'div',null,'live-bars'),caption=note(),detail=msg(box,'');
      const panel=block(host,'Current view across five stages');
      function draw(live){
        const {groups,subset}=distribution(rows,pinned,s),selected=groups[names.indexOf(s.group)];
        bars.replaceChildren();
        names.forEach((name,i)=>{
          const list=groups[i],active=name===s.group;
          const btn=button(bars,'',()=>{
            group.value=name;s.group=name;save();draw(true);
          });
          btn.setAttribute('aria-pressed',String(active));
          add(btn,'span',name);
          const track=add(btn,'span',null,'live-track');
          add(track,'span').style.width=(subset.length?100*list.length/subset.length:0)+'%';
          add(btn,'b',list.length);
        });
        result(caption,{hits:selected,count:subset.length,percent:subset.length?digits(100*selected.length/subset.length)+'%':''},s.group+' / '+s.scope);
        detail.textContent=!subset.length?'This group has no recorded positions. Check the annotations and structure headers.':
          'Groups may overlap. Counts describe the loaded coordinates only. Accessibility and labeling performance are unverified.';
        if(live||v.display?.[stage])select(selected);
        if(live)panel.querySelector('.live-summary:last-child span').textContent=
          s.scope+' / '+s.group+' / '+selected.length+' of '+subset.length+' observed residues';
      }
      draw(false);
      summary(v,rows,kind,stats,pinned).forEach((text,i)=>{
        const item=add(panel,'div',null,'live-summary');
        add(item,'b','0'+(i+1));add(item,'span',text);
      });
    }
  }
  return {create,settings,summary,profileView,distribution,labels};
})();
if(typeof module!=='undefined')module.exports=LabDisplay;
