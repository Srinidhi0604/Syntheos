const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {safeHref,external,statusText,stamp,ordered,summary,STEPS}=require('../src/main/resources/static/dossier-logic.js');
const read=p=>readFileSync(__dirname+'/../'+p,'utf8');

test('a source is linked only when it is a path in this app or an https address',()=>{
  for(const ok of ['/app/library','/app/chance-line','https://doi.org/10.1/x','https://files.rcsb.org/download/1LYZ.pdb'])assert.equal(safeHref(ok),ok);
  for(const bad of ['javascript:alert(1)','data:text/html,x','//evil.example/x','http://insecure.example','ftp://x','',null,undefined,42,'/ spaced'.replace('/ ','https:// ')])assert.equal(safeHref(bad),null,String(bad));
  assert.ok(external('https://doi.org/10.1/x'));assert.ok(!external('/app/library'));
});

test('steps keep the order the chain runs them, and an unknown step goes last rather than vanishing',()=>{
  const ev=['reviewer2','literature','mystery','gate','workpad','benchmarks'].map(step=>({step,status:'done'}));
  assert.deepEqual(ordered(ev).map(e=>e.step),[...STEPS,'mystery']);
  assert.deepEqual(STEPS,['workpad','gate','benchmarks','literature','reviewer2']);
  assert.deepEqual(ordered(ev.slice(1)).map(e=>e.step),['workpad','gate','benchmarks','literature','mystery']);
});

test('Reviewer 2 highlights literal text and links only resolved sites',()=>{
  const {passage,siteLink}=require('../src/main/resources/static/dossier-logic.js');
  assert.deepEqual(passage('Before x < y after','x < y'),['Before ','x < y',' after']);
  assert.deepEqual(passage('other','quoted'),['','quoted','']);
  assert.equal(siteLink({residue:2}),null);
  assert.equal(siteLink({accession:'P04637',residue:2,letter:'E'}),'/app/proteins?id=P04637&source=af&model=P04637&residue=2&letter=E&chain=A');
});

test('status and time wording',()=>{
  assert.equal(statusText('done'),'Answered');
  assert.equal(statusText('unavailable'),'Not available');
  assert.equal(statusText('whatever'),'Unknown');
  assert.equal(stamp('2026-12-28T08:08:31.123Z'),'2026-12-28 08:08:31 UTC');
  assert.equal(stamp('not a date'),'');
  assert.equal(summary({evidence:[{status:'done'},{status:'unavailable'},{status:'done'},{status:'done'}]}),'3 of 4 steps answered');
});

test('a saved review renders before its Markdown link is attached',async()=>{
  const el=(tag,cls,textContent)=>({
    tag,cls,textContent,children:[],classList:{add(){}},
    append(...nodes){this.children.push(...nodes)},prepend(node){this.children.unshift(node)},
    querySelector(selector){
      assert.equal(selector,'.dos-review .dos-head');
      return this.children.find(n=>n.tag==='ol').children.at(-1).children[0];
    }
  });
  const nodes={},getElementById=id=>nodes[id]??=el('div');
  const report={objections:[{subclaim_id:'2',objection:'Limited evidence.',quote:'A passage.',doi:'10.1234/test'}],
    dropped_count:1,papers_screened:2,papers_used:1,subclaims:['1. First claim','2. Second claim'],queries_run:[],coverage_notes:[],stages:{}};
  const dossier={id:'sample',context:{},evidence:[{step:'reviewer2',title:'Reviewer 2',status:'done',report}]};
  await require('node:vm').runInNewContext(read('src/main/resources/static/dossier.js'),{
    DossierLogic:require('../src/main/resources/static/dossier-logic.js'),Shell:{el},document:{getElementById},
    location:{search:'?id=sample'},URLSearchParams,fetch:async()=>({ok:true,json:async()=>dossier})
  });
  assert.equal(nodes.dosNote.textContent,'');
  const parts=nodes.dosOut.children.find(n=>n.tag==='ol').children[0].children;
  const claims=parts.find(n=>n.cls==='dos-claims').children;
  assert.match(claims[1].children.at(-1).textContent,/No verified objection/);
  assert.equal(claims[2].children.at(-1).href,'#'+parts.find(n=>n.cls==='dos-margin').id);
  assert.equal(nodes.dosOut.querySelector('.dos-review .dos-head').children.at(-1).href,'/api/dossier/sample/reviewer2.md');
});

test('the dossier never carries or prints a combined score',()=>{
  for(const f of ['src/main/resources/static/dossier.js','src/main/resources/static/dossier-logic.js','src/main/resources/templates/dossier.html'])
    assert.ok(!/composite|score_100/i.test(read(f)),f+' mentions a composite score');
  assert.ok(/no combined score and no rank/.test(read('src/main/resources/templates/dossier.html')),'the page says so');
});

test('the Workpad gets one extra button and the existing run button is untouched',()=>{
  const html=read('src/main/resources/templates/workpad.html');
  assert.equal((html.match(/id="runDossierBtn"/g)||[]).length,1);
  assert.equal((html.match(/id="runFullBtn"/g)||[]).length,1);
  const js=read('src/main/resources/static/workpad.js');
  assert.ok(js.includes("fetch('/api/workpad/stream'"),'the full analysis still streams from its own endpoint');
  assert.ok(js.includes("fetch('/api/dossier'"),'the dossier posts to its own endpoint');
});

test('the gateway renders /app/dossier itself, with the sidebar entry active and no template syntax left',async()=>{
  const {servePage}=await import('../platform/pages.mjs');
  const sent={};
  const res={writeHead(status,headers){sent.status=status;sent.headers=headers},end(body){sent.body=body}};
  assert.equal(servePage('/app/dossier',res),true);
  assert.equal(sent.status,200);
  assert.equal(sent.headers['x-syntheos-renderer'],'node');
  assert.ok(!/\sth:|\$\{/.test(sent.body),'template syntax left in the page');
  assert.match(sent.body,/data-section="dossier"[^>]*class="active"/);
  const form=sent.body.match(/<form id="dosForm">([\s\S]*?)<\/form>/)[1];
  assert.match(form.split('<details')[0],/<input id="proteins" aria-describedby="proteinHint"/);
  assert.match(form,/id="proteinHint">Reviewer 2 needs a protein/);
  assert.equal((form.match(/id="proteins"/g)||[]).length,1);
  assert.equal(servePage('/app/definitely-not-a-page',res),false);
});
