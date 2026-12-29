/* Shared 3D viewer around iCn3D, used by the report pane (structure-pane.js) and the Protein structures page (proteins.js).
   iCn3D runs in its own same-origin iframe (/structure-viewer.html) because agent-workspace.js owns the global `$`, which iCn3D needs for jQuery.
   One iCn3D instance per viewer, reused for every structure (docs/icn3d-structure-pane.md, D11): building a new instance per protein
   leaked WebGL contexts until the browser warned about "too many active contexts". */
(function(){
'use strict';
const V='/vendor/icn3d/';
const COLOURS={confidence:'confidence','secondary structure':'secondary structure',chain:'chain',rainbow:'spectrum'};
const STYLES={cartoon:{proteins:'ribbon',surface:'nothing'},sticks:{proteins:'stick',surface:'nothing'},surface:{proteins:'ribbon',surface:'molecular surface'}};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const FIRST_COMMAND='load structure|||{"factor":1,"mouseChange":{"x":0,"y":0},"quaternion":{"_x":0,"_y":0,"_z":0,"_w":1}}';
let webgl;
const hasWebGL=()=>{ // The probe context is freed at once.
  if(webgl===undefined){const c=document.createElement('canvas'),gl=c.getContext('webgl2')||c.getContext('webgl');webgl=!!gl;gl?.getExtension('WEBGL_lose_context')?.loseContext()}
  return webgl;
};
// NMR entries hold an ensemble of models; draw only the first, so the picture and the residue list are one structure.
const firstModel=text=>{const end=text.search(/^ENDMDL/m);return end<0?text:text.slice(0,end)+'ENDMDL\nEND\n'};
const fail=(code,message)=>Object.assign(new Error(message||code),{code});
// Where a structure's text comes from: an offline file when the entry has one, otherwise our server (which asks RCSB or AlphaFold DB).
const fileUrl=e=>e.file||`/api/structures/file/${e.source}/${encodeURIComponent(e.id)}.pdb`;
async function fetchText(url,signal){
  let r;try{r=await fetch(url,{signal})}catch{throw fail('file','The structure service could not be reached')}
  if(!r.ok)throw fail('file',r.status===404?'This entry has no downloadable file':'The structure service did not answer');
  return r.text();
}
// Predicted models are read by confidence; measured ones by secondary structure.
const defaultColour=kind=>kind==='predicted'?'confidence':'secondary structure';
let catalogLoad;
const catalog=()=>catalogLoad||=fetch('/data/structures.json').then(r=>{if(!r.ok)throw new Error('catalog');return r.json()}).catch(e=>{catalogLoad=null;throw e});

function create(host,options={}){
  let frame=null,frameLoad=null,ui=null,token=0,queue=Promise.resolve(),paused=false,wanted=options.rotate!==false,blobUrl=null,resizeTimer,saved=null; // saved: the B-factors that paint() replaced
  const icn=()=>ui?.icn3d;
  // The viewer draws on white by day and on black by night; blending removes that ground, so the page's own shows through.
  const night=()=>document.documentElement.dataset.theme==='dark';
  let tint='';
  function blend(){
    const page=frame?.contentDocument;if(!page?.body)return;
    frame.style.mixBlendMode=night()?'screen':'multiply';
    page.documentElement.style.background=page.body.style.background=night()?'#000':'#fff';
  }
  async function ground(i){
    try{const c=i.icn3dui.parasCls.ssColors;c.helix.setHex(0xd2553a);c.sheet.setHex(night()?0x70d2c2:0x14625c);c.coil.setHex(0x8fa39a)}catch{} // secondary-structure colours that read on either ground
    blend();await i.setOptionCls.setOption('background',night()?'black':'white');
  }
  addEventListener('themechange',async()=>{blend();const i=icn();if(i?.cam){await ground(i);if(tint)await i.setOptionCls.setOption('color',tint)}});
  const rotating=()=>wanted&&!paused&&!reduced.matches&&!document.hidden;

  function loadFrame(){return frameLoad||=new Promise((resolve,reject)=>{
    frame=document.createElement('iframe');frame.title='3D structure';
    frame.src='/structure-viewer.html'+(options.browserOnly?'?browser-only':'');
    if(new URLSearchParams(location.search).get('engine')==='icn3d')frame.src+=(options.browserOnly?'&':'?')+'engine=icn3d';
    frame.onload=()=>{const w=frame.contentWindow;if(w.mol){w.mol.pick=options.onResidue;resolve(w);return}blend();if(w.icn3d){
      if(options.browserOnly){
        // The vendored parser normally posts coordinates to DSSP when headers are absent.
        // Limit the override to this viewer's isolated iframe. Keep unassigned regions unassigned.
        const parser=w.icn3d.PdbParser?.prototype;
        if(!parser?.loadPdbDataRender)return reject(fail('viewer','Private rendering unavailable'));
        parser.applyCommandDssp=function(append){return this.loadPdbDataRender(append)};
      }
      w.alert=msg=>console.warn('iCn3D:',msg);w.open=()=>null;resolve(w)}else{frameLoad=null;frame.remove();reject(fail('viewer','The 3D viewer could not start'))}};
    host.append(frame)})}

  // Release the renderer's WebGL context before a new instance is made.
  function free(w){
    if(!ui)return;
    const canvas=w.document.querySelector('canvas'),gl=canvas&&(canvas.getContext('webgl2')||canvas.getContext('webgl'));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();w.document.getElementById('viewer').replaceChildren();ui=null;
  }
  async function applyLook(i,look){
    await ground(i);
    await i.setOptionCls.setOption('color',tint=COLOURS[look.colour]||'secondary structure');
    const s=STYLES[look.style]||STYLES.cartoon;
    await i.setOptionCls.setOption('proteins',s.proteins);await i.setOptionCls.setOption('surface',s.surface);
  }
  // Clears iCn3D's state and parses the new text into the live instance.
  async function loadInPlace(i,text,look){
    const first=i.commands[0]||FIRST_COMMAND;
    i.init();i.resetConfig?.();i.bInputfile=true;i.InputfileData=text;i.InputfileType='pdb';i.bAddCommands=true;
    const d=i.drawCls,real=d.draw.bind(d);
    d.draw=(...a)=>{if(!i.commands.length)i.commands.push(first);return real(...a)}; // draw() reads the last command, and init() empties the list
    try{
      await i.pdbParserCls.loadPdbData(text);
      // A new instance puts the camera 3 x the structure size away. Here it would keep the previous structure's distance, so set it again.
      // Not setCamera(): that also builds new mouse controls on every load.
      i.cam.position.setLength(i.maxD*(i.camMaxDFactor||3));
      await applyLook(i,look);
    }finally{delete d.draw}
  }

  /** Show one structure, given either PDB `text` or a `source` ('pdb' or 'af') and `id` (with an optional offline `file`), and its `kind`
   *  ('predicted' or 'experimental'), which sets the default colour. `colour` and `style` override the defaults.
   *  Resolves with {text} (the whole file as downloaded) when drawn, or undefined if a newer call replaced this one.
   *  Rejects with an Error whose `code` is webgl, file, viewer, timeout, empty or load. */
  let download;
  function cancelDownload(){
    download?.abort();
    download=null;
  }
  function load(entry){
    cancelDownload();
    const mine=++token;saved=null;
    queue=queue.catch(()=>undefined).then(()=>mine===token?render(entry,mine):undefined);
    return queue;
  }
  async function render(entry,mine){
    if(!hasWebGL())throw fail('webgl','WebGL is turned off in this browser');
    const look={colour:entry.colour||defaultColour(entry.kind),style:entry.style||'cartoon'};
    let text=entry.text;
    if(options.browserOnly&&!text)throw fail('empty','Private previews require local coordinates');
    // The frame and public coordinates are independent. Keep GPU work serialized.
    let w;
    if(text==null){
      const controller=download=new AbortController();
      const timer=setTimeout(()=>controller.abort(),30000);
      try{
        const [frameWindow,result]=await Promise.all([
          loadFrame(),fetchText(fileUrl(entry),controller.signal).then(value=>({value}),error=>({error}))
        ]);
        if(mine!==token)return;
        w=frameWindow;
        if(result.error&&(entry.file||w.mol))throw result.error;
        text=result.value;
      }finally{
        clearTimeout(timer);controller.abort();
        if(download===controller)download=null;
      }
    }else w=await loadFrame();
    if(mine!==token)return;
    // A model file with no HELIX or SHEET records draws as bare coil, because the vendored parser's DSSP fallback
    // posts the coordinates to NCBI, which connect-src forbids. Work the assignment out here instead, from this
    // file's own backbone. It is COMPUTED, not deposited: `computedSecondary` tells the caller to label it, and the
    // text handed back to the caller stays exactly as downloaded, so no saved record gains an invented assignment.
    let model=text==null?null:firstModel(text),computedSecondary=false;
    if(model!=null&&!SecondaryStructure.hasRecords(model)){
      const enriched=SecondaryStructure.withRecords(model);
      if(enriched!==model){model=enriched;computedSecondary=true}
    }
    if(w.mol&&model){
      await w.mol.load(model,entry,look);
      applyRotation();
      return {text,computedSecondary};
    }
    let loaded=false;
    if(ui&&model!=null){
      try{await loadInPlace(ui.icn3d,model,look);loaded=true}
      catch(err){if(mine!==token)return;console.warn('Structure viewer: in-place load failed, starting a new instance',err)}
    }
    if(!loaded){
      free(w);
      const cfg={divid:'viewer',width:w.innerWidth,height:w.innerHeight,resize:true,showmenu:false,showtitle:false,showcommand:false,showlogo:false};
      if(model!=null){if(blobUrl)URL.revokeObjectURL(blobUrl);blobUrl=URL.createObjectURL(new Blob([model],{type:'text/plain'}));cfg.url='pdb|'+blobUrl}
      else cfg[entry.source==='af'?'afid':'pdbid']=entry.id;
      if(rotating())cfg.rotate='right';
      const next=new w.icn3d.iCn3DUI(cfg);ui=next;
      try{await Promise.race([next.show3DStructure(),new Promise((_,no)=>setTimeout(()=>no(fail('timeout','The structure took too long to load')),20000))])}
      catch(err){if(mine===token&&ui===next)ui=null;throw err.code?err:fail('load',err.message)}
      if(mine!==token)return;
      await applyLook(next.icn3d,look);
    }
    if(!Object.keys(ui.icn3d.structures||{}).length)throw fail('empty','The structure file was empty');
    if(mine!==token)return;
    applyRotation();
    // A stationary tap uses the same hit test as iCn3D, without treating drags or hovers as picks.
    if(options.onResidue && !frame.dataset.bound){
      frame.dataset.bound='true';
      const doc=frame.contentDocument;
      let down;
      doc.addEventListener('pointerdown',e=>{down=e.isPrimary&&e.button===0&&e.target.tagName==='CANVAS'?e:null},true);
      doc.addEventListener('pointerup',e=>{
        const d=down;down=null;
        if(!d||d.pointerId!==e.pointerId||Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)>4)return;
        const i=icn(), picking=i.pickingCls, original=picking.showPicking;
        let atom;
        try{
          picking.showPicking=a=>{atom=a};
          i.rayCls.rayCaster({pageX:e.pageX,pageY:e.pageY,originalEvent:e},true);
        }finally{picking.showPicking=original}
        if(atom&&!atom.het)options.onResidue(atom,e.shiftKey);
      },true);
    }
    return {text,computedSecondary};
  }

  function applyRotation(){
    if(frame?.contentWindow?.mol)return frame.contentWindow.mol.spin(rotating());
    const i=icn();if(!i)return;
    if(!rotating()){i.bStopRotate=true;return}
    if(!i.cam||!i.controls)return; // the instance is still being built; load() calls this again when it is drawn
    if(i.bStopRotate!==false){
      i.bStopRotate=false;i.transformCls.rotateCount=0;i.transformCls.rotateCountMax=6000;i.ROT_DIR='right';
      try{i.resizeCanvasCls.rotStruc('right')}catch(err){i.bStopRotate=true;console.warn('Structure viewer: rotation could not start',err)}
    }
  }
  function resize(){
    const w=frame?.contentWindow,i=icn();
    if(i&&w&&w.innerWidth)i.resizeCanvasCls.resizeCanvas(w.innerWidth,w.innerHeight,true,true);
  }
  new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(resize,120)}).observe(host); // once the layout settles, not every frame
  document.addEventListener('visibilitychange',applyRotation);
  reduced.addEventListener('change',applyRotation);

  return {
    prepare(){if(hasWebGL())loadFrame().catch(()=>{})},
    load,resize,applyRotation,
    get instance(){return frame?.contentWindow?.mol||icn()},
    get paused(){return paused},
    /** Wanted rotation is the caller's (for example "pane is open"); the user's pause is separate. */
    setRotation(on){wanted=on;applyRotation()},
    togglePause(){paused=!paused;applyRotation();return paused},
    reset(){if(this.instance?.mol)return this.instance.reset();const i=icn();if(!i)return;i.transformCls.resetOrientation();i.drawCls.draw()},
    async setColour(colour){if(this.instance?.mol)return this.instance.colour(colour);const i=icn();if(i){await i.setOptionCls.setOption('color',tint=COLOURS[colour]||colour)}},
    async setStyle(style){if(this.instance?.mol)return this.instance.style(style);const i=icn();if(!i)return;const s=STYLES[style]||STYLES.cartoon;await i.setOptionCls.setOption('proteins',s.proteins);await i.setOptionCls.setOption('surface',s.surface)},
    /** One entry per residue (alpha carbons): number, one-letter-ready name, chain and the B-factor column (AlphaFold and ESMFold put confidence there). */
    residues(){
      if(this.instance?.mol)return this.instance.rows;
      const i=icn();if(!i)return[];
      const seen=new Set();
      return Object.values(i.atoms).filter(a=>a.name==='CA'&&!a.het&&!seen.has(a.chain+':'+a.resi)&&seen.add(a.chain+':'+a.resi)).map(a=>({resi:a.resi,resn:a.resn,chain:a.chain,b:a.b})).sort((x,y)=>x.chain.localeCompare(y.chain)||Number(x.resi)-Number(y.resi));
    },
    /** Colours each residue by a number from 0 to 100 on iCn3D's blue (0) to white to red (100) scale, which is its B-factor scale. `values` maps residue number to number;
     *  residues it leaves out are white. The file's own B-factors (AlphaFold's confidence) are kept aside until unpaint(). */
    async paint(values){
      if(this.instance?.mol)return this.instance.paint(values);
      const i=icn();if(!i)return;
      if(!saved){saved=new Map();for(const k in i.atoms)saved.set(k,i.atoms[k].b)}
      for(const k in i.atoms){
        const a=i.atoms[k],v=Math.min(99,Math.max(1,values[String(a.resi)]??50));
        // iCn3D turns the scale around for structures it does not think are the main one; undo that so red always means high.
        a.b=a.structure.substr(0,4)!==i.defaultPdbId&&a.structure.length>5?100-v:v;
      }
      await i.setOptionCls.setOption('color',tint='b factor');
    },
    /** Puts the file's own B-factors back. The caller sets a colour afterwards. */
    unpaint(){const i=icn();if(saved&&i)for(const [k,b] of saved)if(i.atoms[k])i.atoms[k].b=b;saved=null},
    /** Mark one residue in the 3D model; null clears the mark. */
    highlightRange(items){
      if(this.instance?.mol)return this.instance.mark(items);
      const i=icn();if(!i)return;
      const wanted=new Set(items.map(x=>x.chain+'_'+x.resi)),atoms={};
      for(const [key,group] of Object.entries(i.residues)){
        if(wanted.has(key.slice(key.indexOf('_')+1)))Object.assign(atoms,group);
      }
      i.hlObjectsCls.removeHlObjects();i.hAtoms=atoms;i.bShowHighlight=true;
      i.hlObjectsCls.addHlObjects();i.drawCls.draw();
    },
    highlight(resi,chain){
      if(this.instance?.mol)return this.instance.mark(resi==null?[]:[{resi,chain}]);
      const i=icn();if(!i)return;
      const key=Object.keys(i.residues).find(k=>k.endsWith('_'+chain+'_'+resi));
      i.hlObjectsCls.removeHlObjects();
      if(!resi||!key){i.hAtoms=i.icn3dui.hashUtilsCls.cloneHash(i.atoms);i.drawCls.draw();return}
      i.hAtoms=i.icn3dui.hashUtilsCls.cloneHash(i.residues[key]);i.bShowHighlight=true;i.hlObjectsCls.addHlObjects();i.drawCls.draw();
    },
    image(){
      if(this.instance?.mol)return this.instance.image();
      const w=frame?.contentWindow,i=icn();if(!i||!w)return null;
      i.drawCls.draw(); // the canvas keeps its picture only right after a draw
      const canvas=w.document.querySelector('canvas');if(!canvas)return null;
      const flat=document.createElement('canvas');flat.width=canvas.width;flat.height=canvas.height;
      const c=flat.getContext('2d');c.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()||'#f3f7f4';c.fillRect(0,0,flat.width,flat.height);c.globalCompositeOperation=night()?'screen':'multiply';c.drawImage(canvas,0,0);
      return flat.toDataURL('image/png');
    },
    free(){cancelDownload();token++;if(this.instance?.mol){this.instance.dispose();frame.remove();frame=frameLoad=null;return}if(frame?.contentWindow)free(frame.contentWindow);if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=null}}
  };
}
window.StructureViewer={create,catalog,defaultColour,COLOURS:Object.keys(COLOURS),STYLES:Object.keys(STYLES),assets:['/vendor/pdbe/pdbe-molstar-light.css','/vendor/pdbe/pdbe-molstar-plugin.js','/structure-viewer.html'],hasWebGL};
})();
