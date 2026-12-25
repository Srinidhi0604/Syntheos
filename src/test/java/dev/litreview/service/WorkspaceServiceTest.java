package dev.litreview.service;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import static org.junit.jupiter.api.Assertions.*;

class WorkspaceServiceTest {
    @TempDir Path dir;
    private WorkspaceService open(){return new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));}
    private static WorkspaceState.AgentSession session(String question){var s=new WorkspaceState.AgentSession();s.question=question;return s;}

    @Test void flushesBeforeReturningFromADurableMutation(){
        var w=open();w.importPapers(List.of(new Paper("A durable paper","X","2024","10.1/durable")));
        assertEquals(1,open().state().library.size());// a fresh instance reads it from disk at once, with no wait
    }
    @Test void coalescesRapidProgressUpdates()throws Exception{
        var w=open();var s=session("q");w.addSession(s);
        Path file=dir.resolve("workspace.json");long before=Files.readAllBytes(file).length;
        for(int i=0;i<200;i++){int n=i;w.updateSession(s.id,x->x.phase="step "+n);}
        assertEquals(before,Files.readAllBytes(file).length,"progress is not written until the flush");
        w.flush();
        assertEquals("step 199",open().session(s.id).orElseThrow().phase);
    }
    @Test void flushesOnShutdown(){
        var w=open();var s=session("q");w.addSession(s);
        w.updateSession(s.id,x->x.phase="reading");w.shutdown();
        assertEquals("reading",open().session(s.id).orElseThrow().phase);
    }
    @Test void keepsTheNewestSessionsWhenTrimming(){
        var w=open();int total=WorkspaceState.SESSION_LIMIT+5;
        for(int i=0;i<total;i++)w.addSession(session("q"+i));
        var kept=w.state().sessions;
        assertEquals(WorkspaceState.SESSION_LIMIT,kept.size());
        assertEquals("q"+(total-1),kept.get(0).question);
        assertEquals("q5",kept.get(kept.size()-1).question);
    }
    @Test void stillWritesAtomically()throws Exception{
        var w=open();var s=session("q");w.addSession(s);w.updateSession(s.id,x->x.phase="done");w.flush();
        try(Stream<Path> files=Files.list(dir)){assertEquals(List.of("workspace.json"),files.map(p->p.getFileName().toString()).toList());}
        assertDoesNotThrow(()->open());
    }
    /** Text that is not a DOI is refused before any lookup: this instance has no DoiService, so a lookup would throw. */
    @Test void refusesToAddTextThatIsNotADoi(){
        var w=open();
        for(String junk:new String[]{"not a doi","hello","QA1junk","10.1234"})assertFalse(w.add(junk),junk);
        assertEquals(0,w.state().library.size());
    }
    @Test void aSlowDoiFetchDoesNotBlockPageLoads()throws Exception{
        var started=new CountDownLatch(2);var release=new CountDownLatch(1);
        var slow=new DoiService(){@Override public List<Paper> fetch(String input){started.countDown();try{release.await(5,TimeUnit.SECONDS);}catch(InterruptedException e){throw new IllegalStateException(e);}return List.of(new Paper("Slow","X","2024","10.1234/slow"));}};
        var w=new WorkspaceService(slow,new DoiContentService(null,null){@Override public void enrich(Paper p){}},new LibraryEvents(),dir.resolve("workspace.json"));
        var first=CompletableFuture.supplyAsync(()->w.add("10.1234/slow"));var second=CompletableFuture.supplyAsync(()->w.add("10.1234/slow"));
        try{
            assertTrue(started.await(2,TimeUnit.SECONDS),"both adds fetch at the same time");
            assertTimeoutPreemptively(Duration.ofMillis(500),()->w.state());
        }finally{release.countDown();}
        assertTrue(first.get(5,TimeUnit.SECONDS)^second.get(5,TimeUnit.SECONDS),"only one of two adds of the same DOI wins");
        assertEquals(1,w.state().library.size());
    }
    @Test void slowWorkSavesOnlyCheckedEvidenceAndNeverErasesText()throws Exception{
        var w=open();var p=new Paper("P","X","2024","10.1234/a");p.setConclusionText("Stored conclusion.");w.importPapers(List.of(p));String id=w.state().library.get(0).getId();
        assertTrue(w.workOnPaper(id,false,x->{x.setConclusionText("");x.setAbstractText("The real abstract.");x.setInsights(List.of(new Insight("Conclusion","v","not in the paper","10.1234/a"),new Insight("Results","v","real abstract","10.1234/a")));}));
        var saved=open().state();var stored=saved.library.get(0);// a fresh instance: the result is on disk at once
        assertEquals("Stored conclusion.",stored.getConclusionText());assertEquals(1,saved.extractions);
        assertEquals(List.of("","real abstract"),stored.getInsights().stream().map(Insight::getEvidence).toList(),"a quote that is not in the paper is never kept");
    }
    @Test void aPdfTheUserChoseWinsOverABackgroundResult()throws Exception{
        var w=open();w.importPapers(List.of(new Paper("P","X","2024","10.1234/a")));String id=w.state().library.get(0).getId();
        w.workOnPaper(id,true,x->{x.setFullText("Uploaded text");w.updatePaper(id,live->live.setFullText("Background text"));});
        assertEquals("Uploaded text",w.state().library.get(0).getFullText());
        w.workOnPaper(id,false,x->{x.setFullText("Late background text");w.updatePaper(id,live->live.setFullText("Newer text"));});
        assertEquals("Newer text",w.state().library.get(0).getFullText());
    }
    @Test void readsOneListWithoutCopyingTheWholeWorkspace(){
        var w=open();w.importPapers(List.of(new Paper("P","X","2024","10.1234/a")));var s=session("q");w.addSession(s);
        assertEquals(List.of("P"),w.library().stream().map(Paper::getTitle).toList());
        assertEquals(List.of("q"),w.sessions().stream().map(x->x.question).toList());
        w.library().get(0).setTitle("Changed");w.sessions().get(0).question="changed";
        assertEquals("P",w.state().library.get(0).getTitle(),"the caller got a copy, not the stored paper");
        assertEquals("q",w.state().sessions.get(0).question);
    }
    @Test void keepsCollectionsToRealNamesAndRealPapers(){
        var w=open();
        w.importPapers(List.of(new Paper("A paper","X","2024","10.1234/real")));
        String paperId=w.state().library.get(0).getId();
        var c=w.createCollection("Reading list");
        assertThrows(IllegalArgumentException.class,()->w.renameCollection(c.id,"  "));
        assertEquals("Reading list",w.state().collections.get(0).name);
        w.assignCollection(c.id,List.of(paperId,"no-such-paper"),true);
        assertEquals(List.of(paperId),w.state().collections.get(0).paperIds);
    }
}
