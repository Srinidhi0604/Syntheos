package dev.litreview.web;

import dev.litreview.service.AlphaFoldService;
import dev.litreview.service.StructureComparisonService;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Map;

/** Protein resolution and AlphaFold DB structure endpoints. Failures are mapped in {@link StructureErrors}. */
@RestController
public class ProteinStructureController {
    private final AlphaFoldService alphaFold;
    private final StructureComparisonService comparison;

    public ProteinStructureController(AlphaFoldService alphaFold,StructureComparisonService comparison){
        this.alphaFold=alphaFold;
        this.comparison=comparison;
    }

    /** Canonical UniProt accession lookup, or a name/gene search returning all candidate proteins. */
    @GetMapping("/api/proteins/resolve")
    public ResponseEntity<?> resolve(@RequestParam(defaultValue="") String q){
        var result=alphaFold.resolve(q);
        if("accession".equals(result.kind())&&result.resolved()==null)
            throw new AlphaFoldService.NotFound("no-entry",result.message()==null?"No UniProt entry was found.":result.message());
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(10))).body(result);
    }

    /** Discover AlphaFold DB prediction entries for a verified accession. Zero models is a clean state, not an error. */
    @GetMapping("/api/proteins/{accession}/predictions")
    public ResponseEntity<?> predictions(@PathVariable String accession,@RequestParam(defaultValue="false") boolean refresh){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(alphaFold.predictions(accession,refresh));
    }

    /** Normalized source, model, coverage, residue mapping and confidence metadata. Downloads and caches coordinates on first use. */
    @GetMapping("/api/structures/{id}/metadata")
    public ResponseEntity<?> metadata(@PathVariable String id){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(alphaFold.metadata(id));
    }

    /** Raw, unmodified AlphaFold DB PDB coordinates for the internal structure id. */
    @GetMapping("/api/structures/{id}/coordinates")
    public ResponseEntity<String> coordinates(@PathVariable String id){
        var asset=alphaFold.coordinates(id);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("chemical/x-pdb"))
            .cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(asset.text());
    }

    /** Normalized predicted aligned error matrix in Angstroms, or an explicit 404 when the model has no PAE. */
    @GetMapping("/api/structures/{id}/pae")
    public ResponseEntity<?> pae(@PathVariable String id){
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofHours(1))).body(alphaFold.pae(id));
    }

    /** Side-by-side comparison of two existing structures (predicted or experimental). Never builds a mutant model. */
    @GetMapping("/api/structures/compare")
    public ResponseEntity<?> compare(@RequestParam String leftSource,@RequestParam String leftId,
                                     @RequestParam String rightSource,@RequestParam String rightId){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(comparison.compare(leftSource,leftId,rightSource,rightId));
    }

    /** Structure cache usage and configured size limit. */
    @GetMapping("/api/structures/cache")
    public ResponseEntity<?> cache(){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(alphaFold.cacheStatus());
    }

    /** Remove orphan blobs and evict the oldest non-project-referenced blobs until within the configured cache limit. */
    @PostMapping("/api/structures/cache/cleanup")
    public ResponseEntity<?> cleanup(){
        int deleted=alphaFold.cleanupCache(java.util.Set.of());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("deleted",deleted,"cache",alphaFold.cacheStatus()));
    }
}
