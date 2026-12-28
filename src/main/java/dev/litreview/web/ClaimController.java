package dev.litreview.web;

import dev.litreview.service.ClaimGraph;
import dev.litreview.service.ClaimGraphService;
import dev.litreview.service.LibraryEvents;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The claim graph, the contradiction edges and the living review diffs. Failures are mapped in {@link StructureErrors}.
 *
 * <p>Every read rebuilds first when the saved papers have moved, so a newly ingested paper shows up on the next poll or
 * on the next library event. Pages follow {@code /api/claims/events}, which is the library's own change stream.
 */
@RestController
public class ClaimController {
    private final ClaimGraphService claims;
    private final LibraryEvents events;

    public ClaimController(ClaimGraphService claims,LibraryEvents events){this.claims=claims;this.events=events;}

    /**
     * The graph for one protein. Filters narrow what comes back without changing what is stored:
     * {@code conflictsOnly}, {@code node} (a variant code), {@code stance} (harmful, tolerated, unclear) and
     * {@code kind} (direction, effect size, interpretation). Each conflict carries both source snippets, side by side.
     */
    @GetMapping("/api/claims/{accession}")
    public ResponseEntity<?> graph(@PathVariable String accession,
                                   @RequestParam(defaultValue="false") boolean conflictsOnly,
                                   @RequestParam(defaultValue="") String node,
                                   @RequestParam(defaultValue="") String stance,
                                   @RequestParam(defaultValue="") String kind){
        ClaimGraph.Graph g=claims.graph(accession);
        Map<String,ClaimGraph.Claim> byId=new LinkedHashMap<>();
        for(ClaimGraph.Claim c:g.claims())byId.put(c.id(),c);

        List<Map<String,Object>> conflicts=new ArrayList<>();
        for(ClaimGraph.Edge e:g.edges()){
            if(!node.isBlank()&&!e.node().equalsIgnoreCase(node))continue;
            if(!kind.isBlank()&&!e.kind().equalsIgnoreCase(kind))continue;
            ClaimGraph.Claim left=byId.get(e.left()),right=byId.get(e.right());
            if(left==null||right==null)continue;
            if(!stance.isBlank()&&!stance.equalsIgnoreCase(left.stance())&&!stance.equalsIgnoreCase(right.stance()))continue;
            conflicts.add(Map.of("id",e.id(),"node",e.node(),"variant",e.variant(),"position",e.position(),
                "endpoint",e.endpoint()==null?"":e.endpoint(),"kind",e.kind(),"reason",e.reason(),
                "left",left,"right",right));
        }
        Set<String> conflicted=new LinkedHashSet<>();
        for(ClaimGraph.Edge e:g.edges())conflicted.add(e.node());

        List<ClaimGraph.Node> nodes=g.nodes().stream()
            .filter(n->!conflictsOnly||conflicted.contains(n.id()))
            .filter(n->node.isBlank()||n.id().equalsIgnoreCase(node))
            .filter(n->stance.isBlank()||n.stances().stream().anyMatch(s->s.equalsIgnoreCase(stance)))
            .toList();
        List<ClaimGraph.Claim> shown=g.claims().stream()
            .filter(c->node.isBlank()||c.variant().equalsIgnoreCase(node))
            .filter(c->stance.isBlank()||stance.equalsIgnoreCase(c.stance()))
            .filter(c->!conflictsOnly||conflicted.contains(c.variant()))
            .toList();

        Set<String> stances=new LinkedHashSet<>(),kinds=new LinkedHashSet<>();
        for(ClaimGraph.Claim c:g.claims())if(c.stance()!=null)stances.add(c.stance());
        for(ClaimGraph.Edge e:g.edges())kinds.add(e.kind());

        Map<String,Object> body=new LinkedHashMap<>();
        body.put("accession",g.accession());body.put("gene",g.gene());body.put("protein",g.protein());
        body.put("builtAt",g.builtAt());body.put("papersRead",g.papersRead());
        body.put("totals",Map.of("nodes",g.nodes().size(),"claims",g.claims().size(),
            "conflicts",g.edges().size(),"mentions",g.mentions().size(),"conflictedNodes",conflicted.size()));
        body.put("stances",List.copyOf(stances));body.put("kinds",List.copyOf(kinds));
        body.put("nodes",nodes);body.put("claims",shown);body.put("conflicts",conflicts);
        // Unfiltered, for a filter control: a picker built from its own filtered result would lose its other options.
        body.put("allNodes",g.nodes());
        body.put("note","Directional wording, reported magnitudes and harmful or tolerated readings are screening cues. "
            +"Check the study populations, methods and conditions before treating a conflict as a disagreement.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    /** Every indexed sentence that refers to one canonical sequence position, and where that position sits in {@code model}. */
    @GetMapping("/api/claims/{accession}/residue/{position}")
    public ResponseEntity<?> residue(@PathVariable String accession,@PathVariable int position,
                                     @RequestParam(defaultValue="") String model){
        if(position<1)throw new IllegalArgumentException("Positions start at 1.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(claims.residue(accession,position,model));
    }

    /** The living review diffs for one protein, newest batch first. {@code kind} keeps one of new, reinforced, weakened, superseded. */
    @GetMapping("/api/claims/{accession}/diffs")
    public ResponseEntity<?> diffs(@PathVariable String accession,@RequestParam(defaultValue="") String kind){
        var history=claims.diffs(accession);
        List<ClaimGraph.DiffBatch> shown=kind.isBlank()?history:history.stream()
            .map(b->new ClaimGraph.DiffBatch(b.at(),b.trigger(),b.fingerprint(),b.papersRead(),
                b.diffs().stream().filter(d->d.kind().equalsIgnoreCase(kind)).toList()))
            .filter(b->!b.diffs().isEmpty()).toList();
        Map<String,Integer> counts=new LinkedHashMap<>();
        for(var b:history)for(var d:b.diffs())counts.merge(d.kind().toLowerCase(Locale.ROOT),1,Integer::sum);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("accession",accession.toUpperCase(Locale.ROOT),"batches",shown,"counts",counts,
                "note","Each entry compares the saved papers against the state at the previous build. A diff records what the sources now say, not that a claim is true."));
    }

    /** Rebuilds the graph and the diff history now, whether the papers moved or not. */
    @PostMapping("/api/claims/{accession}/refresh")
    public ResponseEntity<?> refresh(@PathVariable String accession){
        var g=claims.refresh(accession);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("accession",g.accession(),"builtAt",g.builtAt(),"papersRead",g.papersRead(),
                "conflicts",g.edges().size(),"claims",g.claims().size()));
    }

    /** The library's change stream: one event whenever a paper is added, removed or enriched. */
    @GetMapping(value="/api/claims/events",produces=MediaType.TEXT_EVENT_STREAM_VALUE)
    @ResponseBody public SseEmitter stream(){return events.subscribe();}
}
