(()=>{
const v=new PDBeMolstarPlugin(),root=document.getElementById('viewer');
let dim=.25,url,params,active=[],base=[],ligands=[],running=false,tail=Promise.resolve(),initialized=false;
const bar=document.createElement('div');
bar.style.cssText='position:fixed;top:6px;left:6px;right:6px;display:flex;flex-wrap:wrap;gap:4px;z-index:12;pointer-events:none';
document.body.append(bar);
const status=document.createElement('output');
status.setAttribute('role','status');
status.style.cssText='position:fixed;bottom:6px;left:6px;right:6px;z-index:12;pointer-events:none;font:12px system-ui;color:var(--fg)';
document.body.append(status);
function report(message){
  status.textContent=message;
  status.style.background=message?'var(--panel)':'transparent';
}
function control(tag,label,fn){
  const el=document.createElement(tag);el.title=label;el.setAttribute('aria-label',label);
  el.disabled=true;
  el.style.cssText='pointer-events:auto;font:12px system-ui;border:1px solid var(--edge);border-radius:7px;padding:5px;background:var(--panel);color:var(--fg);cursor:pointer;max-width:120px';
  const invoke=async()=>{
    try{await fn(el.value)}
    catch(error){console.warn('Molstar '+label,error);report(label+' could not finish. Try again.')}
  };
  if(tag==='button'){el.type='button';el.textContent=label;el.onclick=invoke}else el.onchange=invoke;
  bar.append(el);return el;
}
function menu(label,values,fn){
  const s=control('select',label,fn);
  for(const [key,name] of Object.entries(values))s.add(new Option(name,key));
  return s;
}
const styles={cartoon:'cartoon',surface:'molecular-surface',sticks:'ball-and-stick'};
const themes={chain:'chain-id','secondary structure':'secondary-structure',confidence:'plddt-confidence',rainbow:'sequence-id',factor:'uncertainty'};
const style=menu('Representation',{cartoon:'Cartoon',surface:'Surface',sticks:'Ball-and-stick'},s=>api.style(s));
const colour=menu('Color by',{chain:'Chain','secondary structure':'Secondary structure',factor:'B-factor',confidence:'pLDDT',rainbow:'Rainbow'},c=>api.colour(c));
const ligand=control('button','Ligands',()=>focusLigands());
const ligandChoice=control('select','Deposited ligand',key=>focusLigands(key));
ligandChoice.hidden=true;
function focusLigands(key){
  ligandChoice.value=key??'all';
  const items=key&&key!=='all'?[ligands[Number(key)]]:ligands;
  report(items.length===1?ligandLabel(items[0]):items.length+' deposited non-water residues');
  return api.mark(items);
}
const spin=control('button','Spin',()=>api.spin(!running));
spin.setAttribute('aria-pressed','false');
control('button','Reset',()=>{report('');return api.reset()});
const snapshot=control('button','HD PNG',async()=>{
  snapshot.disabled=true;
  report('Preparing 2400 × 1800 PNG…');
  try{
    // Yield to the frame so the toolbar can show progress before the renderer starts.
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    await queue(async()=>{
      const shot=v.plugin.helpers.viewportScreenshot;
      const previous=shot.values;
      shot.behaviors.values.next({...previous,resolution:{name:'custom',params:{width:2400,height:1800}}});
      try{await shot.download('Syntheos.png')}
      finally{shot.behaviors.values.next(previous)}
    });
    report('');
  }finally{snapshot.disabled=false}
});
control('button','Controls',()=>v.canvas.toggleControls());
// The page that frames this viewer owns the theme. Follow it, also while a structure is open.
const night=()=>parent.document.documentElement.dataset.theme==='dark';
const ground=()=>night()?{r:16,g:30,b:27}:{r:250,g:252,b:251};
function theme(){
  const dark=night(),page=document.documentElement.style;
  page.setProperty('--fg',dark?'#cfe3dc':'#14594a');
  page.setProperty('--panel',dark?'#16271ff0':'#fffffff0');
  page.setProperty('--edge',dark?'#2f4a43':'#c7ded7');
  page.background=document.body.style.background=dark?'#101e1b':'#fafcfb';
  const c=ground();
  if(initialized)v.plugin.canvas3d.setProps({renderer:{backgroundColor:c.r*65536+c.g*256+c.b}});
}
theme();
parent.addEventListener('themechange',theme);
addEventListener('pagehide',()=>parent.removeEventListener('themechange',theme));
const queue=fn=>tail=tail.catch(console.warn).then(fn);
function query(r){
  const m=/^(-?\d+)(.*)$/.exec(String(r.resi));
  return {auth_asym_id:r.chain,auth_seq_id:Number(m[1]),pdbx_PDB_ins_code:m[2]};
}
const ligandLabel=r=>r.resn+' · '+(r.chain?'chain '+r.chain+' · ':'')+r.resi;
function parse(text){
  const seen=new Set();api.rows=[];ligands=[];
  api.rows.ranges=[];api.rows.bonds=[];
  for(const s of text.split(/\r?\n/)){
    const at=(i,j)=>s.slice(i-1,j).trim();
    const type=at(1,6);
    if(type==='HELIX'||type==='SHEET'){
      const helix=type==='HELIX';
      api.rows.ranges.push({type,chain:helix?at(20,20):at(22,22),start:helix?at(22,26):at(23,27),end:at(34,38)});
    }
    if(type==='SSBOND')api.rows.bonds.push([at(16,16)+':'+at(18,22),at(30,30)+':'+at(32,36)]);
    const het=s.startsWith('HETATM');
    if(!het&&(!s.startsWith('ATOM  ')||s.slice(12,16).trim()!=='CA'))continue;
    const chain=s[21]?.trim(),resi=s.slice(22,27).trim(),resn=s.slice(17,20).trim(),k=chain+':'+resi;
    if(!/^-?\d+[A-Za-z]?$/.test(resi)||seen.has(k)||['HOH','WAT','DOD'].includes(resn))continue;
    seen.add(k);(het?ligands:api.rows).push({chain,resi,resn,b:Number(s.slice(60,66))});
  }
  ligandChoice.replaceChildren(new Option('All ligands','all'));
  ligands.forEach((r,i)=>ligandChoice.add(new Option(ligandLabel(r),String(i))));
  ligandChoice.hidden=ligands.length<2;
}
async function shade(){
  const components=v.plugin.managers.structure.hierarchy.current.structures.flatMap(s=>s.components);
  await v.plugin.managers.structure.component.updateRepresentationsTheme(components,{color:themes[colour.value]});
}
// Mol* schedules focus/reset on the next render. A subsequent directive must
// read the final camera, not an intermediate frame of the previous animation.
async function settled(){
  const camera=v.plugin.canvas3d.camera,deadline=performance.now()+2200;
  const frame=()=>new Promise(requestAnimationFrame);
  await frame();await frame();
  while(camera.transition.inTransition&&performance.now()<deadline)await frame();
}
async function mark(items,zoom){
  if(!items.length){
    await v.visual.clearSelection();
    if(base.length)await v.visual.select({data:base});
    return;
  }
  const data=items.map(r=>({...query(r),color:r.color??0xf09028,opacity:1}));
  await v.visual.select({data,nonSelectedColor:0x9db8b2,nonSelectedOpacity:dim,keepColors:false,keepRepresentations:true});
  if(zoom){await v.visual.focus(data);await settled()}
}
function wire(){
  for(const type of ['click','hover'])v.events[type].subscribe(d=>{
    if(d?.auth_seq_id==null)return;
    const chain=d.auth_asym_id??'',resi=String(d.auth_seq_id)+(d.pdbx_PDB_ins_code||''),resn=d.auth_comp_id||d.label_comp_id;
    parent.postMessage({type,chainId:chain,residueNumber:d.auth_seq_id,residueName:resn,chain,resi,resn},location.origin);
    if(type==='click')api.pick?.({chain,resi,resn},shift);
  });
}
let shift=false;
document.addEventListener('pointerdown',e=>shift=e.shiftKey,true);
const api=window.mol={mol:true,rows:[],plugin:v,
  load(text,entry,look){return queue(async()=>{
    for(const control of bar.children)control.disabled=true;
    report('');
    if(url)URL.revokeObjectURL(url);
    dim=.25;active=[];base=[];parse(text);
    api.entry={id:entry.id,source:entry.source};
    url=URL.createObjectURL(new Blob([text],{type:'text/plain'}));
    style.value=styles[look.style]?look.style:'cartoon';
    colour.value=themes[look.colour]?look.colour:'chain';
    params={customData:{url,format:'pdb'},alphafoldView:entry.source==='af'||entry.kind==='predicted',
      bgColor:ground(),hideControls:true,hideCanvasControls:['all'],pdbeLink:false,subscribeEvents:false,
      visualStyle:{polymer:styles[style.value]}};
    if(!initialized){
      const done=new Promise(resolve=>{const sub=v.events.loadComplete.subscribe(ok=>{sub.unsubscribe();resolve(ok)})});
      await v.render(root,params);
      if(!await done)throw Error('Molstar could not load these coordinates.');
      initialized=true;wire();
      const canvas=v.plugin.canvas3d;
      canvas.setProps({postprocessing:{outline:{name:'on',params:{scale:1,threshold:.33,color:0x344d48,includeTransparent:true}},
        occlusion:{name:'on',params:{...canvas.props.postprocessing.occlusion.params,samples:16,radius:5,bias:.8,blurKernelSize:15,resolutionScale:1,color:0x000000,transparentThreshold:.4,multiScale:{name:'off',params:{}}}}}});
    }else if(!await v.visual.update(params,true))throw Error('Molstar load failed');
    theme();await shade();
    for(const control of bar.children)control.disabled=false;
    ligand.disabled=!ligands.length;
  })},
  colour(c){colour.value=themes[c]?c:'chain';base=[];return queue(async()=>{await shade();await mark(active,false)})},
  style(s){style.value=styles[s]?s:'cartoon';return queue(async()=>{
    const camera=v.plugin.canvas3d.camera.getSnapshot();
    params.visualStyle={polymer:styles[style.value]};await v.visual.update(params,true);await shade();await mark(active,false);
    v.plugin.canvas3d.requestCameraReset({snapshot:camera,durationMs:0});
    await v.visual.toggleSpin(running,false);
  })},
  get ligands(){return ligands},
  async capture(){
    await tail;
    return {active,dim,running,style:style.value,colour:colour.value,camera:v.plugin.canvas3d.camera.getSnapshot()};
  },
  async restore(s){
    dim=s.dim;
    if(style.value!==s.style)await api.style(s.style);
    if(colour.value!==s.colour)await api.colour(s.colour);
    active=s.active;
    await queue(()=>mark(active,false));
    v.plugin.canvas3d.requestCameraReset({snapshot:s.camera,durationMs:0});
    await api.spin(s.running);
  },
  opacity(value){dim=value;return queue(()=>mark(active,false))},
  spin(on){running=on;spin.setAttribute('aria-pressed',String(on));if(initialized)return v.visual.toggleSpin(on,false)},
  reset(){active=[];return queue(async()=>{await mark([],false);await v.visual.reset({camera:true});await settled()})},
  zoom(factor){
    return queue(async()=>{
      const canvas=v.plugin.canvas3d,s=canvas.camera.getSnapshot();
      const position=s.position.map((p,i)=>s.target[i]+(p-s.target[i])/factor);
      canvas.camera.setState({position,radius:s.radius/factor},180);
      canvas.requestDraw(true);
      await settled();
    });
  },
  mark(items,focus=true){
    active=items.flatMap(group=>Array.isArray(group.residues)?
      group.residues.map(r=>({...r,color:group.color})):group);
    const selected=active;
    return queue(()=>mark(selected,focus));
  },
  tint(items){base=items.map(r=>({...query(r),color:r.color}));return queue(()=>mark([],false))},
  paint(values){return api.tint(api.rows.map(r=>{const t=Math.max(-1,Math.min(1,((values[r.resi]??50)-50)/50));return {...r,color:0xffffff-Math.round(Math.abs(t)*255)*(t>0?257:65792)}}))},
  transformCls:{zoominSelection(){const items=active.map(query);if(items.length)return queue(()=>v.visual.focus(items))}},
  image(){v.plugin.canvas3d.requestDraw(true);return root.querySelector('canvas').toDataURL('image/png')},
  dispose(){URL.revokeObjectURL(url);v.plugin?.dispose()}
};
})();
