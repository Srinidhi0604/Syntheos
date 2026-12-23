package dev.litreview.web;

import dev.litreview.service.MutationEvidence;
import dev.litreview.service.ProteinSources;
import dev.litreview.service.MutationProposer;
import dev.litreview.service.MutationService;
import dev.litreview.service.VariantNotation;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import java.time.Duration;
import java.util.Map;

/** Mutation check endpoints. Failures are thrown and mapped to statuses in {@link StructureErrors}. */
@RestController
public class MutationController {
    private final MutationService mutations;
    private final MutationEvidence evidence;
    private final MutationProposer proposer;
    private final ProteinSources sources;
    public MutationController(MutationService mutations,MutationEvidence evidence,MutationProposer proposer,ProteinSources sources){
        this.sources=sources;this.mutations=mutations;this.evidence=evidence;this.proposer=proposer;}

    @GetMapping("/api/structures/entry/{accession}/passages")
    public ResponseEntity<?> passages(@PathVariable String accession){
        var protein=sources.details(accession);
        if(protein.isEmpty())return ResponseEntity.notFound().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(evidence.passages(protein.get()));
    }

    /** Every scored change of one human protein, for the heatmap and the 3D colouring. */
    @GetMapping("/api/mutations/{accession}")
    public ResponseEntity<?> landscape(@PathVariable String accession){
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(mutations.landscape(accession));
    }

    /** The verdict and reasons for one change, for example ?variant=R175H. */
    @GetMapping("/api/mutations/{accession}/check")
    public ResponseEntity<?> check(@PathVariable String accession,@RequestParam(defaultValue="") String variant){
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(mutations.check(accession,variant));
    }

    /** What papers say about changes of this protein, from the library and saved research sessions. With ?search=R175H it also searches the literature for that change first. */
    @GetMapping("/api/mutations/{accession}/evidence")
    public ResponseEntity<?> evidence(@PathVariable String accession,@RequestParam(defaultValue="") String search){
        String query=null;
        if(!search.isBlank()){var v=VariantNotation.parse(search);query=mutations.landscape(accession).gene()+" "+v.code();}
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(evidence.find(accession,query));
    }

    /** The AI proposes changes for a goal, the fixed rules check each, and the rejection reasons go back for one more round. Body: {"goal": "..."}. */
    @PostMapping("/api/mutations/{accession}/propose")
    public ResponseEntity<?> propose(@PathVariable String accession,@RequestBody Map<String,String> body){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(proposer.propose(accession,body.get("goal")));
    }
}
