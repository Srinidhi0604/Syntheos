package dev.litreview.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Turns a structure a researcher sketched on the Workpad into a checklist of real findings: what their sequence is, what a fold
 * predictor says about it, what is already known about the proteins they named, and where to take it next. Every number comes from
 * a service call; a step that cannot be answered says so instead of guessing.
 */
@Service
public class WorkpadAnalysis {
    /** Status values a step can carry: answered, tried and not available, or a next step for the researcher. */
    public static final String DONE="done",UNAVAILABLE="unavailable",MANUAL="manual";
    static final int MAX_PROTEINS=5,MAX_VARIANTS=5;

    public record Link(String label,String href){}
    public record Step(String id,String title,String status,String detail,String evidence,List<Link> links){}
    /** What the Workpad read off the canvas. Every field is optional. */
    public record Proposal(String sequence,String topology,Map<String,Integer> elements,List<String> proteins,List<String> variants,String hypothesis){}

    private final FoldService folds;
    private final ProteinSources sources;
    private final MutationService mutations;

    @Autowired
    public WorkpadAnalysis(FoldService folds,ProteinSources sources,MutationService mutations){
        this.folds=folds;this.sources=sources;this.mutations=mutations;
    }

    /** Runs every step; one failing step never stops the others. */
    public List<Step> analyze(Proposal p){
        List<Step> steps=new ArrayList<>();
        analyze(p,steps::add);
        return steps;
    }

    public void analyze(Proposal p,java.util.function.Consumer<Step> emit){
        String sequence=null;
        try{sequence=FoldService.cleanSequence(p.sequence());}catch(RuntimeException ignored){}
        emit.accept(sequenceStep(p.sequence(),sequence));
        emit.accept(profileStep(sequence));
        emit.accept(topologyStep(p));
        emit.accept(topologyMatchStep(p));
        knownStructureSteps(p.proteins()).forEach(emit);
        stabilitySteps(p.proteins(),p.variants()).forEach(emit);
        // Folding is unavailable upstream, so it sits after the steps that answer and beside the next-step cards, not among the results.
        emit.accept(foldStep(sequence));
        emit.accept(new Step("benchmark","Benchmark the design",MANUAL,
            "Next step, not a result: run the stability benchmark suite to score this design against the reference set.","",
            List.of(new Link("Open stability benchmarks","/app/benchmarks"))));
        emit.accept(new Step("wetlab","Plan the wet-lab work",MANUAL,
            "Next step, not a result: walk the Protein Lab stages to turn this sketch into a construct and an assay plan.","",
            List.of(new Link("Stage 1 - Target","/app/protein-research?stage=0"),new Link("Stage 2 - Design","/app/protein-research?stage=1"),
                new Link("Stage 3 - Build","/app/protein-research?stage=2"),new Link("Stage 4 - Assay","/app/protein-research?stage=3"),
                new Link("Stage 5 - Readout","/app/protein-research?stage=4"))));
        emit.accept(hypothesisStep(p.hypothesis()));
    }

    private Step sequenceStep(String raw,String clean){
        if(raw==null||raw.isBlank())
            return new Step("sequence","Sequence",UNAVAILABLE,"No sequence was given, so nothing was validated.","",List.of());
        if(clean==null)
            return new Step("sequence","Sequence",UNAVAILABLE,
                "Not a usable sequence. Use 10 to 400 letters from the 20 standard amino acids (ACDEFGHIKLMNPQRSTVWY).","",List.of());
        return new Step("sequence","Sequence",DONE,clean.length()+" residues read from the sketch.",composition(clean),List.of());
    }

    /** Counts the residues actually present, commonest first. */
    static String composition(String seq){
        Map<Character,Integer> counts=new LinkedHashMap<>();
        for(char c:seq.toCharArray())counts.merge(c,1,Integer::sum);
        return counts.entrySet().stream().sorted((a,b)->b.getValue()-a.getValue())
            .map(e->e.getKey()+" "+e.getValue()+" ("+pct(e.getValue(),seq.length())+"%)")
            .reduce((a,b)->a+", "+b).orElse("");
    }
    private static String pct(int n,int of){return String.format(Locale.ROOT,"%.1f",100.0*n/of);}

    // ExPASy average residue masses (Da) and the Kyte-Doolittle hydropathy scale.
    private static final String AA="ACDEFGHIKLMNPQRSTVWY";
    private static final double[] MASS={71.0788,103.1388,115.0886,129.1155,147.1766,57.0519,137.1411,113.1594,128.1741,113.1594,
        131.1926,114.1038,97.1167,128.1307,156.1875,87.0782,101.1051,99.1326,186.2132,163.1760};
    private static final double[] KD={1.8,2.5,-3.5,-3.5,2.8,-0.4,-3.2,4.5,-3.9,3.8,1.9,-3.5,-1.6,-3.5,-4.5,-0.8,-0.7,4.2,-0.9,-1.3};
    private static final double WATER=18.01528;

    /** Textbook, network-free quantities: mass, net charge and hydropathy, all computed from this sequence alone. */
    private Step profileStep(String seq){
        String id="sequenceProfile",title="Sequence profile";
        if(seq==null)return new Step(id,title,UNAVAILABLE,"Needs a valid sequence; none was read from the sketch.","",List.of());
        double mass=WATER,gravy=0;int pos=0,neg=0;
        for(char c:seq.toCharArray()){
            int i=AA.indexOf(c);
            mass+=MASS[i];gravy+=KD[i];
            if(c=='K'||c=='R')pos++;
            if(c=='D'||c=='E')neg++;
        }
        String detail=String.format(Locale.ROOT,"%d residues, molecular weight %.1f Da, net charge %+d at pH 7, GRAVY %.3f.",
            seq.length(),mass,pos-neg,gravy/seq.length());
        return new Step(id,title,DONE,detail,
            "Computed from this sequence alone: average residue masses (ExPASy) plus one water; net charge counts Lys and Arg as +1 and Asp and Glu as -1, with His neutral at pH 7 and the termini excluded; hydropathy is the mean Kyte-Doolittle value. Composition: "+composition(seq),
            List.of());
    }

    // Why no fold is possible at all, wired in or not: true for every unavailable path, so both state it.
    private static final String FOLD_RETIRED="Folding uses ESMFold2 through the Biohub API, which needs an account and a BIOHUB_API_KEY. The older public ESM Atlas endpoint was retired (HTTP 410). With no key, or if Biohub does not answer, there is no prediction.";
    private static final Link FOLD_DOCS=new Link("ESMFold2 API docs","https://docs.biohub.ai/api/protein/models/fold");

    private Step foldStep(String sequence){
        String id="fold",title="Predicted fold (ESMFold2)";
        if(sequence==null)return new Step(id,title,UNAVAILABLE,"Needs a valid sequence; none was read from the sketch.","",List.of());
        if(folds==null)return new Step(id,title,UNAVAILABLE,
            "No prediction, and no confidence to report: no fold was run (no Biohub key is set, or the service did not answer).",FOLD_RETIRED,List.of(FOLD_DOCS));
        try{
            FoldService.Fold f=folds.fold(sequence);
            return new Step(id,title,DONE,
                "ESMFold2 predicted a structure of "+f.length()+" residues with mean pLDDT "+f.meanConfidence()+" of 100 ("+MutationService.bandOf(f.meanConfidence())+" confidence).",
                "Measured over the alpha carbons of the returned model.",
                List.of(new Link("Fold and view in 3D","/app/proteins")));
        }catch(RuntimeException e){
            return new Step(id,title,UNAVAILABLE,"No prediction, and no confidence to report: "+message(e)+".",FOLD_RETIRED,List.of(FOLD_DOCS));
        }
    }

    private Step topologyStep(Proposal p){
        List<String> parts=new ArrayList<>();
        if(p.topology()!=null&&!p.topology().isBlank())parts.add("topology \""+p.topology().strip()+"\"");
        if(p.elements()!=null)p.elements().entrySet().stream().filter(e->e.getValue()!=null&&e.getValue()>0)
            .forEach(e->parts.add(e.getValue()+" "+e.getKey()));
        if(parts.isEmpty())
            return new Step("topology","Drawn topology",UNAVAILABLE,"Nothing was read from the canvas: no elements and no topology string.","",List.of());
        return new Step("topology","Drawn topology",DONE,
            "Read from your sketch, not predicted: "+String.join(", ",parts)+".",
            "The fold service returns coordinates and confidence only, with no secondary-structure assignment, so these counts are not compared with the prediction here. Run DSSP or a viewer on the predicted model to compare.",
            List.of());
    }

    /** Compares the drawn element counts with the HELIX and SHEET records of a solved structure: real annotations, not inferred from coordinates. */
    private Step topologyMatchStep(Proposal p){
        String id="topologyMatch",title="Sketch against the solved structure";
        List<String> ids=p.proteins()==null?List.of():p.proteins().stream().filter(x->x!=null&&!x.isBlank()).map(String::strip).toList();
        String pdbId=ids.stream().filter(x->ProteinSources.PDB_ID.matcher(x).matches()).findFirst().orElse(null);
        String acc=ids.stream().filter(x->ProteinSources.ACCESSION.matcher(x).matches()).findFirst().orElse(null);
        String source=pdbId!=null?"pdb":acc!=null?"af":null,ref=pdbId!=null?pdbId:acc;
        if(source==null)return new Step(id,title,UNAVAILABLE,"Nothing to compare against: name a PDB id or UniProt accession alongside the sketch.","",List.of());
        if(sources==null)return new Step(id,title,UNAVAILABLE,"The structure sources are not available in this deployment.","",List.of());
        String pdb;
        try{
            var model=sources.model(source,ref);
            if(model.isEmpty())return new Step(id,title,UNAVAILABLE,"No structure file for "+ref+".","",List.of());
            pdb=model.get();
        }catch(RuntimeException e){return new Step(id,title,UNAVAILABLE,"Could not read the structure of "+ref+": "+message(e),"",List.of());}
        Counts solved=secondaryStructure(pdb);
        var links=List.of(new Link("Structure file for "+ref,"/api/structures/file/"+source+"/"+ref+".pdb"));
        if(solved.helices()==0&&solved.strands()==0)
            return new Step(id,title,UNAVAILABLE,
                "The structure file for "+ref+" has no HELIX or SHEET records, which is usual for a predicted model. Secondary structure is not inferred from the coordinates here; run DSSP on the file to assign it.","",links);
        Integer drawnHelix=count(p.elements(),"helix"),drawnStrand=count(p.elements(),"strand");
        StringBuilder d=new StringBuilder();
        if(drawnHelix==null&&drawnStrand==null)
            d.append("Your sketch records no helix or strand counts to compare. ");
        else
            d.append("Your sketch proposes ").append(drawnHelix==null?"an unstated number of":drawnHelix).append(" helices and ")
             .append(drawnStrand==null?"an unstated number of":drawnStrand).append(" strands; ");
        d.append(ref).append("'s header records ").append(solved.helices()).append(" helices and ").append(solved.strands()).append(" strands");
        if(drawnHelix!=null||drawnStrand!=null){
            int drawn=(drawnHelix==null?0:drawnHelix)+(drawnStrand==null?0:drawnStrand),known=solved.helices()+solved.strands();
            d.append(", so the sketch is ").append(drawn<known?"simpler than":drawn>known?"richer in elements than":"the same size as").append(" the solved fold");
        }
        d.append('.');
        if(p.topology()!=null&&!p.topology().isBlank())d.append(" Your topology string \"").append(p.topology().strip()).append("\" is your own proposal and is not checked against the file.");
        return new Step(id,title,DONE,d.toString(),
            "Counted from the HELIX and SHEET records in the structure file: "+solved.helices()+" HELIX records and "+solved.strands()+" SHEET records (one per strand).",links);
    }

    /** Helix and strand counts straight from a PDB file's own annotations. */
    public record Counts(int helices,int strands){}
    static Counts secondaryStructure(String pdb){
        int h=0,e=0;
        if(pdb!=null)for(String l:pdb.split("\\R")){
            if(l.startsWith("HELIX "))h++;
            else if(l.startsWith("SHEET "))e++;
        }
        return new Counts(h,e);
    }
    private static Integer count(Map<String,Integer> elements,String key){
        if(elements==null)return null;
        Integer v=elements.get(key);
        return v==null||v<0?null:v;
    }

    private List<Step> knownStructureSteps(List<String> proteins){
        List<Step> out=new ArrayList<>();
        if(proteins==null||proteins.isEmpty()){
            out.add(new Step("knownStructure","Known structures",UNAVAILABLE,"No UniProt accession or PDB id was given.","",List.of()));
            return out;
        }
        for(String raw:proteins.stream().filter(s->s!=null&&!s.isBlank()).limit(MAX_PROTEINS).toList()){
            String id=raw.strip();
            String stepId="knownStructure:"+id,title="Known structure "+id;
            if(sources==null){out.add(new Step(stepId,title,UNAVAILABLE,"The structure sources are not available in this deployment.","",List.of()));continue;}
            try{
                if(ProteinSources.ACCESSION.matcher(id).matches()){
                    var d=sources.details(id);
                    if(d.isEmpty()){out.add(new Step(stepId,title,UNAVAILABLE,"UniProt has no entry "+id+".","",List.of()));continue;}
                    var e=d.get();
                    String detail=e.name()+(e.gene()==null||e.gene().isBlank()?"":" ("+e.gene()+")")+", "+e.organism()+", "+e.length()+" residues.";
                    String evidence=(e.alphaFold()==null?"No predicted model is available for this entry.":"Mean pLDDT "+e.alphaFold().mean()+" of 100.")
                        +(e.pdbIds().isEmpty()?" No PDB entries.":" PDB entries: "+String.join(", ",e.pdbIds().stream().limit(8).toList())+".");
                    var links=new ArrayList<Link>();
                    links.add(new Link("UniProt "+id,"https://www.uniprot.org/uniprotkb/"+id));
                    if(e.alphaFold()!=null)links.add(new Link("Predicted model","/api/structures/file/af/"+id));
                    if(!e.pdbIds().isEmpty())links.add(new Link("PDB "+e.pdbIds().get(0),"/api/structures/file/pdb/"+e.pdbIds().get(0)));
                    out.add(new Step(stepId,title,DONE,detail,evidence,List.copyOf(links)));
                }else if(ProteinSources.PDB_ID.matcher(id).matches()){
                    var i=sources.pdb(id);
                    if(i.isEmpty()){out.add(new Step(stepId,title,UNAVAILABLE,"The PDB has no entry "+id+".","",List.of()));continue;}
                    var e=i.get();
                    out.add(new Step(stepId,title,DONE,e.title(),
                        e.method()+(e.resolution()==null?"":", "+e.resolution()+" A resolution")+".",
                        List.of(new Link("PDB "+id,"/api/structures/file/pdb/"+id))));
                }else{
                    out.add(new Step(stepId,title,UNAVAILABLE,"\""+id+"\" is neither a UniProt accession nor a PDB id.","",List.of()));
                }
            }catch(RuntimeException e){
                out.add(new Step(stepId,title,UNAVAILABLE,"No entry data: "+message(e),"",List.of()));
            }
        }
        return out;
    }

    private List<Step> stabilitySteps(List<String> proteins,List<String> variants){
        List<Step> out=new ArrayList<>();
        List<String> accs=proteins==null?List.of():proteins.stream().filter(s->s!=null&&ProteinSources.ACCESSION.matcher(s.strip()).matches()).map(String::strip).limit(MAX_PROTEINS).toList();
        List<String> vars=variants==null?List.of():variants.stream().filter(s->s!=null&&!s.isBlank()).map(String::strip).limit(MAX_VARIANTS).toList();
        if(accs.isEmpty()||vars.isEmpty()){
            out.add(new Step("stability","Variant effect (AlphaMissense)",UNAVAILABLE,
                "Needs both a UniProt accession and at least one variant such as L99A.","",List.of()));
            return out;
        }
        for(String acc:accs)for(String v:vars){
            String stepId="stability:"+acc+":"+v,title="Variant "+v+" in "+acc;
            if(mutations==null){out.add(new Step(stepId,title,UNAVAILABLE,"The mutation service is not available in this deployment.","",List.of()));continue;}
            try{
                var c=mutations.check(acc,v);
                out.add(new Step(stepId,title,DONE,c.headline(),
                    String.join(" ",c.reasons())+" "+MutationService.ESTIMATE,
                    List.of(new Link("Mutation map for "+acc,"/app/proteins?accession="+acc))));
            }catch(MutationService.NoScores e){
                out.add(new Step(stepId,title,UNAVAILABLE,e.getMessage(),"",List.of()));
            }catch(RuntimeException e){
                out.add(new Step(stepId,title,UNAVAILABLE,"No verdict: "+message(e),"",List.of()));
            }
        }
        return out;
    }

    private Step hypothesisStep(String hypothesis){
        if(hypothesis==null||hypothesis.isBlank())
            return new Step("hypothesis","Test the hypothesis",MANUAL,
                "Next step, not a result: write the hypothesis on the Workpad and the research agent can search the literature for it.","",
                List.of(new Link("Open the research agent","/app/agent")));
        return new Step("hypothesis","Test the hypothesis",MANUAL,
            "Next step, not a result: the research agent searches the literature for evidence for and against this.",hypothesis.strip(),
            List.of(new Link("Research this hypothesis","/app/agent?question="+URLEncoder.encode(hypothesis.strip(),StandardCharsets.UTF_8)+"&mode=deep")));
    }

    private static String message(Throwable e){
        String m=e.getMessage();
        return m==null||m.isBlank()?e.getClass().getSimpleName():m;
    }
}
