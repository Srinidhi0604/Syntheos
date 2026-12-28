package dev.litreview.service;

import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds amino-acid changes of one protein in the papers the user already has, and sets what each paper says against what AlphaMissense predicts.
 * Fixed rules only, no language model. A pin is shown only when its quote is copied word for word from the paper, the paper names the protein,
 * and the amino acid it writes is really the one at that position. A change in a paper about this protein that fails the last test is listed as unmatched, never as a pin.
 * Papers that never name the protein are skipped.
 */
@Service
public class MutationEvidence {
    /** What a paper's sentence says about a change, read from fixed keyword lists. */
    static final List<String> HARMFUL=List.of("loss of function","loss-of-function","inactivat","pathogenic","oncogenic","deleterious","dominant-negative","dominant negative","destabili","unfold","misfold","disrupt","abolish","impair","hotspot","defective","loses ","lost ","reduced dna binding","reduced activity","gain-of-function","gain of function","cancer-associated");
    static final List<String> TOLERATED=List.of("benign","neutral","tolerated","no effect","no significant","did not affect","does not affect","not affect","retain","preserv","wild-type-like","wild type-like","polymorphism","common variant","stabiliz","thermostab","rescue","restor","second-site","no loss of","without loss");
    /** Words that report a change as having failed: no activity, no expression, no fold. Narrower than HARMFUL on purpose: a wrong entry here removes a change from every later design run. */
    static final List<String> FAILURES=List.of("abolish","no detectable","inactive","inactivat","insoluble","failed to express","did not express","no expression","aggregat","misfold","loss of activity","loss of function","catalytically dead","no activity","lost all");
    private static final Pattern NEGATED=Pattern.compile("\\b(?:not|no|never|without|neither|nor|fail(?:s|ed)? to)\\b|n't");
    static final int NEGATION_WINDOW=40;
    static final int MAX_QUOTE=420,MAX_PINS=200,MAX_UNMATCHED=30;

    /** One reading of one change in one paper. status: agree, conflict or unclear (the paper or the prediction gives no clear call). failure is the word that makes the sentence a reported failure of this change (abolish, insoluble, ...), or null: see {@link #failureCue}. */
    public record Pin(String variant,int position,String status,String reading,String cue,String score,String cls,String note,String quote,String doi,String title,String year,String source,String field,String failure){}
    /** A change the text writes that could not be tied to this protein, and why. */
    public record Unmatched(String written,String why,String doi,String title){}
    public record Publication(String title,String doi,String year,String source,String excerpt){}
    public record Evidence(String accession,List<Pin> pins,List<Unmatched> unmatched,int papersRead,String searched,List<Publication> publications){}
    /** A paper's text, by field, and where it came from. */
    public record Doc(String doi,String title,String year,String source,Map<String,String> fields){}

    private final MutationService mutations;
    private final WorkspaceService workspace;

    @Autowired
    public MutationEvidence(MutationService mutations,WorkspaceService workspace){this.mutations=mutations;this.workspace=workspace;}

    /** Reads the library and saved research sessions; when {@code query} is not blank, also the papers a live search for it returns (not saved). */
    public Evidence find(String accession,String query){
        var land=mutations.landscape(accession);
        List<Doc> docs=savedDocuments();
        String searched=null;
        if(query!=null&&!query.isBlank()){searched=query.trim();for(Paper p:workspace.searchDetailed(searched).papers())docs.add(doc(p,"search"));}
        var found=analyse(land,docs);
        return new Evidence(accession,found.pins(),found.unmatched(),found.papersRead(),searched,found.publications());
    }

    /** Reading saved passages does not require an AlphaMissense dataset. */
    public Evidence passages(ProteinSources.Details protein){
        return analyse(protein.accession(),protein.name(),protein.gene(),protein.sequence(),savedDocuments(),null);
    }

    public List<Doc> libraryDocuments(){
        return workspace.state().library.stream().map(p->doc(p,"library")).toList();
    }

    /** The library and saved research sessions, the same documents {@link #passages} reads. */
    public List<Doc> documents(){return savedDocuments();}

    /**
     * Where one canonical sequence position sits in one structure file, or why it is not there.
     * {@code mapped} is false for every mismatch — a position past the end of the sequence, a residue the file does not
     * contain, a file whose numbering was never aligned, or a letter that disagrees with the canonical sequence — and
     * {@code note} says which. Nothing here throws and nothing is invented, so a caller can show the gap instead of failing.
     */
    public record ResidueMap(int position,String chain,String pdbResidue,String letter,boolean mapped,String note){}

    /** Resolves {@code position} against the residues parsed from one structure. See {@link ResidueMap}. */
    public static ResidueMap mapToStructure(int position,String sequence,List<AlphaFoldService.Residue> residues,AlphaFoldService.Mapping mapping){
        String expected=sequence!=null&&position>=1&&position<=sequence.length()?String.valueOf(sequence.charAt(position-1)):null;
        if(sequence!=null&&!sequence.isEmpty()&&expected==null)
            return new ResidueMap(position,null,null,null,false,
                "Position "+position+" is past the end of this protein ("+sequence.length()+" amino acids).");
        if(residues==null||residues.isEmpty())
            return new ResidueMap(position,null,null,expected,false,
                "No residues have been parsed for this structure, so sequence positions cannot be located in it.");
        boolean aligned=mapping!=null&&mapping.offset()!=null;
        for(AlphaFoldService.Residue r:residues){
            if(r.sequenceIndex()==null||r.sequenceIndex()!=position)continue;
            if(expected!=null&&!expected.equalsIgnoreCase(r.aa()))
                return new ResidueMap(position,r.chain(),r.resi(),expected,false,
                    "This structure has "+r.aa()+" at sequence position "+position+", not "+expected+". The numbering of the file and of the canonical sequence disagree here.");
            return new ResidueMap(position,r.chain(),r.resi(),expected,true,
                aligned?"Mapped by the structure's residue numbering aligned to the canonical sequence (offset "+mapping.offset()+")."
                       :"Mapped by the structure's own residue numbering; the canonical sequence was not aligned to this file.");
        }
        return new ResidueMap(position,null,null,expected,false,
            "Sequence position "+position+" is not present in the displayed coordinates."
            +(aligned?"":" The canonical sequence was not aligned to this file, so the numbering may also differ.")
            +(mapping!=null&&mapping.note()!=null?" "+mapping.note():""));
    }

    private List<Doc> savedDocuments(){
        List<Doc> docs=new ArrayList<>();
        WorkspaceState state=workspace.state();
        for(Paper p:state.library)docs.add(doc(p,"library"));
        // These routes carry no requester identity (platform/auth.mjs sets X-Syntheos-User only for the notes, agent and page paths), so a run that is private to one person is left out entirely.
        for(var session:state.sessions){if(!session.owner.isBlank())continue;for(Paper p:session.sources)docs.add(doc(p,"research session"));}
        return docs;
    }

    private static Doc doc(Paper p,String source){
        Map<String,String> f=new LinkedHashMap<>();
        f.put("title",p.getTitle());f.put("abstract",p.getAbstractText());f.put("conclusion",p.getConclusionText());f.put("full text",p.getFullText());
        return new Doc(p.getDoi(),p.getTitle(),p.getYear(),source,f);
    }

    /** The pure part, tested without a workspace. */
    public static Evidence analyse(MutationService.Landscape land,List<Doc> docs){
        return analyse(land.accession(),land.name(),land.gene(),land.sequence(),docs,land);
    }

    static Evidence analyse(String accession,String name,String gene,String sequence,List<Doc> docs,MutationService.Landscape land){
        Pattern names=nameOf(accession,name,gene);
        List<Publication> publications=new ArrayList<>();
        List<Pin> pins=new ArrayList<>();List<Unmatched> unmatched=new ArrayList<>();
        Set<String> seenDocs=new LinkedHashSet<>(),seenPins=new LinkedHashSet<>(),seenUnmatched=new LinkedHashSet<>();
        for(Doc d:docs){
            String key=d.doi()!=null&&!d.doi().isBlank()?d.doi().toLowerCase(Locale.ROOT):"title:"+(d.title()==null?"":d.title().toLowerCase(Locale.ROOT));
            if(!seenDocs.add(key))continue;
            boolean about=d.fields().values().stream().anyMatch(t->t!=null&&names.matcher(t).find());
            if(!about)continue; // a paper that never names the protein is simply another paper: its "T2D" is diabetes, not a change
            String excerpt="";
            for(String text:d.fields().values()){
                if(text==null)continue;
                Matcher hit=names.matcher(text);
                if(hit.find()){excerpt=sentence(text,hit.start(),hit.end());if(text.length()>100)break;}
            }
            publications.add(new Publication(d.title(),d.doi(),d.year(),d.source(),excerpt));
            for(var field:d.fields().entrySet()){
                String text=field.getValue();if(text==null||text.isBlank())continue;
                for(var m:VariantNotation.scan(text)){
                    var v=m.variant();
                    String why=null;
                    if(v.position()>sequence.length())why="Position "+v.position()+" is past the end of this protein ("+sequence.length()+" amino acids).";
                    else if(sequence.charAt(v.position()-1)!=v.wild())why="This protein has "+sequence.charAt(v.position()-1)+" at position "+v.position()+", not "+v.wild()+".";
                    if(why!=null){if(unmatched.size()<MAX_UNMATCHED&&seenUnmatched.add(m.written()+"|"+key))unmatched.add(new Unmatched(m.written(),why,d.doi(),d.title()));continue;}
                    String quote=sentence(text,m.start(),m.end());
                    if(!text.contains(quote))continue; // never show a quote that is not in the paper
                    if(!seenPins.add(v.code()+"|"+key+"|"+quote)||pins.size()>=MAX_PINS)continue;
                    String failure=failureCue(quote);
                    if(land!=null)pins.add(pin(land,v,quote,d,field.getKey(),failure));
                    else pins.add(new Pin(v.code(),v.position(),"unscored",null,null,null,null,null,
                        quote,d.doi(),d.title(),d.year(),d.source(),field.getKey(),failure));
                }
            }
        }
        return new Evidence(accession,pins,unmatched,seenDocs.size(),null,publications);
    }

    private static Pin pin(MutationService.Landscape land,VariantNotation.Variant v,String quote,Doc d,String field,String failure){
        double score=land.scores()[v.position()-1][VariantNotation.AMINO.indexOf(v.mutant())];
        String cls=score<0?null:MutationService.classOf(score);
        String lower=quote.toLowerCase(Locale.ROOT);
        String harmful=firstCue(lower,HARMFUL),tolerated=firstCue(lower,TOLERATED);
        String reading=harmful!=null&&tolerated==null?"harmful":tolerated!=null&&harmful==null?"tolerated":"unclear";
        String cue=harmful!=null&&tolerated==null?harmful:tolerated!=null&&harmful==null?tolerated:null;
        String status,note;
        if(cls==null||reading.equals("unclear")){status="unclear";note=cls==null?"AlphaMissense has no score for this change.":"The sentence does not clearly say the change is harmful or tolerated.";}
        else if(cls.equals("Amb")){status="unclear";note=String.format("AlphaMissense is uncertain about this change (%.2f).",score);}
        else if(reading.equals("harmful")==cls.equals("LPath")){status="agree";note=String.format("The paper and AlphaMissense (%.2f, %s) agree.",score,cls.equals("LPath")?"likely pathogenic":"likely benign");}
        else{status="conflict";note=String.format("The paper reads as %s but AlphaMissense says %s (%.2f).",reading,cls.equals("LPath")?"likely pathogenic":"likely benign",score);}
        return new Pin(v.code(),v.position(),status,reading,cue,score<0?null:String.format(Locale.ROOT,"%.2f",score),cls,note,quote,d.doi(),d.title(),d.year(),d.source(),field,failure);
    }
    /**
     * The failure word in a sentence that reports one change as having failed, or null. Conservative by design: a sentence names exactly one change
     * (otherwise "R175H abolished it, K120R did not" would blame both), carries no word that reads as tolerated, and no negation within
     * {@value #NEGATION_WINDOW} characters before a failure word ("did not abolish"). Any doubt gives null, so a change is only ever missing from the list, never wrongly on it.
     */
    static String failureCue(String quote){
        if(VariantNotation.scan(quote).stream().map(m->m.variant().code()).distinct().count()!=1)return null;
        String lower=quote.toLowerCase(Locale.ROOT);
        if(firstCue(lower,TOLERATED)!=null)return null;
        String found=null;
        for(String cue:FAILURES){
            int at=lower.indexOf(cue);
            if(at<0)continue;
            if(NEGATED.matcher(lower.substring(Math.max(0,at-NEGATION_WINDOW),at)).find())return null;
            if(found==null)found=cue;
        }
        return found;
    }
    private static String firstCue(String lower,List<String> cues){for(String c:cues)if(lower.contains(c))return c.trim();return null;}

    /** The sentence around a mention, copied exactly. A sentence ends at . ! or ? followed by a space and a capital letter. */
    static String sentence(String text,int start,int end){
        Matcher boundary=Pattern.compile("(?<=[.!?])\\s+(?=[A-Z\\[(])").matcher(text);
        int from=0,to=text.length();
        while(boundary.find()){
            if(boundary.end()<=start)from=boundary.end();
            else if(boundary.start()>=end){to=boundary.start();break;}
        }
        String s=text.substring(from,to).strip();
        if(s.length()>MAX_QUOTE){ // keep the mention in view: a window around it, still copied exactly
            int at=Math.max(0,start-from-MAX_QUOTE/2),stop=Math.min(text.length()-from,at+MAX_QUOTE);
            s=text.substring(from+at,from+stop).strip();
        }
        return s;
    }

    /** The words that show a paper is about this protein: the gene symbol, the accession, and any name word that has a digit (p53). */
    static Pattern nameOf(String accession,String name,String gene){
        Set<String> words=new LinkedHashSet<>();
        if(gene!=null&&!gene.isBlank())words.add(gene);
        words.add(accession);
        if(name!=null&&name.length()>5)words.add(name);
        if(name!=null)for(String w:name.split("[\\s,/()-]+"))if(w.length()>=2&&w.chars().anyMatch(Character::isDigit))words.add(w);
        StringBuilder rx=new StringBuilder("(?i)(?<![A-Za-z0-9])(?:");
        boolean first=true;for(String w:words){if(!first)rx.append('|');rx.append(Pattern.quote(w));first=false;}
        return Pattern.compile(rx.append(")(?![A-Za-z0-9])").toString());
    }
}
