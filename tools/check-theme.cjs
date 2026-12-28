/* The ink of the theme switch (static/theme.js): it starts empty, grows, ends covering every corner, and every outline is closed.
   Also: every page that loads the shared styles loads theme.js first, or it would flash the light theme. */
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync,readdirSync}=require('node:fs');
const {join}=require('node:path');
const res=join(__dirname,'../src/main/resources');

const window={};
const root={dataset:{}};
new Function('window','document','matchMedia','localStorage','addEventListener','customElements','HTMLElement',readFileSync(join(res,'static/theme.js'),'utf8'))(
  window,{documentElement:root,querySelectorAll:()=>[]},()=>({matches:false}),{getItem:()=>'dark'},()=>{},{define(){}},class{});

/** The outline as straight pieces, curves flattened. */
function flatten(path){
  const out=[];let at,from;const line=b=>{if(at[1]!==b[1])out.push([at[0],at[1],b[0],b[1]]);at=b};
  for(const [,c,args] of path.slice(6,-2).matchAll(/([MQaZ])([^MQaZ]*)/g)){
    const n=args.trim().split(/\s+/).map(Number);
    if(c==='M')at=from=n;
    else if(c==='Q'){const a=at;for(let t=.25;t<=1;t+=.25)line([0,1].map(i=>(1-t)**2*a[i]+2*t*(1-t)*n[i]+t*t*n[i+2]))}
    else if(c==='Z')line(from);
    else{const r=n[0],o=[at[0]+Math.sign(n[5])*r,at[1]],s=n[5]>0?Math.PI:0;for(let i=1;i<=8;i++)line([o[0]+r*Math.cos(s+i*Math.PI/8),o[1]+r*Math.sin(s+i*Math.PI/8)])}
  }
  return out;
}
/** Winding number around a point: not zero means inside, as clip-path counts it. */
function inside(pieces,x,y){
  let w=0;
  for(const [ax,ay,bx,by] of pieces)if((ay<=y)!==(by<=y)&&(bx-ax)*(y-ay)/(by-ay)+ax>x)w+=by>ay?1:-1;
  return w!==0;
}

test('the saved theme is on the page before anything is drawn',()=>assert.equal(root.dataset.theme,'dark'));

for(const [name,W,H,x,y] of [['laptop, top right',1204,760,1000,38],['phone, open menu',390,844,60,330],['wide screen, bottom left',2560,1440,210,1410]])
  test(`the ink covers the page: ${name}`,()=>{
    for(let round=0;round<8;round++){          // the splash is random, so try a few
      const shape=window.Theme.splash(W,H,x,y);
      assert.equal(shape(0),'path("M0 0")');
      let before=0;
      for(const p of [.1,.3,.5,.7,.9,1]){
        const outline=shape(p);let n=0;
        assert.ok(!/NaN|Infinity|undefined/.test(outline),'finite numbers at '+p);
        const path=flatten(outline);
        assert.ok(inside(path,x,y),'the switch is inside at '+p);
        for(let i=0;i<20;i++)for(let j=0;j<20;j++)n+=inside(path,1+(W-2)*i/19,1+(H-2)*j/19);
        assert.ok(n>=before,'never shrinks at '+p);before=n;
      }
      assert.equal(before,400,'covers the page at the end');
    }
  });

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

test('the toggle uses the site palette in both themes and its moon keeps the bite',()=>{
  const css=readFileSync(join(res,'static/tokens.css'),'utf8');
  assert.match(css,/--tt-track:var\(--lime\);--tt-knob:var\(--btn\)/);
  assert.match(css,/--tt-track:var\(--raised\);--tt-knob:var\(--accent\)/);
  assert.match(css,/\.tt-cut\{fill:#000/);
});
