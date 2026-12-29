// Run with Node and playwright-core against a disposable local gateway only.
// SYNTHEOS_TEST_URL=http://localhost:18086 node tools/workpad-voice-smoke.cjs
// Inject final transcripts at the speech boundary. Molstar and Workpad run normally.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const base=new URL(process.env.SYNTHEOS_TEST_URL);
assert.ok(['localhost','127.0.0.1'].includes(base.hostname)&&base.port&&base.port!=='8080',
  'Use a disposable local test gateway. This creates a test account.');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try{
    const p=await browser.newPage({baseURL:base.href});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const registration=await p.request.post('/api/auth/email/register',{data:{
      email:'voice'+Date.now()+'@example.org',password:crypto.randomUUID()
    }});
    assert.ok(registration.ok());
    await p.addInitScript(()=>{
      window.SpeechRecognition=class{
        constructor(){window.testMic=this}
        start(){this.onaudiostart()}
        abort(){this.onend()}
      };
    });
    await p.route('**/api/structures/file/pdb/1LYZ.pdb',route=>route.fulfill({
      path:'src/main/resources/static/data/pdb/1LYZ.pdb',contentType:'text/plain'
    }));
    await p.route('**/api/workpad/directives',route=>{
      errors.push('Unexpected planner request: '+route.request().postDataJSON().instruction);
      return route.abort();
    });
    await p.goto('/app/workpad?pdb=1LYZ');
    await p.waitForFunction(()=>window.workpadStudio?.context().ready);
    await p.click('#mic');
    const read=()=>p.evaluate(async()=>{
      const mol=document.querySelector('#modelPreview iframe').contentWindow.mol;
      const {camera,active,style,colour,running,dim}=await mol.capture();
      const distance=Math.hypot(...camera.position.map((v,i)=>v-camera.target[i]));
      return {distance,ids:active.map(r=>+r.resi),style,colour,running,dim,
        layout:document.querySelector('.wp-layout').dataset.view,
        message:document.querySelector('#ticker').textContent};
    });
    async function say(...texts){
      await p.evaluate(texts=>{
        const results=[Object.assign(texts.map(transcript=>({transcript})),{isFinal:true})];
        document.querySelector('#ticker').textContent='';
        window.testMic.onresult({resultIndex:0,results});
      },texts);
      await p.waitForFunction(()=>document.querySelector('#ticker').textContent&&document.querySelector('#goDirect').textContent==='Run');
      await p.waitForTimeout(180);
      const state=await read();
      console.log(texts[0],state.message,state.distance.toFixed(2));
      return state;
    }
    await p.waitForTimeout(700);
    const d=(await read()).distance;
    const near=(a,b)=>assert.ok(Math.abs(a-b)<0.1,a+' vs '+b);
    near((await say('Zoom in.')).distance,d/1.4);
    near((await say('Zoom out.')).distance,d);
    near((await say('Zoom in twice')).distance,d/1.96);
    near((await say('Undo')).distance,d);
    near((await say('Zoom in then zoom in')).distance,d/1.96);
    near((await say('Reset camera')).distance,d);
    const helix=await say('Zoom into the first helix');
    assert.deepEqual(helix.ids,Array.from({length:11},(_,i)=>i+5));
    assert.ok(helix.distance<d);
    assert.deepEqual((await say('Highlight','highlights 35 and 52')).ids,[35,52]);
    assert.deepEqual((await say('Focus on the second beta strand')).ids,[38,39,40]);
    assert.equal((await say('Show all disulfide bonds')).ids.length,8);
    assert.match((await say('Focus bound ligands')).message,/No matching/);
    assert.equal((await say('Focus chain A')).ids.length,129);
    assert.equal((await say('Color by B factor')).colour,'factor');
    assert.equal((await say('Spin')).running,true);
    assert.equal((await say('Stop spinning')).running,false);
    assert.equal((await say('Split view')).layout,'split');
    const linear=await say('Linear');
    assert.equal(linear.ids.length,129);
    near((await say('Spatial')).distance,linear.distance);
    assert.equal((await say('3D hero')).layout,'hero');
    assert.equal((await say('Ball and stick')).style,'sticks');
    const surface=await say('Surface then color by chain');
    assert.equal(surface.style,'surface');
    assert.equal(surface.colour,'chain');
    assert.equal((await say('Cartoon then reset camera')).style,'cartoon');
    const focus=await say('Zoom in on residue 35 then zoom in 2x');
    assert.deepEqual(focus.ids,[35]);
    assert.ok(focus.distance<d/2);
    const range=await say('Highlight residues 20 through 30 then dim background to 40%');
    assert.equal(range.ids.length,11);
    assert.equal(range.dim,0.4);
    assert.match((await say('Focus residue 999')).message,/unavailable/);
    assert.deepEqual((await say('Undo')).ids,[35]);
    await say('Reset camera');
    const compound=await say('Could you bring the second helix closer and display it as a surface?');
    assert.equal(compound.style,'surface');
    assert.equal(compound.ids[0],25);
    assert.ok(compound.distance<d);
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
