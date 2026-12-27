const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {signed,verdict,bar,zero,noiseBand,NOISE}=require('../src/main/resources/static/chance-line-logic.js');

test('a rho is printed with its sign and three places, and a missing one as a dash',()=>{
  assert.equal(signed(0.463),'+0.463');
  assert.equal(signed(-0.058),'-0.058');
  assert.equal(signed(0),'0.000');
  for(const missing of [null,undefined,NaN,'0.4'])assert.equal(signed(missing),'\u2014');
});

test('inside the noise band a score is chance on either side of zero, and outside it is not',()=>{
  assert.equal(verdict(-0.058),'chance');  // the composite: below zero, but not distinguishable from shuffling
  assert.equal(verdict(0.012),'chance');
  assert.equal(verdict(NOISE),'chance');
  assert.equal(verdict(0.463),'skill');
  assert.equal(verdict(-0.3),'worse');
  assert.equal(verdict(undefined),'unknown');
});

test('a bar runs from the zero rule: right for a positive rho, left for a negative one',()=>{
  const up=bar(0.463),down=bar(-0.058);
  assert.equal(up.left,zero());
  assert.ok(up.width>0);
  assert.ok(down.left<zero());
  assert.ok(Math.abs(down.left+down.width-zero())<1e-9);
  assert.deepEqual(bar(NaN),{left:zero(),width:0});
  assert.ok(bar(9).left+bar(9).width<=100+1e-9);  // an out-of-range rho is clipped to the axis, never drawn past it
});

test('the noise band is centred on the zero rule',()=>{
  const band=noiseBand();
  assert.ok(Math.abs(band.left+band.width/2-zero())<1e-9);
});

test('the page types in no measurement: a decimal or a count of three digits would have to come from the JSON',()=>{
  const root=__dirname+'/../src/main/resources/';
  const bare=t=>t.replace(/s669/gi,'')  // the dataset's name, not a measurement
    .replace(/\\u[0-9a-f]{4}/gi,'').replace(/\/\*[^]*?\*\//g,'');
  const typed=/\d+\.\d+|\d{3,}/;
  assert.ok(!typed.test(bare(readFileSync(root+'static/chance-line.js','utf8'))),'chance-line.js types in a measurement');
  assert.ok(!typed.test(readFileSync(root+'templates/chance-line.html','utf8').replace(/<[^>]*>/g,'')),'chance-line.html types in a measurement');
});
