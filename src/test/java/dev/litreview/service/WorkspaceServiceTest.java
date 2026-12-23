package dev.litreview.service;

import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.List;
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
}
