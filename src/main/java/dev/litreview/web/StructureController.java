package dev.litreview.web;

import dev.litreview.service.StructureService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import java.time.Duration;
import java.util.Map;

@RestController
public class StructureController {
    private final StructureService structures;
    public StructureController(StructureService structures){this.structures=structures;}

    @GetMapping("/api/structures/resolve")
    public ResponseEntity<?> resolve(@RequestParam(defaultValue="") String q){
        var cache=CacheControl.maxAge(Duration.ofHours(1));
        try{
            return structures.resolve(q)
                .<ResponseEntity<?>>map(r->ResponseEntity.ok().cacheControl(cache).body(Map.of("name",r.name(),"uniprot",r.uniprot()==null?"":r.uniprot(),"pdbIds",r.pdbIds(),"alphaFold",r.alphaFold(),"best",r.best())))
                .orElseGet(()->ResponseEntity.status(404).cacheControl(cache).body(Map.of("message","No structure available")));
        }catch(IllegalArgumentException e){return ResponseEntity.badRequest().body(Map.of("message",e.getMessage()));}
        catch(StructureService.Unavailable e){return ResponseEntity.status(503).body(Map.of("message","Structure lookup is unavailable right now"));}
    }
}
