package dev.litreview.research;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class CitationsTest {
    private static Paper paper(){return new Paper("A study of p53","X","2024","10.1/x");}

    @Test void doesNotVerifyAQuoteThatExistsOnlyInAStoredInsight(){
        Paper p=paper();p.setAbstractText("This paper concerns the tumour suppressor.");
        p.setInsights(List.of(new Insight("Future Work","v","a fabricated passage that was never in the paper","10.1/x")));
        assertFalse(Citations.quoteFound("a fabricated passage that was never in the paper",p));
        assertTrue(Citations.quoteFound("concerns the tumour suppressor",p));
        assertTrue(QuoteCheck.paperTextWithFindings(p).contains("fabricated passage"));
    }
    @Test void verifiesAQuoteFromTheAbstractConclusionTitleOrFullText(){
        Paper a=paper();a.setAbstractText("an abstract sentence here");
        Paper c=paper();c.setConclusionText("a conclusion sentence here");
        Paper f=paper();f.setFullText("a full text sentence here");
        assertTrue(Citations.quoteFound("an abstract sentence here",a));
        assertTrue(Citations.quoteFound("a conclusion sentence here",c));
        assertTrue(Citations.quoteFound("a full text sentence here",f));
        assertTrue(Citations.quoteFound("A study of p53",paper()));
    }
    @Test void foldsSmartQuotesAndWhitespaceRuns(){
        Paper p=paper();p.setAbstractText("the cell\u2019s \u201cstress\u201d   response\nwas strong");
        assertTrue(Citations.quoteFound("the cell's \"stress\" response was strong",p));
    }
    @Test void rejectsAQuoteShorterThanTwelveCharacters(){
        Paper p=paper();p.setAbstractText("short quote and more");
        assertFalse(Citations.quoteFound("short quote",p));
        assertTrue(Citations.quoteFound("short quote and",p));
    }
    @Test void comparesCaseInsensitively(){
        Paper p=paper();p.setAbstractText("Mutation Of The Gene");
        assertTrue(Citations.quoteFound("mutation of the gene",p));
    }

    // ---- plan 017: the rest of the anti-fabrication seam ----
    private static Paper cited(String doi){return new Paper("T","A","2024",doi);}

    @Test void acceptsAnAllowedDoiWithTrailingPunctuation(){
        var allowed=java.util.Set.of("10.1/x");
        assertTrue(Citations.isAllowed("10.1/x).",allowed));
        assertTrue(Citations.isAllowed("10.1/x,",allowed));
        assertFalse(Citations.isAllowed("10.1/x.1",allowed),"a longer DOI that merely starts with an allowed one is a different DOI");
        assertFalse(Citations.isAllowed("10.1/xy",allowed));
    }
    @Test void rejectsADoiOutsideTheSuppliedSources(){
        assertThrows(IllegalStateException.class,()->Citations.requireOnlyAllowed("see 10.9/other for details",java.util.Set.of("10.1/x")));
    }
    @Test void rejectsAnAnswerThatCitesNothing(){
        assertThrows(IllegalStateException.class,()->Citations.requireOnlyAllowed("no citations here at all",java.util.Set.of("10.1/x")));
    }
    @Test void countsEveryCitationItAccepts(){
        assertEquals(2,Citations.requireOnlyAllowed("first 10.1234/x and then 10.5678/y.",java.util.Set.of("10.1234/x","10.5678/y")));
    }
    @Test void recognisesEveryCiteKeyForm(){
        var allowed=java.util.Set.of("10.1234/x","pmid:123","nct:nct12345678","lib:0a1b2c3d");
        assertEquals(4,Citations.requireOnlyAllowed("10.1234/x pmid:123 nct:NCT12345678 lib:0a1b2c3d",allowed));
    }
    @Test void stripsResolverPrefixesBeforeComparing(){
        var allowed=java.util.Set.of("10.1/x");
        for(String f:new String[]{"https://doi.org/10.1/x","https://dx.doi.org/10.1/x","doi:10.1/x","DOI:10.1/X"})assertTrue(Citations.isAllowed(f,allowed),f);
    }
    @Test void returnsTheSourceSpellingOfAnAllowedDoi(){
        assertEquals("10.1/AbC",Citations.canonical("https://doi.org/10.1/abc",List.of(cited("10.1/AbC"))));
        assertNull(Citations.canonical("10.9/none",List.of(cited("10.1/AbC"))));
    }
}
