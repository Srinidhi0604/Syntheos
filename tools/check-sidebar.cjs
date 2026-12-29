'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const sidebar=read('src/main/resources/templates/fragments/app-sidebar.html');
function shell(){
  const window={};
  vm.runInNewContext(read('src/main/resources/static/shell.js'),{window,get Shell(){return window.Shell},
    document:{documentElement:{classList:{add(){}}},addEventListener(){}},localStorage:{getItem:()=>null},encodeURIComponent,Date,JSON,AbortSignal});
  return window.Shell;
}

test('every destination is linked exactly once, and each section has its panel',()=>{
  for(const href of ['/workspace','/app/library','/app/agent','/search','/app/reports','/app/reviews','/app/protein-research','/app/proteins','/app/workpad',
    '/app/dossier','/app/benchmarks','/app/notes','/app/add-papers','/app/compare','/routines','/admin','/resources'])
    assert.equal(sidebar.split('href="'+href+'"').length-1,1,href);
  for(const key of ['projects','research','protein','tools']){
    assert.ok(sidebar.includes('popovertarget="panel-'+key+'"'),key);
    assert.ok(sidebar.includes('id="panel-'+key+'" popover'),key);
  }
});

test('gateway pages keep the recents list and mark one page active',async()=>{
  const {servePage}=await import('../platform/pages.mjs');
  for(const page of ['agent','reports','reviews','workpad','proteins','protein-research','benchmarks','dossier']){
    let body;
    assert.equal(servePage('/app/'+page,{writeHead(){},end(html){body=html}}),true,page);
    assert.ok(body.includes('id="sessionList"'),page);
    assert.equal(body.split('class="active"').length-1,1,page);
    assert.ok(!/\sth:|\$\{/.test(body),page+' has template syntax left');
  }
});

test('recents are grouped by day',()=>{
  const now=new Date(2026,2,10,9,0),group=shell().recentGroup;
  assert.equal(group('2026-03-10T00:00:00',now),'Today');
  assert.equal(group('2026-03-09T23:59:00',now),'Yesterday');
  assert.equal(group('2026-03-03T00:00:00',now),'Previous 7 days');
  assert.equal(group('2026-03-02T23:59:00',now),'Older');
});

test('each kind of run opens on its own page',()=>{
  const href=shell().recentHref;
  for(const [kind,page] of [['research','agent'],['report','reports'],['review','reviews'],['pharma','agent'],[undefined,'agent']])
    assert.equal(href({id:'a b',kind}),'/app/'+page+'?session=a%20b');
});

test('concurrent session reads share one request but later reads see updates',async()=>{
  const api=shell(),url='/api/agent/sessions';
  let calls=0;
  api.request=async path=>({path,version:++calls});
  const [sidebar,lab,report]=await Promise.all([api.reportRead(url),api.reportRead(url),api.reportRead(url+'/1')]);
  assert.strictEqual(sidebar,lab);
  assert.equal(report.path,url+'/1');
  assert.equal(calls,2);
  assert.equal((await api.reportRead(url)).version,3);
});

test('a failed session request can be retried',async()=>{
  const api=shell(),url='/api/agent/sessions/2';
  api.request=async()=>{throw Error('offline')};
  await assert.rejects(api.reportRead(url),/offline/);
  api.request=async()=>'back';
  assert.equal(await api.reportRead(url),'back');
});
