const test=require('node:test');
const assert=require('node:assert/strict');
const {detect,findSequence,MAX_NAMES}=require('../src/main/resources/static/workpad-logic.js');

test('ids are found by their own markers and a bare accession is a UniProt entry',()=>{
  const found=detect('Compare PDB 1LYZ with UniProt P00698 and AF-P69905-F1, also P01308.');
  const byKey=Object.fromEntries(found.ids.map(i=>[i.key,i.kind]));
  assert.deepEqual(byKey,{P69905:'af',P00698:'uniprot',P01308:'uniprot','1LYZ':'pdb'});
});

test('a PDB-shaped word with no letter in it is not an id, and an accession is not read as a PDB id',()=>{
  const found=detect('We tried 2024 and later P12345 again');
  assert.ok(!found.ids.some(i=>i.key==='2024'));
  assert.ok(!found.ids.some(i=>i.kind==='pdb'));
});

test('variants are read in one-letter and three-letter form and recorded once',()=>{
  const found=detect('The p.Ala12Val change and A12V, plus K45R.');
  assert.deepEqual(found.variants.map(v=>v.short).sort(),['A12V','K45R']);
});

test('what is left over on a line becomes a protein name, up to the limit',()=>{
  const found=detect(['Lysozyme','PDB 1LYZ','Hemoglobin alpha','Insulin','Ubiquitin','Myoglobin','Thioredoxin'].join('\n'));
  assert.equal(found.names.length,MAX_NAMES);
  assert.ok(found.names.includes('Lysozyme'));
  assert.ok(!found.names.some(n=>/1LYZ/.test(n)));
});

test('a sequence on the pad needs 20 letters and is read across lines, ignoring headers and digits',()=>{
  assert.equal(findSequence('>sp|P00698\nKVFGRCELAAAM\n  KRHGLDNYRGYS 12'),'KVFGRCELAAAMKRHGLDNYRGYS');
  assert.equal(findSequence('MKV'),null);
  assert.equal(findSequence('no sequence here, just words'),null);
});
