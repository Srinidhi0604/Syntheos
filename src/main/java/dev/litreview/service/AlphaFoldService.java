package dev.litreview.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

/**
 * AlphaFold DB retrieval, normalized metadata, provenance and a persistent asset cache.
 * It serves precomputed predictions only: it never folds a sequence or creates a mutant model.
 */
@Service
public class AlphaFoldService {
    private static final Logger log=LoggerFactory.getLogger(AlphaFoldService.class);
    public static final Pattern ACCESSION=ProteinSources.ACCESSION;
    private static final Pattern ISOFORM=Pattern.compile("(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})-[0-9]+");
    private static final Pattern INTERNAL_ID=Pattern.compile("[A-Za-z0-9_-]{1,100}");
    static final long MAX_API_BYTES=2_000_000,MAX_PDB_BYTES=30_000_000,MAX_PAE_BYTES=64_000_000;
    static final long DEFAULT_TTL_MS=Duration.ofHours(24).toMillis();
    public static final long DEFAULT_MAX_CACHE_BYTES=512L*1024*1024;
    static final String AUTODETECT_PROVIDER="alphafold-db";
    private static final String PROVIDER_NAME="AlphaFold Protein Structure Database";
    private static final String ATTRIBUTION="AlphaFold Protein Structure Database (DeepMind / EMBL-EBI)";
    private static final String LICENSE="AlphaFold DB data are available under CC BY 4.0; check the current EMBL-EBI terms before redistribution.";
    private static final String TERMS_URL="https://alphafold.ebi.ac.uk/";
    private static final String ALPHAFOLD_FILES="https://alphafold.ebi.ac.uk/files/";
    private static final String ALPHAFOLD_API="https://alphafold.ebi.ac.uk/api/prediction/";
    private static final Map<Character,Character> THREE=Map.ofEntries(
        Map.entry('A','A'),Map.entry('R','R'),Map.entry('N','N'),Map.entry('D','D'),Map.entry('C','C'),
        Map.entry('Q','Q'),Map.entry('E','E'),Map.entry('G','G'),Map.entry('H','H'),Map.entry('I','I'),
        Map.entry('L','L'),Map.entry('K','K'),Map.entry('M','M'),Map.entry('F','F'),Map.entry('P','P'),
        Map.entry('S','S'),Map.entry('T','T'),Map.entry('W','W'),Map.entry('Y','Y'),Map.entry('V','V')
    );
    private static final Map<String,Character> THREE_LETTER=new HashMap<>();
    static{
        THREE_LETTER.put("ALA",'A');THREE_LETTER.put("ARG",'R');THREE_LETTER.put("ASN",'N');THREE_LETTER.put("ASP",'D');
        THREE_LETTER.put("CYS",'C');THREE_LETTER.put("GLN",'Q');THREE_LETTER.put("GLU",'E');THREE_LETTER.put("GLY",'G');
        THREE_LETTER.put("HIS",'H');THREE_LETTER.put("ILE",'I');THREE_LETTER.put("LEU",'L');THREE_LETTER.put("LYS",'K');
        THREE_LETTER.put("MET",'M');THREE_LETTER.put("PHE",'F');THREE_LETTER.put("PRO",'P');THREE_LETTER.put("SER",'S');
        THREE_LETTER.put("THR",'T');THREE_LETTER.put("TRP",'W');THREE_LETTER.put("TYR",'Y');THREE_LETTER.put("VAL",'V');
        THREE_LETTER.put("MSE",'M');THREE_LETTER.put("SEC",'U');THREE_LETTER.put("PYL",'O');
    }

    /* ---------- wire types ---------- */
    public record Reply(int status,String body,String contentType,String url,String retryAfter){}
    public interface Fetcher { Reply fetch(String url,long maxBytes,String accept) throws IOException; }
    public static class FetchFailure extends IOException{
        final boolean retryable;final String category;
        public FetchFailure(boolean retryable,String category,String message){super(message);this.retryable=retryable;this.category=category;}
    }
    public interface Sleeper { void sleep(long ms); }

    public static class ProviderException extends RuntimeException{
        private final int status;private final String code;
        public ProviderException(int status,String code,String message){super(message);this.status=status;this.code=code;}
        public int status(){return status;}
        public String code(){return code;}
    }
    public static class NotFound extends RuntimeException{
        private final String code;
        public NotFound(String code,String message){super(message);this.code=code;}
        public String code(){return code;}
    }

    public record Protein(String accession,String name,String gene,String organism,int length,List<String> pdbIds,Integer pdbCount,String sequence){}
    public record ResolveResult(String query,String kind,Protein resolved,List<Protein> matches,String state,String message){}
    public record Coverage(Integer start,Integer end,Integer sequenceStart,Integer sequenceEnd,Integer uniprotStart,Integer uniprotEnd){}
    public record Residue(String chain,String resi,String insertionCode,String aa,Double plddt,Integer sequenceIndex){}
    public record Mapping(String method,Integer offset,int observed,int matched,Integer sequenceLength,List<String> unmapped,String note){}
    public record Confidence(boolean available,String metric,Double mean,Double veryHigh,Double confident,Double low,Double veryLow,String note){}
    public record Coordinates(boolean available,String format,String internalUrl,String sourceUrl,String contentType,Long size,String sha256,String retrievedAt,String message){}
    public record Pae(Boolean available,String availability,String format,String internalUrl,String sourceUrl,String retrievedAt,String sha256,String message){}
    public record Metric(Double meanPlddt,Double fractionVeryHigh,Double fractionConfident,Double fractionLow,Double fractionVeryLow){}
    public record Provenance(String provider,String sourceRecordUrl,String apiUrl,String modelUrl,String attribution,String license,String termsUrl){}
    public record Structure(String id,String source,String providerId,String uniprotAccession,
                            String modelIdentifier,String modelVersion,String modelEntityId,String toolUsed,
                            String uniprotId,String description,String gene,String organism,String modelCreatedDate,
                            Integer sequenceLength,String sequence,Coverage coverage,
                            List<Residue> residues,Mapping mapping,Confidence confidence,
                            Coordinates coordinates,Pae pae,Metric metric,Provenance provenance,
                            String retrievedAt,String metadataUrl,boolean cached,String message){
        Structure withCached(boolean c){
            return new Structure(id,source,providerId,uniprotAccession,modelIdentifier,modelVersion,modelEntityId,toolUsed,
                uniprotId,description,gene,organism,modelCreatedDate,sequenceLength,sequence,coverage,residues,mapping,confidence,
                coordinates,pae,metric,provenance,retrievedAt,metadataUrl,c,message);
        }
        Structure withMetadata(Coordinates co,List<Residue> rs,Mapping map,Confidence conf,String msg){
            return new Structure(id,source,providerId,uniprotAccession,modelIdentifier,modelVersion,modelEntityId,toolUsed,
                uniprotId,description,gene,organism,modelCreatedDate,sequenceLength,sequence,coverage,rs,map,conf,
                co,pae,metric,provenance,retrievedAt,metadataUrl,cached,msg);
        }
        Structure withPae(Pae p){return new Structure(id,source,providerId,uniprotAccession,modelIdentifier,modelVersion,modelEntityId,toolUsed,
            uniprotId,description,gene,organism,modelCreatedDate,sequenceLength,sequence,coverage,residues,mapping,confidence,
            coordinates,p,metric,provenance,retrievedAt,metadataUrl,cached,message);}
    }
    public record Listing(String accession,Protein protein,long fetchedAt,List<Structure> models,String state,String message,boolean cached){}
    public record PaeMatrix(boolean available,String units,String description,int size,List<String> residueNumbers,double[][] pae,
                            double min,double max,String sourceUrl,String modelVersion,String modelIdentifier,String retrievedAt,String note,boolean cached){}
    public record AssetText(String text,String contentType,long size){}
    /** Persistent-cache usage and limit, exposed for operators and cleanup controls. */
    public record CacheStatus(long bytes,long maxBytes,int coordinateFiles,int paeFiles,int structures,int listings,boolean overLimit){}

    private record ListingCache(String accession,Protein protein,long fetchedAt,List<Structure> models,String state,String message){}

    private final ProteinSources sources;
    private final Fetcher fetcher;
    private final Path cacheDir;
    private final ObjectMapper mapper=new ObjectMapper();
    private final long metadataTtlMs,maxRetries,retryBaseMs,maxCacheBytes;
    private final Sleeper sleeper;
    private final Object cacheLock=new Object();
    private final Map<String,Structure> structures=new LinkedHashMap<>();
    private final Map<String,ListingCache> listings=new LinkedHashMap<>();
    private final Map<String,Object> locks=new HashMap<>();

    @Autowired
    public AlphaFoldService(ProteinSources sources){
        this(sources,new SafeProviderFetcher(),defaultCacheDir(),ttlFromEnv(),2,250L,ms->{
            try{Thread.sleep(ms);}catch(InterruptedException e){Thread.currentThread().interrupt();}
        },maxCacheBytesFromEnv());
    }
    public AlphaFoldService(ProteinSources sources,Fetcher fetcher,Path cacheDir){
        this(sources,fetcher,cacheDir,DEFAULT_TTL_MS,2,250L,ms->{
            try{Thread.sleep(ms);}catch(InterruptedException e){Thread.currentThread().interrupt();}
        },DEFAULT_MAX_CACHE_BYTES);
    }
    public AlphaFoldService(ProteinSources sources,Fetcher fetcher,Path cacheDir,long metadataTtlMs,long maxRetries,long retryBaseMs,Sleeper sleeper){
        this(sources,fetcher,cacheDir,metadataTtlMs,maxRetries,retryBaseMs,sleeper,DEFAULT_MAX_CACHE_BYTES);
    }
    public AlphaFoldService(ProteinSources sources,Fetcher fetcher,Path cacheDir,long metadataTtlMs,long maxRetries,long retryBaseMs,Sleeper sleeper,long maxCacheBytes){
        this.sources=sources;this.fetcher=fetcher;this.cacheDir=cacheDir;this.metadataTtlMs=metadataTtlMs;
        this.maxRetries=maxRetries;this.retryBaseMs=retryBaseMs;this.sleeper=sleeper;
        this.maxCacheBytes=Math.max(1L,maxCacheBytes);
        loadCache();
    }
    private static Path defaultCacheDir(){
        String env=System.getenv("SYNTHEOS_STRUCTURE_CACHE");
        return env==null||env.isBlank()?Path.of("data","structure-cache"):Path.of(env.trim());
    }
    private static long ttlFromEnv(){
        try{
            String raw=System.getenv("SYNTHEOS_ALPHAFOLD_METADATA_TTL_HOURS");
            if(raw!=null&&!raw.isBlank())return Duration.ofMinutes(Math.max(1L,Math.round(Double.parseDouble(raw.trim())*60))).toMillis();
        }catch(Exception ignored){}
        return DEFAULT_TTL_MS;
    }
    private static long maxCacheBytesFromEnv(){
        try{
            String raw=System.getenv("SYNTHEOS_STRUCTURE_CACHE_MAX_MB");
            if(raw!=null&&!raw.isBlank())return Math.max(1L,Math.round(Double.parseDouble(raw.trim())*1024*1024));
        }catch(Exception ignored){}
        return DEFAULT_MAX_CACHE_BYTES;
    }

    /* ---------- persistence ---------- */
    private void loadCache(){
        try{
            Path s=cacheDir.resolve("structures.json");
            if(Files.exists(s)){
                Map<String,Structure> read=mapper.readValue(s.toFile(),new TypeReference<LinkedHashMap<String,Structure>>(){});
                structures.putAll(read);
            }
            Path p=cacheDir.resolve("predictions.json");
            if(Files.exists(p)){
                Map<String,ListingCache> read=mapper.readValue(p.toFile(),new TypeReference<LinkedHashMap<String,ListingCache>>(){});
                listings.putAll(read);
            }
        }catch(Exception e){log.warn("Ignoring unreadable AlphaFold cache in {}: {}",cacheDir,e.toString());}
    }
    private void saveStructures(){
        try{writeJsonAtomic(cacheDir.resolve("structures.json"),structures);}
        catch(Exception e){log.warn("Cannot save AlphaFold structure cache: {}",e.toString());}
        if(blobBytes()>maxCacheBytes)cleanupCache(Set.of());
    }
    private void saveListings(){
        try{writeJsonAtomic(cacheDir.resolve("predictions.json"),listings);}
        catch(Exception e){log.warn("Cannot save AlphaFold prediction cache: {}",e.toString());}
    }
    private void writeJsonAtomic(Path file,Object value) throws IOException{
        Files.createDirectories(file.getParent());
        Path tmp=Files.createTempFile(file.getParent(),".tmp-",".json");
        try{
            Files.write(tmp,mapper.writeValueAsBytes(value));
            try{Files.move(tmp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
            catch(AtomicMoveNotSupportedException e){Files.move(tmp,file,StandardCopyOption.REPLACE_EXISTING);}
        }finally{Files.deleteIfExists(tmp);}
    }
    private SupplierPath blobPath(String kind,String sha,String ext){return new SupplierPath(cacheDir.resolve(kind).resolve(sha+ext));}
    private record SupplierPath(Path path){}
    private String writeBlob(String kind,byte[] bytes,String ext) throws IOException{
        String sha=sha256(bytes);
        Path dir=cacheDir.resolve(kind);Files.createDirectories(dir);
        Path file=dir.resolve(sha+ext);
        if(!Files.exists(file)||Files.size(file)!=bytes.length){
            Path tmp=Files.createTempFile(dir,".tmp-",ext);
            try{
                Files.write(tmp,bytes);
                try{Files.move(tmp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
                catch(AtomicMoveNotSupportedException e){Files.move(tmp,file,StandardCopyOption.REPLACE_EXISTING);}
            }finally{Files.deleteIfExists(tmp);}
        }
        return sha;
    }
    private static String sha256(byte[] bytes){
        try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(Exception e){throw new IllegalStateException("SHA-256 unavailable",e);}
    }
    private Object lockFor(String key){synchronized(cacheLock){return locks.computeIfAbsent(key,k->new Object());}}

    /* ---------- cache usage, eviction and cleanup ---------- */
    public CacheStatus cacheStatus(){
        List<Path> coords=listBlobs("coordinates",".pdb"),paes=listBlobs("pae",".json");
        long bytes=0;
        for(Path p:coords)bytes+=sizeOf(p);
        for(Path p:paes)bytes+=sizeOf(p);
        int structureCount,listingCount;
        synchronized(cacheLock){structureCount=structures.size();listingCount=listings.size();}
        return new CacheStatus(bytes,maxCacheBytes,coords.size(),paes.size(),structureCount,listingCount,bytes>maxCacheBytes);
    }

    /**
     * Delete orphan blobs first, then evict oldest coordinate/PAE blobs of structures not in
     * protectedIds (or referenced by a saved project) until usage is within the configured limit.
     * Structure metadata and project references are kept; an evicted blob is re-fetched on demand.
     */
    public int cleanupCache(Collection<String> protectedIds){
        Set<String> protect=new LinkedHashSet<>();
        if(protectedIds!=null)protect.addAll(protectedIds);
        protect.addAll(projectProtectedIds());
        List<Structure> snapshot;
        synchronized(cacheLock){snapshot=new ArrayList<>(structures.values());}
        Map<String,Integer> refs=new HashMap<>();
        for(Structure s:snapshot)for(String ref:blobRefs(s))refs.merge(ref,1,Integer::sum);
        Map<String,Integer> protectedRefs=new HashMap<>();
        for(Structure s:snapshot)if(protect.contains(s.id()))for(String ref:blobRefs(s))protectedRefs.merge(ref,1,Integer::sum);
        int deleted=0;
        for(Path p:listBlobs("coordinates",".pdb")){
            if(!refs.containsKey(blobRef("coordinates",p)))deleted+=deleteQuietly(p);
        }
        for(Path p:listBlobs("pae",".json")){
            if(!refs.containsKey(blobRef("pae",p)))deleted+=deleteQuietly(p);
        }
        long total=blobBytes();
        if(total<=maxCacheBytes)return deleted;
        List<Structure> candidates=new ArrayList<>();
        for(Structure s:snapshot){
            if(protect.contains(s.id()))continue;
            if(blobRefs(s).stream().anyMatch(ref->existingBlob(ref)!=null))candidates.add(s);
        }
        candidates.sort(Comparator.comparingLong(this::oldestBlobMillis));
        for(Structure s:candidates){
            if(total<=maxCacheBytes)break;
            for(String ref:blobRefs(s)){
                if(total<=maxCacheBytes)break;
                if((protectedRefs.getOrDefault(ref,0)>0)||(refs.getOrDefault(ref,0)>1))continue;
                Path p=existingBlob(ref);if(p==null)continue;
                long size=sizeOf(p);
                if(deleteQuietly(p)>0){deleted++;total-=size;}
            }
        }
        return deleted;
    }
    private Set<String> projectProtectedIds(){
        Set<String> ids=new LinkedHashSet<>();
        Path dir=Path.of("data","protein-projects");
        if(!Files.isDirectory(dir))return ids;
        try(var files=Files.newDirectoryStream(dir,"*.json")){
            for(Path file:files){
                try{
                    JsonNode root=mapper.readTree(file.toFile());
                    JsonNode structure=root.get("structure");
                    if(structure!=null&&structure.isObject()){
                        for(String field:List.of("internalId","model")){
                            JsonNode value=structure.get(field);
                            if(value!=null&&value.isTextual()&&INTERNAL_ID.matcher(value.asText()).matches())ids.add(value.asText());
                        }
                    }
                }catch(Exception ignored){}
            }
        }catch(IOException ignored){}
        return ids;
    }
    private List<String> blobRefs(Structure s){
        List<String> refs=new ArrayList<>(2);
        if(s.coordinates()!=null&&s.coordinates().sha256()!=null&&INTERNAL_ID.matcher(s.coordinates().sha256()).matches())
            refs.add("coordinates:"+s.coordinates().sha256()+".pdb");
        if(s.pae()!=null&&s.pae().sha256()!=null&&INTERNAL_ID.matcher(s.pae().sha256()).matches())
            refs.add("pae:"+s.pae().sha256()+".json");
        return refs;
    }
    private static String blobRef(String kind,Path p){return kind+":"+p.getFileName();}
    private Path existingBlob(String ref){
        int split=ref.indexOf(':');if(split<0)return null;
        String kind=ref.substring(0,split),file=ref.substring(split+1);
        if(!file.matches("[A-Za-z0-9_-]{1,100}\\.(pdb|json)"))return null;
        Path p=cacheDir.resolve(kind).resolve(file);
        return Files.isRegularFile(p)?p:null;
    }
    private long oldestBlobMillis(Structure s){
        long oldest=Long.MAX_VALUE;
        for(String ref:blobRefs(s)){
            Path p=existingBlob(ref);
            if(p==null)continue;
            try{oldest=Math.min(oldest,Files.getLastModifiedTime(p).toMillis());}
            catch(IOException ignored){}
        }
        return oldest==Long.MAX_VALUE?0:oldest;
    }
    private List<Path> listBlobs(String kind,String ext){
        Path dir=cacheDir.resolve(kind);
        if(!Files.isDirectory(dir))return List.of();
        try(var stream=Files.list(dir)){
            return stream.filter(Files::isRegularFile).filter(p->p.getFileName().toString().endsWith(ext)).sorted().toList();
        }catch(IOException e){return List.of();}
    }
    private long blobBytes(){
        long total=0;
        for(Path p:listBlobs("coordinates",".pdb"))total+=sizeOf(p);
        for(Path p:listBlobs("pae",".json"))total+=sizeOf(p);
        return total;
    }
    private static long sizeOf(Path p){try{return Files.size(p);}catch(IOException e){return 0;}}
    private static int deleteQuietly(Path p){try{Files.deleteIfExists(p);return 1;}catch(IOException e){return 0;}}

    /* ---------- resolution ---------- */
    /** Accession lookup or UniProt name search. Name searches return all matches and never silently choose one. */
    public ResolveResult resolve(String raw){
        String q=raw==null?"":raw.trim();
        if(!ProteinSources.SAFE_QUERY.matcher(q).matches())throw new IllegalArgumentException("Use 1-64 letters, numbers, spaces and . , ' ( ) -");
        String upper=q.toUpperCase(Locale.ROOT);
        if(ISOFORM.matcher(upper).matches()){
            String canonical=upper.substring(0,upper.indexOf('-'));
            throw new IllegalArgumentException("Isoform accession "+upper+" is not supported by this lookup. Use the canonical accession "+canonical+".");
        }
        if(ACCESSION.matcher(upper).matches()){
            var d=sources.details(upper);
            if(d.isEmpty())return new ResolveResult(q,"accession",null,List.of(),"no-entry","No UniProt entry matches "+upper+".");
            var p=d.get();
            return new ResolveResult(q,"accession",new Protein(p.accession(),p.name(),p.gene(),p.organism(),p.length(),p.pdbIds(),p.pdbIds().size(),p.sequence()),List.of(),"resolved",null);
        }
        List<Protein> matches=new ArrayList<>();
        for(var m:sources.search(q))matches.add(new Protein(m.accession(),m.name(),m.gene(),m.organism(),m.length(),List.of(),m.pdbCount(),null));
        return new ResolveResult(q,"name",null,matches,matches.isEmpty()?"no-match":"matches",
            matches.isEmpty()?"No reviewed UniProt entry matches \""+q+"\". Try a gene name such as TP53, or a UniProt accession.":null);
    }

    /* ---------- AlphaFold DB discovery ---------- */
    public Listing predictions(String rawAccession,boolean refresh){
        String accession=canonicalAccession(rawAccession);
        synchronized(lockFor("pred:"+accession)){
            ListingCache cached;
            synchronized(cacheLock){cached=listings.get(accession);}
            if(!refresh&&cached!=null&&System.currentTimeMillis()-cached.fetchedAt()<metadataTtlMs){
                return listingResponse(cached,true,null);
            }
            try{
                Reply reply=request(ALPHAFOLD_API+accession,MAX_API_BYTES,"application/json");
                if(reply.status()==404){
                    Protein protein=proteinOrNull(accession);
                    ListingCache none=new ListingCache(accession,protein,System.currentTimeMillis(),List.of(),"no-prediction",
                        "AlphaFold DB has no predicted structure for "+accession+". This is a valid empty result, not a service failure.");
                    storeListing(none);
                    return listingResponse(none,false,null);
                }
                if(reply.status()>=400)throw new ProviderException(502,"provider-error","AlphaFold DB answered HTTP "+reply.status()+" for "+accession+".");
                JsonNode root=parseJson(reply.body(),"AlphaFold DB prediction response");
                if(root.isArray()&&root.isEmpty()){
                    Protein protein=proteinOrNull(accession);
                    ListingCache none=new ListingCache(accession,protein,System.currentTimeMillis(),List.of(),"no-prediction",
                        "AlphaFold DB has no predicted structure for "+accession+".");
                    storeListing(none);
                    return listingResponse(none,false,null);
                }
                List<JsonNode> nodes=new ArrayList<>();
                if(root.isArray())root.forEach(nodes::add);
                else if(root.isObject())nodes.add(root);
                else throw new ProviderException(502,"provider-invalid","AlphaFold DB returned an unexpected response shape.");
                String now=Instant.now().toString();
                List<Structure> models=new ArrayList<>();
                int otherEntries=0;
                for(JsonNode node:nodes){
                    if(!node.isObject())continue;
                    String entryAcc=node.path("uniprotAccession").asText("");
                    if(!accession.equals(entryAcc)){if(entryAcc.startsWith(accession+"-"))otherEntries++;continue;}
                    Structure fresh=buildStructure(accession,node,now);
                    Structure merged=mergeFresh(fresh);
                    models.add(merged);
                }
                if(models.isEmpty()){
                    Protein protein=proteinOrNull(accession);
                    String msg=otherEntries>0
                        ?"AlphaFold DB lists only isoform or other-provider entries for "+accession+"; no canonical model was selected automatically."
                        :"AlphaFold DB returned no model for "+accession+".";
                    ListingCache none=new ListingCache(accession,protein,System.currentTimeMillis(),List.of(),"no-prediction",msg);
                    storeListing(none);
                    return listingResponse(none,false,null);
                }
                Protein protein=proteinOrNull(accession);
                if(protein==null)protein=proteinFromNode(accession,nodes.get(0),models.get(0).sequenceLength(),models.get(0).sequence());
                ListingCache freshListing=new ListingCache(accession,protein,System.currentTimeMillis(),models,"models",null);
                synchronized(cacheLock){
                    for(Structure m:models)structures.put(m.id(),m);
                    listings.put(accession,freshListing);
                }
                saveStructures();saveListings();
                return listingResponse(freshListing,false,null);
            }catch(ProviderException e){
                if(cached!=null)return listingResponse(cached,true,"AlphaFold DB did not answer; showing the cached model list. "+e.getMessage());
                throw e;
            }
        }
    }
    private String canonicalAccession(String raw){
        String acc=raw==null?"":raw.trim().toUpperCase(Locale.ROOT);
        if(ISOFORM.matcher(acc).matches()){
            String canonical=acc.substring(0,acc.indexOf('-'));
            throw new IllegalArgumentException("Isoform accession "+acc+" is not supported by this lookup. Use the canonical accession "+canonical+".");
        }
        if(!ACCESSION.matcher(acc).matches())throw new IllegalArgumentException("Not a canonical UniProt accession: "+raw);
        return acc;
    }
    private void storeListing(ListingCache listing){
        synchronized(cacheLock){listings.put(listing.accession(),listing);}
        saveListings();
    }
    private Listing listingResponse(ListingCache cached,boolean hit,String message){
        List<Structure> models=new ArrayList<>();
        synchronized(cacheLock){
            for(Structure m:cached.models()){
                Structure latest=structures.get(m.id());
                models.add((latest==null?m:latest).withCached(hit));
            }
        }
        return new Listing(cached.accession(),cached.protein(),cached.fetchedAt(),models,cached.state(),
            message!=null?message:cached.message(),hit);
    }
    private Protein proteinOrNull(String accession){
        try{
            var d=sources.details(accession);
            return d.map(p->new Protein(p.accession(),p.name(),p.gene(),p.organism(),p.length(),p.pdbIds(),p.pdbIds().size(),p.sequence())).orElse(null);
        }catch(RuntimeException e){return null;}
    }
    private static Protein proteinFromNode(String accession,JsonNode node,Integer length,String sequence){
        String name=node.path("uniprotDescription").asText(node.path("uniprotId").asText(accession));
        String gene=node.path("gene").asText("");
        String organism=node.path("organismScientificName").asText("");
        int len=length==null?0:length;
        return new Protein(accession,name,gene,organism,len,List.of(),null,sequence);
    }
    private Structure mergeFresh(Structure fresh){
        synchronized(cacheLock){
            Structure old=structures.get(fresh.id());
            if(old==null)return fresh.withCached(false);
            Coordinates co=old.coordinates()!=null&&old.coordinates().sha256()!=null?old.coordinates():fresh.coordinates();
            Pae pae=old.pae()!=null&&old.pae().sha256()!=null?old.pae():fresh.pae();
            Structure merged=new Structure(fresh.id(),fresh.source(),fresh.providerId(),fresh.uniprotAccession(),
                fresh.modelIdentifier(),fresh.modelVersion(),fresh.modelEntityId(),fresh.toolUsed(),fresh.uniprotId(),
                fresh.description(),fresh.gene(),fresh.organism(),fresh.modelCreatedDate(),fresh.sequenceLength(),
                fresh.sequence(),fresh.coverage(),old.residues()!=null?old.residues():fresh.residues(),
                old.mapping()!=null?old.mapping():fresh.mapping(),old.confidence()!=null?old.confidence():fresh.confidence(),
                co,pae,fresh.metric(),fresh.provenance(),fresh.retrievedAt(),fresh.metadataUrl(),false,fresh.message());
            return merged;
        }
    }

    private Structure buildStructure(String accession,JsonNode m,String now){
        String providerId=m.path("providerId").asText("");
        String entryId=m.path("entryId").asText(m.path("modelEntityId").asText(""));
        String version=m.hasNonNull("latestVersion")?m.path("latestVersion").asText(""):m.path("version").asText("");
        if(entryId.isBlank())entryId=accession+"-"+(providerId.isBlank()?"model":providerId);
        String identifier=entryId;
        String id="af-"+accession+"-"+sha256((providerId+"|"+accession+"|"+identifier+"|"+version).getBytes(StandardCharsets.UTF_8)).substring(0,12);
        String sequence=m.path("uniprotSequence").asText(m.path("sequence").asText(""));
        Integer seqLength=sequence.isBlank()?(m.has("sequenceEnd")?m.path("sequenceEnd").asInt():null):sequence.length();
        Integer seqStart=m.hasNonNull("sequenceStart")?m.path("sequenceStart").asInt():null;
        Integer seqEnd=m.hasNonNull("sequenceEnd")?m.path("sequenceEnd").asInt():seqLength;
        Integer uniStart=m.hasNonNull("uniprotStart")?m.path("uniprotStart").asInt():null;
        Integer uniEnd=m.hasNonNull("uniprotEnd")?m.path("uniprotEnd").asInt():null;
        Integer covStart=uniStart!=null?uniStart:seqStart,covEnd=uniEnd!=null?uniEnd:seqEnd;
        Coverage coverage=new Coverage(covStart,covEnd,seqStart,seqEnd,uniStart,uniEnd);
        String pdbUrl=allowedAssetUrl(m.path("pdbUrl").asText(""));
        Coordinates coordinates=new Coordinates(pdbUrl!=null,"pdb","/api/structures/"+id+"/coordinates",pdbUrl,
            pdbUrl!=null?"chemical/x-pdb":null,null,null,null,
            pdbUrl==null?(m.hasNonNull("pdbUrl")?"The provider coordinate URL is not on an allowlisted AlphaFold host.":"This AlphaFold DB record has no PDB coordinate URL."):null);
        String paeUrl=allowedAssetUrl(m.path("paeDocUrl").asText(""));
        Boolean paeAvailable;
        String availability,paeMessage;
        if(m.has("paeDocUrl")){
            if(paeUrl!=null){paeAvailable=true;availability="available";paeMessage=null;}
            else{paeAvailable=null;availability="unknown";paeMessage="PAE availability could not be verified: the provider listed an unsupported or non-allowlisted URL.";}
        }else{paeAvailable=false;availability="unavailable";paeMessage="PAE not provided for this model.";}
        Pae pae=new Pae(paeAvailable,availability,paeUrl==null?null:"alphafold-pae-json",
            paeUrl==null?null:"/api/structures/"+id+"/pae",paeUrl,null,null,paeMessage);
        Metric metric=new Metric(num(m,"globalMetricValue"),num(m,"fractionPlddtVeryHigh"),num(m,"fractionPlddtConfident"),
            num(m,"fractionPlddtLow"),num(m,"fractionPlddtVeryLow"));
        String modelUrl=pdbUrl!=null?pdbUrl:allowedAssetUrl(m.path("cifUrl").asText(""));
        Provenance provenance=new Provenance(PROVIDER_NAME,"https://alphafold.ebi.ac.uk/entry/"+accession,ALPHAFOLD_API+accession,
            modelUrl,ATTRIBUTION,LICENSE,TERMS_URL);
        return new Structure(id,"alphafold-db",providerId,accession,identifier,version.isBlank()?null:version,entryId,
            textOrNull(m,"toolUsed"),textOrNull(m,"uniprotId"),
            m.path("uniprotDescription").asText(m.path("proteinName").asText("")),
            m.path("gene").asText(""),m.path("organismScientificName").asText(""),textOrNull(m,"modelCreatedDate"),
            seqLength,sequence.isBlank()?null:sequence,coverage,null,null,null,coordinates,pae,metric,provenance,now,
            "/api/structures/"+id+"/metadata",false,null);
    }
    private static String textOrNull(JsonNode n,String field){String v=n.path(field).asText("");return v.isBlank()?null:v;}
    private static Double num(JsonNode n,String field){JsonNode v=n.path(field);return v.isNumber()?v.asDouble():null;}
    private static String allowedAssetUrl(String raw){
        if(raw==null||raw.isBlank())return null;
        try{return SafeProviderFetcher.validate(raw,SafeProviderFetcher.ALPHAFOLD_HOSTS).toString();}
        catch(IllegalArgumentException e){return null;}
    }

    /* ---------- structure metadata, coordinates, PAE ---------- */
    public Structure metadata(String rawId){
        String id=validId(rawId);
        Structure record=lookup(id);
        if(record.coordinates()!=null&&record.coordinates().available()){
            EnsureResult result=ensureCoordinates(record);
            Structure st=result.structure();
            return result.cacheHit()?st.withCached(true):st.withCached(false);
        }
        return record.withCached(false);
    }
    public AssetText coordinates(String rawId){
        String id=validId(rawId);
        Structure record=lookup(id);
        if(record.coordinates()==null||!record.coordinates().available()){
            throw new NotFound("coordinates-unavailable",record.coordinates()!=null&&record.coordinates().message()!=null
                ?record.coordinates().message():"No coordinates are available for this structure.");
        }
        EnsureResult result=ensureCoordinates(record);
        Structure st=result.structure();
        try{
            byte[] bytes=Files.readAllBytes(blobPath("coordinates",st.coordinates().sha256(),".pdb").path());
            return new AssetText(new String(bytes,StandardCharsets.UTF_8),"chemical/x-pdb",bytes.length);
        }catch(IOException e){throw new ProviderException(503,"cache-unavailable","The cached coordinates could not be read.");}
    }
    private record EnsureResult(Structure structure,boolean cacheHit){}
    private EnsureResult ensureCoordinates(Structure record){
        synchronized(lockFor("coords:"+record.id())){
            Structure current=lookup(record.id());
            if(current.coordinates()!=null&&current.coordinates().sha256()!=null){
                Path blob=blobPath("coordinates",current.coordinates().sha256(),".pdb").path();
                if(Files.exists(blob)){
                    try{
                        String pdb=Files.readString(blob,StandardCharsets.UTF_8);
                        Parsed parsed=parsePdb(pdb,current.sequence());
                        if(parsed.residues().isEmpty())throw new IOException("no residues in cached coordinates");
                        Structure updated=current;
                        if(current.residues()==null||current.mapping()==null||current.confidence()==null){
                            updated=current.withMetadata(current.coordinates(),parsed.residues(),parsed.mapping(),parsed.confidence(),null);
                            synchronized(cacheLock){structures.put(updated.id(),updated);}
                            saveStructures();
                        }
                        return new EnsureResult(updated,true);
                    }catch(Exception ignored){
                        try{Files.deleteIfExists(blob);}catch(IOException ignored2){}
                    }
                }
            }
            if(current.coordinates()==null||!current.coordinates().available()||current.coordinates().sourceUrl()==null){
                throw new NotFound("coordinates-unavailable",current.coordinates()!=null&&current.coordinates().message()!=null
                    ?current.coordinates().message():"No coordinates are available for this structure.");
            }
            Reply reply=request(current.coordinates().sourceUrl(),MAX_PDB_BYTES,"chemical/x-pdb,text/plain");
            if(reply.status()>=400)throw new ProviderException(502,"provider-error","AlphaFold DB coordinate download answered HTTP "+reply.status()+".");
            String pdb=reply.body();
            if(pdb==null||pdb.isEmpty()||looksLikeHtml(reply.contentType(),pdb))throw new ProviderException(502,"provider-invalid","AlphaFold DB returned an unreadable coordinate file.");
            if(pdb.getBytes(StandardCharsets.UTF_8).length>MAX_PDB_BYTES)throw new ProviderException(502,"payload-too-large","The coordinate file exceeded the download limit.");
            Parsed parsed=parsePdb(pdb,current.sequence());
            if(parsed.residues().isEmpty())throw new ProviderException(502,"provider-invalid","The coordinate file contained no protein residues.");
            String now=Instant.now().toString();
            String sha;
            try{sha=writeBlob("coordinates",pdb.getBytes(StandardCharsets.UTF_8),".pdb");}
            catch(IOException e){throw new ProviderException(503,"cache-unavailable","The coordinate file could not be cached.");}
            long size=pdb.getBytes(StandardCharsets.UTF_8).length;
            Coordinates co=new Coordinates(true,"pdb",current.coordinates().internalUrl(),current.coordinates().sourceUrl(),
                "chemical/x-pdb",size,sha,now,null);
            Structure updated=current.withMetadata(co,parsed.residues(),parsed.mapping(),parsed.confidence(),null);
            synchronized(cacheLock){structures.put(updated.id(),updated);}
            saveStructures();
            return new EnsureResult(updated,false);
        }
    }
    public PaeMatrix pae(String rawId){
        String id=validId(rawId);
        Structure record=lookup(id);
        if(record.pae()==null||!Boolean.TRUE.equals(record.pae().available())){
            String message=record.pae()!=null&&record.pae().message()!=null?record.pae().message():"PAE not provided for this model.";
            throw new NotFound("pae-unavailable",message);
        }
        if(record.pae().sourceUrl()==null)throw new NotFound("pae-unavailable",record.pae().message()!=null?record.pae().message():"PAE not provided for this model.");
        EnsurePae result=ensurePae(record);
        Structure st=result.structure();
        JsonNode normalized=result.matrix();
        try{
            double[][] matrix=toMatrix(normalized);
            List<String> labels=residueLabels(st,matrix.length);
            double min=Double.POSITIVE_INFINITY,max=Double.NEGATIVE_INFINITY;
            for(double[] row:matrix)for(double v:row){if(v<min)min=v;if(v>max)max=v;}
            if(!Double.isFinite(min)){min=0;max=0;}
            String note=matrix.length==matrix[0].length?"":null;
            return new PaeMatrix(true,"Å",
                "Predicted aligned error from AlphaFold DB. Larger values mean greater predicted uncertainty in the relative position of two residues; this is not a measured displacement or molecular dynamics.",
                matrix.length,labels,matrix,min,max,st.pae().sourceUrl(),st.modelVersion(),st.modelIdentifier(),
                st.pae().retrievedAt(),note,result.cacheHit());
        }catch(Exception e){
            throw new ProviderException(502,"provider-invalid","AlphaFold DB returned an invalid PAE matrix.");
        }
    }
    private record EnsurePae(Structure structure,JsonNode matrix,boolean cacheHit){}
    private EnsurePae ensurePae(Structure record){
        synchronized(lockFor("pae:"+record.id())){
            Structure current=lookup(record.id());
            if(current.pae().sha256()!=null){
                Path blob=blobPath("pae",current.pae().sha256(),".json").path();
                if(Files.exists(blob)){
                    try{
                        JsonNode root=mapper.readTree(Files.readAllBytes(blob));
                        JsonNode matrix=extractPaeMatrix(root);
                        toMatrix(matrix);
                        return new EnsurePae(current,matrix,true);
                    }catch(Exception ignored){try{Files.deleteIfExists(blob);}catch(IOException ignored2){}}
                }
            }
            Reply reply=request(current.pae().sourceUrl(),MAX_PAE_BYTES,"application/json");
            if(reply.status()>=400)throw new ProviderException(502,"provider-error","AlphaFold DB PAE download answered HTTP "+reply.status()+".");
            String body=reply.body();
            if(body==null||body.isEmpty()||looksLikeHtml(reply.contentType(),body))throw new ProviderException(502,"provider-invalid","AlphaFold DB returned an unreadable PAE file.");
            if(body.getBytes(StandardCharsets.UTF_8).length>MAX_PAE_BYTES)throw new ProviderException(502,"payload-too-large","The PAE file exceeded the download limit.");
            JsonNode matrix;
            try{
                JsonNode root=mapper.readTree(body);
                matrix=extractPaeMatrix(root);
                toMatrix(matrix);
            }catch(ProviderException e){throw e;}
            catch(Exception e){throw new ProviderException(502,"provider-invalid","AlphaFold DB returned an invalid PAE matrix.");}
            String now=Instant.now().toString();
            String sha;
            try{sha=writeBlob("pae",body.getBytes(StandardCharsets.UTF_8),".json");}
            catch(IOException e){throw new ProviderException(503,"cache-unavailable","The PAE file could not be cached.");}
            Pae p=new Pae(true,"available",current.pae().format(),current.pae().internalUrl(),current.pae().sourceUrl(),now,sha,null);
            Structure updated=current.withPae(p);
            synchronized(cacheLock){structures.put(updated.id(),updated);}
            saveStructures();
            return new EnsurePae(updated,matrix,false);
        }
    }
    private static JsonNode extractPaeMatrix(JsonNode root){
        if(root==null)throw new IllegalStateException("empty");
        JsonNode candidate=root;
        if(root.isArray()){
            if(root.isEmpty())throw new IllegalStateException("empty array");
            JsonNode first=root.get(0);
            if(first.isArray())return root;
            if(first.has("predicted_aligned_error"))candidate=first.get("predicted_aligned_error");
            else if(first.has("pae"))candidate=first.get("pae");
            else throw new IllegalStateException("no PAE field");
        }else if(root.isObject()){
            if(root.has("predicted_aligned_error"))candidate=root.get("predicted_aligned_error");
            else if(root.has("pae"))candidate=root.get("pae");
            else throw new IllegalStateException("no PAE field");
        }else throw new IllegalStateException("unexpected shape");
        if(!candidate.isArray())throw new IllegalStateException("matrix is not an array");
        return candidate;
    }
    private static double[][] toMatrix(JsonNode matrix){
        int n=matrix.size();
        if(n<=0||n>10_000)throw new IllegalStateException("bad matrix size");
        double[][] out=new double[n][n];
        for(int i=0;i<n;i++){
            JsonNode row=matrix.get(i);
            if(!row.isArray()||row.size()!=n)throw new IllegalStateException("matrix is not square");
            for(int j=0;j<n;j++){
                JsonNode v=row.get(j);
                if(!v.isNumber())throw new IllegalStateException("non-numeric PAE value");
                double d=v.asDouble();
                if(!Double.isFinite(d)||d<0)throw new IllegalStateException("bad PAE value");
                out[i][j]=d;
            }
        }
        return out;
    }
    private static List<String> residueLabels(Structure st,int size){
        List<String> labels=new ArrayList<>(size);
        List<Residue> residues=st.residues();
        if(residues!=null&&residues.size()==size){
            for(Residue r:residues)labels.add(r.sequenceIndex()!=null?String.valueOf(r.sequenceIndex()):r.resi());
            return labels;
        }
        for(int i=1;i<=size;i++)labels.add(String.valueOf(i));
        return labels;
    }
    private static boolean looksLikeHtml(String contentType,String body){
        if(contentType!=null&&contentType.toLowerCase(Locale.ROOT).contains("text/html"))return true;
        String t=body==null?"":body.stripLeading().toLowerCase(Locale.ROOT);
        return t.startsWith("<!doctype html")||t.startsWith("<html");
    }

    /* ---------- PDB parsing and sequence mapping ---------- */
    record Parsed(List<Residue> residues,Mapping mapping,Confidence confidence){}
    static Parsed parsePdb(String pdb,String sequence){
        List<RawResidue> raw=new ArrayList<>();
        Map<String,RawResidue> best=new LinkedHashMap<>();
        String pdbText=pdb==null?"":pdb;
        for(String line:pdbText.split("\\R")){
            if(!line.startsWith("ATOM  ")||line.length()<54)continue;
            String atom=line.length()>=16?line.substring(12,16).trim():"";
            char alt=line.length()>16?line.charAt(16):' ';
            if(alt!=' '&&alt!='A'&&alt!='1')continue;
            String resn=line.substring(17,20).trim().toUpperCase(Locale.ROOT);
            String chain=line.substring(21,22).trim();
            String resi=line.substring(22,26).trim();
            String icode=line.length()>26?line.substring(26,27).trim():"";
            if(resi.isEmpty())continue;
            Double b=null;
            if(line.length()>=66){
                try{b=Double.valueOf(line.substring(60,66).trim());}catch(NumberFormatException ignored){}
            }
            String key=chain+"|"+resi+"|"+icode;
            boolean isCa="CA".equals(atom);
            RawResidue existing=best.get(key);
            if(existing==null){
                RawResidue r=new RawResidue(chain,resi,icode,resn,b,isCa);
                best.put(key,r);raw.add(r);
            }else if(isCa&&!existing.ca){
                existing.resn=resn;if(b!=null)existing.plddt=b;existing.ca=true;
            }else if(existing.plddt==null&&b!=null)existing.plddt=b;
        }
        if(raw.isEmpty())return new Parsed(List.of(),new Mapping("none",null,0,0,sequence==null?null:sequence.length(),List.of(),"No ATOM residues were found in the coordinate file."),
            new Confidence(false,"pLDDT",null,null,null,null,null,"No confidence data"));
        List<RawResidue> ordered=new ArrayList<>(raw);
        ordered.sort(Comparator.comparing((RawResidue r)->r.chain).thenComparingInt(r->intOrZero(r.resi)).thenComparing(r->r.icode));
        String seq=sequence==null?"":sequence.toUpperCase(Locale.ROOT);
        int observed=ordered.size();
        Map<Integer,Integer> offsetVotes=new LinkedHashMap<>();
        if(!seq.isEmpty()){
            for(RawResidue r:ordered){
                int num=intOrMin(r.resi);if(num==Integer.MIN_VALUE)continue;
                char one=THREE_LETTER.getOrDefault(r.resn,'X');
                for(int p=0;p<seq.length();p++){
                    if(seq.charAt(p)==one){int off=num-(p+1);offsetVotes.merge(off,1,Integer::sum);}
                }
            }
        }
        Integer offset=null;int matched=0;String method="pdb-residue-number (sequence not aligned)";
        int bestVotes=-1;Integer bestOffset=null;
        for(var e:offsetVotes.entrySet()){
            // Prefer direct numbering on a tie, then the smaller absolute offset.
            int votes=e.getValue(),candidate=e.getKey();
            if(bestOffset==null||votes>bestVotes||(votes==bestVotes&&
                (Math.abs(candidate)<Math.abs(bestOffset)||(Math.abs(candidate)==Math.abs(bestOffset)&&candidate<bestOffset)))){
                bestVotes=votes;bestOffset=candidate;
            }
        }
        if(bestOffset!=null){
            int count=0;
            for(RawResidue r:ordered){
                Integer idx=indexOf(r,seq,bestOffset,true);
                if(idx!=null)count++;
            }
            if(count>0&&count>=Math.max(1,Math.ceil(observed*0.8))){
                offset=bestOffset;matched=count;method="pdb-residue-number-to-uniprot-sequence";
            }
        }
        if(offset==null&&!seq.isEmpty()){
            int count=0;
            for(RawResidue r:ordered)if(indexOf(r,seq,0,true)!=null)count++;
            if(count>0){offset=0;matched=count;method="pdb-residue-number-to-uniprot-sequence";}
        }
        if(offset==null){
            method="pdb-residue-number (sequence not aligned)";
            matched=0;
        }
        List<Residue> residues=new ArrayList<>(observed);
        List<String> unmapped=new ArrayList<>();
        for(RawResidue r:ordered){
            Integer seqIndex=null;
            if(!seq.isEmpty()&&offset!=null)seqIndex=indexOf(r,seq,offset,true);
            else{
                int n=intOrMin(r.resi);if(n!=Integer.MIN_VALUE&&n>0)seqIndex=n;
                matched++;
            }
            if(!seq.isEmpty()&&seqIndex==null)unmapped.add((r.chain.isEmpty()?"_":r.chain)+":"+r.resi+(r.icode==null?"":r.icode));
            char aa=THREE_LETTER.getOrDefault(r.resn,'X');
            residues.add(new Residue(r.chain,r.resi,r.icode==null||r.icode.isEmpty()?null:r.icode,String.valueOf(aa),r.plddt,seqIndex));
        }
        String mappingNote=offset!=null
            ?"Residues were mapped by matching the PDB residue numbers and amino-acid letters to the UniProt sequence (offset "+offset+"). Missing residues remain absent and are never given invented coordinates."
            :"Residue mapping used PDB numbering; the full UniProt sequence was not available or did not align confidently.";
        Mapping mapping=new Mapping(method,offset,observed,matched,seq.isEmpty()?null:seq.length(),unmapped,mappingNote);
        List<Double> values=new ArrayList<>();
        for(Residue r:residues)if(r.plddt()!=null)values.add(r.plddt());
        boolean anyPositive=false;
        for(Double v:values)if(v>0.0){anyPositive=true;break;}
        Confidence confidence;
        if(values.isEmpty()||!anyPositive){
            confidence=new Confidence(false,"pLDDT",null,null,null,null,null,
                "No confidence data: the coordinate file did not contain usable per-residue pLDDT values.");
        }else{
            double sum=0;int vh=0,c=0,l=0,vl=0;
            for(double v:values){
                sum+=v;
                if(v>=90)vh++;else if(v>=70)c++;else if(v>=50)l++;else vl++;
            }
            int n=values.size();
            confidence=new Confidence(true,"pLDDT",round(sum/n),round((double)vh/n),round((double)c/n),round((double)l/n),round((double)vl/n),
                "pLDDT is AlphaFold's per-residue prediction confidence (0-100), not an experimental B-factor, stability measurement or proof of function.");
        }
        return new Parsed(residues,mapping,confidence);
    }
    private static Integer indexOf(RawResidue r,String seq,int offset,boolean requireMatch){
        int num=intOrMin(r.resi);if(num==Integer.MIN_VALUE)return null;
        int idx=num-offset;
        if(idx<1||idx>seq.length())return null;
        char expected=seq.charAt(idx-1);
        char observed=THREE_LETTER.getOrDefault(r.resn,'X');
        if(requireMatch&&observed!='X'&&expected!=observed)return null;
        return idx;
    }
    private static double round(double v){return Math.round(v*10000.0)/10000.0;}
    private static int intOrZero(String s){int n=intOrMin(s);return n==Integer.MIN_VALUE?0:n;}
    private static int intOrMin(String s){try{return Integer.parseInt(s);}catch(Exception e){return Integer.MIN_VALUE;}}
    private static class RawResidue{
        final String chain,resi,icode;String resn;Double plddt;boolean ca;
        RawResidue(String chain,String resi,String icode,String resn,Double plddt,boolean ca){
            this.chain=chain;this.resi=resi;this.icode=icode;this.resn=resn;this.plddt=plddt;this.ca=ca;
        }
    }

    /* ---------- provider HTTP with bounded retries and logging ---------- */
    private Reply request(String url,long maxBytes,String accept){
        String requestId=UUID.randomUUID().toString().substring(0,8);
        URI uri=URI.create(url);
        String host=uri.getHost(),path=uri.getPath();
        long start=System.nanoTime();
        for(int attempt=0;attempt<=maxRetries;attempt++){
            try{
                Reply reply=fetcher.fetch(url,maxBytes,accept);
                long ms=(System.nanoTime()-start)/1_000_000;
                int size=reply.body()==null?0:reply.body().getBytes(StandardCharsets.UTF_8).length;
                log.info("AlphaFold provider request={} host={} path={} status={} attempt={} elapsedMs={} bytes={}",
                    requestId,host,path,reply.status(),attempt,ms,size);
                if(reply.status()<400&&size>maxBytes)throw new ProviderException(502,"payload-too-large","The provider response exceeded the download limit.");
                if((reply.status()==429||reply.status()>=500)&&attempt<maxRetries){
                    sleep(retryDelay(attempt,reply.retryAfter()));
                    continue;
                }
                if(reply.status()==429)throw new ProviderException(503,"provider-rate-limited","AlphaFold DB is rate-limiting requests. Try again shortly.");
                if(reply.status()>=500)throw new ProviderException(503,"provider-unavailable","AlphaFold DB is having problems right now. Try again shortly.");
                if(reply.status()<300||reply.status()==400||reply.status()==404)return reply;
                throw new ProviderException(502,"provider-error","AlphaFold DB answered HTTP "+reply.status()+".");
            }catch(ProviderException e){
                throw e;
            }catch(FetchFailure e){
                log.warn("AlphaFold provider request={} path={} failureCategory={} retryable={} attempt={}",requestId,path,e.category,e.retryable,attempt);
                if(!e.retryable)throw new ProviderException(502,"provider-"+e.category,"AlphaFold DB request failed: "+e.getMessage());
                if(attempt<maxRetries){sleep(retryDelay(attempt,null));continue;}
                throw new ProviderException(503,"provider-unavailable","AlphaFold DB could not be reached.");
            }catch(Exception e){
                log.warn("AlphaFold provider request={} path={} failureCategory=unexpected attempt={}",requestId,path,attempt);
                if(attempt<maxRetries){sleep(retryDelay(attempt,null));continue;}
                throw new ProviderException(503,"provider-unavailable","AlphaFold DB could not be reached.");
            }
        }
        throw new ProviderException(503,"provider-unavailable","AlphaFold DB could not be reached.");
    }
    private void sleep(long ms){
        if(ms<=0)return;
        try{sleeper.sleep(ms);}catch(RuntimeException ignored){}
    }
    private long retryDelay(int attempt,String retryAfter){
        long backoff=Math.min(5_000L,retryBaseMs*(1L<<Math.min(attempt,5)));
        if(retryBaseMs>0)backoff+=ThreadLocalRandom.current().nextLong(0,Math.max(1,backoff/2));
        if(retryAfter!=null&&!retryAfter.isBlank()){
            try{long seconds=Long.parseLong(retryAfter.trim());return Math.min(5_000L,Math.max(0,seconds*1000L));}
            catch(NumberFormatException ignored){
                try{
                    long until=Duration.between(Instant.now(),ZonedDateTime.parse(retryAfter.trim(),DateTimeFormatter.RFC_1123_DATE_TIME).toInstant()).toMillis();
                    return Math.min(5_000L,Math.max(0,until));
                }catch(Exception ignored2){}
            }
        }
        return backoff;
    }
    private JsonNode parseJson(String body,String what){
        try{return mapper.readTree(body==null?"":body);}
        catch(Exception e){throw new ProviderException(502,"provider-invalid",what+" was not valid JSON.");}
    }
    private String validId(String rawId){
        if(rawId==null||!INTERNAL_ID.matcher(rawId).matches())throw new NotFound("not-found","Unknown internal structure id.");
        return rawId;
    }
    private Structure lookup(String id){
        Structure s;
        synchronized(cacheLock){s=structures.get(id);}
        if(s==null)throw new NotFound("not-found","No structure with internal id "+id+" is in the cache. Discover it through /api/proteins/{accession}/predictions first.");
        return s;
    }
}
