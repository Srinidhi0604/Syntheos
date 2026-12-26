package dev.litreview.service;

import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class LibraryPassagesTest {
    @Test void preservesLiteralOffsetsAndDistinguishesDocumentMatches(){
        var text="Notes. ID123 has a reported Tm in Figure 2. Another protein lists pH in Table 3.";
        var doc=new MutationEvidence.Doc("10.1/x","Study","2025","library",Map.of("full text",text));
        var result=LibraryPassages.search(List.of(doc),"ID123");
        assertEquals(2,result.passages().size());
        assertTrue(result.passages().get(0).nearby());
        assertFalse(result.passages().get(1).nearby());
        for(var p:result.passages())assertTrue(text.startsWith(p.quote(),p.offset()));
        assertTrue(LibraryPassages.search(List.of(doc),"ID12").passages().isEmpty());
    }
    @Test void restrictMatrixToProviderAndMatchingModelVersion(){
        String url="https://alphafold.ebi.ac.uk/files/AF-P00698-F1-";
        String meta="[{\"providerId\":\"GDM\",\"uniprotAccession\":\"P00698\",\"pdbUrl\":\""+url+"model_v6.pdb\",\"paeDocUrl\":\""+url+"predicted_aligned_error_v6.json\"}]";
        var ok=new WebProteinSources(path->path.contains("/prediction/")?meta:"[]");
        assertEquals("[]",ok.alignedError("P00698").orElseThrow());
        for(String bad:List.of(meta.replace("error_v6","error_v5"),meta.replace(url+"predicted","https://example.org/predicted"))){
            var source=new WebProteinSources(path->{assertTrue(path.contains("/prediction/"));return bad;});
            assertTrue(source.alignedError("P00698").isEmpty());
        }
    }
}
