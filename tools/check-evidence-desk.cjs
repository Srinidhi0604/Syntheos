// Run with node tools/check-evidence-desk.cjs. No server or external papers needed.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const context={window:{},Intelligence:{}};
const file=path.join(__dirname,'../src/main/resources/static/evidence-desk.js');
vm.runInNewContext(fs.readFileSync(file,'utf8'),context);
const {pairs}=context.window.EvidenceDesk;
const left={variant:'A1B',quote:'A1B increased activity.',doi:'10.1234/one'};
const right={variant:'A1B',quote:'A1B reduced activity.',doi:'10.1234/two'};
const compare=properties=>pairs([left,{...right,...properties}]);
assert.equal(compare({}).length,1);
assert.equal(compare({})[0].right.quote,right.quote);
for(const change of [
  {doi:left.doi},{doi:''},{quote:'A1B may have reduced activity.'},
  {quote:'A1B reduced abundance.'},{quote:'A1B increased activity.'},
  {quote:'A1B did not reduce activity.'},{quote:'A1B showed no reduced activity.'},
  {variant:'A2B',quote:'A2B reduced activity.'}
])assert.equal(compare(change).length,0,JSON.stringify(change));
console.log('Evidence disagreement checks passed.');
