/* Contracts that are easy to break by editing one line, and expensive to notice: each pins a fault that reached a
   user. Static checks on purpose, so they run without the stack; behaviour is covered by platform/check.mjs and the
   page comparison. */
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync,readdirSync}=require('node:fs');
const {join}=require('node:path');
const read=p=>readFileSync(join(__dirname,'..',p),'utf8');

test('no template calls a static Java method inside a URL attribute',()=>{
  // Thymeleaf forbids T(...) in a link expression: th:href="${T(SafeUrl).webLink(...)}" throws while the page is
  // already streaming, so the reader gets a half-written page with HTTP 200. Compute it in th:with first.
  const dir=join(__dirname,'../src/main/resources/templates');
  const files=[];
  (function walk(d){for(const e of readdirSync(d,{withFileTypes:true}))e.isDirectory()?walk(join(d,e.name)):e.name.endsWith('.html')&&files.push(join(d,e.name))})(dir);
  assert.ok(files.length>=10,'templates found');
  for(const file of files){
    for(const attr of ['th:href','th:src','th:action'])
      for(const m of readFileSync(file,'utf8').matchAll(new RegExp(attr+'="([^"]*)"','g')))
        assert.ok(!m[1].includes('T('),`${file.split('/templates/')[1]} uses T( inside ${attr}: ${m[1].slice(0,60)}`);
  }
});

test('a write from another site is refused on both runtimes',()=>{
  // Forms and multipart posts carry no token, so the browser's Origin is the only thing separating a cross-site write.
  const gateway=read('platform/same-site.mjs');
  assert.ok(/headers\.origin/.test(gateway)&&/403/.test(read('platform/server.mjs')),'the gateway checks Origin on writes');
  assert.ok(/'GET','HEAD','OPTIONS'/.test(gateway),'reads are left alone');
  const headers=read('src/main/java/dev/litreview/web/SecurityHeaders.java');
  assert.ok(/getHeader\("Origin"\)/.test(headers)&&/SC_FORBIDDEN/.test(headers),'the Java app checks Origin on writes');
});

test('a write must name a host this server answers to, on both runtimes',()=>{
  // Origin and Host both come from the page, so they agree on a page whose DNS name was re-pointed here. The Host must also be ours.
  const gateway=read('platform/same-site.mjs');
  assert.ok(/allowedHosts\.has\(hostName\(req\.headers\.host\)\)/.test(gateway)&&/SYNTHEOS_ALLOWED_HOSTS/.test(gateway),'the gateway checks Host against a list');
  assert.ok(/crossSite\(req\)/.test(read('platform/server.mjs'))&&/crossSite\(req\)/.test(read('platform/auth.mjs')),'the gateway and the sign-in layer share one cross-site rule, so the sign-in layer cannot answer 401 where the gateway answers 403');
  assert.ok(/'core'/.test(gateway),'the Compose service name stays on the list, or project-check against core:8081 breaks');
  const headers=read('src/main/java/dev/litreview/web/SecurityHeaders.java');
  assert.ok(/hosts\.contains\(hostName\(host\)\)/.test(headers)&&/SYNTHEOS_ALLOWED_HOSTS/.test(headers)&&/"core"/.test(headers),'the Java app checks Host against the same list');
  assert.ok(read('README.md').includes('| `SYNTHEOS_ALLOWED_HOSTS` |'),'the setting is documented in the environment table');
});

test('the app listens on this machine only, because it trusts the signed-in header',()=>{
  // Anyone who can reach this port is anyone they name in X-Syntheos-User, so the address is part of the privacy story.
  assert.match(read('src/main/resources/application.properties'),/^server\.address=127\.0\.0\.1$/m,
    'application.properties must pin the app to loopback');
  assert.ok(read('src/main/java/dev/litreview/web/SignedIn.java').includes('X-Syntheos-User'),'the header is still the identity');
});

test('board ids are matched without case, like project ids',()=>{
  assert.ok(/board\(req,res,match\[1\]\.toLowerCase\(\)/.test(read('platform/server.mjs')),
    'a differently cased id must not start a second board history');
});

test('the workspace APIs answer with a message the page can show',()=>{
  const advice=read('src/main/java/dev/litreview/web/ApiErrors.java');
  for(const controller of ['AgentWorkspaceController','LibraryController','CorpusController','ProteinProjectController'])
    assert.ok(advice.includes(controller+'.class'),controller+' is covered');
  assert.ok(advice.includes('ResponseStatusException.class'),'the reason a controller gave is passed on');
  assert.ok(/startsWith\("\/api\/"\)/.test(advice),'page requests keep their error page');
});

test('a DOI must look like a DOI before anything is stored for it',()=>{
  assert.ok(/isDoi/.test(read('src/main/java/dev/litreview/service/DoiService.java')),'DoiService.isDoi exists');
  for(const path of ['src/main/java/dev/litreview/service/WorkspaceService.java','src/main/java/dev/litreview/web/LibraryController.java'])
    assert.ok(read(path).includes('isDoi'),path+' uses it');
});

test('the saved report shows what the active-site gate protected',()=>{
  // pipeline.py records protein.site_protection in every archive; a field no page reads says nothing to the person reading the run.
  assert.ok(/id="sumProtection"/.test(read('src/main/resources/templates/benchmark-workspace.html')),'the report summary has a place for it');
  const page=read('src/main/resources/static/benchmarks.js');
  assert.ok(/site_protection/.test(page)&&/sumProtection/.test(page),'the benchmark page writes it into that place');
  assert.ok(/site_protection/.test(read('pipeline.py')),'the service still records it');
});

test('the worker image copies every root module the service imports',()=>{
  // CI imports the service from the repository root, where every module exists, so a module missing from the image only shows when the worker container exits.
  const {existsSync}=require('node:fs');
  const copied=new Set([...read('platform/worker.Dockerfile').matchAll(/^COPY (.*) \.\/?$/gm)].flatMap(m=>m[1].split(/\s+/)).filter(f=>f.endsWith('.py')));
  assert.ok(copied.has('pipeline.py'),'the check read the COPY lines');
  const missing=[];
  for(const file of copied)for(const m of read(file).matchAll(/^(?:from|import) ([a-z_]+)/gm))
    if(existsSync(join(__dirname,'..',m[1]+'.py'))&&!copied.has(m[1]+'.py'))missing.push(m[1]+'.py');
  assert.deepEqual([...new Set(missing)],[],'copy these into platform/worker.Dockerfile');
});

test('the saved report shows the functional-site check, and says it does not decide PASSED',()=>{
  // The check is report-only: a ligand contact never changes PASSED/REJECTED, and the page has to say so.
  const template=read('src/main/resources/templates/benchmark-workspace.html');
  assert.ok(/id="funcCheck"/.test(template),'the report has a place for it');
  assert.ok(/does not change PASSED or REJECTED/.test(template),'the page says it is report-only');
  assert.ok(/functionalCheckText/.test(read('src/main/resources/static/benchmarks.js')),'the benchmark page renders it');
});

test('the safety card reports the round 1 rate and no rate over proposals that already passed the gate',()=>{
  // PASSED and "safe" use the same two conditions, so a rate over the passed proposals cannot be below 100 and says nothing.
  const page=read('src/main/resources/static/benchmarks.js');
  const card=page.split('\n').find(line=>line.includes("key:'benchmark_1_active_site_safety_rate'"));
  assert.ok(card,'the card is defined');
  assert.ok(/round_1_raw_llm_pct/.test(card),'the round 1 rate is shown');
  assert.ok(!/final_syntheos_pct|Syntheos, final/.test(card),'no rate over the gated output is shown');
  for(const file of ['pipeline.py','run_benchmark_suite.py','BENCHMARKS.md'])
    assert.ok(!/final_syntheos_pct/.test(read(file)),file+' still reports the rate over the gated output');
});

test('the candidate table shows the ESM-2 log-likelihood ratio and says it is not part of the composite',()=>{
  // esm_llr is the one metric measured against experimental ddG (Spearman +0.25), carried at weight 0.0 in COMPOSITE_WEIGHTS.
  const html=read('src/main/resources/templates/benchmark-workspace.html'),page=read('src/main/resources/static/benchmarks.js');
  assert.ok(/<th>ESM-2 LLR<br><small>not in composite<\/small><\/th>/.test(html),'the column is headed and labelled unweighted');
  assert.ok(/fmt\(m\.esm_llr,'num'\)/.test(page),'the column reads the scorecard value');
  const heads=html.split('id="candBody"')[0].split('<thead>').pop().match(/<th>/g).length;
  assert.equal(heads,13,'the heading row has one cell for each cell renderTable writes');
});

test('each page loads its logic module before its page script, so the page never reaches for an undefined helper',()=>{
  for(const [template,logic,page] of [['benchmark-workspace.html','benchmarks-logic.js','benchmarks.js'],['workpad.html','workpad-logic.js','workpad.js'],['protein-workspace.html','proteins-logic.js','proteins.js']]){
    const html=read('src/main/resources/templates/'+template);
    const at=name=>html.indexOf('src="/'+name);
    assert.ok(at(logic)>0&&at(page)>at(logic),template+' loads '+logic+' before '+page);
  }
});

test('fields that are estimates are not presented as recorded from the structure, or as methods the code lacks',()=>{
  // compute_benchmark_pipeline.py builds an unweighted C-alpha contact graph and a hand-picked strain formula; there is no elastic network.
  const page=read('src/main/resources/static/benchmarks.js');
  assert.ok(!/Other recorded fields/.test(page),'estimates are not filed under "recorded"');
  assert.ok(/Estimates, not measurements/.test(page)&&/contact-graph betweenness/.test(page),'the heuristics are named for what they are');
  assert.ok(!/hinge centrality/.test(page),'the page does not call the percentile a hinge centrality');
  for(const file of ['compute_benchmark_pipeline.py','BENCHMARKS.md','README.md'])
    assert.ok(!/elastic-network hinge/i.test(read(file)),file+' claims an elastic-network method the code does not implement');
  assert.ok(/hand-picked/.test(read('BENCHMARKS.md')),'BENCHMARKS.md says the 85 cut-off is hand-picked');
});

test('the behavioral cards name the model that answered each stage',()=>{
  assert.ok(/answered_by/.test(read('src/main/resources/static/benchmarks.js')),'the page shows answered_by');
  assert.ok(/answered_by/.test(read('compute_benchmark_pipeline.py')),'the service records it');
});

test('every architecture workflow has a tab, and its connectors start at an earlier card',()=>{
  // architecture.js reads depth in page order: a missing or later parent stops every diagram from drawing.
  const page=read('src/main/resources/templates/architecture.html');
  const tabs=[...page.matchAll(/role="tab" id="t-([^"]+)" aria-controls="f-\1"/g)].map(m=>m[1]);
  const panes=page.split(/<div class="arch-pane(?=[ "])/).slice(1);
  assert.deepEqual(panes.map(p=>p.match(/id="f-([^"]+)"/)[1]),tabs);
  for(const pane of panes){
    const seen=new Set();
    for(const [,kind,id,rest] of pane.matchAll(/<li class="arch-card (\w+)" id="([^"]+)"([^\n]*)/g)){
      const parents=(rest.match(/data-from="([^"]+)"/)?.[1]||'').split(' ').filter(Boolean);
      assert.equal(parents.length===0,seen.size===0,id+': only the first card has no parent');
      for(const p of [...parents,rest.match(/data-back="([^"]+)"/)?.[1]].filter(Boolean))assert.ok(seen.has(p),id+' points at '+p);
      assert.equal(kind==='agnes',rest.includes('<em>Agnes</em>'),id+': the Agnes badge and colour go together');
      assert.match(rest,/<p>[^<]+<\/p>/,id+' has a one-line description');
      seen.add(id);
    }
    assert.ok(seen.size>4);
  }
});
