const assert=require('node:assert/strict');
const test=require('node:test');
const {context,resolve,matches,url,formatFieldValue,highlightText,functionalCheckText,verdictChips}=require('../src/main/resources/static/run-review.js');
const params=link=>new URL(link,'http://localhost').searchParams;
test('archive ids require a unique match',()=>{
  const ids=['abcdef012345','abcdef012346','bbbbbbbb1234'];
  assert.equal(resolve(ids,'abcdef01'),'');
  assert.equal(resolve(ids,'bbbbbbbb'),ids[2]);
  assert.equal(resolve(ids,ids[0]),ids[0]);
  assert.equal(resolve(ids,'../abcde'),'');
  assert.equal(resolve(ids,'absent'),'');
});
test('report routes retain public structure and project without forwarding arbitrary parameters',()=>{
  const project='12345678-1234-1234-1234-123456789abc';
  const input=context(new URLSearchParams({pdb:'1ubq',chain:'A',projectId:project,runId:'abde1234',extra:'ignored'}));
  for(const target of ['agent','benchmarks','protein-research','proteins']){
    const q=params(url(target,input));
    assert.equal(q.has('extra'),false);
    assert.deepEqual(context(q),input);
  }
  assert.equal(params(url('protein-research',input)).get('stage'),'4');
  assert.equal(params(url('agent',input)).get('stage'),'3');
  assert.equal(matches({protein:{pdb_id:'1UBQ',chain_id:'B'}},input),false);
  assert.equal(matches({protein:{pdb_id:'1UBQ',chain_id:'A'}},input),true);
});
test('a benchmark handoff claims the history view only when it carries a run',()=>{
  const target=context(new URLSearchParams({pdb:'1lyz',chain:'A'}));
  const arrival=params(url('benchmarks',target));
  assert.equal(arrival.get('view'),null);
  assert.equal(arrival.get('pdb'),'1LYZ');
  assert.equal(params(url('benchmarks',{...target,runId:'abde1234'})).get('view'),'history');
});
test('display structured model fields without losing zero, false or embedded values',()=>{
  const rendered=formatFieldValue([{summary:'review'}, {effect:{details:['a','b']},reported:false,count:0}]);
  for(const word of ['review','a','b','false','0'])assert.ok(rendered.includes(word));
  assert(!rendered.includes('[object Object]'));
  assert.equal(formatFieldValue({summary:'single'}),'single');
  assert.equal(formatFieldValue([]),'\u2014');
});
test('a highlight chip names a residue only when it has one',()=>{
  // The run that protected nothing records a labelled highlight with no residue; it used to read "... protected nothing · residue —".
  const none=highlightText({color:'#9CA3AF',label:'No protected sites supplied: the active-site check protected nothing'});
  assert.equal(none,'No protected sites supplied: the active-site check protected nothing');
  assert.ok(!none.includes('residue')&&!none.includes('\u2014'));
  assert.equal(highlightText({res_num:35,label:'Catalytic Site'}),'Catalytic Site \u00b7 residue 35');
  assert.equal(highlightText({res_num:0,label:'Catalytic Site'}),'Catalytic Site \u00b7 residue 0','residue zero is a residue');
  assert.equal(highlightText({mutation:'A12G',status:'PASSED'}),'A12G \u00b7 passed');
  assert.equal(highlightText({res_num:7}),'residue 7');
});
test('a check that crashed is shown as not assessed, never as clear',()=>{
  const text=functionalCheckText({decision:'UNKNOWN',error:'ValueError: atom has no element',findings:[]});
  assert.equal(text,'not assessed \u00b7 ValueError: atom has no element');
  assert.ok(!text.includes('no flag'));
});
test('the functional-site check reads as a decision, its evidence and the nearest ligand',()=>{
  assert.equal(functionalCheckText(null),'','a run saved before the check existed shows nothing');
  const review=functionalCheckText({decision:'REVIEW',nearest_ligand_distance_A:2.19,
    findings:[{type:'DIRECT_LIGAND_CONTACT',reason:'target residue contacts HEM 155 (unknown_ligand) at 2.19 A'}]});
  assert.ok(review.startsWith('review'),review);
  assert.ok(review.includes('contacts HEM 155')&&review.includes('2.19'),review);
  assert.equal(functionalCheckText({decision:'NO_FLAG',nearest_ligand_distance_A:22.9,
    findings:[{type:'NO_DETECTED_FUNCTIONAL_RISK',reason:'no identified risk within available evidence'}]}),'no flag \u00b7 nearest ligand 22.9 \u00c5');
  assert.equal(functionalCheckText({decision:'NO_FLAG',findings:[]}),'no flag','no ligand, so no distance is claimed');
  assert.equal(functionalCheckText({decision:'UNKNOWN',findings:[{type:'INSUFFICIENT_EVIDENCE',reason:'no functional sites or ligands identified in structure'}]}),
    'unknown \u00b7 no functional sites or ligands identified in structure');
});
test('a verdict shows only the tier and confidence the model actually gave',()=>{
  assert.deepEqual(verdictChips({tier:'GOLD_CANDIDATE',composite_confidence:92}),['gold candidate','confidence 92']);
  assert.deepEqual(verdictChips({composite_confidence:0}),['confidence 0'],'zero is an answer');
  assert.deepEqual(verdictChips({mutation:'A1G'}),[],'a placeholder 50 and a silver tier are not shown for a model that said neither');
});
