/* Computed secondary structure (static/secondary-structure.js): the assignment Syntheos works out for model files
   that carry none of their own. The records it writes are read back with the project's own PDB parser, so the column
   layout is checked here rather than in a browser. */
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ss=require('../src/main/resources/static/secondary-structure.js');
const {parse}=require('../src/main/resources/static/protein-lab-math.js');

const pdb=id=>readFileSync(join(__dirname,'../src/main/resources/static/data/pdb',id+'.pdb'),'utf8');

test('a file that states its own secondary structure is never touched',()=>{
  for(const id of ['1LYZ','1MBN','1CRN']){
    const text=pdb(id);
    assert.ok(ss.hasRecords(text),id+' has deposited records');
    assert.equal(ss.withRecords(text),text,id+' is returned unchanged');
  }
});

test('a model file with no records gets helices and strands within its own residues',()=>{
  const text=pdb('AF-P02754');// AlphaFold prediction: no HELIX or SHEET lines at all
  assert.equal(ss.hasRecords(text),false);
  const runs=ss.runs(text);
  assert.ok(runs.length>0,'some assignment is found');
  const residues=parse(text).chains.get('A').map(r=>Number(r.resi));
  const [low,high]=[Math.min(...residues),Math.max(...residues)];
  for(const r of runs){
    assert.equal(r.chain,'A');
    const [a,b]=[Number(r.start.resi),Number(r.end.resi)];
    assert.ok(a>=low&&b<=high,`run ${a}-${b} stays inside the observed residues ${low}-${high}`);
    assert.ok(a<b,'a run spans at least two residues');
    assert.ok(b-a+1>=(r.kind==='H'?ss.MIN_HELIX:ss.MIN_STRAND),'short runs are not reported');
  }
});

test('the written records parse back to the same ranges, so the PDB columns are right',()=>{
  const text=pdb('AF-P02754');
  const runs=ss.runs(text),enriched=ss.withRecords(text);
  assert.notEqual(enriched,text);
  const model=parse(enriched);
  assert.equal(model.ranges.length,runs.length,'every written record is read back');
  for(const [i,r] of runs.entries()){
    const read=model.ranges[i];
    assert.equal(read.type,r.kind==='H'?'HELIX':'SHEET');
    assert.equal(read.chain,r.chain);
    assert.equal(read.start,r.start.resi);
    assert.equal(read.end,r.end.resi);
  }
  // The residues and coordinates themselves are untouched: only header records were added.
  assert.deepEqual(parse(enriched).chains.get('A').map(r=>r.resi),parse(text).chains.get('A').map(r=>r.resi));
});

test('a known fold is recognised: beta-lactoglobulin is mostly strand',()=>{
  const runs=ss.runs(pdb('AF-P02754'));// a lipocalin: an eight-strand barrel and one long helix
  const strands=runs.filter(r=>r.kind==='E'),helices=runs.filter(r=>r.kind==='H');
  assert.ok(strands.length>=6,'at least six strands, got '+strands.length);
  assert.ok(helices.length>=1,'at least one helix, got '+helices.length);
});

test('a file with no usable backbone is left alone rather than guessed at',()=>{
  for(const text of ['','HEADER    NOTHING\nEND\n','ATOM      1  CA  ALA A   1      11.1  22.2  33.3  1.00 90.0\nEND\n'])
    assert.equal(ss.withRecords(text),text);
});

test('Workpad still takes no assignment from a file that has none',()=>{
  // The computed records go only to the 3D viewer. Workpad reads the file as downloaded (check-workpad-topology.cjs
  // pins that AF-P02754 yields one unassigned span), so nothing computed can reach a saved board as if deposited.
  const viewer=readFileSync(join(__dirname,'../src/main/resources/static/structure-viewer.js'),'utf8');
  assert.ok(/return\s*\{text,computedSecondary\}/.test(viewer),'the viewer hands back the text as downloaded');
  const workpad=readFileSync(join(__dirname,'../src/main/resources/static/workpad.js'),'utf8');
  assert.ok(!workpad.includes('SecondaryStructure'),'workpad.js does not use the computed assignment');
});
