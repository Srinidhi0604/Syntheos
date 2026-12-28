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

    private static HypothesisDossier.Context dyad(String hypothesis,List<String> proteins){
        return HypothesisDossier.context(hypothesis,null,null,null,proteins,null,null,null,true,true,null,null);
    }

    @Test void unnamedProteinPreservesModelClaimsButSkipsSearchAndExtraction()throws Exception{
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var calls=new AtomicInteger();
        var mapper=new ObjectMapper();
        var claims=List.of("Glu35 is involved","Asp52 is involved","Activity changes");
        server.createContext("/v1/chat/completions",exchange->{
            exchange.getRequestBody().readAllBytes();
            String name=calls.getAndIncrement()==0?"":"Glu35";
            String content=mapper.writeValueAsString(Map.of("claims",claims,"protein",name));
            byte[] bytes=mapper.writeValueAsBytes(Map.of("choices",List.of(Map.of("message",Map.of("content",content)))));
            exchange.getResponseHeaders().add("Content-Type","application/json");
            exchange.sendResponseHeaders(200,bytes.length);
            try(var out=exchange.getResponseBody()){out.write(bytes);}
        });
        server.start();
        try{
            var config=new AiProvider.Config("Local model","http://127.0.0.1:"+server.getAddress().getPort()+"/v1","","fake",List.of(),"");
            var search=mock(LiteratureSearchService.class);
            var service=new DossierReviewer(mock(WorkspaceService.class),search,mock(DoiContentService.class),mock(ProteinSources.class),config);
            var input=dyad("A missense mutation in the active-site catalytic dyad (Glu35 or Asp52) changes activity.",List.of());
            for(int i=0;i<2;i++){
                var result=service.review(input);
                assertEquals(HypothesisDossier.UNAVAILABLE,result.status());
                assertEquals("Could not screen sources — name a protein",result.evidenceLine());
                assertFalse(result.report().fallback());
                assertEquals(3,result.report().subclaims().size());
                assertEquals(0,result.report().papers_screened());
                assertTrue(result.report().queries_run().isEmpty());
            }
            verifyNoInteractions(search);
            assertEquals(2,calls.get());
        }finally{server.stop(0);}
    }

    @Test void residueLabelsAreNotTargetsButNamesAndGeneSymbolsStillWork(){
        var service=reviewer(null,paper("However, lysozyme did not improve in any of the three independent measurements."));
        for(String label:List.of("Glu35","Asp52","R175","p.Arg175","GLU35","D52")){
            var missing=service.review(dyad(label+" changes activity. https://example.org/lysozyme/X123",List.of()));
            assertEquals("Could not screen sources — name a protein",missing.evidenceLine(),label);
            assertTrue(missing.report().queries_run().isEmpty());
        }
        for(var input:List.of(dyad("Glu35 or Asp52 changes activity.",List.of("lysozyme")),
                              dyad("Glu35 or Asp52 changes activity in lysozyme.",List.of()))){
            var report=service.review(input).report();
            assertEquals(10,report.queries_run().size());
            assertTrue(report.queries_run().stream().allMatch(q->q.startsWith("lysozyme ")));
            assertEquals(1,report.papers_used());
        }
        assertTrue(service.review(dyad("R175 affects TP53.",List.of())).report().queries_run().get(0).startsWith("TP53 "));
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
        assertTrue(evidence.evidenceLine().contains("No sources were retrieved to review"));
        // A silent "model unavailable" cost a whole evening once: it must say which reason.
        assertTrue(evidence.report().coverage_notes().stream().anyMatch(n->n.contains("no model is configured")),
            evidence.report().coverage_notes().toString());
    }

    /** Agnes answered the small decompose call and returned empty on the bigger screen call, which silently
     *  dropped the whole review into keyword mode. It must get the retry the notes path already uses. */
    @Test void anEmptyAgnesAnswerIsRetriedInsteadOfEndingTheReview()throws Exception{
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var calls=new AtomicInteger();
        var mapper=new ObjectMapper();
        server.createContext("/v1/chat/completions",exchange->{
            String request=new String(exchange.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
            String stage=mapper.readTree(request).path("response_format").path("json_schema").path("name").asText();
            Object reply=switch(stage){
                case "reviewer_screen"->Map.of("keep",List.of(DOI));
                case "reviewer_extract"->Map.of("objections",List.of());
                default->Map.of("claims",List.of("TP53 R2H raises activity","TP53 R2H keeps stability"),"protein","TP53");
            };
            // Agnes burns the budget on reasoning and writes nothing the first time.
            String content=calls.getAndIncrement()==0?"":mapper.writeValueAsString(reply);
            byte[] bytes=mapper.writeValueAsBytes(Map.of("choices",List.of(Map.of("message",Map.of("content",content)))));
            exchange.getResponseHeaders().add("Content-Type","application/json");
            exchange.sendResponseHeaders(200,bytes.length);
            try(var out=exchange.getResponseBody()){out.write(bytes);}
        });
        server.start();
        try{
            var agnes=new AiProvider.Config("Agnes","http://127.0.0.1:"+server.getAddress().getPort()+"/v1","","agnes-2.5-flash",List.of(),"");
            var report=reviewer(agnes,paper(QUOTE)).review(CONTEXT).report();
            assertTrue(calls.get()>=2,"the empty answer was not retried");
            assertFalse(report.fallback(),report.coverage_notes().toString());
            assertEquals(List.of("1. TP53 R2H raises activity","2. TP53 R2H keeps stability"),report.subclaims());
        }finally{server.stop(0);}
    }

    @Test void aRejectedKeyIsNamedInTheReport()throws Exception{
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/v1/chat/completions",exchange->{
            exchange.getRequestBody().readAllBytes();
            byte[] bytes="{\"error\":{\"message\":\"invalid api key\"}}".getBytes();
            exchange.sendResponseHeaders(401,bytes.length);
            try(var out=exchange.getResponseBody()){out.write(bytes);}
        });
        server.start();
        try{
            var config=new AiProvider.Config("Agnes","http://127.0.0.1:"+server.getAddress().getPort()+"/v1","","fake",List.of(),"");
            var report=reviewer(config,paper(QUOTE)).review(CONTEXT).report();
            assertTrue(report.fallback());
            assertTrue(report.coverage_notes().stream().anyMatch(n->n.contains("key rejected")),report.coverage_notes().toString());
        }finally{server.stop(0);}
    }

    /** An empty result must say which stage came up empty: silence reads as agreement. */
    @Test void anEmptyResultSaysWhichStageCameUpEmpty(){
        assertTrue(reviewer(null).review(CONTEXT).evidenceLine().startsWith("No sources were retrieved to review"));
        var other=reviewer(null,paper(QUOTE.replace("TP53","BRCA1"))).review(CONTEXT);
        assertTrue(other.evidenceLine().startsWith("No retrieved source mentions TP53"),other.evidenceLine());
        assertEquals(1,other.report().papers_screened());
        // Relevant and read, but it carries no cue and no objection: only here is silence an answer.
        var read=reviewer(null,paper("TP53 R2H showed a clear increase in activity in three independent measurements.")).review(CONTEXT);
        assertTrue(read.evidenceLine().startsWith("No strong counter-evidence found"),read.evidenceLine());
    }

    /** A gene name or PDB id gives no sequence, so the residue cannot be checked against one; the run must go on. */
    @Test void variantsAreStillScreenedWithoutAReferenceSequence(){
        var noSequence=HypothesisDossier.context("TP53 R2H increases activity.",null,null,null,
            List.of("TP53"),List.of("R2H"),null,null,true,false,null,null);
        var report=reviewer(null,paper(QUOTE)).review(noSequence).report();
        assertEquals(1,report.objections().size());
        assertEquals("R2H",""+report.objections().get(0).letter()+report.objections().get(0).residue()+"H");
        assertTrue(report.coverage_notes().stream().anyMatch(n->n.contains("No reference sequence")),report.coverage_notes().toString());
        // A different variant of the same protein is still not this hypothesis's evidence.
        assertTrue(reviewer(null,paper(QUOTE.replace("R2H","R3H"))).review(noSequence).report().objections().isEmpty());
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
