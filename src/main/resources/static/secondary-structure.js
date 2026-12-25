/* Secondary structure worked out from backbone coordinates, for model files that carry no HELIX or SHEET records
   (AlphaFold DB predictions are the common case). The vendored iCn3D parser would post the coordinates to NCBI's
   DSSP service instead, which the page's connect-src forbids and which would send a private model off this machine.

   The assignment is COMPUTED, never experimental: it comes from phi/psi backbone angles, not from a deposited record
   or a published assignment. Callers must label it as computed wherever they show it, and must not write it into a
   saved record as if it were a deposited HELIX or SHEET (see README-HANDOFF, "URL and evidence rules").
   Residues whose angles match neither region stay unassigned; a residue missing any backbone atom is never guessed. */
const SecondaryStructure=(()=>{
  'use strict';
  // Backbone regions, in degrees: the right-handed alpha helix and the beta region of the Ramachandran plot.
  const HELIX={phi:[-100,-30],psi:[-80,-5]},STRAND={phi:[-180,-45],psi:[[90,180],[-180,-170]]};
  const MIN_HELIX=4,MIN_STRAND=3;// shorter runs are noise at this resolution, not a turn of helix or a strand

  const sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
  const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const norm=a=>Math.hypot(a.x,a.y,a.z);

  /** The dihedral angle p1-p2-p3-p4 in degrees, or null when the points are degenerate. */
  function dihedral(p1,p2,p3,p4){
    const b1=sub(p2,p1),b2=sub(p3,p2),b3=sub(p4,p3);
    const n1=cross(b1,b2),n2=cross(b2,b3),m=cross(n1,b2);
    const x=dot(n1,n2),y=dot(m,n2)/norm(b2);
    if(!norm(n1)||!norm(n2))return null;
    return Math.atan2(y,x)*180/Math.PI*-1;
  }
  const inRange=(v,range)=>Array.isArray(range[0])?range.some(r=>v>=r[0]&&v<=r[1]):v>=range[0]&&v<=range[1];
  const matches=(region,phi,psi)=>inRange(phi,region.phi)&&inRange(psi,region.psi);

  /** Backbone atoms per chain, in file order: [{chain, resi, resn, iCode, N, CA, C}]. Only the first model is read. */
  function backbone(text){
    const out=new Map();
    for(const line of text.split('\n')){
      if(line.startsWith('ENDMDL'))break;
      if(!line.startsWith('ATOM'))continue;
      const name=line.slice(12,16).trim();
      if(!['N','CA','C'].includes(name))continue;
      const alt=line.slice(16,17).trim();
      if(alt&&alt!=='A')continue;// one conformer only, so angles come from a single consistent backbone
      const chain=line.slice(21,22),key=chain+line.slice(22,27);
      const x=Number(line.slice(30,38)),y=Number(line.slice(38,46)),z=Number(line.slice(46,54));
      if(![x,y,z].every(Number.isFinite))continue;
      if(!out.has(chain))out.set(chain,new Map());
      const chainMap=out.get(chain);
      if(!chainMap.has(key))chainMap.set(key,{chain,resi:line.slice(22,26).trim(),resn:line.slice(17,20).trim(),iCode:line.slice(26,27)});
      chainMap.get(key)[name]={x,y,z};
    }
    return out;
  }

  /** Runs of helix ('H') and strand ('E') per chain: [{chain, kind, start, end}] with start and end as residue entries. */
  function runs(text){
    const found=[];
    for(const residues of backbone(text).values()){
      const list=[...residues.values()];
      const kinds=list.map(()=>null);
      for(let i=1;i<list.length-1;i++){
        const prev=list[i-1],r=list[i],next=list[i+1];
        if(![prev.C,r.N,r.CA,r.C,next.N].every(Boolean))continue;// a gap in the chain: no angle, no assignment
        const phi=dihedral(prev.C,r.N,r.CA,r.C),psi=dihedral(r.N,r.CA,r.C,next.N);
        if(phi==null||psi==null)continue;
        kinds[i]=matches(HELIX,phi,psi)?'H':matches(STRAND,phi,psi)?'E':null;
      }
      let i=0;
      while(i<kinds.length){
        if(!kinds[i]){i++;continue}
        let j=i;
        while(j+1<kinds.length&&kinds[j+1]===kinds[i])j++;
        const length=j-i+1;
        if(length>=(kinds[i]==='H'?MIN_HELIX:MIN_STRAND))found.push({chain:list[i].chain,kind:kinds[i],start:list[i],end:list[j]});
        i=j+1;
      }
    }
    return found;
  }

  const pad=(v,n)=>String(v).padStart(n);
  const code=r=>r.iCode&&r.iCode.trim()?r.iCode:' ';
  /** The runs as PDB HELIX and SHEET records, in the column layout of the PDB format that iCn3D's parser reads. */
  function records(text){
    const found=runs(text);
    const strands=found.filter(r=>r.kind==='E').length;
    let helix=0,sheet=0,out='';
    for(const r of found){
      if(r.kind==='H'){
        helix++;
        out+='HELIX  '+pad(helix,3)+' '+pad(helix,3)+' '+pad(r.start.resn,3)+' '+r.chain+' '+pad(r.start.resi,4)+code(r.start)+
          ' '+pad(r.end.resn,3)+' '+r.chain+' '+pad(r.end.resi,4)+code(r.end)+' 1'+' '.repeat(30)+
          pad(Number(r.end.resi)-Number(r.start.resi)+1,5)+'\n';
      }else{
        sheet++;
        out+='SHEET  '+pad(sheet,3)+' '+pad('A',3)+pad(strands,2)+' '+pad(r.start.resn,3)+' '+r.chain+
          pad(r.start.resi,4)+code(r.start)+' '+pad(r.end.resn,3)+' '+r.chain+pad(r.end.resi,4)+code(r.end)+' 0\n';
      }
    }
    return out;
  }
  /** Whether the file already states its own secondary structure, in which case nothing here is used. */
  const hasRecords=text=>/^(HELIX|SHEET)/m.test(text);
  /** The file with computed records inserted, or the file unchanged when it states its own (or has no assignable run). */
  function withRecords(text){
    if(typeof text!=='string'||hasRecords(text))return text;
    const computed=records(text);
    if(!computed)return text;
    const at=text.search(/^(ATOM|HETATM|MODEL)/m);
    return at<0?text:text.slice(0,at)+computed+text.slice(at);
  }
  return {runs,records,hasRecords,withRecords,MIN_HELIX,MIN_STRAND};
})();
if(typeof module!=='undefined')module.exports=SecondaryStructure;
