package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * The one-click chain behind the Hypothesis Dossier: Workpad context, geometry gate, measured benchmarks, literature check.
 * It sits beside {@link WorkpadAnalysis} and repeats none of its steps (no sequence profile, no known-structure lookup, no AlphaMissense check): it adds
 * the four things the Workpad run does not do, at the cost of one worker call and one local library read.
 *
 * Each step yields one evidence line with its own source, never a score. A step that cannot run says why and the chain goes on, so a dossier is never
 * aborted and never silently short. The benchmark line carries measured quantities only: validation/RESULTS.md found the composite at chance.
 */
@Service
public class HypothesisDossier {
    public static final String DONE=WorkpadAnalysis.DONE,UNAVAILABLE=WorkpadAnalysis.UNAVAILABLE;
    static final int MAX_LINES=10,MAX_PAPERS=5,MAX_QUOTES=3;

    /** Where a line of evidence came from: a label and a link a reader can open. */
    public record Source(String label,String href){}
    /** One step's evidence line. status is done or unavailable; more and quotes are extra provenance for the same line; finished is when the step ended. */
    public record Evidence(String step,String title,String status,String evidenceLine,Source source,List<Source> more,List<String> quotes,String finished,Report report){}
    public record Report(List<Objection> objections,int dropped_count,List<String> queries_run,int papers_screened,
                         int papers_used,List<String> coverage_notes,List<String> subclaims,Map<String,String> stages,boolean fallback){}
    public record Objection(String subclaim_id,String stance,String objection,String quote,String why_it_matters,
                            String severity,String resolving_experiment,String doi,String sentence,String accession,
                            Integer residue,boolean self_critique,String letter){
        public Objection(String id,String stance,String objection,String quote,String why,String severity,String experiment,
                         String doi,String sentence,String accession,Integer residue,boolean self){
            this(id,stance,objection,quote,why,severity,experiment,doi,sentence,accession,residue,self,null);
        }
    }
    /** What the Workpad sent. Every field is optional. */
    public record Context(String hypothesis,String sequence,String topology,Map<String,Integer> elements,List<String> proteins,List<String> variants,String chain,List<Integer> protectedSites,
                          boolean reviewer2,boolean deep,String doi,String scope){}
    public record Dossier(String id,String created,Context context,List<Evidence> evidence){}

    /** The geometry gate, as the worker answers it. */
    public interface Gate{JsonNode check(String pdbId,String chain,List<String> variants,List<Integer> sites);}

    private final Gate gate;
    private final Function<String,MutationEvidence.Evidence> literature;
    private final Function<Context,Evidence> review;

    @Autowired
    public HypothesisDossier(GateClient gate,MutationEvidence evidence,ProteinSources sources,DossierReviewer reviewer){
        this(gate,reader(evidence,sources),reviewer::review);
    }
    public HypothesisDossier(Gate gate,Function<String,MutationEvidence.Evidence> literature){
        this(gate,literature,c->no("reviewer2","Reviewer 2","Reviewer unavailable."));
    }
    public HypothesisDossier(Gate gate,Function<String,MutationEvidence.Evidence> literature,Function<Context,Evidence> review){
        this.gate=gate;this.literature=literature;this.review=review;
    }

    /** Proteins with no AlphaMissense table (any non-human one) still have papers, so the passages reader is the fallback. */
    private static Function<String,MutationEvidence.Evidence> reader(MutationEvidence evidence,ProteinSources sources){
        return acc->{
            try{return evidence.find(acc,null);}
            catch(MutationService.NoScores e){
                var d=sources.details(acc);
                if(d.isEmpty())throw e;
                return evidence.passages(d.get());
            }
        };
    }

    /** Emit the original four steps, then the optional review. */
    public Dossier run(Context c,Consumer<Evidence> emit){
        List<Evidence> out=new ArrayList<>();
        Consumer<Evidence> add=e->{out.add(e);emit.accept(e);};
        add.accept(safely("workpad","Hypothesis captured",()->workpad(c)));
        JsonNode[] gated=new JsonNode[1];
        add.accept(safely("gate","Geometry gate",()->gateStep(c,gated)));
        add.accept(safely("benchmarks","Measured benchmarks",()->benchmarkStep(gated[0])));
        add.accept(safely("literature","Literature check",()->literatureStep(c)));
        if(c.reviewer2())add.accept(safely("reviewer2","Reviewer 2",()->{
            if(c.hypothesis()==null||c.hypothesis().isBlank())return no("reviewer2","Reviewer 2","Enter a hypothesis to request a review.");
            return review.apply(c);
        }));
        return new Dossier(UUID.randomUUID().toString(),Instant.now().toString(),c,List.copyOf(out));
    }

    private static Evidence safely(String step,String title,Supplier<Evidence> body){
        try{return body.get();}
        catch(RuntimeException e){return no(step,title,"This step failed and the others went on: "+message(e)+".");}
    }
    private static Evidence ev(String step,String title,String status,String line,Source source,List<Source> more,List<String> quotes){
        return new Evidence(step,title,status,line,source,more==null?List.of():more,quotes==null?List.of():quotes,Instant.now().toString(),null);
    }
    private static Evidence no(String step,String title,String why){return ev(step,title,UNAVAILABLE,why,null,null,null);}
    private static String message(Throwable e){String m=e.getMessage();return m==null||m.isBlank()?e.getClass().getSimpleName():m;}

    // 1. What was sent. Local, no network: it fixes what the later steps were asked about.
    private Evidence workpad(Context c){
        List<String> parts=new ArrayList<>();
        if(c.hypothesis()!=null&&!c.hypothesis().isBlank())parts.add("hypothesis \u201c"+clip(c.hypothesis().strip(),200)+"\u201d");
        if(c.sequence()!=null&&!c.sequence().isBlank())parts.add("a sequence of "+c.sequence().replaceAll("\\s","").length()+" letters (not validated here)");
        if(!c.proteins().isEmpty())parts.add("proteins "+String.join(", ",c.proteins()));
        if(!c.variants().isEmpty())parts.add("variants "+String.join(", ",c.variants()));
        if(!c.protectedSites().isEmpty())parts.add("protected sites "+c.protectedSites().stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(", "))+" (from your site pins)");
        if(c.topology()!=null&&!c.topology().isBlank())parts.add("topology \""+clip(c.topology().strip(),80)+"\"");
        if(parts.isEmpty())return no("workpad","Hypothesis captured","Nothing was sent from the Workpad: no hypothesis, sequence, proteins or variants.");
        return ev("workpad","Hypothesis captured",DONE,"Read from your Workpad, not predicted: "+String.join("; ",parts)+".",
            new Source("Workpad draft, as sent with this run","/app/workpad"),null,null);
    }

    // 2. The geometry gate, on a solved structure.
    private Evidence gateStep(Context c,JsonNode[] keep){
        String pdb=c.proteins().stream().filter(p->ProteinSources.PDB_ID.matcher(p).matches()).findFirst().orElse(null);
        if(pdb==null)return no("gate","Geometry gate","Name a PDB id (for example 1LYZ) on the Workpad: the gate measures a solved structure, and a UniProt accession alone does not say which.");
        List<String> variants=c.variants().stream().filter(v->v.matches("[A-Za-z]\\d{1,5}[A-Za-z]")).limit(MAX_LINES).toList();
        if(variants.isEmpty())return no("gate","Geometry gate","Name at least one variant such as L99A: the gate checks changes, and none was sent.");
        JsonNode r;
        try{r=gate.check(pdb,c.chain(),variants,c.protectedSites());}
        catch(GateClient.Unavailable e){return no("gate","Geometry gate",e.getMessage());}
        keep[0]=r;
        List<String> lines=new ArrayList<>();int checked=0;
        for(JsonNode v:r.path("results")){
            String name=v.path("variant").asText("?");
            if(!v.path("error").isNull()&&!v.path("error").asText("").isBlank()){lines.add(name+": not checked ("+v.path("error").asText()+")");continue;}
            checked++;
            JsonNode d=v.path("gate").path("active_site_dist_A");
            String status=v.path("status").asText("?");
            String reason=v.path("reasons").size()>0?v.path("reasons").get(0).asText():"";
            lines.add(name+": "+status+(reason.isBlank()?(d.isNumber()?", "+num(d.asDouble())+" \u00c5 from the nearest protected site":""):" \u2014 "+reason));
        }
        String sites=r.path("protected_sites").size()==0?" No protected sites were named, so distance to an active site was not tested. Add a Site pin labelled with a residue number, for example Glu35, to protect it.":"";
        String absent=r.path("sites_absent").size()>0?" Protected site(s) "+join(r.path("sites_absent"))+" are not in the structure and protected nothing.":"";
        String line=String.join("; ",lines)+"."+sites+absent;
        return ev("gate","Geometry gate",checked>0?DONE:UNAVAILABLE,line,structureSource(r),null,null);
    }

    // 3. Measured quantities from the same worker answer, so no second download. Never the composite: see the class comment.
    private Evidence benchmarkStep(JsonNode r){
        if(r==null)return no("benchmarks","Measured benchmarks","Needs the geometry gate's answer, which was not available (see the gate line).");
        List<String> lines=new ArrayList<>();boolean esm=false;
        for(JsonNode v:r.path("results")){
            JsonNode m=v.path("measured");
            if(m.isMissingNode()||m.isNull())continue;
            List<String> bits=new ArrayList<>();
            if(m.path("rsa").isNumber())bits.add("relative solvent exposure "+num(m.path("rsa").asDouble()));
            if(m.path("neighbor_count").isNumber())bits.add(m.path("neighbor_count").asInt()+" atoms within 4.5 \u00c5");
            if(m.path("delta_vol_A3").isNumber())bits.add("volume change "+num(m.path("delta_vol_A3").asDouble())+" \u00c5\u00b3");
            if(m.path("esm_llr").isNumber()){esm=true;bits.add("ESM log-likelihood ratio "+num(m.path("esm_llr").asDouble()));}
            lines.add(v.path("variant").asText("?")+": "+String.join(", ",bits));
        }
        if(lines.isEmpty())return no("benchmarks","Measured benchmarks","No variant could be measured (see the gate line for why).");
        String line=String.join("; ",lines)+". Measured from the coordinates; none of these is a stability prediction."+(esm?"":" The ESM log-likelihood ratio is not installed here, so it is absent.");
        return ev("benchmarks","Measured benchmarks",DONE,line,structureSource(r),
            List.of(new Source("Why no stability score is shown","/app/chance-line")),null);
    }

    // 4. What the user's own papers say, quote-checked by MutationEvidence.
    private Evidence literatureStep(Context c){
        String acc=c.proteins().stream().filter(p->ProteinSources.ACCESSION.matcher(p).matches()).findFirst().orElse(null);
        if(acc==null)return no("literature","Literature check","Name a UniProt accession (for example P00698) on the Workpad: papers are matched to a protein by its gene, name or accession, and a PDB id alone does not give one.");
        MutationEvidence.Evidence found=literature.apply(acc);
        Set<String> wanted=new LinkedHashSet<>();
        for(String v:c.variants())try{wanted.add(VariantNotation.parse(v).code());}catch(IllegalArgumentException ignored){/* the gate step already says which variants were unreadable */}
        List<MutationEvidence.Pin> pins=found.pins().stream().filter(p->wanted.isEmpty()||wanted.contains(p.variant())).toList();
        List<String> per=new ArrayList<>();
        for(String v:wanted){
            var mine=pins.stream().filter(p->p.variant().equals(v)).toList();
            long failed=mine.stream().filter(p->p.failure()!=null).count();
            per.add(v+": "+(mine.isEmpty()?"no paper mentions it":mine.size()+" mention"+(mine.size()==1?"":"s")+(failed>0?", "+failed+" reporting it as a failure":"")));
        }
        String line="Read "+found.papersRead()+" paper"+(found.papersRead()==1?"":"s")+" in your library and saved sessions that name "+acc+". "
            +(per.isEmpty()?pins.size()+" mention"+(pins.size()==1?"":"s")+" of an amino-acid change of this protein.":String.join("; ",per)+".");
        Source first=null;List<Source> more=new ArrayList<>();Set<String> seen=new LinkedHashSet<>();List<String> quotes=new ArrayList<>();
        for(var p:pins){
            Source s=p.doi()!=null&&p.doi().startsWith("10.")?new Source((p.title()==null?"Paper":p.title())+" ("+p.doi()+")","https://doi.org/"+p.doi()):new Source(p.title()==null?"Paper in your library":p.title(),"/app/library");
            if(!seen.add(s.href()))continue;
            if(first==null)first=s;else if(more.size()<MAX_PAPERS)more.add(s);
            if(quotes.size()<MAX_QUOTES)quotes.add("\u201c"+p.quote()+"\u201d \u2014 "+p.variant()+", "+(p.doi()==null?"no DOI":p.doi()));
        }
        if(first==null)first=new Source("Your library and saved research sessions","/app/library");
        return ev("literature","Literature check",DONE,line,first,more,quotes);
    }

    private static Source structureSource(JsonNode r){
        JsonNode s=r.path("source");
        String url=s.path("url").asText("");
        return new Source("RCSB PDB file "+r.path("pdb_id").asText("")+", retrieved "+s.path("retrieved").asText("at run time"),url.startsWith("https://files.rcsb.org/")?url:"https://www.rcsb.org/structure/"+r.path("pdb_id").asText(""));
    }
    private static String num(double d){return String.format(Locale.ROOT,"%.2f",d);}
    private static String join(JsonNode a){List<String> l=new ArrayList<>();for(JsonNode n:a)l.add(n.asText());return String.join(", ",l);}
    private static String clip(String s,int n){return s.length()>n?s.substring(0,n)+"\u2026":s;}

    /** The values the chain needs, defaulted: chain A, no protected sites. */
    public static Context context(String hypothesis,String sequence,String topology,Map<String,Integer> elements,List<String> proteins,List<String> variants,String chain,List<Integer> sites){
        return context(hypothesis,sequence,topology,elements,proteins,variants,chain,sites,false,false,null,null);
    }
    public static Context context(String hypothesis,String sequence,String topology,Map<String,Integer> elements,List<String> proteins,List<String> variants,String chain,List<Integer> sites,boolean reviewer2,boolean deep,String doi,String scope){
        return new Context(hypothesis,sequence,topology,elements==null?new LinkedHashMap<>():elements,proteins==null?List.of():proteins,variants==null?List.of():variants,
            chain==null||chain.isBlank()?"A":chain.strip(),sites==null?List.of():sites,reviewer2,deep,doi,scope);
    }
}
