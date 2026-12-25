package dev.litreview.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Side-by-side comparison of two existing structures: either an AlphaFold DB prediction and an
 * experimental PDB entry, two predictions, or two experimental entries. It never creates a mutant
 * model. Aligned residues are paired by global sequence alignment, superimposed with a quaternion
 * (Horn) fit over C-alpha coordinates, and reported with the exact RMSD scope and any excluded
 * outlier pairs. Confidence and PAE stay attached to each structure independently.
 */
@Service
public class StructureComparisonService {
    static final double OUTLIER_THRESHOLD=8.0;
    static final int MAX_ALIGN_RESIDUES=6000;
    static final int MAX_POINTS=2000;
    static final int MAX_EXCLUSIONS=100;
    static final String METHOD="global C-alpha sequence alignment (Needleman-Wunsch; match +2, mismatch -1, gap -2) with quaternion (Horn) superposition";

    private final AlphaFoldService alphaFold;
    private final ProteinSources sources;

    @Autowired
    public StructureComparisonService(AlphaFoldService alphaFold,ProteinSources sources){
        this.alphaFold=alphaFold;this.sources=sources;
    }

    public record StructureRef(
        String role,String source,String sourceLabel,String kind,String id,String accession,
        String modelIdentifier,String modelVersion,String provider,String name,Integer sequenceLength,
        String method,Double resolution,String confidence,String confidenceNote,String paeAvailability,
        String paeNote,String mapping,String mappingNote,String retrievedAt,Integer residueCount,
        List<String> chains,List<String> warnings
    ){}
    public record Exclusion(String left,String right,double distance){}
    public record PairPoint(String leftChain,String leftResi,String rightChain,String rightResi,String aa,
                            List<Double> left,List<Double> rightAligned,double distance,boolean included){}
    public record Alignment(String method,int leftResidues,int rightResidues,int alignedPairs,int usedPairs,
                            int excludedPairs,List<String> chains,Double rmsd,Double allPairRmsd,double outlierThreshold,
                            List<Exclusion> exclusions,boolean exclusionsTruncated,int pointCount,boolean pointsTruncated,
                            List<PairPoint> points,String note){}
    public record Comparison(StructureRef left,StructureRef right,Alignment alignment,boolean comparable,
                             String state,String message,List<String> warnings,String interpretationNote){}

    private record Ca(String chain,String resi,String icode,String aa,double x,double y,double z){}
    private record Loaded(StructureRef ref,List<Ca> residues){}
    record AlignPair(int i,int j){}
    record Transform(double[][] rotation,double[] translation){}
    private record Fit(double[][] p,double[][] q){}

    public Comparison compare(String rawLeftSource,String rawLeftId,String rawRightSource,String rawRightId){
        String leftSource=normalizeSource(rawLeftSource,"left");
        String rightSource=normalizeSource(rawRightSource,"right");
        String leftId=validId(rawLeftId,"left");
        String rightId=validId(rawRightId,"right");
        if(leftSource.equals(rightSource)&&leftId.equalsIgnoreCase(rightId))
            throw new IllegalArgumentException("Choose two different structures to compare.");
        Loaded left=leftSource.equals("af")?loadAlphaFold("left",leftId):loadPdb("left",leftId);
        Loaded right=rightSource.equals("af")?loadAlphaFold("right",rightId):loadPdb("right",rightId);
        List<String> warnings=new ArrayList<>(warningsBetween(left.ref(),right.ref()));
        if(left.residues().size()<3||right.residues().size()<3){
            String message="At least 3 C-alpha residues are required on each side for a meaningful superposition.";
            return notComparable(left,right,message,warnings);
        }
        String leftSeq=sequence(left.residues()),rightSeq=sequence(right.residues());
        List<AlignPair> pairs=align(leftSeq,rightSeq);
        int aligned=pairs.size();
        if(aligned<3){
            String message=aligned==0
                ?"No shared amino-acid letters were found by sequence alignment, so no residue pairs could be superimposed."
                :"Only "+aligned+" aligned residue pair"+(aligned==1?" was":"s were")+" found; at least 3 are required for a valid C-alpha RMSD.";
            return notComparable(left,right,message,warnings,aligned,leftSeq.length(),rightSeq.length());
        }
        List<double[]> p=new ArrayList<>(aligned),q=new ArrayList<>(aligned);
        for(AlignPair pair:pairs){
            Ca l=left.residues().get(pair.i()),r=right.residues().get(pair.j());
            p.add(new double[]{l.x(),l.y(),l.z()});
            q.add(new double[]{r.x(),r.y(),r.z()});
        }
        Transform allFit=fit(p,q);
        double allRmsd=rmsd(allFit,p,q);
        boolean[] inlier=new boolean[aligned];
        java.util.Arrays.fill(inlier,true);
        List<Integer> excluded=new ArrayList<>();
        Transform fit=allFit;
        for(int round=0;round<3;round++){
            List<Integer> newlyExcluded=new ArrayList<>();
            int remaining=0;
            for(int k=0;k<aligned;k++)if(inlier[k])remaining++;
            for(int k=0;k<aligned;k++){
                if(!inlier[k])continue;
                double d=distance(fit,q.get(k),p.get(k));
                if(d>OUTLIER_THRESHOLD)newlyExcluded.add(k);
            }
            if(newlyExcluded.isEmpty()||remaining-newlyExcluded.size()<3)break;
            for(int k:newlyExcluded){inlier[k]=false;excluded.add(k);}
            List<double[]> pi=new ArrayList<>(),qi=new ArrayList<>();
            for(int k=0;k<aligned;k++)if(inlier[k]){pi.add(p.get(k));qi.add(q.get(k));}
            fit=fit(pi,qi);
        }
        if(excluded.isEmpty()){
            fit=allFit;
            java.util.Arrays.fill(inlier,true);
        }
        List<double[]> pi=new ArrayList<>(),qi=new ArrayList<>();
        for(int k=0;k<aligned;k++)if(inlier[k]){pi.add(p.get(k));qi.add(q.get(k));}
        double rmsd=excluded.isEmpty()?allRmsd:rmsd(fit,pi,qi);
        Set<String> chainPairs=new LinkedHashSet<>();
        List<Exclusion> exclusions=new ArrayList<>();
        List<PairPoint> points=new ArrayList<>();
        for(int k=0;k<aligned;k++){
            AlignPair pair=pairs.get(k);
            Ca l=left.residues().get(pair.i()),r=right.residues().get(pair.j());
            if(inlier[k])chainPairs.add(displayChain(l.chain())+" ↔ "+displayChain(r.chain()));
            double[] alignedQ=apply(fit,q.get(k));
            double d=dist(alignedQ,p.get(k));
            if(!inlier[k]&&exclusions.size()<MAX_EXCLUSIONS)
                exclusions.add(new Exclusion(caLabel(l),caLabel(r),round2(d)));
            if(points.size()<MAX_POINTS)
                points.add(new PairPoint(l.chain(),l.resi(),r.chain(),r.resi(),String.valueOf(l.aa()),
                    List.of(round2(l.x()),round2(l.y()),round2(l.z())),
                    List.of(round2(alignedQ[0]),round2(alignedQ[1]),round2(alignedQ[2])),
                    round2(d),inlier[k]));
        }
        int used=aligned-excluded.size();
        String note="C-alpha RMSD is computed after superposition over "+used+" paired residues in chain pair"+(chainPairs.size()==1?"":"s")+" "
            +String.join(", ",chainPairs)+". Outlier pairs beyond "+OUTLIER_THRESHOLD+" Å were removed iteratively and refitted; "+
            (excluded.isEmpty()?"none were removed.":excluded.size()+" pair"+(excluded.size()==1?" was":"s were")+" excluded. ")
            +"RMSD is not a stability measurement, and it does not prove a mutation effect.";
        Alignment alignment=new Alignment(METHOD,left.residues().size(),right.residues().size(),aligned,used,
            excluded.size(),new ArrayList<>(chainPairs),round2(rmsd),round2(allRmsd),OUTLIER_THRESHOLD,exclusions,
            excluded.size()>exclusions.size(),points.size(),aligned>points.size(),points,note);
        String interpretation="Each structure keeps its own confidence and PAE. "
            +(left.ref().kind().equals("predicted")&&right.ref().kind().equals("predicted")
                ?"Both inputs are predicted wild-type models; this is not a predicted mutant versus wild-type comparison."
                :"Predicted confidence/uncertainty and experimental structure quality are different kinds of evidence and are not compared as stability values.");
        return new Comparison(left.ref(),right.ref(),alignment,true,"compared",null,List.copyOf(warnings),interpretation);
    }

    private Comparison notComparable(Loaded left,Loaded right,String message,List<String> warnings){
        return notComparable(left,right,message,warnings,0,left.residues().size(),right.residues().size());
    }
    private Comparison notComparable(Loaded left,Loaded right,String message,List<String> warnings,int aligned,int leftN,int rightN){
        Alignment alignment=new Alignment(METHOD,leftN,rightN,aligned,0,0,List.of(),null,null,OUTLIER_THRESHOLD,List.of(),false,0,false,List.of(),
            "No RMSD was reported. "+message);
        return new Comparison(left.ref(),right.ref(),alignment,false,"not-comparable",message,List.copyOf(warnings),
            "No structural superposition was reported. Confidence, PAE and experimental metadata remain separate per structure.");
    }

    private Loaded loadAlphaFold(String role,String rawId){
        String id=rawId;
        if(!id.startsWith("af-")&&AlphaFoldService.ACCESSION.matcher(id.toUpperCase(Locale.ROOT)).matches()){
            String acc=id.toUpperCase(Locale.ROOT);
            var listing=alphaFold.predictions(acc,false);
            if(!"models".equals(listing.state())||listing.models().isEmpty()){
                throw new AlphaFoldService.NotFound("no-prediction",listing.message()!=null?listing.message():"AlphaFold DB has no prediction for "+acc+".");
            }
            var chosen=listing.models().stream().filter(m->m.providerId()==null||m.providerId().isBlank()||"GDM".equals(m.providerId())).findFirst().orElse(listing.models().get(0));
            id=chosen.id();
        }
        AlphaFoldService.Structure meta=alphaFold.metadata(id);
        String pdb=alphaFold.coordinates(id).text();
        List<Ca> residues=parseCa(pdb);
        List<String> warnings=new ArrayList<>();
        warnings.add("Predicted model (AlphaFold DB). pLDDT and PAE are prediction confidence/uncertainty, not experimental measurements, stability, or proof of function.");
        if(meta.modelVersion()==null||meta.modelVersion().isBlank())warnings.add("The provider did not report a model version.");
        if(meta.sequenceLength()!=null&&residues.size()<meta.sequenceLength())
            warnings.add("Only "+residues.size()+" modeled C-alpha residues were parsed from a sequence of "+meta.sequenceLength()+"; missing residues are not aligned.");
        if(chainSet(residues).size()>1)
            warnings.add("Multiple chains are present; alignment follows concatenated sequence order. Check the reported chain pairs and RMSD scope.");
        String conf=meta.confidence()!=null&&meta.confidence().available()&&meta.confidence().mean()!=null
            ?String.format(Locale.ROOT,"Mean pLDDT %.1f (prediction confidence; not experimental accuracy or stability)",meta.confidence().mean())
            :"No usable pLDDT confidence data";
        String paeAvail=meta.pae()==null?"unavailable":(Boolean.TRUE.equals(meta.pae().available())?"available":("unknown".equals(meta.pae().availability())?"unknown":"unavailable"));
        String paeNote=meta.pae()==null?"No PAE record was returned by the provider.":(meta.pae().message()!=null?meta.pae().message():
            ("available".equals(paeAvail)?"PAE is available for this model; it is predicted aligned error, not measured displacement.":"PAE is not available for this model."));
        String mapping=meta.mapping()==null?"not reported":
            (meta.mapping().method()+" ("+meta.mapping().matched()+"/"+meta.mapping().observed()+" residues matched)");
        String mappingNote=meta.mapping()!=null&&meta.mapping().note()!=null?meta.mapping().note():"Residue mapping was not reported.";
        StructureRef ref=new StructureRef(role,"af","AlphaFold DB — predicted","predicted",meta.id(),meta.uniprotAccession(),
            meta.modelIdentifier(),meta.modelVersion(),meta.provenance()!=null?meta.provenance().provider():"AlphaFold Protein Structure Database",
            meta.description(),meta.sequenceLength(),null,null,conf,"pLDDT is per-residue prediction confidence, not a B-factor or stability.",paeAvail,paeNote,
            mapping,mappingNote,meta.retrievedAt(),residues.size(),chainSet(residues),List.copyOf(warnings));
        return new Loaded(ref,residues);
    }
    private Loaded loadPdb(String role,String rawId){
        String id=rawId.toUpperCase(Locale.ROOT);
        if(!ProteinSources.PDB_ID.matcher(id).matches()||!id.matches("[1-9][A-Z0-9]{3}"))
            throw new IllegalArgumentException("A PDB ID must be four characters, starting with a digit, for example 1UBQ.");
        ProteinSources.PdbInfo info=sources.pdb(id).orElseThrow(()->new AlphaFoldService.NotFound("pdb-not-found","No PDB entry "+id+" was found."));
        String pdb=sources.model("pdb",id).orElseThrow(()->new AlphaFoldService.NotFound("pdb-coordinates-unavailable","No coordinates are available for PDB "+id+"."));
        List<Ca> residues=parseCa(pdb);
        List<String> warnings=new ArrayList<>();
        warnings.add("Experimental structure from RCSB PDB. pLDDT and PAE do not apply to experimental coordinates.");
        if(residues.isEmpty())warnings.add("No C-alpha coordinates could be parsed from the PDB file.");
        if(chainSet(residues).size()>1)
            warnings.add("Multiple chains are present; alignment follows concatenated sequence order. Check the reported chain pairs and RMSD scope.");
        String confidence="Not applicable (experimental structure); pLDDT is not a PDB B-factor.";
        String pae="Not applicable (experimental structure)";
        StructureRef ref=new StructureRef(role,"pdb","RCSB PDB — experimental","experimental",id,null,id,null,
            "RCSB Protein Data Bank",info.title()==null||info.title().isBlank()?id:info.title(),
            residues.isEmpty()?null:residues.size(),info.method(),info.resolution(),
            confidence,"Experimental coordinates do not have model pLDDT confidence; the B-factor column has a different meaning.",
            pae,"PAE is a prediction-uncertainty output and is not provided for experimental PDB coordinates.",
            "PDB residue numbering; C-alpha residues parsed from the coordinate file",
            "Experimental residue numbering is used directly; missing or alternate residues are not invented.",Instant.now().toString(),
            residues.size(),chainSet(residues),List.copyOf(warnings));
        return new Loaded(ref,residues);
    }

    private static List<String> warningsBetween(StructureRef left,StructureRef right){
        List<String> warnings=new ArrayList<>();
        boolean lp="predicted".equals(left.kind()),rp="predicted".equals(right.kind());
        if(lp&&rp){
            warnings.add("Both structures are predicted wild-type models. Comparing them is not a predicted mutant versus wild-type analysis.");
            if(left.id().equals(right.id()))warnings.add("Both sides refer to the same internal structure id.");
            else if(left.accession()!=null&&left.accession().equals(right.accession())&&java.util.Objects.equals(left.modelVersion(),right.modelVersion()))
                warnings.add("Both sides describe the same UniProt accession and model version; this is likely the same predicted model.");
        }else if(lp!=rp){
            warnings.add("One structure is predicted and the other is experimental. Differences include prediction error, experimental conditions, missing residues, ligands, and model/chain coverage—not necessarily a mutation effect.");
        }else{
            warnings.add("Both structures are experimental. Chain choice, ligands, resolution, alternate conformations and missing residues affect the comparison.");
        }
        return warnings;
    }

    private static String normalizeSource(String raw,String side){
        String s=raw==null?"":raw.trim().toLowerCase(Locale.ROOT);
        if(Set.of("af","alphafold","alphafold-db","predicted").contains(s))return "af";
        if(Set.of("pdb","rcsb","experimental").contains(s))return "pdb";
        throw new IllegalArgumentException("The "+side+" source must be 'af' (AlphaFold DB) or 'pdb' (RCSB PDB).");
    }
    private static String validId(String raw,String side){
        String s=raw==null?"":raw.trim();
        if(s.isEmpty()||s.length()>100||!s.matches("[A-Za-z0-9_.-]+"))
            throw new IllegalArgumentException("Provide a valid "+side+" structure identifier.");
        return s;
    }

    /* ---------- coordinates and sequence alignment ---------- */
    private static List<Ca> parseCa(String pdb){
        Map<String,Ca> best=new LinkedHashMap<>();
        for(String line:(pdb==null?"":pdb).split("\\R")){
            if(line.startsWith("ENDMDL")&&!best.isEmpty())break;
            if(line.length()<54)continue;
            String record=line.substring(0,6);
            if(!record.equals("ATOM  ")&&!record.equals("HETATM"))continue;
            String atom=line.substring(12,16).trim();
            if(!"CA".equals(atom))continue;
            String resn=line.substring(17,20).trim().toUpperCase(Locale.ROOT);
            if(record.equals("HETATM")&&!"MSE".equals(resn))continue;
            char alt=line.length()>16?line.charAt(16):' ';
            if(alt!=' '&&alt!='A'&&alt!='1')continue;
            String chain=line.substring(21,22).trim();
            String resi=line.substring(22,26).trim();
            String icode=line.length()>26?line.substring(26,27).trim():"";
            if(resi.isEmpty())continue;
            String key=chain+"|"+resi+"|"+icode;
            if(best.containsKey(key))continue;
            String aa=oneLetter(resn);
            if(aa==null)aa="X";
            try{
                double x=Double.parseDouble(line.substring(30,38).trim());
                double y=Double.parseDouble(line.substring(38,46).trim());
                double z=Double.parseDouble(line.substring(46,54).trim());
                if(!Double.isFinite(x)||!Double.isFinite(y)||!Double.isFinite(z))continue;
                best.put(key,new Ca(chain,resi,icode,aa,x,y,z));
            }catch(NumberFormatException ignored){}
        }
        List<Ca> out=new ArrayList<>(best.values());
        out.sort(Comparator.comparing((Ca c)->c.chain())
            .thenComparingInt(c->resiNumber(c.resi()))
            .thenComparing(c->c.resi())
            .thenComparing(c->c.icode()));
        return out;
    }
    private static String oneLetter(String resn){
        return switch(resn){
            case "ALA"->"A";case "ARG"->"R";case "ASN"->"N";case "ASP"->"D";case "CYS"->"C";
            case "GLN"->"Q";case "GLU"->"E";case "GLY"->"G";case "HIS"->"H";case "ILE"->"I";
            case "LEU"->"L";case "LYS"->"K";case "MET","MSE"->"M";case "PHE"->"F";case "PRO"->"P";
            case "SER"->"S";case "THR"->"T";case "TRP"->"W";case "TYR"->"Y";case "VAL"->"V";
            case "SEC"->"U";case "PYL"->"O";default->null;
        };
    }
    private static int resiNumber(String resi){try{return Integer.parseInt(resi);}catch(NumberFormatException e){return 0;}}
    private static String sequence(List<Ca> residues){
        StringBuilder b=new StringBuilder(residues.size());
        for(Ca c:residues)b.append(c.aa());
        return b.toString();
    }
    private static List<String> chainSet(List<Ca> residues){
        Set<String> out=new LinkedHashSet<>();
        for(Ca c:residues)out.add(c.chain());
        return List.copyOf(out);
    }
    private static String displayChain(String chain){return chain==null||chain.isEmpty()?"_":chain;}
    private static String caLabel(Ca c){return displayChain(c.chain())+":"+c.aa()+c.resi()+(c.icode().isEmpty()?"":c.icode());}

    /** Global Needleman-Wunsch traceback returning index pairs with identical, known amino-acid letters. */
    static List<AlignPair> align(String a,String b){
        int n=a.length(),m=b.length();
        if(n>MAX_ALIGN_RESIDUES||m>MAX_ALIGN_RESIDUES)
            throw new IllegalArgumentException("Structures are too large for exact sequence alignment ("+n+" and "+m+" C-alpha residues; limit "+MAX_ALIGN_RESIDUES+" per structure).");
        int[] prev=new int[m+1],cur=new int[m+1];
        byte[][] trace=new byte[n+1][m+1];
        for(int j=1;j<=m;j++){prev[j]=prev[j-1]-2;trace[0][j]=2;}
        for(int i=1;i<=n;i++){
            cur[0]=prev[0]-2;trace[i][0]=1;
            for(int j=1;j<=m;j++){
                int diag=prev[j-1]+(a.charAt(i-1)==b.charAt(j-1)&&a.charAt(i-1)!='X'?2:-1);
                int up=prev[j]-2,left=cur[j-1]-2;
                if(diag>=up&&diag>=left){cur[j]=diag;trace[i][j]=0;}
                else if(up>=left){cur[j]=up;trace[i][j]=1;}
                else{cur[j]=left;trace[i][j]=2;}
            }
            int[] swap=prev;prev=cur;cur=swap;
        }
        List<AlignPair> out=new ArrayList<>();
        int i=n,j=m;
        while(i>0||j>0){
            byte dir=(byte)((i>0&&j>0)?trace[i][j]:(i>0?1:2));
            if(dir==0&&i>0&&j>0){
                if(a.charAt(i-1)==b.charAt(j-1)&&a.charAt(i-1)!='X')out.add(new AlignPair(i-1,j-1));
                i--;j--;
            }else if(dir==1||j==0)i--;
            else j--;
        }
        java.util.Collections.reverse(out);
        return out;
    }

    /* ---------- Horn quaternion superposition and RMSD ---------- */
    static Transform fit(List<double[]> p,List<double[]> q){
        int n=Math.min(p.size(),q.size());
        if(n<3)throw new IllegalArgumentException("At least 3 paired points are required for superposition.");
        double[] pm=mean(p),qm=mean(q);
        double[][] s=new double[3][3];
        for(int k=0;k<n;k++){
            double[] pp=p.get(k),qq=q.get(k);
            for(int a=0;a<3;a++)for(int b=0;b<3;b++)s[a][b]+=(qq[a]-qm[a])*(pp[b]-pm[b]);
        }
        double[][] n4={
            {s[0][0]+s[1][1]+s[2][2],s[1][2]-s[2][1],s[2][0]-s[0][2],s[0][1]-s[1][0]},
            {s[1][2]-s[2][1],s[0][0]-s[1][1]-s[2][2],s[0][1]+s[1][0],s[2][0]+s[0][2]},
            {s[2][0]-s[0][2],s[0][1]+s[1][0],-s[0][0]+s[1][1]-s[2][2],s[1][2]+s[2][1]},
            {s[0][1]-s[1][0],s[2][0]+s[0][2],s[1][2]+s[2][1],-s[0][0]-s[1][1]+s[2][2]}
        };
        double[] quat=largestEigenvector(n4);
        double w=quat[0],x=quat[1],y=quat[2],z=quat[3];
        double[][] r={
            {1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)},
            {2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)},
            {2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)}
        };
        double[] t=new double[3];
        for(int a=0;a<3;a++)t[a]=pm[a]-(r[a][0]*qm[0]+r[a][1]*qm[1]+r[a][2]*qm[2]);
        return new Transform(r,t);
    }
    private static double[] mean(List<double[]> points){
        double[] m=new double[3];
        for(double[] p:points)for(int a=0;a<3;a++)m[a]+=p[a];
        for(int a=0;a<3;a++)m[a]/=Math.max(1,points.size());
        return m;
    }
    private static double[] apply(Transform fit,double[] point){
        double[] out=new double[3];
        for(int a=0;a<3;a++)out[a]=fit.rotation()[a][0]*point[0]+fit.rotation()[a][1]*point[1]+fit.rotation()[a][2]*point[2]+fit.translation()[a];
        return out;
    }
    private static double distance(Transform fit,double[] q,double[] p){
        return dist(apply(fit,q),p);
    }
    private static double dist(double[] a,double[] b){
        double dx=a[0]-b[0],dy=a[1]-b[1],dz=a[2]-b[2];
        return Math.sqrt(dx*dx+dy*dy+dz*dz);
    }
    static double rmsd(Transform fit,List<double[]> p,List<double[]> q){
        double sum=0;
        for(int k=0;k<p.size();k++){double d=distance(fit,q.get(k),p.get(k));sum+=d*d;}
        return Math.sqrt(sum/Math.max(1,p.size()));
    }
    private static double[] largestEigenvector(double[][] matrix){
        int n=matrix.length;
        double[][] a=new double[n][n],v=new double[n][n];
        for(int i=0;i<n;i++){
            System.arraycopy(matrix[i],0,a[i],0,n);
            v[i][i]=1;
        }
        for(int sweep=0;sweep<80;sweep++){
            int p=0,q=1;double max=0;
            for(int i=0;i<n;i++)for(int j=i+1;j<n;j++)if(Math.abs(a[i][j])>max){max=Math.abs(a[i][j]);p=i;q=j;}
            if(max<1e-12)break;
            double tau=(a[q][q]-a[p][p])/(2*a[p][q]);
            double t=tau==0?1:(tau>0?1:-1)/(Math.abs(tau)+Math.sqrt(1+tau*tau));
            double c=1/Math.sqrt(1+t*t),s=t*c;
            for(int k=0;k<n;k++){
                if(k==p||k==q)continue;
                double akp=a[k][p],akq=a[k][q];
                a[k][p]=a[p][k]=c*akp-s*akq;
                a[k][q]=a[q][k]=s*akp+c*akq;
            }
            double app=a[p][p],aqq=a[q][q],apq=a[p][q];
            a[p][p]=c*c*app-2*s*c*apq+s*s*aqq;
            a[q][q]=s*s*app+2*s*c*apq+c*c*aqq;
            a[p][q]=a[q][p]=0;
            for(int k=0;k<n;k++){
                double vkp=v[k][p],vkq=v[k][q];
                v[k][p]=c*vkp-s*vkq;
                v[k][q]=s*vkp+c*vkq;
            }
        }
        int best=0;for(int i=1;i<n;i++)if(a[i][i]>a[best][best])best=i;
        double[] out=new double[n];
        for(int i=0;i<n;i++)out[i]=v[i][best];
        double norm=0;for(double x:out)norm+=x*x;
        norm=Math.sqrt(norm);
        if(norm>0)for(int i=0;i<n;i++)out[i]/=norm;
        return out;
    }
    private static double round2(double v){return Math.round(v*100.0)/100.0;}
}
