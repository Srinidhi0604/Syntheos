package dev.litreview.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.regex.Pattern;

/** Resolves a protein name, PDB ID or UniProt accession to a structure. Runs only on user action, never in a research run. */
@Service
public class StructureService {
    // Keep identical to PDB_REF and UNIPROT_REF in static/structure-pane.js.
    public static final Pattern PDB_REF=Pattern.compile("\\bPDB(?:\\s+(?:ID|entry|code))?[:\\s]+([1-9][A-Za-z0-9]{3})\\b",Pattern.CASE_INSENSITIVE);
    public static final Pattern UNIPROT_REF=Pattern.compile("\\bUniProt(?:KB)?(?:\\s+(?:ID|accession))?[:\\s]+([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\\b");
    private static final Pattern ACCESSION=Pattern.compile("[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2}");
    private static final Pattern PDB_ID=Pattern.compile("[1-9][A-Za-z0-9]{3}");
    private static final Pattern SAFE=Pattern.compile("[A-Za-z0-9 .,'()\\-]{1,64}");
    static final long BUDGET_MS=4000,HIT_MS=30L*24*3600*1000,MISS_MS=24L*3600*1000;
    static final int CAPACITY=500;
    private static final Logger log=LoggerFactory.getLogger(StructureService.class);

    public record Resolved(String name,String uniprot,List<String> pdbIds,boolean alphaFold){
        public Map<String,String> best(){return pdbIds.isEmpty()?Map.of("source","af","id",uniprot,"kind","predicted"):Map.of("source","pdb","id",pdbIds.get(0),"kind","experimental");}
    }
    /** A cache entry; resolved is null for a miss. */
    public record Cached(Resolved resolved,long at){}
    /** The lookup timed out or the services could not be reached. Not cached: it says nothing about the protein. */
    public static class Unavailable extends RuntimeException{public Unavailable(Throwable cause){super("Structure lookup unavailable",cause);}}

    private final Function<String,String> http; // URL -> body, or null on 404
    private final Path file;
    private final ObjectMapper mapper=new ObjectMapper();
    // Own threads: blocking lookups that outlive the budget must not starve the common pool the literature search uses.
    private final ExecutorService lookups=Executors.newFixedThreadPool(2,r->{Thread t=new Thread(r,"structure-lookup");t.setDaemon(true);return t;});
    private final LinkedHashMap<String,Cached> cache=new LinkedHashMap<>(16,.75f,true){
        @Override protected boolean removeEldestEntry(Map.Entry<String,Cached> eldest){return size()>CAPACITY;}
    };

    @Autowired
    public StructureService(){this(webFetcher(),Path.of("data","structure-cache.json"));}

    public StructureService(Function<String,String> http,Path file){
        this.http=http;this.file=file;
        if(Files.exists(file))try{cache.putAll(mapper.readValue(file.toFile(),new TypeReference<LinkedHashMap<String,Cached>>(){}));}
        catch(Exception e){log.warn("Ignoring unreadable structure cache {}: {}",file,e.toString());}
    }

    private static Function<String,String> webFetcher(){
        RestClient client=HttpClients.bounded();
        return url->{try{return client.get().uri(URI.create(url)).retrieve().body(String.class);}catch(HttpClientErrorException.NotFound e){return null;}};
    }

    /** Throws IllegalArgumentException for bad input and Unavailable when the lookup cannot finish within the budget. */
    public Optional<Resolved> resolve(String raw){
        String q=raw==null?"":raw.trim();
        if(!SAFE.matcher(q).matches())throw new IllegalArgumentException("Use 1-64 letters, numbers, spaces and . , ' ( ) -");
        String key=q.toLowerCase();
        synchronized(this){
            Cached hit=cache.get(key);
            if(hit!=null&&System.currentTimeMillis()-hit.at()<(hit.resolved()==null?MISS_MS:HIT_MS))return Optional.ofNullable(hit.resolved());
        }
        Resolved found;
        try{found=CompletableFuture.supplyAsync(()->lookup(q),lookups).orTimeout(BUDGET_MS,TimeUnit.MILLISECONDS).join();}
        catch(Exception e){throw new Unavailable(e);}
        synchronized(this){cache.put(key,new Cached(found,System.currentTimeMillis()));save();}
        return Optional.ofNullable(found);
    }

    synchronized int cacheSize(){return cache.size();}

    private Resolved lookup(String q){
        var pdb=PDB_REF.matcher(q);var uni=UNIPROT_REF.matcher(q);
        String pdbId=pdb.matches()?pdb.group(1):PDB_ID.matcher(q).matches()&&q.chars().anyMatch(Character::isLetter)?q:null;
        if(pdbId!=null){
            String body=http.apply("https://data.rcsb.org/rest/v1/core/entry/"+pdbId.toUpperCase());
            if(body==null)return null;
            String title=read(body).path("struct").path("title").asText("");
            return new Resolved(title.isBlank()?"PDB "+pdbId.toUpperCase():title,null,List.of(pdbId.toUpperCase()),false);
        }
        String accession=uni.matches()?uni.group(1):ACCESSION.matcher(q.toUpperCase()).matches()?q.toUpperCase():null;
        JsonNode entry;
        if(accession!=null){
            String body=http.apply("https://rest.uniprot.org/uniprotkb/"+accession+"?fields=accession,protein_name,xref_pdb&format=json");
            if(body==null)return null;
            entry=read(body);
        }else{
            String body=http.apply("https://rest.uniprot.org/uniprotkb/search?query="+URLEncoder.encode(q,StandardCharsets.UTF_8)+"+AND+reviewed:true&fields=accession,protein_name,organism_name,xref_pdb&format=json&size=1");
            entry=body==null?null:read(body).path("results").path(0);
            if(entry==null||entry.isMissingNode())return null;
        }
        String acc=entry.path("primaryAccession").asText("");
        if(acc.isEmpty())return null;
        JsonNode names=entry.path("proteinDescription");
        String name=names.path("recommendedName").path("fullName").path("value").asText(names.path("submissionNames").path(0).path("fullName").path("value").asText(acc));
        List<String> pdbIds=new ArrayList<>();
        for(JsonNode x:entry.path("uniProtKBCrossReferences"))if("PDB".equals(x.path("database").asText()))pdbIds.add(x.path("id").asText());
        // AlphaFold answers 200 even for odd accessions, so a model counts only when it names this accession.
        String af=http.apply("https://alphafold.ebi.ac.uk/api/prediction/"+acc);
        boolean alphaFold=false;
        if(af!=null)for(JsonNode m:read(af))if(acc.equals(m.path("uniprotAccession").asText()))alphaFold=true;
        return pdbIds.isEmpty()&&!alphaFold?null:new Resolved(name,acc,pdbIds,alphaFold);
    }

    private JsonNode read(String body){try{return mapper.readTree(body);}catch(Exception e){throw new IllegalStateException("Unreadable response",e);}}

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
