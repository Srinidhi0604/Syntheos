// Pure functions shared by the browser and the numerical regression tests.
const LabComparison=(()=>{
  'use strict';
  const sub=(a,b)=>a.map((x,i)=>x-b[i]);
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  const center=points=>[0,1,2].map(i=>points.reduce((s,p)=>s+p[i],0)/points.length);
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  // Needleman-Wunsch on observed chain sequences. Keep substitutions and omit gaps.
  function align(a,b){
    const m=a.length,n=b.length,w=n+1;
    if(!m||!n||m*n>6000000)throw Error('Choose two nonempty chains with at most six million alignment cells.');
    const trace=new Uint8Array((m+1)*w),score=Int32Array.from({length:w},(_,j)=>-2*j);
    for(let i=1;i<=m;i++){
      let prev=score[0];score[0]=-2*i;
      for(let j=1;j<=n;j++){
        const diag=prev+(a[i-1].aa===b[j-1].aa&&a[i-1].aa!=='X'?2:-1);
        const up=score[j]-2,left=score[j-1]-2;
        prev=score[j];score[j]=Math.max(diag,up,left);
        trace[i*w+j]=score[j]===diag?0:score[j]===up?1:2;
      }
    }
    const pairs=[];
    for(let i=m,j=n;i&&j;){
      const dir=trace[i*w+j];
      if(dir===1)i--;
      else if(dir===2)j--;
      else{
        const x=a[--i],y=b[--j];
        if(x.xyz&&y.xyz&&x.aa!=='X'&&y.aa!=='X')pairs.push([x,y]);
      }
    }
    return pairs.reverse();
  }
  // Symmetric Jacobi eigensolver. Use the largest algebraic eigenvalue, not largest magnitude.
  function principal(h){
    const v=h.map((r,i)=>r.map((_,j)=>Number(i===j)));
    for(let k=0;k<96;k++){
      let p=0,q=1;
      for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)if(Math.abs(h[i][j])>Math.abs(h[p][q])){p=i;q=j}
      if(Math.abs(h[p][q])<1e-12)break;
      const theta=Math.atan2(2*h[p][q],h[q][q]-h[p][p])/2,c=Math.cos(theta),s=Math.sin(theta);
      function rotate(r){const a=r[p],b=r[q];r[p]=a*c-b*s;r[q]=a*s+b*c}
      h.forEach(rotate);v.forEach(rotate);
      for(let i=0;i<4;i++){
        const a=h[p][i],b=h[q][i];h[p][i]=a*c-b*s;h[q][i]=a*s+b*c;
      }
    }
    const diag=h.map((r,i)=>r[i]),i=diag.indexOf(Math.max(...diag));
    return v.map(row=>row[i]);
  }
  // Horn's proper rigid rotation. The second chain is transformed into the first frame.
  function fit(pairs){
    if(pairs.length<3)throw Error('At least three paired Cα positions are required.');
    const [a,b]=[0,1].map(i=>pairs.map(p=>p[i].xyz)),ca=center(a),cb=center(b);
    for(const points of [a,b]){
      const vs=points.map(p=>sub(p,points[0]));
      const axis=vs.reduce((u,v)=>dot(u,u)>dot(v,v)?u:v);
      if(!vs.some(v=>Math.hypot(...cross(axis,v))>1e-7))throw Error('The matched positions are collinear.');
    }
    const [[xx,xy,xz],[yx,yy,yz],[zx,zy,zz]]=[0,1,2].map(i=>[0,1,2].map(j=>
      b.reduce((s,p,k)=>s+(p[i]-cb[i])*(a[k][j]-ca[j]),0)));
    const [w,x,y,z]=principal([
      [xx+yy+zz,yz-zy,zx-xz,xy-yx],[yz-zy,xx-yy-zz,xy+yx,zx+xz],
      [zx-xz,xy+yx,yy-xx-zz,yz+zy],[xy-yx,zx+xz,yz+zy,zz-xx-yy]]);
    const rot=[[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],
      [2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],
      [2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]];
    const transform=p=>rot.map((r,i)=>dot(r,sub(p,cb))+ca[i]);
    const distances=b.map((p,i)=>Math.hypot(...sub(transform(p),a[i])));
    return {transform,distances,rmsd:Math.sqrt(dot(distances,distances)/pairs.length),center:ca};
  }
  function matrix(json,rows){
    const data=(Array.isArray(json)?json[0]:json)?.predicted_aligned_error,n=rows?.length??data?.length;
    if(!n||n>2200||!Array.isArray(data)||data.length!==n||rows?.some((r,i)=>String(i+1)!==r.resi)||
        data.some(row=>!Array.isArray(row)||row.length!==n||row.some(x=>!Number.isFinite(x)||x<0)))
      throw Error('No matching square PAE matrix for this continuous chain (limit 2,200 residues).');
    return data;
  }
  function csv(text){
    const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim());
    if(lines.length<3||lines.length>50001)throw Error('Use a header and 2 to 50,000 data rows.');
    const sep=['\t',';',','].find(s=>lines[0].includes(s));
    if(!sep)throw Error('Expected comma, tab or semicolon separated columns.');
    function fields(line){
      const out=[];let q=false,s='';
      for(let i=0;i<line.length;i++){
        const c=line[i];
        if(c==='"'){
          if(q&&line[i+1]==='"'){s+='"';i++}else q=!q;
        }else if(c===sep&&!q){out.push(s.trim());s=''}else s+=c;
      }
      if(q)throw Error('Unclosed quote in CSV.');
      return [...out,s.trim()];
    }
    const labels=fields(lines.shift());
    if(labels.length<2||labels.length>385||labels.some(x=>!x)||new Set(labels).size!==labels.length)
      throw Error('Use 2 to 385 unique, nonempty column names.');
    const data=lines.map((line,i)=>{
      const cells=fields(line);
      if(cells.length!==labels.length)throw Error('Unexpected column count in data row '+(i+1)+'.');
      return cells.map(c=>/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(c)&&Number.isFinite(+c)?+c:null);
    });
    return {labels,data};
  }
  function series(data,x,y,normalize){
    if(x===y)throw Error('Choose different temperature and signal columns.');
    const points=data.map(r=>[r[x],r[y]]);
    if(points.some(([t,v],i)=>t==null||v==null||i&&t<=points[i-1][0]))
      throw Error('Both columns must be numeric with increasing temperatures. Check missing readings and duplicate rows.');
    const values=points.map(p=>p[1]),lo=Math.min(...values),hi=Math.max(...values);
    if(normalize&&lo===hi)throw Error('A constant signal cannot be normalized.');
    return normalize?points.map(([t,v])=>[t,(v-lo)/(hi-lo)]):points;
  }
  return {align,fit,matrix,csv,series};
})();
if(typeof module!=='undefined')module.exports=LabComparison;
