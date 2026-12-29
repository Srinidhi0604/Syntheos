package dev.litreview.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDateTime;
import static org.junit.jupiter.api.Assertions.*;

class CompetitorServiceTest {
    @TempDir Path dir;
    private static final LocalDateTime LATER=LocalDateTime.of(2027,1,5,12,0);
    private CompetitorService open(CompetitorService.Fetcher f){return new CompetitorService(dir.resolve("c.json"),f,true);}

    @Test void aNewPriceIsKeptWithItsSentenceAndDate()throws Exception{
        var s=open(url->url.contains("covidence")?"<b>$359 USD</b> / year":"nothing here");
        s.refresh(LATER);
        assertEquals(359,s.fact("covidence_price").value());
        assertEquals("5 Jan 2027",s.fact("covidence_price").checked());
        assertTrue(s.fact("covidence_price").quote().contains("$359"));
        // every other page lost its sentence, so those keep the reviewed value and date
        assertEquals(11,s.fact("elicit_price").value());
        assertEquals("28 Dec 2026",s.fact("elicit_price").checked());
        assertEquals(359,open(url->"").fact("covidence_price").value(),"the read survives a restart");
    }
    @Test void aFailedReadOrAnImplausibleJumpKeepsTheOldValue()throws Exception{
        var down=open(url->{throw new IOException("offline");});
        down.refresh(LATER);
        assertEquals(339,down.fact("covidence_price").value());
        var wild=open(url->"$9,000 USD / year");
        wild.refresh(LATER);
        assertEquals(339,wild.fact("covidence_price").value());
    }
    @Test void itRunsOnceADay()throws Exception{
        var s=open(url->"");
        assertTrue(s.due(LATER));
        s.refresh(LATER);
        assertFalse(s.due(LATER.plusHours(23)));
        assertTrue(s.due(LATER.plusHours(24)));
    }
    @Test void everyReviewedSentenceMatchesItsOwnPatternAndEveryFigureHasASource()throws Exception{
        var facts=new com.fasterxml.jackson.databind.ObjectMapper().readTree(getClass().getResourceAsStream("/competitors.json")).get("facts");
        for(var e:facts.properties()){
            var f=e.getValue();
            assertFalse(f.get("quote").asText().isBlank(),e.getKey());
            if(!f.has("pattern"))continue;
            assertTrue(f.get("url").asText().startsWith("https://"),e.getKey());
            var m=java.util.regex.Pattern.compile(f.get("pattern").asText()).matcher(f.get("quote").asText());
            assertTrue(m.find(),e.getKey());
            assertEquals(f.get("value").asDouble(),Double.parseDouble(m.group(1).replace(",","")),e.getKey());
        }
    }
    @Test void ourPriceQuoteIsStillOnThePricingPage()throws Exception{
        var page=new String(getClass().getResourceAsStream("/templates/pricing.html").readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(page.contains(open(url->"").fact("syntheos_price").quote()));
    }
    /** The last tab may only restate the component table and the standings: no figure of its own. */
    @Test void theFullChartRepeatsTheMeasuredFigures(){
        var v=open(url->"").view();var g=v.glance();
        assertEquals(8,g.stepNames().size());
        for(int i=0;i<v.columns().size();i++){
            int at=i;
            double steps=0;int from=0;
            for(var group:g.steps()){int n=group.note().split(", ").length;steps+=group.marks().get(at).size()*n;from+=n;}
            assertEquals(8,from);
            String tool=v.columns().get(i);
            assertEquals(v.workflow().stream().filter(b->b.name().equals(tool)).findFirst().get().value(),steps,1e-9,tool);
            assertEquals(tool,g.grid().get(i).name());
        }
        for(var group:g.science()){
            var row=v.standings().rows().stream().filter(r->r.name().equals(group.name())).findFirst().get();
            assertEquals(row.scores().stream().filter(s->!s.text().isEmpty()).count(),group.marks().size(),group.name());
            for(var m:group.marks()){
                var score=row.scores().get(v.standings().columns().indexOf(m.tool()));
                assertEquals(Double.parseDouble(score.text()),m.size(),1e-9);
                assertTrue(m.size()>0&&m.size()<=1);
                assertTrue(!score.top()||m.tell(),"a rival that beats us keeps its printed figure");
            }
            assertTrue(v.facts().containsKey(group.receipt()));
        }
    }
    @Test void theChartsAreCountedFromTheSameData(){
        var v=open(url->"").view();
        assertEquals(v.columns().size(),v.table().get(0).cells().size());
        assertEquals("8 of 8",v.workflow().get(0).label());
        assertEquals("Syntheos",v.cost().get(0).name());
        var ranked=v.run().stream().filter(b->b.extra()).toList();
        assertEquals(1,ranked.size(),"the keyword-ranked pool is its own hatched bar");
        assertTrue(ranked.get(0).value()>v.run().stream().filter(b->b.ours()).findFirst().get().value(),"the pool is larger than what the model read");
        v.run().forEach(b->assertTrue(v.facts().containsKey(b.receipt()),b.name()+" has a receipt"));
        var st=v.standings();
        st.rows().forEach(r->{
            assertEquals(st.columns().size(),r.scores().size(),r.name());
            assertTrue(r.scores().stream().anyMatch(s->s.top()),r.name()+" has a leader");
            assertTrue(v.facts().containsKey(r.scores().get(0).receipt()),r.name()+" says how it was measured");
        });
        assertEquals(3,st.first());
        var ranking=st.rows().get(0);
        assertEquals("+0.391",ranking.scores().get(0).text(),"our S669 figure is the measured one");
        assertFalse(ranking.scores().get(0).top(),"a benchmark we trail is not lit for us");
        assertTrue(ranking.scores().get(st.columns().indexOf("MAESTRO")).top(),"the leader is lit whoever it is");
        assertEquals("",st.rows().get(2).scores().get(st.columns().indexOf("FoldX")).text(),"an unmeasured tool shows a dash");
        var stability=v.stability();
        assertEquals(stability.better()+stability.level()+stability.worse(),stability.bars().size()-1,"every published tool is on the chart");
        stability.bars().forEach(b->assertTrue(v.facts().containsKey(b.receipt()),b.name()+" has a receipt"));
    }
}
