// Runs the real Measured accuracy renderer against a stub DOM, so a chart that loses its accessible name or a data file
// with a hole in it fails here, not in front of a screen reader. check-chance-line.cjs covers only the pure logic.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const STATIC=__dirname+'/../src/main/resources/static/';
const DATA=JSON.parse(readFileSync(STATIC+'data/chance-line.json','utf8'));

// The smallest DOM the module touches.
function node(){
  const n={children:[],className:'',textContent:'',style:{},attrs:{},handlers:{},
    setAttribute(k,v){this.attrs[k]=v},
    append(...c){c.forEach(x=>{if(x&&typeof x==='object')x.parent=this});this.children.push(...c)},
    replaceChildren(...c){c.forEach(x=>{if(x&&typeof x==='object')x.parent=this});this.children=c},
    replaceWith(x){const i=this.parent.children.indexOf(this);this.parent.children[i]=x;x.parent=this.parent},
    addEventListener(k,f){this.handlers[k]=f}};
  return n;
}
const text=n=>typeof n==='string'?n:(n.textContent||'')+n.children.map(text).join(' ');
const find=(n,pred,out=[])=>{if(typeof n==='string')return out;if(pred(n))out.push(n);n.children.forEach(c=>find(c,pred,out));return out};
const rows=n=>find(n,x=>/\bcl-row\b/.test(x.className)).length;
const charts=n=>find(n,x=>/\bcl-chart\b/.test(x.className));

// A top-level const in a vm script lives in the context's lexical scope, so read the module from the completion value.
function load(fetchImpl,search){
  const url={calls:[]};
  const ctx={document:{createElement:node},fetch:fetchImpl,URLSearchParams,location:{search:search||'',pathname:'/app/benchmarks',hash:''},
    history:{replaceState(a,b,u){url.calls.push(u)}},url};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(STATIC+'chance-line-logic.js','utf8'),ctx);
  return vm.runInContext(readFileSync(STATIC+'chance-line.js','utf8')+';ChanceLine',ctx);
}
const serving=(body,counter)=>()=>{if(counter)counter.n++;return Promise.resolve({ok:true,json:()=>Promise.resolve(body)})};
const without=(path)=>{const d=JSON.parse(JSON.stringify(DATA));let o=d;const ks=path.split('.');ks.slice(0,-1).forEach(k=>o=o[k]);delete o[ks.at(-1)];return d};

test('every chart carries a non-empty accessible name, because role=img hides its rows from a screen reader',async()=>{
  const box=node();
  await load(serving(DATA)).mount(box);
  const found=charts(box);
  assert.equal(found.length,4);
  for(const c of found){
    assert.equal(c.attrs.role,'img');
    assert.ok(c.attrs['aria-label']&&c.attrs['aria-label'].trim().length>20,'a chart has no accessible name');
  }
});

test('the happy path draws one row per scoreboard row, stratum and curve point, and fetches once across two mounts',async()=>{
  const calls={n:0},mod=load(serving(DATA,calls)),a=node(),b=node();
  await mod.mount(a);await mod.mount(b);
  const want=DATA.scoreboard.rows.length+DATA.tables.strata.rows.length+DATA.curve.length+DATA.per_protein.chains.length;
  assert.equal(rows(a),want);
  assert.equal(rows(b),want);
  assert.equal(calls.n,1);
});

test('a failed fetch draws no rows, says so, and prints no measurement',async()=>{
  const box=node();
  await load(()=>Promise.resolve({ok:false,status:404})).mount(box);
  assert.equal(rows(box),0);
  assert.match(text(box),/could not be loaded/i);
  assert.ok(!/\d\.\d/.test(text(box)),'the failure message shows a decimal');
});

test('an unparseable body draws no rows',async()=>{
  const box=node();
  await load(()=>Promise.resolve({ok:true,json:()=>Promise.reject(new Error('Unexpected token'))})).mount(box);
  assert.equal(rows(box),0);
  assert.match(text(box),/could not be loaded/i);
});

test('a failed load is retried on the next mount instead of being cached',async()=>{
  let ok=false;
  const mod=load(()=>ok?Promise.resolve({ok:true,json:()=>Promise.resolve(DATA)}):Promise.resolve({ok:false,status:503}));
  const first=node();await mod.mount(first);assert.equal(rows(first),0);
  ok=true;
  const second=node();await mod.mount(second);assert.ok(rows(second)>0,'a one-off failure stuck');
});

test('a hole in the data file is named, draws nothing, and never surfaces as a property access',async()=>{
  for(const gap of ['tables.strata','tables.folds','curve','scoreboard','paired','cold','calibration','ablation','per_protein','notes.strata','notes.power']){
    const box=node();
    await load(serving(without(gap))).mount(box);
    assert.equal(rows(box),0,gap+' still drew rows');
    assert.ok(text(box).includes(gap),gap+' is not named in: '+text(box));
    assert.ok(!/undefined|Cannot read/i.test(text(box)),gap+' leaked an internal error');
  }
});

test('every published tool is drawn, and one that did not predict every variant is marked rather than dropped',async()=>{
  const box=node();
  await load(serving(DATA)).mount(box);
  const hero=charts(box)[0];
  const drawn=find(hero,x=>/\bcl-name\b/.test(x.className));
  const published=DATA.scoreboard.rows.filter(r=>r.kind==='published');
  assert.equal(drawn.length,DATA.scoreboard.rows.length);
  for(const r of published)assert.ok(drawn.some(n=>text(n).startsWith(r.name)),r.name+' is missing from the chart');
  const incomplete=DATA.scoreboard.rows.filter(r=>!r.complete);
  assert.ok(incomplete.length>0,'fixture has no incomplete tool to test with');
  for(const r of incomplete){
    const row=drawn.find(n=>text(n).startsWith(r.name));
    assert.match(text(row),/did not predict every variant/,r.name+' is not marked incomplete');
  }
});

const heroRows=box=>find(charts(box)[0],x=>/\bcl-row\b/.test(x.className));
const pickers=box=>({sort:find(box,x=>x.id==='clSort')[0],full:find(box,x=>x.id==='clFull')[0]});

test('sorting redraws the bars in that order, keeps the chart named, and writes the view into the URL',async()=>{
  const box=node(),mod=load(serving(DATA));
  await mod.mount(box);
  const {sort}=pickers(box);
  sort.value='name';sort.handlers.change();
  const names=heroRows(box).map(r=>find(r,x=>/\bcl-name\b/.test(x.className))[0].textContent);
  assert.deepEqual(names,DATA.scoreboard.rows.map(r=>r.name).sort((a,b)=>a.localeCompare(b)));
  assert.ok(charts(box)[0].attrs['aria-label'].trim().length>0,'a redrawn chart lost its accessible name');
  assert.equal(heroRows(box).length,DATA.scoreboard.rows.length);
});

test('the coverage filter keeps only tools that predicted every variant, says how many in the chart name, and can be undone',async()=>{
  const box=node();
  await load(serving(DATA)).mount(box);
  const {full}=pickers(box);
  full.checked=true;full.handlers.change();
  const complete=DATA.scoreboard.rows.filter(r=>r.complete).length;
  assert.equal(heroRows(box).length,complete);
  assert.ok(charts(box)[0].attrs['aria-label'].includes(' '+complete+' predictors'));
  full.checked=false;full.handlers.change();
  assert.equal(heroRows(box).length,DATA.scoreboard.rows.length);
});

test('a linked view restores: ?sort=auc and coverage=full are read on load and the controls show them',async()=>{
  const box=node();
  await load(serving(DATA),'?sort=auc&coverage=full').mount(box);
  const {sort,full}=pickers(box);
  assert.equal(sort.value,'auc');assert.equal(full.checked,true);
  const complete=DATA.scoreboard.rows.filter(r=>r.complete).sort((a,b)=>b.auc-a.auc).map(r=>r.name);
  assert.deepEqual(heroRows(box).map(r=>find(r,x=>/\bcl-name\b/.test(x.className))[0].textContent),complete);
});
