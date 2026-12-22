package dev.litreview.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** How people write a single amino-acid change: R175H, p.R175H, Arg175His, p.Arg175His. One place reads all of them, for typed input and for paper text. */
public final class VariantNotation {
    private VariantNotation(){}
    /** The 20 standard amino acids, in the order the mutation tables use. */
    public static final String AMINO="ACDEFGHIKLMNPQRSTVWY";
    private static final Map<String,Character> THREE=Map.ofEntries(
        Map.entry("ALA",'A'),Map.entry("ARG",'R'),Map.entry("ASN",'N'),Map.entry("ASP",'D'),Map.entry("CYS",'C'),Map.entry("GLN",'Q'),Map.entry("GLU",'E'),Map.entry("GLY",'G'),Map.entry("HIS",'H'),Map.entry("ILE",'I'),
        Map.entry("LEU",'L'),Map.entry("LYS",'K'),Map.entry("MET",'M'),Map.entry("PHE",'F'),Map.entry("PRO",'P'),Map.entry("SER",'S'),Map.entry("THR",'T'),Map.entry("TRP",'W'),Map.entry("TYR",'Y'),Map.entry("VAL",'V'));
    private static final String[] NAMES={"Alanine","Arginine","Asparagine","Aspartate","Cysteine","Glutamine","Glutamate","Glycine","Histidine","Isoleucine","Leucine","Lysine","Methionine","Phenylalanine","Proline","Serine","Threonine","Tryptophan","Tyrosine","Valine"};
    private static final String ALPHABETICAL="ARNDCQEGHILKMFPSTWYV";

    /** One change: the amino acid that was there, its 1-based position, and the one that replaces it. */
    public record Variant(char wild,int position,char mutant){public String code(){return ""+wild+position+mutant;}}
    /** A change found in running text, with where it sits (for quoting) and how it was written. */
    public record Mention(Variant variant,int start,int end,String written){}

    private static final Pattern TYPED_ONE=Pattern.compile("^(?:p\\.)?\\(?([A-Za-z])(\\d{1,5})([A-Za-z*])\\)?$");
    private static final Pattern TYPED_THREE=Pattern.compile("^(?:p\\.)?\\(?([A-Za-z]{3})(\\d{1,5})([A-Za-z]{3}|\\*)\\)?$");
    // In text, one letter forms must be upper case and stand alone, which excludes "H2O" but NOT "T47D" (a cell line that is also syntactically Thr47Asp);
    // scan() filters those by context afterwards. Three letter forms are unambiguous and may be any case.
    private static final Pattern IN_TEXT=Pattern.compile("(?<![A-Za-z0-9])(?:p\\.\\(?)?(?:([ACDEFGHIKLMNPQRSTVWY])([1-9]\\d{0,4})([ACDEFGHIKLMNPQRSTVWY])|(Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val)([1-9]\\d{0,4})(Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val))\\)?(?![A-Za-z0-9])");

    /** Reads typed input. Throws IllegalArgumentException with a message the user can act on. */
    public static Variant parse(String raw){
        String t=raw==null?"":raw.trim();
        Matcher three=TYPED_THREE.matcher(t);
        char wild,mutant;int position;
        if(three.matches()){
            Character w=THREE.get(three.group(1).toUpperCase()),m="*".equals(three.group(3))?null:THREE.get(three.group(3).toUpperCase());
            if(w==null)throw new IllegalArgumentException(three.group(1)+" is not one of the 20 standard amino acids.");
            if("*".equals(three.group(3))||"TER".equalsIgnoreCase(three.group(3)))throw new IllegalArgumentException("Stop codons are not scored. Write a change to another amino acid.");
            if(m==null)throw new IllegalArgumentException(three.group(3)+" is not one of the 20 standard amino acids.");
            wild=w;mutant=m;position=Integer.parseInt(three.group(2));
        }else{
            Matcher one=TYPED_ONE.matcher(t);
            if(!one.matches())throw new IllegalArgumentException("Write one change, for example R175H or Arg175His.");
            wild=Character.toUpperCase(one.group(1).charAt(0));
            if("*".equals(one.group(3)))throw new IllegalArgumentException("Stop codons are not scored. Write a change to another amino acid.");
            mutant=Character.toUpperCase(one.group(3).charAt(0));position=Integer.parseInt(one.group(2));
            if(AMINO.indexOf(wild)<0)throw new IllegalArgumentException(wild+" is not one of the 20 standard amino acids.");
            if(AMINO.indexOf(mutant)<0)throw new IllegalArgumentException(mutant+" is not one of the 20 standard amino acids.");
        }
        if(position<1)throw new IllegalArgumentException("Positions start at 1.");
        if(wild==mutant)throw new IllegalArgumentException("That is not a change: "+wild+position+mutant+" keeps the same amino acid.");
        return new Variant(wild,position,mutant);
    }

    // "T47D cells" is a cell line, not Thr47Asp. One-letter tokens are ambiguous by construction, so the only signal is what follows. Three-letter forms are never filtered. See plans/010.
    private static final Pattern CELL_LINE_CONTEXT=Pattern.compile("^\\s{0,2}(?:cell|cells|line|lines|strain|clone|xenograft|medium)\\b",Pattern.CASE_INSENSITIVE);
    // Heuristic, defence in depth: cell lines whose names fit the one-letter grammar. The authoritative guard is MutationEvidence's residue corroboration.
    private static final Set<String> NOT_VARIANTS=Set.of("T47D","C33A","T98G");

    /** Every single amino-acid change written in a piece of text, in order. A change whose two letters are the same is skipped. */
    public static List<Mention> scan(String text){
        List<Mention> out=new ArrayList<>();
        if(text==null)return out;
        Matcher m=IN_TEXT.matcher(text);
        while(m.find()){
            char w,x;int pos;
            if(m.group(1)!=null){w=m.group(1).charAt(0);pos=Integer.parseInt(m.group(2));x=m.group(3).charAt(0);}
            else{w=THREE.get(m.group(4).toUpperCase());pos=Integer.parseInt(m.group(5));x=THREE.get(m.group(6).toUpperCase());}
            if(w==x||pos>99999)continue;
            if(m.group(1)!=null&&(NOT_VARIANTS.contains(m.group())||CELL_LINE_CONTEXT.matcher(text.substring(m.end())).find()))continue;
            String written=m.group();int end=m.end();
            if(written.endsWith(")")&&!written.contains("(")){written=written.substring(0,written.length()-1);end--;} // a bracket that was never opened is not part of the change
            out.add(new Mention(new Variant(w,pos,x),m.start(),end,written));
        }
        return out;
    }

    /** "Arginine (R)" for a one-letter code. */
    public static String name(char aa){int i=ALPHABETICAL.indexOf(aa);return i<0?String.valueOf(aa):NAMES[i]+" ("+aa+")";}
}
