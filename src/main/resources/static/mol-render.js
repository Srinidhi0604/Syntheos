(()=>{
const v=new PDBeMolstarPlugin(),root=document.getElementById('viewer');
let url,params,active=[],base=[],ligands=[],running=false,tail=Promise.resolve(),initialized=false;
const bar=document.createElement('div');
bar.style.cssText='position:fixed;top:6px;left:6px;right:6px;display:flex;flex-wrap:wrap;gap:4px;z-index:12;pointer-events:none';
document.body.append(bar);
function control(tag,label,fn){
  const el=document.createElement(tag);el.title=label;el.setAttribute('aria-label',label);
  el.style.cssText='pointer-events:auto;font:12px system-ui;border:1px solid #c7ded7;border-radius:7px;padding:5px;background:#fffffff0;color:#14594a;max-width:120px';
  if(tag==='button'){el.textContent=label;el.onclick=fn}else el.onchange=()=>fn(el.value);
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
const ligand=control('button','Ligands',()=>api.mark(ligands));
control('button','Spin',()=>api.spin(!running));
control('button','Reset',()=>api.reset());
control('button','HD PNG',async()=>{
  const shot=v.plugin.helpers.viewportScreenshot;
  shot.behaviors.values.next({...shot.values,resolution:{name:'custom',params:{width:2400,height:1800}}});
  await shot.download('Syntheos.png');
});
control('button','Controls',()=>v.canvas.toggleControls());
const queue=fn=>tail=tail.catch(console.warn).then(fn);
function query(r){
  const m=/^(-?\d+)(.*)$/.exec(String(r.resi));
  return {auth_asym_id:r.chain,auth_seq_id:Number(m[1]),pdbx_PDB_ins_code:m[2]};
}
function parse(text){
  const seen=new Set();api.rows=[];ligands=[];
  for(const s of text.split(/\r?\n/)){
    const het=s.startsWith('HETATM');
    if(!het&&(!s.startsWith('ATOM  ')||s.slice(12,16).trim()!=='CA'))continue;
    const chain=s[21]?.trim(),resi=s.slice(22,27).trim(),resn=s.slice(17,20).trim(),k=chain+':'+resi;
    if(!/^-?\d+[A-Za-z]?$/.test(resi)||seen.has(k)||['HOH','WAT','DOD'].includes(resn))continue;
    seen.add(k);(het?ligands:api.rows).push({chain,resi,resn,b:Number(s.slice(60,66))});
  }
  ligand.disabled=!ligands.length;
}
async function shade(){
  const components=v.plugin.managers.structure.hierarchy.current.structures.flatMap(s=>s.components);
  await v.plugin.managers.structure.component.updateRepresentationsTheme(components,{color:themes[colour.value]});
}
async function mark(items,zoom){
  if(!items.length){
    await v.visual.clearSelection();
    if(base.length)await v.visual.select({data:base});
    return;
  }
  const data=items.map(r=>({...query(r),color:r.color??0xf09028,opacity:1}));
  await v.visual.select({data,nonSelectedColor:0x9db8b2,nonSelectedOpacity:.25,keepColors:false,keepRepresentations:true});
  if(zoom)await v.visual.focus(data);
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
    if(url)URL.revokeObjectURL(url);
    active=[];base=[];parse(text);
    url=URL.createObjectURL(new Blob([text],{type:'text/plain'}));
    style.value=styles[look.style]?look.style:'cartoon';
    colour.value=themes[look.colour]?look.colour:'chain';
    params={customData:{url,format:'pdb'},alphafoldView:entry.source==='af'||entry.kind==='predicted',
      bgColor:{r:250,g:252,b:251},hideControls:true,hideCanvasControls:['all'],pdbeLink:false,subscribeEvents:false,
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
    await shade();
  })},
  colour(c){colour.value=themes[c]?c:'chain';base=[];return queue(async()=>{await shade();await mark(active,false)})},
  style(s){style.value=styles[s]?s:'cartoon';return queue(async()=>{
    params.visualStyle={polymer:styles[style.value]};await v.visual.update(params,true);await shade();await mark(active,true);
  })},
  spin(on){running=on;if(initialized)return v.visual.toggleSpin(on,false)},
  reset(){active=[];return queue(async()=>{await mark([],false);await v.visual.reset({camera:true})})},
  mark(items){
    active=items.flatMap(group=>Array.isArray(group.residues)?
      group.residues.map(r=>({...r,color:group.color})):group);
    const selected=active;
    return queue(()=>mark(selected,true));
  },
  tint(items){base=items.map(r=>({...query(r),color:r.color}));return queue(()=>mark([],false))},
  paint(values){return api.tint(api.rows.map(r=>{const t=Math.max(-1,Math.min(1,((values[r.resi]??50)-50)/50));return {...r,color:0xffffff-Math.round(Math.abs(t)*255)*(t>0?257:65792)}}))},
  transformCls:{zoominSelection(){const items=active.map(query);if(items.length)return queue(()=>v.visual.focus(items))}},
  image(){v.plugin.canvas3d.requestDraw(true);return root.querySelector('canvas').toDataURL('image/png')},
  dispose(){URL.revokeObjectURL(url);v.plugin?.dispose()}
};
})();
