const test=require('node:test');
const assert=require('node:assert/strict');
const {checkIdSafe,confidenceResidues}=require('../src/main/resources/static/proteins-logic.js');

test('only the three structure databases may be linked to',()=>{
  for(const ok of ['https://alphafold.ebi.ac.uk/entry/P00698','https://www.uniprot.org/uniprotkb/P00698','https://www.ebi.ac.uk/pdbe/entry/pdb/1lyz'])assert.ok(checkIdSafe(ok),ok);
  for(const bad of ['http://alphafold.ebi.ac.uk/x','https://alphafold.ebi.ac.uk.evil.test/x','https://evil.test/https://www.uniprot.org/','javascript:alert(1)',''])assert.ok(!checkIdSafe(bad),bad);
});

test('an AlphaFold model lists its residues from the model metadata with their pLDDT',()=>{
  const state={source:'af',modelMeta:{residues:[{aa:'M',resi:1,plddt:91.2,sequenceIndex:0,chain:'A'},{resi:2,plddt:50,sequenceIndex:1,chain:'A'}]}};
  assert.deepEqual(confidenceResidues(state),[
    {letter:'M',resi:'1',plddt:91.2,sequenceIndex:0,chain:'A'},
    {letter:'X',resi:'2',plddt:50,sequenceIndex:1,chain:'A'}]);
});

test('without model metadata the strip items are used, reading the B-factor only when there is no pLDDT',()=>{
  const state={source:'pdb',modelMeta:null,stripItems:[{letter:'A',resi:'5',b:22.5,sequenceIndex:4,chain:'B'},{letter:'G',resi:'6',plddt:0,b:9,sequenceIndex:5,chain:'B'}]};
  assert.deepEqual(confidenceResidues(state).map(r=>r.plddt),[22.5,0]);
  assert.deepEqual(confidenceResidues({}),[]);
});
