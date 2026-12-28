package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.service.DossierStore;
import dev.litreview.service.HypothesisDossier;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.context.request.async.CallableProcessingInterceptor;
import org.springframework.web.context.request.async.WebAsyncUtils;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The Hypothesis Dossier page and its API. POST streams one NDJSON line per finished step, then a last line naming the saved dossier. */
@Controller
public class DossierController {
    static final int MAX_TEXT=5000,MAX_ITEMS=20;
    private static final ObjectMapper JSON=new ObjectMapper();
    private final HypothesisDossier chain;
    private final DossierStore store;
    public DossierController(HypothesisDossier chain,DossierStore store){this.chain=chain;this.store=store;}

    @GetMapping("/app/dossier")
    public String page(){return "dossier";}

    /** Runs the chain on what the Workpad sends and saves the result even if the browser has gone away, so a run is never lost half-way. */
    @PostMapping(value="/api/dossier",produces="application/x-ndjson")
    @ResponseBody
    public StreamingResponseBody run(@RequestBody(required=false) Map<String,Object> body,HttpServletRequest request){
        var context=context(body==null?Map.of():body);
        // Allow for sequential literature searches only on the opt-in stream.
        if(context.reviewer2())WebAsyncUtils.getAsyncManager(request).registerCallableInterceptor("reviewer2",new CallableProcessingInterceptor(){
            @Override public <T> void beforeConcurrentHandling(NativeWebRequest web,java.util.concurrent.Callable<T> task){
                if(web instanceof org.springframework.web.context.request.async.AsyncWebRequest async)async.setTimeout(600_000L);
            }
        });
        return output->{
            boolean[] open={true};
            var dossier=chain.run(context,e->write(output,e,open));
            try{
                store.save(dossier);
                write(output,Map.of("dossier",dossier.id()),open);
            }catch(IOException e){
                write(output,Map.of("dossier",false,"error","The dossier could not be saved: "+e.getMessage()),open);
            }
        };
    }
    private static void write(java.io.OutputStream out,Object line,boolean[] open){
        if(!open[0])return;
        try{out.write(JSON.writeValueAsBytes(line));out.write(10);out.flush();}
        catch(IOException gone){open[0]=false;}
    }

    @GetMapping("/api/dossier/{id}")
    @ResponseBody
    public ResponseEntity<?> one(@PathVariable String id)throws IOException{
        try{
            var d=store.read(id);
            return d.isPresent()?ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(d.get()):ResponseEntity.notFound().build();
        }catch(IllegalArgumentException notAnId){return ResponseEntity.badRequest().body(Map.of("error",notAnId.getMessage()));}
    }

    @GetMapping("/api/dossier")
    @ResponseBody
    public ResponseEntity<?> list()throws IOException{
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("dossiers",store.list(),"kept",DossierStore.MAX_KEPT));
    }

    @GetMapping(value="/api/dossier/{id}/reviewer2.md",produces="text/markdown;charset=UTF-8")
    @ResponseBody
    public ResponseEntity<String> markdown(@PathVariable String id)throws IOException{
        try{
            var saved=store.read(id);
            if(saved.isPresent())for(var line:saved.get().evidence()){
                if("reviewer2".equals(line.step())&&line.report()!=null)
                    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                        .header("Content-Disposition","attachment; filename=\"reviewer2.md\"")
                        .body(DossierMarkdown.render(saved.get().context().hypothesis(),line));
            }
            return ResponseEntity.notFound().build();
        }catch(IllegalArgumentException invalid){return ResponseEntity.badRequest().build();}
    }

    static HypothesisDossier.Context context(Map<String,Object> in){
        Map<String,Integer> elements=new LinkedHashMap<>();
        if(in.get("elements") instanceof Map<?,?> m)for(var e:m.entrySet())if(e.getValue() instanceof Number n&&elements.size()<MAX_ITEMS)elements.put(String.valueOf(e.getKey()),n.intValue());
        List<Integer> sites=new ArrayList<>();
        if(in.get("protectedSites") instanceof List<?> l)for(Object o:l)if(o instanceof Number n&&n.intValue()>=0&&sites.size()<200)sites.add(n.intValue());
        return HypothesisDossier.context(text(in.get("hypothesis"),2000),text(in.get("sequence"),MAX_TEXT),text(in.get("topology"),200),elements,
            strings(in.get("proteins")),strings(in.get("variants")),text(in.get("chain"),2),sites,
            Boolean.TRUE.equals(in.get("reviewer2")),Boolean.TRUE.equals(in.get("deep")),text(in.get("doi"),512),text(in.get("scope"),128));
    }
    private static String text(Object v,int max){return v instanceof String s&&!s.isBlank()?(s.length()>max?s.substring(0,max):s):null;}
    private static List<String> strings(Object v){
        List<String> out=new ArrayList<>();
        if(v instanceof List<?> l)for(Object o:l)if(o instanceof String s&&!s.isBlank()&&out.size()<MAX_ITEMS)out.add(text(s.strip(),200));
        return List.copyOf(out);
    }
}
