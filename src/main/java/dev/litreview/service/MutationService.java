package dev.litreview.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Checks single amino-acid changes of a human protein against AlphaMissense, the AlphaFold team's model of which changes are likely to cause disease,
 * and against how sure AlphaFold is about the local structure. Every verdict comes from the fixed rules below, never from a language model:
 * the same change always gets the same answer and the same reasons. Results are estimates for researcher review.
 */
@Service
public class MutationService {
    /** AlphaMissense's own class limits: below 0.34 likely benign, above 0.564 likely pathogenic, between them ambiguous. */
    public static final double BENIGN_BELOW=0.34,PATHOGENIC_ABOVE=0.564;
    public static final String ESTIMATE="Estimate for researcher review. AlphaMissense predicts whether a change is likely to cause disease. It does not measure stability or whether a change improves the protein.";
    static final int CACHE=6,MAX_ALTERNATIVES=3;

    /** The protein has no scores: not human, or AlphaFold DB has no model of it. */
    public static class NoScores extends RuntimeException{public NoScores(String message){super(message);}}

    public record StructureEvidence(String source,String sourceLabel,String kind,String model,String internalId,
                                    String accession,String modelIdentifier,String modelVersion,String provider,String retrievedAt,
                                    String confidenceMetric,String confidenceNote,String mappingMethod,String mappingNote,
                                    List<String> warnings){}
    /** Every change at every position. scores[i][j] is the score of changing residue i+1 into AMINO.charAt(j); -1 where there is none (the residue itself). plddt[i] is -1 when unknown. */
    public record Landscape(String accession,String name,String gene,int length,String sequence,String aminoOrder,double[][] scores,double[] mean,int[] pathogenic,double[] plddt,StructureEvidence structure){}
    public record Alternative(String aa,String variant,double score,String cls){}
    public record Check(String accession,String protein,String variant,String wild,String mutant,int position,double score,String cls,String verdict,String headline,
                        List<String> reasons,List<String> caveats,Double plddt,String plddtBand,List<Alternative> alternatives,String note,
                        StructureEvidence structure,List<String> checksRun,List<String> checksNotRun,List<String> rejectionReasons){}

    private final ProteinSources sources;
    private final AlphaFoldService alphaFold;
    private final LinkedHashMap<String,Landscape> cache=new LinkedHashMap<>(8,.75f,true){
        @Override protected boolean removeEldestEntry(Map.Entry<String,Landscape> eldest){return size()>CACHE;}
    };

    public MutationService(ProteinSources sources){this(sources,null);}
    @Autowired
    public MutationService(ProteinSources sources,AlphaFoldService alphaFold){this.sources=sources;this.alphaFold=alphaFold;}

    public static String classOf(double score){return score<BENIGN_BELOW?"LBen":score>PATHOGENIC_ABOVE?"LPath":"Amb";}
    public static String bandOf(double plddt){return plddt>=90?"very high":plddt>=70?"confident":plddt>=50?"low":"very low";}

    /** Throws IllegalArgumentException for a malformed accession, NoScores when there are none, ProteinSources.Unavailable when a service does not answer. */
    public Landscape landscape(String accession){
        if(accession==null||!ProteinSources.ACCESSION.matcher(accession).matches())throw new IllegalArgumentException("Not a UniProt accession");
        synchronized(this){var hit=cache.get(accession);if(hit!=null)return hit;}
        var details=sources.details(accession).orElseThrow(()->new NoScores("No such protein"));
        String csv=sources.substitutions(accession).orElseThrow(()->new NoScores("No AlphaMissense scores for this protein. Coverage is limited to human proteins with available predictions."));
        String sequence=details.sequence();
        double[] plddt=new double[sequence.length()];Arrays.fill(plddt,-1);
        try{sources.model("af",accession).ifPresent(pdb->readConfidence(pdb,plddt));}catch(ProteinSources.Unavailable e){/* the scores still stand; local confidence is shown as unknown */}
        StructureEvidence evidence=structureEvidence(accession,plddt);
        var land=build(details,csv,plddt,evidence);
        synchronized(this){cache.put(accession,land);}
        return land;
    }

    private StructureEvidence structureEvidence(String accession,double[] plddt){
        boolean any=false;for(double p:plddt)if(p>=0){any=true;break;}
        String internalId=null,identifier=null,version=null,retrieved=null;
        if(alphaFold!=null){
            try{
                var listing=alphaFold.predictions(accession,false);
                if("models".equals(listing.state())&&listing.models()!=null&&!listing.models().isEmpty()){
                    var m=listing.models().stream().filter(x->x.providerId()==null||x.providerId().isBlank()||"GDM".equals(x.providerId())).findFirst().orElse(listing.models().get(0));
                    internalId=m.id();identifier=m.modelIdentifier();version=m.modelVersion();retrieved=m.retrievedAt();
                }
            }catch(Exception ignored){}
        }
        List<String> warnings=new ArrayList<>();
        warnings.add("This screen uses a predicted wild-type reference model, not a predicted mutant structure. pLDDT is model confidence, not measured stability or proof that a variant changes structure.");
        warnings.add("AlphaMissense estimates likely disease pathogenicity, not stability or whether a change improves the protein.");
        if(!any)warnings.add("Local AlphaFold pLDDT confidence was not available, so confidence-based structure reasons are absent.");
        if(version==null)warnings.add("The AlphaFold model version was not confirmed by the metadata service. Treat the structure reference as unversioned.");
        if(internalId==null)warnings.add("The AlphaFold DB internal model identifier was not confirmed; the wild-type model is referenced by UniProt accession only.");
        return new StructureEvidence("af","AlphaFold DB - predicted","predicted",accession,internalId,accession,
            identifier,version,"AlphaFold Protein Structure Database",retrieved,
            "pLDDT","Per-residue prediction confidence, not a B-factor, stability measurement or experimental accuracy.",
            "not evaluated","The mutation screen reads pLDDT by residue number from the wild-type model and does not revalidate sequence mapping.",
            List.copyOf(warnings));
    }

    static Landscape build(ProteinSources.Details d,String csv,double[] plddt,StructureEvidence evidence){
        int n=d.sequence().length();double[][] scores=new double[n][VariantNotation.AMINO.length()];
        for(double[] row:scores)Arrays.fill(row,-1);
        int read=0;
        for(String line:csv.split("\\R")){
            String[] f=line.split(",");
            if(f.length<2||f[0].length()<3)continue;
            int aa=VariantNotation.AMINO.indexOf(f[0].charAt(f[0].length()-1));
            int pos;double score;
            try{pos=Integer.parseInt(f[0].substring(1,f[0].length()-1));score=Double.parseDouble(f[1]);}catch(NumberFormatException e){continue;}
            if(aa<0||pos<1||pos>n||d.sequence().charAt(pos-1)!=f[0].charAt(0))continue; // a line that does not match this sequence is never used
            scores[pos-1][aa]=score;read++;
        }
        if(read==0)throw new NoScores("The mutation table does not match this protein's sequence.");
        double[] mean=new double[n];int[] path=new int[n];
        for(int i=0;i<n;i++){
            double sum=0;int k=0;
            for(double s:scores[i])if(s>=0){sum+=s;k++;if(s>PATHOGENIC_ABOVE)path[i]++;}
            mean[i]=k==0?-1:Math.round(sum/k*10000)/10000.0;
        }
        return new Landscape(d.accession(),d.name(),d.gene(),n,d.sequence(),VariantNotation.AMINO,scores,mean,path,plddt,evidence);
    }

    /** AlphaFold writes its confidence (pLDDT) into the B-factor column of each alpha carbon. */
    static void readConfidence(String pdb,double[] out){
        for(String line:pdb.split("\\R")){
            if(!line.startsWith("ATOM")||line.length()<66||!"CA".equals(line.substring(12,16).trim()))continue;
            try{int pos=Integer.parseInt(line.substring(22,26).trim());if(pos>=1&&pos<=out.length)out[pos-1]=Double.parseDouble(line.substring(60,66).trim());}
            catch(NumberFormatException ignored){}
        }
    }

    /** Throws IllegalArgumentException when the text is not a change or does not fit this protein, plus the exceptions of {@link #landscape}. */
    public Check check(String accession,String text){
        var v=VariantNotation.parse(text);
        var land=landscape(accession);
        if(v.position()>land.length())throw new IllegalArgumentException("Position "+v.position()+" is past the end. This protein has "+land.length()+" amino acids.");
        char actual=land.sequence().charAt(v.position()-1);
        if(actual!=v.wild())throw new IllegalArgumentException("Position "+v.position()+" is "+VariantNotation.name(actual)+" in this protein, not "+VariantNotation.name(v.wild())+". Check the number and the first letter.");
        return judge(land,v);
    }

    /** The fixed rules. */
    static Check judge(Landscape land,VariantNotation.Variant v){
        int i=v.position()-1;double[] row=land.scores()[i];
        double score=row[VariantNotation.AMINO.indexOf(v.mutant())];
        if(score<0)throw new IllegalArgumentException("AlphaMissense has no score for "+v.code()+".");
        String cls=classOf(score);
        int scored=0;for(double s:row)if(s>=0)scored++;
        int bad=land.pathogenic()[i];
        List<String> reasons=new ArrayList<>(),caveats=new ArrayList<>();
        String headline,verdict;
        switch(cls){
            case "LPath"->{verdict="reject";headline="Rejected: likely pathogenic";
                reasons.add(String.format("AlphaMissense scores %s at %.2f, above %.3f, so it is likely pathogenic: the change probably damages the protein's function.",v.code(),score,PATHOGENIC_ABOVE));}
            case "Amb"->{verdict="flag";headline="Flagged: uncertain";
                reasons.add(String.format("AlphaMissense scores %s at %.2f, between %.2f and %.3f, so it cannot say whether the change is harmful.",v.code(),score,BENIGN_BELOW,PATHOGENIC_ABOVE));}
            default->{verdict="pass";headline="Passed: likely benign";
                reasons.add(String.format("AlphaMissense scores %s at %.2f, below %.2f, so it is likely benign: the change is probably tolerated.",v.code(),score,BENIGN_BELOW));}
        }
        String feel=bad>=scored*.8?"very sensitive to change":bad>=scored*.4?"sensitive to change":bad<=scored*.1?"tolerant of change":"mixed in how it reacts to change";
        reasons.add(String.format("At position %d, %d of %d possible substitutions are predicted likely pathogenic, so the position is %s.",v.position(),bad,scored,feel));
        Double plddt=land.plddt()[i]>=0?land.plddt()[i]:null;String band=null;
        if(plddt==null)caveats.add("Local structure confidence is unknown here, so structure-based reasons cannot be given.");
        else{
            band=bandOf(plddt);
            if(plddt>=70)reasons.add(String.format("Model confidence is %s around position %d (pLDDT %.0f).",band,v.position(),plddt));
            else caveats.add(String.format("Model confidence around position %d is %s (pLDDT %.0f). Regions like this are often flexible, so the structure cannot support reasons about this position.",v.position(),band,plddt));
        }
        List<Alternative> alts=new ArrayList<>();
        for(int j=0;j<row.length;j++)if(row[j]>=0&&row[j]<score&&VariantNotation.AMINO.charAt(j)!=v.mutant())alts.add(new Alternative(String.valueOf(VariantNotation.AMINO.charAt(j)),""+v.wild()+v.position()+VariantNotation.AMINO.charAt(j),row[j],classOf(row[j])));
        alts.sort(Comparator.comparingDouble(Alternative::score));
        List<String> checksRun=new ArrayList<>();
        checksRun.add("AlphaMissense likely-pathogenicity score");
        checksRun.add("Amino-acid letter check against the UniProt sequence at position "+v.position());
        checksRun.add(plddt==null?"Wild-type AlphaFold pLDDT (not available at this position)":"Wild-type AlphaFold pLDDT at position "+v.position());
        List<String> checksNotRun=List.of(
            "Predicted mutant structure (AlphaFold DB serves precomputed wild-type models only)",
            "Stability or folding free-energy change (ddG)",
            "Steric clash, neighbour contact and annotated active-site checks",
            "Residue mapping revalidation against model coordinates",
            "Experimental validation");
        List<String> rejectionReasons="pass".equals(verdict)?List.of():List.copyOf(reasons);
        return new Check(land.accession(),land.name(),v.code(),VariantNotation.name(v.wild()),VariantNotation.name(v.mutant()),v.position(),score,cls,verdict,headline,reasons,caveats,plddt,band,alts.subList(0,Math.min(MAX_ALTERNATIVES,alts.size())),ESTIMATE,land.structure(),List.copyOf(checksRun),checksNotRun,rejectionReasons);
    }
}
