const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {signed,verdict,strataVerdict,bar,span,at,zero,noiseBand,NOISE}=require('../src/main/resources/static/chance-line-logic.js');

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
  const page=readFileSync(root+'templates/benchmark-workspace.html','utf8');
  assert.ok(page.includes('id="accuracyRoot"')&&page.includes('/chance-line.js'),'the benchmarks page no longer mounts the Measured accuracy tab');
});

test('a stratum works or fails only when its interval clears zero; an interval across zero is no measurable skill',()=>{
  assert.equal(strataVerdict(0.11,[-0.14,0.39]),'chance');   // exposed sites: positive estimate, interval spans zero
  assert.equal(strataVerdict(-0.24,[-0.47,0.11]),'chance');  // volume grows: negative estimate, interval spans zero
  assert.equal(strataVerdict(0.4,[0.2,0.6]),'skill');
  assert.equal(strataVerdict(-0.4,[-0.6,-0.2]),'worse');
  assert.equal(strataVerdict(0.37,null),'skill');            // no interval: falls back to the noise band
  assert.equal(strataVerdict(0.03,null),'chance');
  assert.equal(strataVerdict(NaN,null),'unknown');
});

test('an interval whisker and a reference tick are clipped to the axis, and a missing one has no width',()=>{
  const s=span(-9,9);
  assert.ok(s.left>=0&&s.left+s.width<=100+1e-9);
  assert.deepEqual(span(null,0.1),{left:zero(),width:0});
  assert.ok(at(9)<=100&&at(-9)>=0);
  assert.ok(Math.abs(at(0)-zero())<1e-9);
});
