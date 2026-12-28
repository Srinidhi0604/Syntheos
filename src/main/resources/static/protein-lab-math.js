// Pure display calculations. No network calls or model inference.
const LabMath=(()=>{
  const letters='ACDEFGHIKLMNPQRSTVWY';
  const codes='ALA CYS ASP GLU PHE GLY HIS ILE LYS LEU MET ASN PRO GLN ARG SER THR VAL TRP TYR'.split(' ');
  const mass=[71.0788,103.1388,115.0886,129.1155,147.1766,57.0519,137.1411,113.1594,128.1741,113.1594,131.1926,114.1038,97.1167,128.1307,156.1875,87.0782,101.1051,99.1326,186.2132,163.1760];
  const kd=[1.8,2.5,-3.5,-3.5,2.8,-0.4,-3.2,4.5,-3.9,3.8,1.9,-3.5,-1.6,-3.5,-4.5,-0.8,-0.7,4.2,-0.9,-1.3];
  function stats(seq){
    if(!seq||/[^ACDEFGHIKLMNPQRSTVWY]/.test(seq))return null;
    const counts=Object.fromEntries([...letters].map(a=>[a,0]));
    let mw=18.01528,sum=0;
    for(const aa of seq){const i=letters.indexOf(aa);counts[aa]++;mw+=mass[i];sum+=kd[i]}
    const {W,Y,F,K,R,H,D,E,C}=counts;
    const charge=ph=>{
      const plus=p=>1/(1+10**(ph-p)),minus=p=>1/(1+10**(p-ph));
      return plus(8.6)+K*plus(10.8)+R*plus(12.5)+H*plus(6.5)
        -minus(3.6)-D*minus(3.9)-E*minus(4.1)-C*minus(8.5)-Y*minus(10.1);
    };
    let lo=0,hi=14;
    for(let i=0;i<20;i++){const mid=(lo+hi)/2;if(charge(mid)>0)lo=mid;else hi=mid}
    return {mw,gravy:sum/seq.length,pi:(lo+hi)/2,charge,W,Y,F,epsilon:5500*W+1490*Y};
  }
  // ExPASy ProtScale, ordered as in letters above. Hopp-Woods runs in the hydrophilic direction.
  const scales={
    'Kyte-Doolittle':kd,
    'Hopp-Woods':[-.5,-1,3,3,-2.5,0,-.5,-1.8,3,-1.8,-1.3,.2,0,.2,3,.3,-.4,-1.5,-3.4,-2.3],
    'Eisenberg':[.62,.29,-.90,-.74,1.19,.48,-.40,1.38,-1.50,1.06,.64,-.78,.12,-.85,-2.53,-.18,-.05,1.08,.81,.26]
  };
  function profile(rows,width=7,scale='Kyte-Doolittle'){
    if(!Number.isInteger(width)||width<1||!(width%2)||!Object.hasOwn(scales,scale))throw Error('Invalid profile settings');
    const values=scales[scale],half=(width-1)/2;
    return rows.map((_,i)=>{
      if(i<half||i+half>=rows.length)return null;
      let sum=0;
      for(let j=i-half;j<=i+half;j++){
        const value=values[letters.indexOf(rows[j].aa)];
        if(value===undefined||(j>i-half&&parseInt(rows[j].resi)-parseInt(rows[j-1].resi)>1))return null;
        sum+=value;
      }
      return sum/width;
    });
  }
  function distance(a,b){
    if(!a?.xyz||!b?.xyz)return null;
    return Math.hypot(...a.xyz.map((x,i)=>x-b.xyz[i]));
  }
  function filter(rows,values,cutoff,below=false){
    const hits=[];let count=0;
    values.forEach((x,i)=>{
      if(!Number.isFinite(x))return;
      count++;
      if(below?x<cutoff:x>cutoff)hits.push(rows[i]);
    });
    return {hits,count,percent:count?(100*hits.length/count).toFixed(1)+'%':'Unavailable'};
  }
  function parse(text){
    const chains=new Map(),byId=new Map(),ranges=[],bonds=[],cells=new Map();
    const accessions=new Map(),compound=[],splitUniprot=new Set();
    let method='',resolution='';
    const key=(c,n)=>c+':'+n;
    for(const line of text.split(/\r?\n/)){
      const tag=line.slice(0,6).trim(),at=(i,j)=>line.slice(i-1,j).trim();
      if(tag==='ENDMDL')break;
      if(tag==='COMPND')compound.push(at(11,80));
      if(tag==='DBREF1'&&at(27,32)==='UNP')splitUniprot.add(at(13,13));
      if((tag==='DBREF'&&at(27,32)==='UNP')||(tag==='DBREF2'&&splitUniprot.delete(at(13,13)))){
        const chain=at(13,13),id=tag==='DBREF'?at(34,41):at(19,40);
        if(id){
          if(!accessions.has(chain))accessions.set(chain,new Set());
          accessions.get(chain).add(id);
        }
      }
      if(tag==='EXPDTA')method=at(11,80);
      if(line.startsWith('REMARK   2 RESOLUTION.'))resolution=line.match(/(\d+(?:\.\d+)?)\s+ANGSTROMS/)?.[1]||'';
      if(tag==='HELIX'||tag==='SHEET'){
        const h=tag==='HELIX';
        ranges.push({type:tag,chain:h?at(20,20):at(22,22),start:h?at(22,26):at(23,27),end:h?at(34,38):at(34,38)});
      }
      if(tag==='SSBOND')bonds.push([key(at(16,16),at(18,22)),key(at(30,30),at(32,36))]);
      if(tag!=='ATOM'||!['','A','1'].includes(at(17,17)))continue;
      const chain=at(22,22),resi=at(23,27),id=key(chain,resi);
      if(!byId.has(id)){
        if(!chains.has(chain))chains.set(chain,[]);
        const list=chains.get(chain);
        const row={chain,resi,aa:letters[codes.indexOf(at(18,20))]||'X',index:list.length,sum:0,n:0};
        byId.set(id,row);list.push(row);
      }
      const row=byId.get(id),b=at(61,66);
      if(b&&Number.isFinite(+b)){row.sum+=Number(b);row.n++}
      if(at(13,16)==='CA'){
        const xyz=[at(31,38),at(39,46),at(47,54)];
        if(xyz.every(v=>v&&Number.isFinite(+v)))row.xyz=xyz.map(Number);
      }
    }
    for(const r of ranges){
      const rows=chains.get(r.chain),a=byId.get(key(r.chain,r.start)),b=byId.get(key(r.chain,r.end));
      if(a&&b)for(let i=a.index;i<=b.index;i++)rows[i].ss=r.type;
    }
    for(const pair of bonds)for(const id of pair)if(byId.has(id))byId.get(id).bond=true;
    for(const row of byId.values()){
      row.b=row.n?row.sum/row.n:null;
      if(chains.size<2||!row.xyz)continue;
      const [x,y,z]=row.xyz.map(v=>Math.floor(v/10));
      for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)for(let k=z-1;k<=z+1;k++){
        for(const other of cells.get([i,j,k].join())||[]){
          if(other.chain===row.chain)continue;
          const gap=distance(row,other);
          if(gap>10)continue;
          for(const atom of [row,other]){
            atom.nearestChain=Math.min(atom.nearestChain??Infinity,gap);
            atom.contact=atom.nearestChain<=6;
          }
        }
      }
      const cell=[x,y,z].join();
      if(!cells.has(cell))cells.set(cell,[]);
      cells.get(cell).push(row);
    }
    const names=new Map();
    for(const entity of compound.join(' ').split(/MOL_ID:/)){
      const name=entity.match(/MOLECULE:\s*([^;]+)/)?.[1]?.trim();
      if(!name)continue;
      for(const chain of (entity.match(/CHAIN:\s*([^;]+)/)?.[1]||'').split(','))
        if(chain.trim())names.set(chain.trim(),name);
    }
    return {chains,method,resolution,ranges,bonds,accessions,names};
  }
  function markdown(view,summary){
    const lines=['## Structure & Sequence Dashboard Summary',
      'Structure '+(view.pdbId||view.uniprotAccession||'unlinked')+' / Chain '+(view.chainId||'unspecified'),
      'UniProt '+(view.uniprotAccession||'unlinked')];
    if(summary)lines.push(summary,'Theoretical sequence-based estimate (EMBOSS pKa); folded-state shifts not modeled.');
    else lines.push('Sequence estimates unavailable.');
    for(const p of view.pins||[])lines.push('- '+[p.target,p.chain,p.start+'-'+p.end,p.kind,p.label,p.recordId,p.quote,p.doi].filter(Boolean).join(' / '));
    lines.push('Saved analysis '+(view.runId||'unlinked'),'Reviewer notes: '+(view.notes||'none'),
      'Review acknowledgement: '+(view.reviewedAt||'not recorded')+'. An acknowledgement does not validate the science.');
    return lines;
  }
  const scaleRange=name=>[Math.min(...scales[name]),Math.max(...scales[name])];
  return {stats,profile,parse,markdown,scaleNames:Object.keys(scales),scaleRange,distance,filter};
})();
if(typeof module!=='undefined')module.exports=LabMath;
