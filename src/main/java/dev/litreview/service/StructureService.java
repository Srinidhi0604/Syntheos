package dev.litreview.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Resolves a protein name, PDB ID or UniProt accession to a structure, and remembers the answer. Runs only on user action, never in a research run. */
@Service
public class StructureService {
    // Keep identical to PDB_REF and UNIPROT_REF in static/structure-pane.js.
    public static final Pattern PDB_REF=Pattern.compile("\\bPDB(?:\\s+(?:ID|entry|code))?[:\\s]+([1-9][A-Za-z0-9]{3})\\b",Pattern.CASE_INSENSITIVE);
    public static final Pattern UNIPROT_REF=Pattern.compile("\\bUniProt(?:KB)?(?:\\s+(?:ID|accession))?[:\\s]+([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\\b");
    static final long BUDGET_MS=4000,HIT_MS=30L*24*3600*1000,MISS_MS=24L*3600*1000;
    static final int CAPACITY=500;
    private static final Logger log=LoggerFactory.getLogger(StructureService.class);

    public record Resolved(String name,String uniprot,List<String> pdbIds,boolean alphaFold){
        public Map<String,String> best(){return pdbIds.isEmpty()?Map.of("source","af","id",uniprot,"kind","predicted"):Map.of("source","pdb","id",pdbIds.get(0),"kind","experimental");}
    }
    /** A cache entry; resolved is null for a miss. */
    public record Cached(Resolved resolved,long at){}

    private final ProteinSources sources;
    private final Path file;
    private final ObjectMapper mapper=new ObjectMapper();
    // Own thread: a lookup that outlives its budget must not starve the common pool the literature search uses.
    private final ExecutorService lookups=Executors.newFixedThreadPool(2,r->{Thread t=new Thread(r,"structure-resolve");t.setDaemon(true);return t;});
    private final LinkedHashMap<String,Cached> cache=new LinkedHashMap<>(16,.75f,true){
        @Override protected boolean removeEldestEntry(Map.Entry<String,Cached> eldest){return size()>CAPACITY;}
    };

    @Autowired
    public StructureService(ProteinSources sources){this(sources,Path.of("data","structure-cache.json"));}

    public StructureService(ProteinSources sources,Path file){
        this.sources=sources;this.file=file;
        if(Files.exists(file))try{cache.putAll(mapper.readValue(file.toFile(),new TypeReference<LinkedHashMap<String,Cached>>(){}));}
        catch(Exception e){log.warn("Ignoring unreadable structure cache {}: {}",file,e.toString());}
    }

    /** Throws IllegalArgumentException for bad input and ProteinSources.Unavailable when the lookup cannot finish within the budget. */
    public Optional<Resolved> resolve(String raw){
        String q=raw==null?"":raw.trim();
        if(!ProteinSources.SAFE_QUERY.matcher(q).matches())throw new IllegalArgumentException("Use 1-64 letters, numbers, spaces and . , ' ( ) -");
        String key=q.toLowerCase();
        synchronized(this){
            Cached hit=cache.get(key);
            if(hit!=null&&System.currentTimeMillis()-hit.at()<(hit.resolved()==null?MISS_MS:HIT_MS))return Optional.ofNullable(hit.resolved());
        }
        Resolved found;
        // An unavailable service says nothing about the protein, so it is never cached.
        try{found=CompletableFuture.supplyAsync(()->lookup(q),lookups).orTimeout(BUDGET_MS,TimeUnit.MILLISECONDS).join();}
        catch(Exception e){throw new ProteinSources.Unavailable(e);}
        synchronized(this){cache.put(key,new Cached(found,System.currentTimeMillis()));save();}
        return Optional.ofNullable(found);
    }

    synchronized int cacheSize(){return cache.size();}

    private Resolved lookup(String q){
        var pdb=PDB_REF.matcher(q);var uni=UNIPROT_REF.matcher(q);
        String pdbId=pdb.matches()?pdb.group(1):ProteinSources.PDB_ID.matcher(q).matches()&&q.chars().anyMatch(Character::isLetter)?q:null;
        if(pdbId!=null){
            String id=pdbId.toUpperCase();
            return sources.pdb(id).map(p->new Resolved(p.title().isBlank()?"PDB "+id:p.title(),null,List.of(id),false)).orElse(null);
        }
        String accession=uni.matches()?uni.group(1):ProteinSources.ACCESSION.matcher(q.toUpperCase()).matches()?q.toUpperCase():null;
        if(accession==null){
            var hits=sources.search(q);
            if(hits.isEmpty())return null;
            accession=hits.get(0).accession();
        }
        // A model counts only when AlphaFold has one of exactly this entry; an entry with neither a model nor a lab structure is a miss.
        return sources.details(accession)
            .filter(d->!d.pdbIds().isEmpty()||d.alphaFold()!=null)
            .map(d->new Resolved(d.name(),d.accession(),d.pdbIds(),d.alphaFold()!=null)).orElse(null);
    }

    private void save(){
        try{
            Files.createDirectories(file.toAbsolutePath().getParent());
            Path temp=file.resolveSibling(file.getFileName()+".tmp");
            mapper.writeValue(temp.toFile(),cache);
            try{Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
            catch(AtomicMoveNotSupportedException unsupported){Files.move(temp,file,StandardCopyOption.REPLACE_EXISTING);}
        }catch(Exception e){log.warn("Cannot save structure cache: {}",e.toString());}
    }
}
