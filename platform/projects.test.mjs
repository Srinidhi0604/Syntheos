// Calls the review-room account route directly on throwaway data. No gateway or core is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';

const dir=mkdtempSync(join(tmpdir(),'syntheos-projects-'));
process.env.PROJECT_DATA=dir;
const {projectApi,writeNew}=await import('./projects.mjs');
test.after(()=>rmSync(dir,{recursive:true,force:true}));

async function account(mode,body){
  const req=Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method='POST';req.headers={'content-type':'application/json'};
  let status=0;
  await projectApi(req,{setHeader(){}},'/api/scientific-review/account/'+mode,(res,code)=>{status=code});
  return status;
}

test('two registrations of one name cannot both succeed',async()=>{
  const name='racer-'+Date.now(),password=a=>a.repeat(12);
  const statuses=await Promise.all(['a','b'].map(a=>account('register',{name,password:password(a)})));
  assert.deepEqual([...statuses].sort(),[200,409]);
  // The record belongs to whoever won; the loser cannot sign in with the password they tried.
  const winner=statuses.indexOf(200)===0?'a':'b',loser=winner==='a'?'b':'a';
  assert.equal(await account('login',{name,password:password(winner)}),200);
  assert.equal(await account('login',{name,password:password(loser)}),401);
});

test('a name that is taken stays taken',async()=>{
  const name='taken-'+Date.now(),password='c'.repeat(12);
  assert.equal(await account('register',{name,password}),200);
  assert.equal(await account('register',{name,password:'d'.repeat(12)}),409);
  assert.equal(await account('login',{name,password}),200);
});

test('creating a file that exists fails with 409 and leaves the first record whole',()=>{
  // Inside one process the check and the write do not interleave, so the account race needs a second process; this is the
  // step that closes it. The old write renamed over the target, so the second registrant silently replaced the first.
  const file=join(dir,'record.json');
  writeNew(file,{who:'first'});
  assert.throws(()=>writeNew(file,{who:'second'}),{status:409});
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{who:'first'});
  assert.deepEqual(readdirSync(dir).filter(n=>n.endsWith('.tmp')),[],'no temporary file is left behind');
});
