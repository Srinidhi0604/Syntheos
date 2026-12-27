// What the Workpad reads out of typed text: protein ids, variants, names and a pasted sequence. No page access, so node can test it.
const WorkpadDetect=(()=>{
'use strict';
// Accession alternation is identical to StructureService.UNIPROT_REF / structure-pane.js; the prefixed forms are reused as-is.
const ACC_SRC='[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2}';
const PDB_REF=/\bPDB(?:\s+(?:ID|entry|code))?[:\s]+([1-9][A-Za-z0-9]{3})\b/gi;
const UNIPROT_REF=/\bUniProt(?:KB)?(?:\s+(?:ID|accession))?[:\s]+([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/g;
const ACC=new RegExp('\\b('+ACC_SRC+')\\b','g'),ACC_ONE=new RegExp('^(?:'+ACC_SRC+')$');
const AF=new RegExp('\\bAF-('+ACC_SRC+')-F\\d+\\b','gi');
const PDB=/\b([1-9][A-Za-z0-9]{3})\b/g;
const AA1='ACDEFGHIKLMNPQRSTVWY',AA3={Ala:'A',Arg:'R',Asn:'N',Asp:'D',Cys:'C',Gln:'Q',Glu:'E',Gly:'G',His:'H',Ile:'I',Leu:'L',Lys:'K',Met:'M',Phe:'F',Pro:'P',Ser:'S',Thr:'T',Trp:'W',Tyr:'Y',Val:'V'};
const VAR1=new RegExp(`\\b(?:p\\.)?([${AA1}])(\\d{1,5})([${AA1}])\\b`,'g');
const VAR3=/\bp\.((?:Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val))(\d{1,5})((?:Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val))\b/g;
const MAX_NAMES=5;

function detect(text){
  const ids=new Map(),variants=new Map(),names=[];
  const addId=(key,kind,q)=>{if(!ids.has(key))ids.set(key,{key,kind,q})};
  for(const m of text.matchAll(AF))addId(m[1].toUpperCase(),'af',m[1].toUpperCase());
  for(const m of text.matchAll(UNIPROT_REF))addId(m[1],'uniprot',m[1]);
  for(const m of text.matchAll(ACC))addId(m[1],'uniprot',m[1]);
  for(const m of text.matchAll(PDB_REF))addId(m[1].toUpperCase(),'pdb',m[1].toUpperCase());
  for(const m of text.matchAll(PDB))if(/[A-Za-z]/.test(m[1])&&!ACC_ONE.test(m[1]))addId(m[1].toUpperCase(),'pdb',m[1].toUpperCase());
  for(const m of text.matchAll(VAR3)){const s=AA3[m[1]]+m[2]+AA3[m[3]];variants.set(s,{label:m[0],short:s})}
  for(const m of text.matchAll(VAR1)){const s=m[1]+m[2]+m[3];if(!variants.has(s))variants.set(s,{label:m[0],short:s})}
  // A PDB-shaped token that is really a variant (e.g. none start with a digit, so only guard odd overlaps).
  for(const v of variants.keys())ids.delete(v);
  for(const raw of text.split(/\n+/)){
    const line=raw.trim();if(!line)continue;
    let rest=line.replace(AF,' ').replace(UNIPROT_REF,' ').replace(PDB_REF,' ').replace(VAR3,' ').replace(VAR1,' ').replace(ACC,' ');
    rest=rest.replace(PDB,t=>/[A-Za-z]/.test(t)?' ':t).replace(/[^\p{L}\p{N}\s\-\/()]/gu,' ').replace(/\s+/g,' ').trim();
    if(rest.length>=3&&rest.length<=40&&rest.split(' ').length<=4&&/\p{L}{2}/u.test(rest)&&!/^(?:pdb|uniprot|alphafold|af)$/i.test(rest)&&!names.some(n=>n.toLowerCase()===rest.toLowerCase()))names.push(rest);
  }
  return{ids:[...ids.values()],variants:[...variants.values()],names:names.slice(0,MAX_NAMES)};
}

/* An amino-acid sequence written on the pad: 20+ IUPAC letters across lines, ignoring whitespace, digits and FASTA headers. */
const AA_LINE=new RegExp(`^[${AA1}0-9\\s]+$`,'i');
function findSequence(text){
  let best='',buf='';
  const flush=()=>{if(buf.length>best.length)best=buf;buf=''};
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();
    if(!line||line.startsWith('>')){flush();continue}
    if(AA_LINE.test(line)&&/[a-z]/i.test(line))buf+=line.replace(/[^a-z]/gi,'').toUpperCase();
    else flush();
  }
  flush();
  return best.length>=20?best:null;
}
return {detect,findSequence,MAX_NAMES};
})();
if(typeof module!=='undefined')module.exports=WorkpadDetect;
