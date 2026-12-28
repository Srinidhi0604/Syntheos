package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DossierReviewerTest {
    private static final String DOI="10.1234/abc";
    private static final String QUOTE="However, TP53 R2H showed no increase in activity in three independent measurements.";
    private static final HypothesisDossier.Context CONTEXT=new HypothesisDossier.Context(
        "TP53 R2H increases activity and preserves stability.","MRA","",Map.of(),List.of("TP53"),
        List.of("R2H"),"",List.of(),true,false,"","");

    private static Paper paper(String text){
        var p=new Paper("Measurements of activity","A","2024",DOI);
        p.setAbstractText(text);
        return p;
    }

    private static DossierReviewer reviewer(AiProvider.Config config,Paper... papers){
        var search=mock(LiteratureSearchService.class);
        when(search.search(anyString(),anyList())).thenReturn(new LiteratureSearchService.Result(
            List.of(papers),List.of("OpenAlex text search unavailable or rate limited.","Crossref fallback: 1 additional records")));
        return new DossierReviewer(mock(WorkspaceService.class),search,mock(DoiContentService.class),mock(ProteinSources.class),config);
    }

    @Test void rejectsInventedQuoteEvenWithCorrectDoi()throws Exception{
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var calls=new AtomicInteger();
        var mapper=new ObjectMapper();
        var invented=QUOTE.replace("three","twenty");
        server.createContext("/v1/chat/completions",exchange->{
            exchange.getRequestBody().readAllBytes();
            Object reply=switch(calls.getAndIncrement()){
                case 0->Map.of("claims",List.of("R2H increases activity","R2H preserves stability"),"protein","TP53");
                case 1->Map.of("keep",List.of(DOI));
                default->Map.of("objections",List.of(Map.of("doi",DOI,"subclaim_id","1","stance","contradicts",
                    "objection","Activity did not increase.","quote",invented,"why_it_matters","The first claim depends on this change.",
                    "severity","high","resolving_experiment","Repeat with matched controls.")));
            };
            byte[] bytes=mapper.writeValueAsBytes(Map.of("choices",List.of(Map.of("message",Map.of("content",mapper.writeValueAsString(reply))))));
            exchange.getResponseHeaders().add("Content-Type","application/json");
            exchange.sendResponseHeaders(200,bytes.length);
            try(var out=exchange.getResponseBody()){out.write(bytes);}
        });
        server.start();
        try{
            var config=new AiProvider.Config("Local model","http://127.0.0.1:"+server.getAddress().getPort()+"/v1","","fake",List.of(),"");
            var evidence=reviewer(config,paper(QUOTE)).review(CONTEXT);
            assertTrue(calls.get()>=3);
            assertEquals(HypothesisDossier.DONE,evidence.status());
            assertEquals(1,evidence.report().dropped_count());
            assertTrue(evidence.report().objections().isEmpty());
            assertFalse(mapper.writeValueAsString(evidence).contains(invented));
        }finally{server.stop(0);}
    }

    @Test void partialSearchAndOfflineModelKeepVerifiedPassagesAndOriginalSteps(@TempDir Path dir)throws Exception{
        var review=reviewer(null,paper(QUOTE));
        var service=new HypothesisDossier((p,c,v,s)->null,acc->null,review::review);
        var events=new ArrayList<HypothesisDossier.Evidence>();
        var dossier=service.run(CONTEXT,events::add);
        assertEquals(List.of("workpad","gate","benchmarks","literature","reviewer2"),events.stream().map(HypothesisDossier.Evidence::step).toList());
        assertEquals(HypothesisDossier.DONE,events.get(4).status());
        var report=events.get(4).report();
        assertTrue(report.fallback());
        assertTrue(report.coverage_notes().stream().anyMatch(n->n.contains("OpenAlex")));
        assertEquals(1,report.papers_screened());
        assertEquals(1,report.papers_used());
        assertEquals(1,report.objections().size());
        var objection=report.objections().get(0);
        assertEquals(DOI,objection.doi());
        assertTrue(QUOTE.contains(objection.quote()));
        var store=new DossierStore(dir);
        store.save(dossier);
        assertEquals(dossier,store.read(dossier.id()).orElseThrow());
    }

    @Test void rejectsMissingProteinAndIncorrectWildType(){
        for(String text:List.of(QUOTE.replace("TP53","TP53BP1"),QUOTE.replace("R2H","K2H"))){
            var report=reviewer(null,paper(text)).review(CONTEXT).report();
            assertTrue(report.objections().isEmpty(),text);
            assertEquals(0,report.papers_used());
        }
    }

    @Test void noResultsStillCompletes(){
        var evidence=reviewer(null).review(CONTEXT);
        assertEquals(HypothesisDossier.DONE,evidence.status());
        assertTrue(evidence.report().objections().isEmpty());
        assertTrue(evidence.evidenceLine().contains("No strong counter-evidence found"));
    }

    @Test void deepReviewKeepsSupportingPaperSeparateAndDeduplicatesPapersByDoi(){
        var deep=new HypothesisDossier.Context(CONTEXT.hypothesis(),CONTEXT.sequence(),"",Map.of(),CONTEXT.proteins(),
            CONTEXT.variants(),"",List.of(),true,true,"https://doi.org/"+DOI,"");
        var report=reviewer(null,paper(QUOTE)).review(deep).report();
        assertEquals(10,report.queries_run().size());
        assertEquals(1,report.papers_screened());
        assertEquals(1,report.objections().size());
        assertTrue(report.objections().get(0).self_critique());
        assertEquals("",report.objections().get(0).objection());
    }

    @Test void cellLineAndWrongNumberingCannotBecomeVariantEvidence(){
        var t47=new HypothesisDossier.Context("TP53 T47D increases activity","A".repeat(46)+"T","",Map.of(),
            List.of("TP53"),List.of("T47D"),"",List.of(),true,false,"","");
        assertTrue(reviewer(null,paper(QUOTE.replace("R2H","T47D cells"))).review(t47).report().objections().isEmpty());
        assertTrue(reviewer(null,paper(QUOTE.replace("R2H","R3H"))).review(CONTEXT).report().objections().isEmpty());
    }

    @Test void loadsPreReviewDossier(@TempDir Path dir)throws Exception{
        String id=UUID.randomUUID().toString();
        Files.writeString(dir.resolve(id+".json"),"""
            {"id":"%s","created":"2025-01-01T00:00:00Z",
             "context":{"hypothesis":"Legacy hypothesis","sequence":"","topology":"","elements":{},"proteins":[],"variants":[],"chain":"","protectedSites":[]},
             "evidence":[{"step":"workpad","title":"Hypothesis captured","status":"done","evidenceLine":"Original evidence",
                          "source":null,"more":[],"quotes":[],"finished":"2025-01-01T00:00:00Z"}]}
            """.formatted(id));
        var store=new DossierStore(dir);
        var old=store.read(id).orElseThrow();
        assertFalse(old.context().reviewer2());
        assertEquals("Original evidence",old.evidence().get(0).evidenceLine());
        assertNull(old.evidence().get(0).report());
        assertEquals("Legacy hypothesis",store.list().get(0).hypothesis());
    }
}
