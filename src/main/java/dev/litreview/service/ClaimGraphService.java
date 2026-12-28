package dev.litreview.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Keeps one claim graph and one diff history per protein on disk, and rebuilds either when the saved papers change.
 *
 * <p>A build is lazy: every read checks a fingerprint of the saved documents and rebuilds only when it has moved, so
 * ingesting a paper updates both the graph and the diff history the next time a page asks for them, with no scheduler race.
 * The scheduled pass exists only so the history still accrues while no page is open.
 */
@Service
public class ClaimGraphService {
    /** Keep identical to ACCESSION in {@link ProteinSources}. */
    private static final Pattern ACCESSION=Pattern.compile("^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$");
    private static final int MAX_HISTORY=50;
    private static final System.Logger LOG=System.getLogger(ClaimGraphService.class.getName());

    private final MutationEvidence evidence;
    private final ProteinSources sources;
    private final AlphaFoldService alphaFold;
    private final LibraryEvents events;
    private final JsonStore store=new JsonStore(new ObjectMapper(),true);
    private final Path dir;
    private final Map<String,ClaimGraph.Graph> cache=new LinkedHashMap<>();

    @org.springframework.beans.factory.annotation.Autowired
    public ClaimGraphService(MutationEvidence evidence,ProteinSources sources,AlphaFoldService alphaFold,LibraryEvents events){
        this(evidence,sources,alphaFold,events,Path.of("data","claims"));
    }
    ClaimGraphService(MutationEvidence evidence,ProteinSources sources,AlphaFoldService alphaFold,LibraryEvents events,Path dir){
        this.evidence=evidence;this.sources=sources;this.alphaFold=alphaFold;this.events=events;this.dir=dir;
    }

    /** Thrown when the accession is not a UniProt accession or has no entry. Mapped to a 404 by the controller. */
    public static class Unknown extends RuntimeException{public Unknown(String message){super(message);}}

    /** The graph for one protein, rebuilt first when the saved papers have changed since it was stored. */
    public synchronized ClaimGraph.Graph graph(String accession){return build(accession,"read",false);}
    /** Rebuilds now whether the papers moved or not, and tells open pages. */
    public synchronized ClaimGraph.Graph refresh(String accession){
        ClaimGraph.Graph g=build(accession,"on demand",true);
        try{events.changed();}catch(Exception ignored){/* a page that cannot be told is not worth failing a refresh */}
        return g;
    }

    /** The stored diff history for one protein, newest batch first. Builds first, so a fresh protein is never empty by accident. */
    public synchronized List<ClaimGraph.DiffBatch> diffs(String accession){
        build(accession,"read",false);
        return history(id(accession));
    }

    /**
     * Every indexed sentence that refers to one canonical sequence position: claims first, then residue mentions,
     * with where that position sits in {@code model} when one is given. A position the structure does not hold is
     * reported as unmapped, never as an error.
     */
    public synchronized Residue residue(String accession,int position,String model){
        ClaimGraph.Graph g=graph(accession);
        List<ClaimGraph.Claim> claims=g.claims().stream().filter(c->c.position()==position).toList();
        List<ClaimGraph.Mention> mentions=g.mentions().stream().filter(m->m.position()==position).toList();
        var details=sources.details(id(accession));
        String sequence=details.map(ProteinSources.Details::sequence).orElse("");
        MutationEvidence.ResidueMap map;
        if(model==null||model.isBlank())
            map=new MutationEvidence.ResidueMap(position,null,null,
                sequence!=null&&position>=1&&position<=sequence.length()?String.valueOf(sequence.charAt(position-1)):null,
                false,"No structure was named, so this position was not located in any coordinate file.");
        else{
            try{
                var meta=alphaFold.metadata(model);
                map=MutationEvidence.mapToStructure(position,sequence,meta.residues(),meta.mapping());
            }catch(Exception e){
                // Still report what the canonical sequence alone can say, then why the file added nothing.
                var fallback=MutationEvidence.mapToStructure(position,sequence,null,null);
                map=new MutationEvidence.ResidueMap(position,null,null,fallback.letter(),false,
                    fallback.note()+" Structure "+model+" could not be read, so this position was not located in it.");
            }
        }
        return new Residue(g.accession(),position,map,claims,mentions);
    }
    /** One residue's indexed sentences and its place in a structure. */
    public record Residue(String accession,int position,MutationEvidence.ResidueMap mapping,
                          List<ClaimGraph.Claim> claims,List<ClaimGraph.Mention> mentions){}

    /** Rebuilds every protein already on disk, so the diff history keeps up while nobody is looking. */
    @Scheduled(fixedDelay=600_000,initialDelay=60_000)
    public void scheduled(){
        for(String accession:known()){
            try{build(accession,"scheduled",false);}
            catch(Exception e){LOG.log(System.Logger.Level.WARNING,"claim graph rebuild failed for "+accession+": "+e);}
        }
    }

    /** The proteins that already have a stored graph. */
    public synchronized List<String> known(){
        List<String> out=new ArrayList<>();
        try{for(Path p:store.list(dir,"*.json")){
            String name=p.getFileName().toString();
            if(name.endsWith(".diffs.json"))continue;
            out.add(name.substring(0,name.length()-5));
        }}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"cannot list stored claim graphs: "+e);}
        return out;
    }

    /* ---------- the one build path ---------- */

    private ClaimGraph.Graph build(String accession,String trigger,boolean force){
        String id=id(accession);
        Optional<ProteinSources.Details> details=sources.details(id);
        if(details.isEmpty())throw new Unknown("No UniProt entry was found for "+id+".");
        ProteinSources.Details d=details.get();
        List<MutationEvidence.Doc> docs=evidence.documents();
        String fingerprint=fingerprint(docs);
        ClaimGraph.Graph stored=cache.containsKey(id)?cache.get(id):read(id);
        if(!force&&stored!=null&&fingerprint.equals(stored.fingerprint())){cache.put(id,stored);return stored;}

        var found=evidence.passages(d);
        ClaimGraph.Graph fresh=ClaimGraph.build(id,d.gene(),d.name(),d.sequence(),found.papersRead(),fingerprint,
            found.pins(),docs,Instant.now().toString());
        List<ClaimGraph.AnswerDiff> moved=ClaimGraph.diff(stored,fresh);
        cache.put(id,fresh);
        try{
            store.write(dir.resolve(id+".json"),fresh);
            if(!moved.isEmpty()){
                List<ClaimGraph.DiffBatch> history=new ArrayList<>(history(id));
                history.add(0,new ClaimGraph.DiffBatch(fresh.builtAt(),trigger,fingerprint,fresh.papersRead(),moved));
                while(history.size()>MAX_HISTORY)history.remove(history.size()-1);
                store.write(dir.resolve(id+".diffs.json"),history);
            }
        }catch(Exception e){
            // A graph that could not be stored is still correct in memory; losing the history is worth a warning, not a failed request.
            LOG.log(System.Logger.Level.WARNING,"cannot store the claim graph for "+id+": "+e);
        }
        return fresh;
    }

    private ClaimGraph.Graph read(String id){
        Path file=dir.resolve(id+".json");
        if(!store.exists(file))return null;
        try{return store.read(file,ClaimGraph.Graph.class);}
        catch(Exception e){LOG.log(System.Logger.Level.WARNING,"stored claim graph for "+id+" is unreadable, rebuilding: "+e);return null;}
    }
    private List<ClaimGraph.DiffBatch> history(String id){
        Path file=dir.resolve(id+".diffs.json");
        if(!store.exists(file))return List.of();
        try{return store.read(file,new TypeReference<List<ClaimGraph.DiffBatch>>(){});}
        catch(Exception e){LOG.log(System.Logger.Level.WARNING,"stored diff history for "+id+" is unreadable: "+e);return List.of();}
    }

    /** Changes whenever a paper is added, removed, or has its text filled in: what the graph is actually built from. */
    private static String fingerprint(List<MutationEvidence.Doc> docs){
        StringBuilder sb=new StringBuilder();
        for(MutationEvidence.Doc d:docs){
            sb.append(ClaimGraph.key(d.doi())).append(':').append(d.title()==null?0:d.title().length());
            for(var f:d.fields().entrySet())sb.append('/').append(f.getKey()).append(f.getValue()==null?0:f.getValue().length());
            sb.append(';');
        }
        return docs.size()+"-"+ClaimGraph.hash(sb.toString());
    }

    private static String id(String accession){
        String id=accession==null?"":accession.trim().toUpperCase(Locale.ROOT);
        if(!ACCESSION.matcher(id).matches())throw new Unknown(accession+" is not a UniProt accession.");
        return id;
    }
}
