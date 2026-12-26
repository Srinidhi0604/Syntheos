package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/** {@link ProteinSources} over the public web services (UniProt, AlphaFold DB, RCSB). */
@Service
public class WebProteinSources implements ProteinSources {
    static final long BUDGET_MS=4000,MODEL_BUDGET_MS=25_000;
    static final int MAX_MODEL_CHARS=30_000_000,MAX_SUBSTITUTION_CHARS=12_000_000;
    private static final String UNIPROT_FIELDS="accession,protein_name,gene_names,organism_name,length,xref_pdb,xref_pfam,xref_gene3d";
    private static final String ALPHAFOLD_FILES="https://alphafold.ebi.ac.uk/files/";

    private final Function<String,String> http; // URL -> body, or null on 404
    private final ObjectMapper mapper=new ObjectMapper();
    // Own threads: blocking lookups that outlive the budget must not starve the common pool the literature search uses.
    // One page opens several lookups at once. With two threads the rest waited in the queue while their 4 s budget
    // ran down, so a healthy service answered 503; these threads only wait on the network, so a wider pool is cheap.
    private final ExecutorService lookups=Executors.newFixedThreadPool(8,r->{Thread t=new Thread(r,"structure-lookup");t.setDaemon(true);return t;});

    @Autowired
    public WebProteinSources(){this.http=webFetcher();this.localFiles=true;}
    private final boolean localFiles;
    public WebProteinSources(Function<String,String> http){this.http=http;this.localFiles=false;}

    private static Function<String,String> webFetcher(){
        RestClient client=HttpClients.bounded();
        return url->{try{return client.get().uri(URI.create(url)).retrieve().body(String.class);}catch(HttpClientErrorException.NotFound e){return null;}};
    }

    @Override public List<Match> search(String raw){
        String q=raw==null?"":raw.trim();
        if(!SAFE_QUERY.matcher(q).matches())throw new IllegalArgumentException("Use 1-64 letters, numbers, spaces and . , ' ( ) -");
        String body=within("https://rest.uniprot.org/uniprotkb/search?query="+URLEncoder.encode(q,StandardCharsets.UTF_8)+"+AND+reviewed:true&fields="+UNIPROT_FIELDS+"&format=json&size=8",BUDGET_MS);
        List<Match> out=new ArrayList<>();
        if(body==null)return out;
        for(JsonNode e:read(body).path("results")){
            String acc=e.path("primaryAccession").asText("");
            if(acc.isEmpty())continue;
            out.add(new Match(acc,nameOf(e,acc),geneOf(e),e.path("organism").path("scientificName").asText(""),e.path("sequence").path("length").asInt(),pdbIdsOf(e).size()));
        }
        return out;
    }

    @Override public Optional<Details> details(String accession){
        if(accession==null||!ACCESSION.matcher(accession).matches())throw new IllegalArgumentException("Not a UniProt accession");
        String body=within("https://rest.uniprot.org/uniprotkb/"+accession+"?fields="+UNIPROT_FIELDS+",sequence&format=json",BUDGET_MS);
        if(body==null)return Optional.empty();
        JsonNode e=read(body);
        String acc=e.path("primaryAccession").asText("");
        // A withdrawn entry still answers, with no name, no sequence and length 0. That is not a protein to show.
        if(acc.isEmpty()||"Inactive".equals(e.path("entryType").asText("")))return Optional.empty();
        return Optional.of(new Details(acc,nameOf(e,acc),geneOf(e),e.path("organism").path("scientificName").asText(""),e.path("sequence").path("length").asInt(),e.path("sequence").path("value").asText(""),pdbIdsOf(e),alphaFoldModel(acc).map(WebProteinSources::summary).orElse(null)));
    }

    private Optional<String> bundled(String file){
        if(!localFiles)return Optional.empty();
        try(var in=WebProteinSources.class.getResourceAsStream("/static/data/pdb/"+file+".pdb")){
            return in==null?Optional.empty():Optional.of(new String(in.readAllBytes(),StandardCharsets.UTF_8));
        }catch(java.io.IOException ignored){return Optional.empty();}
    }

    @Override public Optional<PdbInfo> pdb(String id){
        if(id==null||!PDB_ID.matcher(id).matches())throw new IllegalArgumentException("Not a PDB ID");
        var local=bundled(id.toUpperCase());
        if(local.isPresent()){
            String text=local.get();
            String title=text.lines().filter(l->l.startsWith("TITLE ")).map(l->l.substring(10).trim())
                .collect(java.util.stream.Collectors.joining(" "));
            String method=text.lines().filter(l->l.startsWith("EXPDTA")).map(l->l.substring(10).trim()).findFirst().orElse("");
            var resolution=java.util.regex.Pattern.compile("(?m)^REMARK   2 RESOLUTION\\.\\s+(\\d+(?:\\.\\d+)?) ANGSTROMS").matcher(text);
            return Optional.of(new PdbInfo(id.toUpperCase(),title,method,resolution.find()?Double.valueOf(resolution.group(1)):null));
        }
        String body=within("https://data.rcsb.org/rest/v1/core/entry/"+id.toUpperCase(),BUDGET_MS);
        if(body==null)return Optional.empty();
        JsonNode e=read(body),res=e.path("rcsb_entry_info").path("resolution_combined").path(0);
        return Optional.of(new PdbInfo(id.toUpperCase(),e.path("struct").path("title").asText(""),e.path("exptl").path(0).path("method").asText(""),res.isNumber()?res.asDouble():null));
    }

    @Override public Optional<String> model(String source,String id){
        String body;
        if("pdb".equals(source)){
            if(id==null||!PDB_ID.matcher(id).matches())throw new IllegalArgumentException("Not a PDB ID");
            var local=bundled(id.toUpperCase());
            if(local.isPresent())return local;
            body=within("https://files.rcsb.org/download/"+id.toUpperCase()+".pdb",MODEL_BUDGET_MS);
        }else if("af".equals(source)){
            if(id==null||!ACCESSION.matcher(id).matches())throw new IllegalArgumentException("Not a UniProt accession");
            // Only AlphaFold's own file host is ever contacted, whatever its API says.
            String url=alphaFoldModel(id).map(m->m.path("pdbUrl").asText("")).filter(u->u.startsWith(ALPHAFOLD_FILES)).orElse(null);
            body=url==null?null:within(url,MODEL_BUDGET_MS);
        }else throw new IllegalArgumentException("Unknown source");
        return Optional.ofNullable(body).filter(b->b.length()<=MAX_MODEL_CHARS);
    }

    @Override public Optional<String> alignedError(String accession){
        if(!ACCESSION.matcher(accession).matches())throw new IllegalArgumentException("Invalid UniProt accession");
        return alphaFoldModel(accession).flatMap(m->{
            String pdb=m.path("pdbUrl").asText("");
            String prefix=ALPHAFOLD_FILES+"AF-"+accession+"-F1-model_v";
            if(!pdb.startsWith(prefix)||!pdb.substring(prefix.length()).matches("[0-9]+\\.pdb"))return Optional.empty();
            String expected=pdb.replace("-model_v","-predicted_aligned_error_v").replace(".pdb",".json");
            if(!expected.equals(m.path("paeDocUrl").asText()))return Optional.empty();
            return Optional.ofNullable(within(expected,MODEL_BUDGET_MS)).filter(x->x.length()<=16_000_000);
        });
    }

    @Override public Optional<String> substitutions(String accession){
        if(accession==null||!ACCESSION.matcher(accession).matches())throw new IllegalArgumentException("Not a UniProt accession");
        // Only AlphaFold's own file host is contacted, and only for the substitutions file.
        String url=alphaFoldModel(accession).map(m->m.path("amAnnotationsUrl").asText("")).filter(u->u.startsWith(ALPHAFOLD_FILES)&&u.endsWith("-aa-substitutions.csv")).orElse(null);
        String body=url==null?null:within(url,MODEL_BUDGET_MS);
        return Optional.ofNullable(body).filter(b->b.length()<=MAX_SUBSTITUTION_CHARS);
    }

    /** AlphaFold DB also lists isoforms and other providers' models; only its own model of exactly this entry counts. */
    private Optional<JsonNode> alphaFoldModel(String accession){
        String api=within("https://alphafold.ebi.ac.uk/api/prediction/"+accession,BUDGET_MS);
        if(api==null)return Optional.empty();
        for(JsonNode m:read(api))if(accession.equals(m.path("uniprotAccession").asText())&&"GDM".equals(m.path("providerId").asText()))return Optional.of(m);
        return Optional.empty();
    }
    private static Af summary(JsonNode m){
        return new Af(m.path("globalMetricValue").asDouble(),m.path("fractionPlddtVeryHigh").asDouble(),m.path("fractionPlddtConfident").asDouble(),m.path("fractionPlddtLow").asDouble(),m.path("fractionPlddtVeryLow").asDouble());
    }

    private static String nameOf(JsonNode e,String fallback){
        JsonNode d=e.path("proteinDescription");
        return d.path("recommendedName").path("fullName").path("value").asText(d.path("submissionNames").path(0).path("fullName").path("value").asText(fallback));
    }
    private static String geneOf(JsonNode e){return e.path("genes").path(0).path("geneName").path("value").asText("");}
    private static List<String> pdbIdsOf(JsonNode e){
        List<String> ids=new ArrayList<>();
        for(JsonNode x:e.path("uniProtKBCrossReferences"))if("PDB".equals(x.path("database").asText()))ids.add(x.path("id").asText());
        return ids;
    }
    private record Cached(String value,long timestamp,java.time.Instant fetched){}
    private final java.util.Map<String,Cached> cache=java.util.Collections.synchronizedMap(
        new java.util.LinkedHashMap<String,Cached>(64,0.75f,true){
            protected boolean removeEldestEntry(java.util.Map.Entry<String,Cached> entry){return size()>64;}
        });
    private String within(String url,long ms){
        var hit=cache.get(url);
        if(hit!=null&&System.nanoTime()-hit.timestamp()<TimeUnit.MINUTES.toNanos(15)){
            SourceReceipt.capture(url,hit.value(),hit.fetched(),true);
            return hit.value();
        }
        try{
            String value=CompletableFuture.supplyAsync(()->http.apply(url),lookups).orTimeout(ms,TimeUnit.MILLISECONDS).join();
            var fetched=java.time.Instant.now();
            SourceReceipt.capture(url,value,fetched,false);
            if(value!=null&&value.length()<512000&&!url.contains("/search?"))cache.put(url,new Cached(value,System.nanoTime(),fetched));
            return value;
        }
        catch(Exception e){throw new Unavailable(e);}
    }
    private JsonNode read(String body){try{return mapper.readTree(body);}catch(Exception e){throw new IllegalStateException("Unreadable response",e);}}
}
