const test=require('node:test');
const assert=require('node:assert/strict');
const {fmt,sourceWarning,runStructureNote,reportLabel}=require('../src/main/resources/static/benchmarks-logic.js');

test('fmt shows a dash for a missing value and the unit for a known one',()=>{
  for(const missing of [null,undefined,''])assert.equal(fmt(missing,'n'),'\u2014');
  assert.equal(fmt(87.5,'pct'),'87.5%');
  assert.equal(fmt(12.3,'s'),'12.3 s');
  assert.equal(fmt(['a','b'],'list'),'a \u00b7 b');  // an array is an object, so RunReview.formatFieldValue formats it before the list branch is reached
  assert.equal(fmt([],'list'),'\u2014');
  assert.equal(fmt(1.23456),'1.23');
  assert.equal(fmt(3,'n'),'3');
});

test('a structure source is named for what it is and never as proof of stability',()=>{
  assert.match(sourceWarning({pdb:'1LYZ'}),/experimental structure 1LYZ.*not experimental validation or stability/s);
  assert.match(sourceWarning({acc:'P00698'}),/predicted model for P00698.*not experimental accuracy/s);
  assert.match(sourceWarning(null,true),/Local preview.*not verified/);
  assert.equal(sourceWarning(null,false),'');
  assert.equal(sourceWarning({},false),'');
});

test('a saved run says where its structure came from, or that it was not recorded',()=>{
  assert.match(runStructureNote({protein:{pdb_id:'1LYZ'}}),/RCSB PDB - experimental, PDB 1LYZ/);
  assert.match(runStructureNote({protein:{uniprot_accession:'P00698',model_version:'v4'}}),/AlphaFold DB - predicted, P00698 \(model version v4\)/);
  assert.match(runStructureNote({protein:{}}),/were not recorded.*Do not infer pLDDT/s);
  assert.match(runStructureNote(undefined),/were not recorded/);
});

test('a report is labelled by structure, chain, short run id and date, skipping what is absent',()=>{
  const run={protein:{pdb_id:'1LYZ',chain_id:'A'},run_id:'0123456789abcdef',generated_at:'2026-12-26T10:00:00Z'};
  assert.equal(reportLabel(run),'1LYZ / A / 01234567 / 2026-12-26');
  assert.equal(reportLabel({...run,generated_at:undefined}),'1LYZ / A / 01234567');
});
