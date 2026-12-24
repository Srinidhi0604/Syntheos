package dev.litreview.service;

import com.fasterxml.jackson.databind.*;
import java.nio.file.*;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.*;

/** Aggregate counters only. Do not retain request bodies, endpoints or credentials. */
public final class ProviderLedger {
    public record Count(long attempts,long responses,long tokenReports,long tokens){}
    public record Summary(String month,Map<String,Count> providers){}
    private static final ProviderLedger shared=new ProviderLedger(Path.of("data","provider-usage.json"));
    private final JsonStore store=new JsonStore(new ObjectMapper(),false);
    private final Path file;
    ProviderLedger(Path file){this.file=file;}
    synchronized Summary current()throws Exception{
        String month=YearMonth.now(ZoneOffset.UTC).toString();
        if(store.exists(file)){
            var summary=store.read(file,Summary.class);
            if(month.equals(summary.month()))return summary;
        }
        return new Summary(month,new TreeMap<>());
    }
    public static Summary summary()throws Exception{return shared.current();}
    public static void count(String name,JsonNode response){
        try{shared.record(name,response);}
        catch(Exception e){System.getLogger("usage").log(System.Logger.Level.WARNING,"Provider counter unavailable");}
    }
    synchronized void record(String name,JsonNode response)throws Exception{
        if(!Set.of("Agnes","Agnes media/API","Agnes polling","Gemini","OpenRouter","OpenAI","Local model").contains(name))return;
        var summary=current();
        var c=summary.providers().getOrDefault(name,new Count(0,0,0,0));
        long total=response==null?-1:response.path("usage").path("total_tokens").asLong(-1);
        summary.providers().put(name,new Count(c.attempts()+(response==null?1:0),c.responses()+(response==null?0:1),
            c.tokenReports()+(total>=0?1:0),c.tokens()+Math.max(0,total)));
        store.write(file,summary);
    }
}
