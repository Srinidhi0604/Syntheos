package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import java.net.URI;
import java.time.Duration;
import java.util.Map;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.BiFunction;
import java.util.regex.Pattern;

/** Predicts a structure for a pasted amino-acid sequence with ESMFold2, through the Biohub API (needs BIOHUB_API_KEY). One fold at a time. */
@Service
public class FoldService {
    /** A predicted structure; confidence is on the 0-100 scale, the same as AlphaFold's. */
    public record Fold(String pdb,int length,double meanConfidence){}
    public static class Busy extends RuntimeException{public Busy(){super("A fold is already running. Try again in a minute.");}}
    /** No Biohub key is configured. Distinct from a failed fold: nothing was sent anywhere. */
    public static class NoKey extends RuntimeException{public NoKey(){super("Set BIOHUB_API_KEY to fold sequences: ESMFold2 needs a Biohub account and API key.");}}

    static final long BUDGET_MS=90_000;
    static final Pattern SEQUENCE=Pattern.compile("[ACDEFGHIKLMNPQRSTVWY]{10,768}");
    static final String FOLD_URL="https://biohub.ai/api/v1/fold";
    static final String MODEL="esmfold2.1-fast";
    private static final ObjectMapper JSON=new ObjectMapper();

    private final BiFunction<String,String,String> post; // URL, JSON body -> JSON response body
    private final String key;
    private final Semaphore folding=new Semaphore(1);
    // Its own thread, so a long fold never holds up the quick lookups.
    private final ExecutorService runner=Executors.newSingleThreadExecutor(r->{Thread t=new Thread(r,"structure-fold");t.setDaemon(true);return t;});

    @Autowired
    public FoldService(){this(System.getenv("BIOHUB_API_KEY"));}
    private FoldService(String key){this(webPoster(key),key);}
    /** For tests: a stubbed transport and a stand-in key. */
    public FoldService(BiFunction<String,String,String> post){this(post,"test-key");}
    public FoldService(BiFunction<String,String,String> post,String key){this.post=post;this.key=key==null||key.isBlank()?null:key.strip();}

    private static BiFunction<String,String,String> webPoster(String key){
        RestClient client=HttpClients.bounded(Duration.ofMillis(BUDGET_MS));
        return (url,body)->client.post().uri(URI.create(url)).header("Authorization","Bearer "+key).contentType(MediaType.APPLICATION_JSON).body(body).retrieve().body(String.class);
    }

    /** The request body: the cleaned sequence, the fast model, and the PDB text asked for explicitly (it is off by default). */
    static String requestBody(String seq){
        try{return JSON.writeValueAsString(Map.of("sequence",seq,"model",MODEL,"include_pdb",true));}
        catch(Exception e){throw new IllegalStateException(e);}
    }
    /** The PDB text out of the JSON answer, or null when there is none. */
    static String pdbOf(String response){
        if(response==null)return null;
        try{JsonNode n=JSON.readTree(response).path("pdb");return n.isTextual()?n.asText():null;}
        catch(Exception e){return null;}
    }

    /** Throws IllegalArgumentException for a bad sequence, NoKey when no Biohub key is set, Busy when a fold is running, and ProteinSources.Unavailable when the service fails. */
    public Fold fold(String raw){
        String seq=cleanSequence(raw);
        if(key==null)throw new NoKey();
        if(!folding.tryAcquire())throw new Busy();
        try{
            String pdb;
            try{pdb=CompletableFuture.supplyAsync(()->post.apply(FOLD_URL,requestBody(seq)),runner).orTimeout(BUDGET_MS,TimeUnit.MILLISECONDS).join();}
            catch(Exception e){throw new ProteinSources.Unavailable(e);}
            pdb=pdbOf(pdb);
            if(pdb==null||!pdb.contains("ATOM  "))throw new ProteinSources.Unavailable(new IllegalStateException("No structure returned"));
            try{return scaleConfidence(pdb,seq.length());}
            catch(RuntimeException e){throw new ProteinSources.Unavailable(e);}
        }finally{folding.release();}
    }

    /** Uppercases and strips a FASTA header, spaces and digits; throws IllegalArgumentException unless 10-400 standard amino acids remain. */
    static String cleanSequence(String raw){
        if(raw==null||raw.length()>5000)throw new IllegalArgumentException("Paste one protein sequence of 10 to 768 amino acids");
        StringBuilder b=new StringBuilder();
        for(String line:raw.split("\\R"))if(!line.startsWith(">"))b.append(line.replaceAll("[\\s\\d]",""));
        String seq=b.toString().toUpperCase();
        if(!SEQUENCE.matcher(seq).matches())throw new IllegalArgumentException("Use 10 to 768 letters from the 20 standard amino acids (ACDEFGHIKLMNPQRSTVWY)");
        return seq;
    }

    /** ESMFold2 writes confidence on 0-100 in the B-factor column, like AlphaFold; an older 0-1 file is rescaled. Averages over alpha carbons. */
    static Fold scaleConfidence(String pdb,int length){
        String[] lines=pdb.split("\\R");
        double max=0;
        for(String l:lines)if(isAtom(l))max=Math.max(max,bfactor(l));
        double factor=max<=1.0?100:1,sum=0;int cas=0;
        StringBuilder out=new StringBuilder();
        for(String l:lines){
            if(isAtom(l)){
                double v=Math.max(0,Math.min(999.99,bfactor(l)*factor));// a B-factor outside 0-999.99 is not a confidence score, and %6.2f would shift every later column
                if(l.substring(12,16).trim().equals("CA")){sum+=v;cas++;}
                l=l.substring(0,60)+String.format(Locale.ROOT,"%6.2f",v)+l.substring(66);
            }
            out.append(l).append('\n');
        }
        return new Fold(out.toString(),length,cas==0?0:Math.round(sum/cas*10)/10.0);
    }
    /** The B-factor column, or 0 (no confidence recorded) when it is blank or not a number. */
    private static double bfactor(String l){try{return Double.parseDouble(l.substring(60,66).trim());}catch(NumberFormatException e){return 0;}}
    private static boolean isAtom(String l){return l.length()>=66&&(l.startsWith("ATOM  ")||l.startsWith("HETATM"));}
}
