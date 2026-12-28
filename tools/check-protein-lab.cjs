const {readFileSync}=require('node:fs');
const test=require('node:test');
const assert=require('node:assert/strict');
const {parse,profile,stats,markdown}=require('../src/main/resources/static/protein-lab-math.js');
const {matchingShifts}=require('../src/main/resources/static/lab-signals.js');
const text=readFileSync(__dirname+'/../src/main/resources/static/data/pdb/1LYZ.pdb','utf8');
const model=parse(text),rows=model.chains.get('A');
test('bundled first model, numbering and records',()=>{
  assert.equal(rows.length,129);
  assert.equal(model.bonds.length,4);
  assert.deepEqual([...model.accessions.get('A')],['P00698']);
  assert.match(model.names.get('A'),/LYSOZYME/);
  assert.equal(rows.filter(r=>r.bond).length,8);
  assert.ok(rows.some(r=>r.ss==='HELIX'));
  assert.ok(rows.some(r=>r.ss==='SHEET'));
  assert.equal(rows[0].resi,'1');
  assert.equal(model.resolution,'2.00');
  assert.equal(profile(rows).filter(Number.isFinite).length,123);
  assert.equal(profile(rows)[0],null);
});
test('mass shift suggestions respect signed differences and tolerance',()=>{
  assert.deepEqual(matchingShifts(15.99,.1).map(([label])=>label),['Methionine oxidation']);
  assert.deepEqual(matchingShifts(-2.016,.1).map(([label])=>label),['Disulfide formation']);
  assert.deepEqual(matchingShifts(13,.1),[]);
});
test('first model only, chain-specific numbering and missing values',()=>{
  const line=text.split('\n').find(l=>l.startsWith('ATOM')&&l.slice(12,16).trim()==='CA');
  const both=parse([line.slice(0,60),line.slice(0,21)+'B'+line.slice(22),'ENDMDL',line].join('\n'));
  assert.equal(both.chains.get('A')[0].b,null);
  assert.ok(both.chains.get('A')[0].contact);
  assert.equal(both.ranges.length,0);
});
test('local sequence estimates and unknown residues',()=>{
  const s=stats(rows.map(r=>r.aa).join(''));
  assert.ok(Math.abs(s.mw-14313.14)<.01);
  assert.deepEqual([s.W,s.Y,s.F,s.epsilon],[6,3,3,37470]);
  assert.ok(Math.abs(s.charge(s.pi))<.001);
  assert.equal(stats('AX'),null);
});
test('Markdown includes view, review and source context',()=>{
  const data={pdbId:'1LYZ',chainId:'A',uniprotAccession:'P00698',pins:[{label:'Region',start:'1',end:'3',quote:'Exact text',doi:'10.1234/test'}],runId:'r12',notes:'Reviewed'};
  const md=markdown(data,'MW summary').join('\n');
  for(const s of ['Structure & Sequence Dashboard Summary','1LYZ','P00698','Region','Exact text','10.1234/test','r12','Reviewed','MW summary'])assert.ok(md.includes(s));
  assert.ok(markdown({},'').includes('Sequence estimates unavailable.'));
});
const review=require('../src/main/resources/static/lab-review.js');
test('reference view keeps only validated first-model ATOM records',()=>{
  const sample=review.coordinates(text);
  assert.ok(sample.startsWith('ATOM'));
  assert.ok(!sample.includes('HEADER'));
  assert.equal(review.coordinates(sample+'ENDMDL\n'+sample),sample);
  assert.throws(()=>review.coordinates('HEADER no coordinates'));
  assert.throws(()=>review.coordinates('ATOM  <script>'));
  assert.throws(()=>review.coordinates('A'.repeat(2000001)));
});
test('private previews retain structural headers without copying arbitrary file content',()=>{
  const safe=review.coordinates('REMARK <script>ignore</script>\n'+text+'\nENDMDL\n'+text,true);
  const model=parse(safe),original=parse(text);
  assert.equal(model.chains.get('A').length,original.chains.get('A').length);
  assert.deepEqual(model.bonds,original.bonds);
  assert.deepEqual(model.ranges,original.ranges);
  assert.equal(model.resolution,original.resolution);
  assert.equal(model.method,original.method);
  assert.doesNotMatch(safe,/script|HEADER|HETATM|CONECT/);
  assert.throws(()=>review.coordinates('A'.repeat(review.previewLimit+1),true));
});
test('stage review is tied to saved records and evidence context',()=>{
  const p={protein:'1LYZ',revision:4,entries:[]};
  const c={project:p,stage:1,linkedRuns:()=>[]};
  const v={ph:7,stageReviews:{1:{note:'Source checked',pending:'review'}}};
  review.capture(c,p,v);
  assert.equal(v.stageReviews[1].revision,5);
  assert.equal(review.state(c,v,1),'Reviewed');
  assert.equal(review.state(c,v,3),'Open');
  v.ph=7.5;
  assert.equal(review.state(c,v,1),'Recheck');
  v.ph=7;
  p.entries.push({stage:3,id:'elsewhere',recorded:'today'});
  assert.equal(review.state(c,v,1),'Reviewed');
  p.entries.push({stage:1,id:'current',recorded:'today'});
  assert.equal(review.state(c,v,1),'Recheck');
  assert.ok(review.markdown(v,[['One'],['Two']]).includes('Source checked'));
});

const {distance,filter}=require('../src/main/resources/static/protein-lab-math.js');
test('display scales use complete windows only and leave input rows unchanged',()=>{
  const sample=Array.from({length:9},(_,i)=>({resi:String(i+1),aa:'A'}));
  assert.equal(profile(sample,5,'Hopp-Woods')[2],-.5);
  assert.ok(Math.abs(profile(sample,9,'Eisenberg')[4]-.62)<1e-10);
  assert.equal(profile(sample,11).filter(Number.isFinite).length,0);
  assert.throws(()=>profile(sample,6));
  assert.throws(()=>profile(sample,7,'missing'));
  sample[8].resi='12';
  assert.equal(profile(sample,5)[6],null);
  assert.deepEqual(sample[3],{resi:'4',aa:'A'});
});
test('chart counts exclude missing measurements and comparison is strict',()=>{
  const sample=rows.slice(0,4),values=[null,0,1,2];
  assert.deepEqual(filter(sample,values,1),{hits:[sample[3]],count:3,percent:'33.3%'});
  assert.deepEqual(filter(sample,values,1,true).hits,[sample[1]]);
  assert.equal(filter([],[],0).percent,'Unavailable');
  assert.equal(distance({},sample[0]),null);
  assert.equal(distance({xyz:[0,0,0]},{xyz:[0,3,4]}),5);
});
test('multi-chain proximity uses original coordinates and handles the cutoff boundary',()=>{
  const line=text.split('\n').find(l=>l.startsWith('ATOM')&&l.slice(12,16).trim()==='CA');
  const atom=(chain,x)=>line.slice(0,21)+chain+line.slice(22,30)+x.toFixed(3).padStart(8)+line.slice(38);
  const m=parse([atom('A',-1),atom('B',9)].join('\n'));
  assert.equal(m.chains.get('B')[0].nearestChain,10);
  assert.equal(m.chains.get('A')[0].contact,false);
});
