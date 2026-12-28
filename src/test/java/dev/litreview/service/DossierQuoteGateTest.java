package dev.litreview.service;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class DossierQuoteGateTest {
    private static final String DOI="10.1234/abc";
    private static final String QUOTE="The measured activity was unchanged in all three independent experiments.";
    private final Paper paper=new Paper("Measurement","A","2024","https://doi.org/10.1234/ABC");

    @Test void permitsOnlyWhitespaceAndHyphenationChanges(){
        paper.setFullText("Background. However, "+QUOTE.replace("measured","meas-\r\n  ured")
            .replace("activity","activ\u00adity").replace("in all","in\u00a0\tall")+" Next result.");
        var hit=DossierQuoteGate.verify("doi: "+DOI,QUOTE,List.of(paper)).orElseThrow();
        assertEquals(DOI,hit.doi());
        assertEquals(QUOTE,hit.quote());
        assertEquals("However, "+QUOTE,hit.sentence());
        for(String edit:List.of(QUOTE.toLowerCase(),QUOTE.replace("unchanged","un-changed"),
                QUOTE.replace("activity","activity,"),QUOTE.replace("unchanged","increased"),QUOTE.substring(1))){
            assertTrue(DossierQuoteGate.verify(DOI,edit,List.of(paper)).isEmpty(),edit);
        }
    }

    @Test void enforcesWordLimitsAndKeepsLongQuotesHighlightable(){
        for(int n:new int[]{9,10,60,61}){
            String quote="measurement ".repeat(n).strip();
            paper.setConclusionText("Prefix "+quote+" suffix.");
            var hit=DossierQuoteGate.verify(DOI,quote,List.of(paper));
            assertEquals(n>=10&&n<=60,hit.isPresent());
            hit.ifPresent(m->assertTrue(m.sentence().contains(m.quote())));
        }
        paper.setConclusionText("One two three four five six seven eight nine -");
        assertTrue(DossierQuoteGate.verify(DOI,paper.getConclusionText(),List.of(paper)).isEmpty());
    }

    @Test void requiresOneSourceFieldOfTheCitedPaper(){
        paper.setAbstractText("The measured activity was unchanged");
        paper.setConclusionText("in all three independent experiments.");
        paper.setInsights(List.of(new Insight("result",QUOTE,QUOTE,DOI)));
        var other=new Paper("Other","A","2024","10.1234/other");
        other.setAbstractText(QUOTE);
        assertTrue(DossierQuoteGate.verify(DOI,QUOTE,List.of(paper,other)).isEmpty());
        assertTrue(DossierQuoteGate.verify(other.getDoi(),QUOTE,List.of(paper,other)).isPresent());
        for(String bad:new String[]{null,"","local-id","10.1234/","10.1234/a b"}){
            other.setDoi(bad);
            assertTrue(DossierQuoteGate.verify(bad,QUOTE,List.of(other)).isEmpty());
        }
    }
}
