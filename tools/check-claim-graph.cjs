// Run with node tools/check-claim-graph.cjs. No server needed: the fixtures in tools/fixtures were captured from
// ClaimController, so this check fails when the browser code and the API stop agreeing on a field name.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const test=require('node:test');

const fixture=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures',name),'utf8'));
const graphData=fixture('claim-graph.json'),diffData=fixture('claim-diffs.json'),residueData=fixture('claim-residue.json');

/** Just enough DOM for the evidence desk: elements that record their text and their children. */
function element(tag){
  const el={tag,children:[],attributes:{},dataset:{},style:{},textContent:'',className:'',options:[],
    classList:{names:new Set(),add(...n){n.forEach(x=>this.names.add(x))},remove(...n){n.forEach(x=>this.names.delete(x))},
      toggle(n,on){on?this.names.add(n):this.names.delete(n);return on},contains(n){return this.names.has(n)}},
    append(...kids){for(const k of kids)this.children.push(k);},
    prepend(...kids){this.children.unshift(...kids);},
    replaceChildren(...kids){this.children=kids;},
    remove(){},
    setAttribute(k,v){this.attributes[k]=v},getAttribute(k){return this.attributes[k]??null},removeAttribute(k){delete this.attributes[k]},
    addEventListener(){},querySelector(){return null},querySelectorAll(){return []},
    add(option){this.options.push(option)},
    scrollIntoView(){},focus(){},
    get parentElement(){return null}};
  return el;
}
function text(el){return [el.textContent||'',...el.children.map(k=>typeof k==='string'?k:text(k))].join(' ')}

function load(){
  const byId=new Map();
  const document={createElement:element,getElementById:id=>{if(!byId.has(id))byId.set(id,element('div'));return byId.get(id)},
    implementation:{createHTMLDocument:()=>({head:element('head'),body:element('body'),documentElement:element('html')})}};
  const focused=[];
  const context={window:{ProteinFocus:{peek:p=>focused.push(Number(p)),clear(){}}},document,Option:class{constructor(t,v){this.text=t;this.value=v}},
    fetch:async()=>({ok:true,status:200,json:async()=>({}),text:async()=>''}),
    location:{origin:'http://localhost',search:''},URLSearchParams,Date,console,crypto:{randomUUID:()=>'id'},
    Intelligence:{
      add:(parent,tag,content,cls)=>{const el=element(tag);if(cls)el.className=cls;el.textContent=content||'';parent.append(el);return el},
      button:(parent,label,fn)=>{const b=element('button');b.textContent=label;b.onclick=fn;parent.append(b);return b},
      link:(parent,label,url)=>{const a=element('a');a.textContent=label;a.href=url;parent.append(a);return a},
      cite:(parent,p)=>{const a=element('article');a.textContent=[p.title,p.quote].filter(Boolean).join(' ');parent.append(a);return a},
      disclosure:(parent,title,open)=>{const d=element('details');d.open=!!open;const s=element('summary');s.textContent=title;d.append(s);parent.append(d);return d},
      locationFor:()=>'/app/proteins',
      linkResidue:(el,position)=>{if(Number(position)>0)el.dataset.position=position;return el},
      claims:async()=>graphData,diffs:async()=>diffData,residue:async()=>residueData,
      onLibraryChange:fn=>{context.__libraryChanged=fn;return()=>{}},
      // Two publications, so the tab also renders the pre-existing "Compare sources manually" form below the radar.
      read:async()=>({pins:[],unmatched:[],papersRead:0,
        publications:[{title:'Source one',doi:'10.1/a',quote:'one'},{title:'Source two',doi:'10.1/b',quote:'two'}]})},
    EvidenceDesk:undefined};
  context.window.Intelligence=context.Intelligence;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/main/resources/static/evidence-desk.js'),'utf8'),context);
  context.EvidenceDesk=context.window.EvidenceDesk; // the page reaches the module by its global name
  return {desk:context.window.EvidenceDesk,focused,byId,context};
}
/** Opens a project in the desk the way the page does, then presses one of its tabs. */
async function openTab(label,project=PROJECT){
  const loaded=load();
  await loaded.desk.open(project,CONFIG);
  const desk=loaded.byId.get('desk');
  loaded.desk=desk;
  const tab=find(desk,el=>el.tag==='button'&&String(el.textContent).startsWith(label));
  assert.ok(tab,'the desk has a '+label+' tab');
  await tab.onclick();
  await new Promise(r=>setTimeout(r,0));
  return {...loaded,desk};
}
function find(el,match){
  if(match(el))return el;
  for(const kid of el.children||[])if(typeof kid==='object'){const hit=find(kid,match);if(hit)return hit}
  return null;
}
function findAll(el,match,out=[]){
  if(match(el))out.push(el);
  for(const kid of el.children||[])if(typeof kid==='object')findAll(kid,match,out);
  return out;
}
/** Is this exact element object still somewhere in the tree? */
function holds(root,el){return find(root,x=>x===el)!==null}

const PROJECT={id:'p1',protein:'P0CG47',revision:1,reviews:[],entries:[],title:'t',question:'q',report:'r'};
const CONFIG={stages:[],issue:()=>[],linkedRuns:()=>[],dirty:()=>false,go(){}};

test('the radar renders the server graph, its filters and both snippets of every conflict',async()=>{
  const {desk}=await openTab('Disagreements');
  const rendered=text(desk);
  assert.equal(graphData.conflicts.length>0,true,'the fixture must contain a conflict to be worth checking');
  for(const conflict of graphData.conflicts){
    assert.ok(rendered.includes(conflict.reason),'the reason is shown');
    for(const side of [conflict.left,conflict.right])assert.ok(rendered.includes(side.quote),'both source snippets are shown');
  }
  for(const node of graphData.nodes)assert.ok(rendered.includes(node.variant),'every indexed change is listed');
  assert.ok(rendered.includes(String(graphData.totals.conflicts)),'the conflict count is shown');
  assert.ok(rendered.includes(graphData.note),'the screening caveat is kept');
});

test('every conflicting snippet can focus its residue in 3D',async()=>{
  const {desk,focused}=await openTab('Disagreements');
  const positions=new Set();
  const walk=el=>{if(el.dataset?.position)positions.add(Number(el.dataset.position));(el.children||[]).forEach(k=>typeof k==='object'&&walk(k))};
  walk(desk);
  for(const conflict of graphData.conflicts)assert.ok(positions.has(conflict.left.position),'the conflict snippet carries its residue');
  assert.equal(focused.length,0,'nothing is focused until the researcher points at a snippet');
});

test('the review diffs render every stored batch with its rationale and citations',async()=>{
  const {desk}=await openTab('Review diffs');
  const rendered=text(desk);
  assert.equal(diffData.batches.length>0,true,'the fixture must contain a batch');
  for(const batch of diffData.batches)for(const diff of batch.diffs){
    assert.ok(rendered.includes(diff.statement),'the statement is shown');
    assert.ok(rendered.includes(diff.rationale),'the rationale is shown');
    for(const citation of diff.citations)assert.ok(rendered.includes(citation),'every citation is shown');
  }
  for(const kind of Object.keys(diffData.counts))assert.ok(/new|reinforced|weakened|superseded/.test(kind),'a known diff kind');
});

test('a project with no accession falls back to the local screen instead of failing',async()=>{
  const {desk}=await openTab('Disagreements',{...PROJECT,protein:''});
  assert.ok(text(desk).includes('UniProt accession'),'it says what is missing');
});

test('the residue payload carries the mapping and the sentences the viewer needs',()=>{
  assert.equal(typeof residueData.mapping.mapped,'boolean');
  assert.ok(residueData.mapping.note,'an unmapped position must always say why');
  for(const claim of residueData.claims)assert.equal(claim.position,residueData.position);
  for(const mention of residueData.mentions)assert.equal(mention.position,residueData.position);
});

test('a radar filter redraws the radar alone and leaves the rest of the tab standing',async()=>{
  const {desk}=await openTab('Disagreements');
  const manual=find(desk,el=>String(el.textContent)==='Compare sources manually');
  assert.ok(manual,'the pre-existing manual comparison form is on this tab');
  const filter=findAll(desk,el=>el.tag==='select'&&typeof el.onchange==='function')[0];
  assert.ok(filter,'the radar has filter controls');
  filter.value='';
  await filter.onchange();
  await new Promise(r=>setTimeout(r,0));
  assert.ok(holds(desk,manual),'the manual comparison form is the same element, so it kept the researcher picks');
});

test('a library event redraws the graph view in place and never the whole tab',async()=>{
  const loaded=await openTab('Disagreements');
  const manual=find(loaded.desk,el=>String(el.textContent)==='Compare sources manually');
  assert.ok(manual);
  assert.equal(typeof loaded.context.__libraryChanged,'function','the desk subscribes once a project is open');
  await loaded.context.__libraryChanged();
  await new Promise(r=>setTimeout(r,0));
  assert.ok(holds(loaded.desk,manual),'a newly ingested paper must not rebuild the rest of the tab');
  assert.ok(text(loaded.desk).includes(graphData.conflicts[0].reason),'the radar itself did redraw');
});
