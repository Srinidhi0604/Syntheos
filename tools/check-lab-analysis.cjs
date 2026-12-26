const test=require('node:test'),assert=require('node:assert/strict');
const {align,fit,matrix,csv,series}=require('../src/main/resources/static/lab-comparison.js');
const {parse}=require('../src/main/resources/static/protein-lab-math.js');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const file=id=>parse(readFileSync(join(__dirname,'../src/main/resources/static/data/pdb',id+'.pdb'),'utf8')).chains.get('A');
test('recover a known rotated and translated PDB chain after removing a residue',()=>{
  const a=file('1UBQ'),b=a.filter((_,i)=>i!==9).map(r=>{
    const [x,y,z]=r.xyz;return {...r,xyz:[-y+32,x-11,z+8]};
  });
  const pairs=align(a,b);
  assert.equal(pairs.length,a.length-1);
  assert.ok(fit(pairs).rmsd<1e-9);
});
test('exclude missing coordinates, reject degenerate fits and do not mirror',()=>{
  const a=file('1LYZ'),b=a.map(r=>({...r,xyz:r.xyz.map((v,i)=>i?v:-v)}));
  b[8].xyz=null;
  const pairs=align(a,b);
  assert.equal(pairs.length,a.length-1);
  assert.ok(fit(pairs).rmsd>1);
  assert.throws(()=>fit(pairs.slice(0,2)),/three/);
  assert.throws(()=>fit([1,2,3].map(x=>[{xyz:[x,x,x]},{xyz:[x,x,x]}])),/collinear/);
});
test('asymmetric PAE, missing positions and invalid values',()=>{
  const rows=[{resi:'1'},{resi:'2'}],m=[[0,3],[9,0]];
  assert.equal(matrix([{predicted_aligned_error:m}],rows)[1][0],9);
  assert.throws(()=>matrix({predicted_aligned_error:m},[rows[0],{resi:'3'}]));
  assert.throws(()=>matrix({predicted_aligned_error:[[0,3],[null,0]]},rows));
});
test('CSV headers, scientific notation, raw and normalized values',()=>{
  const {data,labels}=csv('\uFEFFTemperature,"A, 1",B\r\n1,1e1,2\r\n2,15,5\r\n3,20,8');
  assert.equal(labels[1],'A, 1');
  assert.deepEqual(series(data,0,1,true),[[1,0],[2,.5],[3,1]]);
  assert.equal(series(data,0,2,false)[2][1],8);
  assert.throws(()=>series(csv('T;A\n1;2\n1;4').data,0,1,false),/increasing/);
  assert.throws(()=>series(csv('T\tA\n1\t\n2\t4').data,0,1,true),/numeric/);
  assert.throws(()=>series([[1,3],[2,3]],0,1,true),/constant/);
});
