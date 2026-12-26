/* Every page that loads the shared styles loads theme.js (static/theme.js) first, or it would flash the light theme. */
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync,readdirSync}=require('node:fs');
const {join}=require('node:path');
const res=join(__dirname,'../src/main/resources');

const window={};
const root={dataset:{}};
new Function('window','document','matchMedia','localStorage','addEventListener','customElements','HTMLElement',readFileSync(join(res,'static/theme.js'),'utf8'))(
  window,{documentElement:root,querySelectorAll:()=>[]},()=>({matches:false}),{getItem:()=>'dark'},()=>{},{define(){}},class{});

test('the saved theme is on the page before anything is drawn',()=>assert.equal(root.dataset.theme,'dark'));

test('every page with the shared styles loads the theme before them',()=>{
  const pages=['templates','static'].flatMap(d=>readdirSync(join(res,d)).filter(f=>f.endsWith('.html')).map(f=>join(res,d,f)));
  let seen=0;
  for(const file of pages){
    const html=readFileSync(file,'utf8'),css=html.search(/href="\/(app|marketing|login)\.css/);
    if(css<0)continue;
    seen++;const js=html.indexOf('<script src="/theme.js">');
    assert.ok(js>=0&&js<css,file);
  }
  assert.ok(seen>=20);
});
