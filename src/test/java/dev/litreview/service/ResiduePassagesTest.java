package dev.litreview.service;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ResiduePassagesTest {
    @Test void quotesWithoutScoresAndSeparatesUncertainMentions(){
        String text="Example P02754 mentions L5A. Another sentence mentions T5A.";
        var doc=new MutationEvidence.Doc("10.1000/example","Example","2025","library",Map.of("abstract",text));
        var result=MutationEvidence.analyse("P02754","Example","LGB","MKCLL",List.of(doc),null);
        assertEquals(1,result.pins().size());
        assertTrue(text.contains(result.pins().get(0).quote()));
        assertNull(result.pins().get(0).score());
        assertEquals(1,result.unmatched().size());
    }
}
