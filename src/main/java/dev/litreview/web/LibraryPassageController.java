package dev.litreview.web;

import dev.litreview.service.LibraryPassages;
import dev.litreview.service.MutationEvidence;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class LibraryPassageController {
    private final MutationEvidence evidence;
    public LibraryPassageController(MutationEvidence evidence){this.evidence=evidence;}

    @GetMapping("/api/structures/library-passages")
    public ResponseEntity<?> passages(@RequestParam String target){
        String term=target.strip();
        if(!term.matches("[\\p{L}\\p{N}][\\p{L}\\p{N} .'(),/_-]{2,79}"))return ResponseEntity.badRequest().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(LibraryPassages.search(evidence.libraryDocuments(),term));
    }
}
