package dev.litreview.research;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class GapFinderTest {
    private static Paper paper(){Paper p=new Paper("A study of p53","X","2024","10.1/x");p.setAbstractText("The authors state that their sample was limited to adults in one hospital.");return p;}
    private static String gap(String quote,String title){
        return "{\"title\":\""+title+"\",\"statement\":\"S\",\"whyItMatters\":\"W\",\"evidence\":[{\"doi\":\"10.1/x\",\"quote\":\""+quote+"\"}],"
            +"\"proposal\":{},\"outline\":{}}";
    }
    private static Model answering(String gapsJson){return (s,u,n,sc,m)->"{\"gaps\":["+gapsJson+"]}";}

    @Test void dropsAGapWhoseQuoteIsNotInThePaper(){
        var r=new GapFinder(answering(gap("a sentence that the paper never contains","Invented"))).find("q",List.of(paper()),null);
        assertTrue(r.gaps().stream().noneMatch(g->g.title.equals("Invented")));
    }
    @Test void keepsAGapWhoseQuoteIsInThePaper(){
        var r=new GapFinder(answering(gap("sample was limited to adults in one hospital","Real"))).find("q",List.of(paper()),null);
        assertEquals(1,r.gaps().size());
        assertEquals("Real",r.gaps().get(0).title);
    }
    @Test void dropsAGapFromTheFallbackWhoseEvidenceIsNotInThePaper(){
        Paper p=paper();
        p.setInsights(List.of(new Insight("Drawbacks / Gaps","Small sample","evidence that only exists in the stored insight","10.1/x")));
        var r=new GapFinder((s,u,n,sc,m)->{throw new dev.litreview.service.AiProvider.AiException("model down");}).find("q",List.of(p),null);
        assertTrue(r.gaps().isEmpty(),"derived evidence must not vouch for itself");
    }
    @Test void fallsBackToStatedLimitationsWhenTheModelFails(){
        Paper p=paper();
        p.setInsights(List.of(new Insight("Drawbacks / Gaps","Adults only","sample was limited to adults in one hospital","10.1/x")));
        var r=new GapFinder((s,u,n,sc,m)->{throw new dev.litreview.service.AiProvider.AiException("model down");}).find("q",List.of(p),null);
        assertEquals(1,r.gaps().size());
        assertEquals("From paper limitations",r.gaps().get(0).origin);
        assertTrue(r.note().contains("model down"));
    }
    @Test void capsGapsAtTheDocumentedMaximum(){
        var many=new ArrayList<String>();
        for(int i=0;i<GapFinder.MAX_GAPS+3;i++)many.add(gap("sample was limited to adults in one hospital","G"+i));
        var r=new GapFinder(answering(String.join(",",many))).find("q",List.of(paper()),null);
        assertEquals(GapFinder.MAX_GAPS,r.gaps().size());
    }
}
