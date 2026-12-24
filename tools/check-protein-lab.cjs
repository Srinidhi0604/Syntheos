const {readFileSync}=require('node:fs');
const test=require('node:test');
const assert=require('node:assert/strict');
const {parse,profile,stats,markdown}=require('../src/main/resources/static/protein-lab-math.js');
const text=readFileSync(__dirname+'/../src/main/resources/static/data/pdb/1LYZ.pdb','utf8');
const model=parse(text),rows=model.chains.get('A');
test('bundled first model, numbering and records',()=>{
  assert.equal(rows.length,129);
  assert.equal(model.bonds.length,4);
  assert.equal(rows.filter(r=>r.bond).length,8);
  assert.ok(rows.some(r=>r.ss==='HELIX'));
  assert.ok(rows.some(r=>r.ss==='SHEET'));
  assert.equal(rows[0].resi,'1');
  assert.equal(model.resolution,'2.00');
  assert.equal(profile(rows).filter(Number.isFinite).length,123);
  assert.equal(profile(rows)[0],null);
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