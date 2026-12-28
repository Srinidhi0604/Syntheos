package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Asks the Python worker's gate-only endpoint (POST /api/v1/gate) to check variants the caller already chose. No model and no API key are involved. */
@Component
public class GateClient implements HypothesisDossier.Gate {
    /** The worker could not answer: not running, refused the request, or could not fetch the structure. The message is fit to show a user. */
    public static class Unavailable extends RuntimeException{public Unavailable(String message){super(message);}}

    // A first run downloads the structure from RCSB, which the worker retries, so this is longer than the shared 18 second default.
    private final RestClient client=HttpClients.bounded(Duration.ofSeconds(100));
    // Read the body as text and parse it here: the server's converters are Jackson 3, so they cannot bind a Jackson 2 JsonNode.
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON=new com.fasterxml.jackson.databind.ObjectMapper();
    private final String base;

    public GateClient(){this(System.getenv("SYNTHEOS_WORKER_URL"));}
    GateClient(String base){this.base=(base==null||base.isBlank()?"http://127.0.0.1:8000":base.trim()).replaceAll("/+$","");}

    @Override
    public JsonNode check(String pdbId,String chain,List<String> variants,List<Integer> sites){
        Map<String,Object> body=new LinkedHashMap<>();
        body.put("pdb_id",pdbId);body.put("chain_id",chain);body.put("variants",variants);body.put("protected_sites",sites);
        try{
            String answer=client.post().uri(base+"/api/v1/gate").body(body).retrieve().body(String.class);
            if(answer==null||answer.isBlank())throw new Unavailable("The benchmark service returned an empty answer, so the structure could not be checked.");
            try{return JSON.readTree(answer);}
            catch(com.fasterxml.jackson.core.JacksonException broken){
                throw new Unavailable("The benchmark service returned an answer that could not be read: "+broken.getOriginalMessage());
            }
        }catch(RestClientResponseException e){
            String detail=e.getResponseBodyAsString();
            try{JsonNode d=JSON.readTree(detail).path("detail");if(d.isTextual())detail=d.asText();else if(d.isArray()&&d.size()>0)detail=d.get(0).path("msg").asText(detail);}catch(Exception ignored){/* keep the raw body */}
            throw new Unavailable("The benchmark service refused the request ("+e.getStatusCode().value()+"): "+(detail.length()>200?detail.substring(0,200):detail));
        }catch(ResourceAccessException e){
            throw new Unavailable("The benchmark service is not reachable, so the structure could not be checked.");
        }
    }
}
