package dev.litreview.web;

import dev.litreview.service.FoldService;
import dev.litreview.service.ProteinSources;
import dev.litreview.service.StructureService;
import dev.litreview.web.StructureErrors.NotFound;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import java.time.Duration;
import java.util.Map;

/** Structure endpoints. Failures are thrown and mapped to statuses in {@link StructureErrors}. */
@RestController
public class StructureController {
    private final StructureService resolver;
    private final ProteinSources sources;
    private final FoldService folds;
    public StructureController(StructureService resolver,ProteinSources sources,FoldService folds){this.resolver=resolver;this.sources=sources;this.folds=folds;}

    @GetMapping("/api/structures/pae/{accession}")
    public ResponseEntity<String> pae(@PathVariable String accession){
        var matrix=sources.alignedError(accession).orElseThrow(()->new NotFound("No matching aligned error file available"));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.maxAge(Duration.ofMinutes(15))).body(matrix);
    }

    @GetMapping("/api/structures/file/{source}/{id}.pdb")
    public ResponseEntity<String> file(@PathVariable String source,@PathVariable String id){
        String body=sources.model(source,id).orElseThrow(()->new NotFound("No structure file available"));
        return ResponseEntity.ok().contentType(MediaType.TEXT_PLAIN).cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(body);
    }

    /** Several UniProt matches for a name, so the page can ask which one is meant. */
    @GetMapping("/api/structures/search")
    public ResponseEntity<?> search(@RequestParam(defaultValue="") String q){
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(10))).body(sources.search(q));
    }
    @GetMapping("/api/structures/entry/{accession}")
    public ResponseEntity<?> entry(@PathVariable String accession){
        var details=sources.details(accession).orElseThrow(()->new NotFound("No such protein"));
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(10))).body(details);
    }
    @GetMapping("/api/structures/pdb/{id}")
    public ResponseEntity<?> pdb(@PathVariable String id){
        var info=sources.pdb(id).orElseThrow(()->new NotFound("No such PDB entry"));
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(info);
    }
    /** Predicts a structure for a pasted sequence. The sequence is sent to the ESM Atlas service; nothing is stored here. */
    @PostMapping("/api/structures/fold")
    public ResponseEntity<?> fold(@RequestBody Map<String,String> body){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(folds.fold(body.get("sequence")));
    }

    @GetMapping("/api/structures/resolve")
    public ResponseEntity<?> resolve(@RequestParam(defaultValue="") String q){
        var cache=CacheControl.maxAge(Duration.ofHours(1));
        return resolver.resolve(q)
            .<ResponseEntity<?>>map(r->ResponseEntity.ok().cacheControl(cache).body(Map.of("name",r.name(),"uniprot",r.uniprot()==null?"":r.uniprot(),"pdbIds",r.pdbIds(),"alphaFold",r.alphaFold(),"best",r.best())))
            .orElseGet(()->ResponseEntity.status(404).cacheControl(cache).body(Map.of("message","No structure available")));
    }
}
