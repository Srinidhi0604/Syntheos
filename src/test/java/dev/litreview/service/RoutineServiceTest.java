package dev.litreview.service;

import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

class RoutineServiceTest {
    @TempDir Path dir;
    private final List<String> searched=new CopyOnWriteArrayList<>();
    /** A workspace whose live search is replaced by {@code gate} and one paper per query. */
    private WorkspaceService open(Runnable gate){return new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json")){
        @Override public LiteratureSearchService.Result searchDetailed(String query){searched.add(query);gate.run();return new LiteratureSearchService.Result(List.of(new Paper(query,"X","2024","10.1234/"+query)),List.of());}};}

    @Test void aDueRoutineReleasesTheLockBetweenRoutines()throws Exception{
        var started=new CountDownLatch(1);var release=new CountDownLatch(1);
        var w=open(()->{started.countDown();try{release.await(5,TimeUnit.SECONDS);}catch(InterruptedException e){throw new IllegalStateException(e);}});
        w.routine("One","one","daily");w.routine("Two","two","weekly");
        var run=CompletableFuture.runAsync(()->new RoutineService(w).scheduledRoutines());
        try{
            assertTrue(started.await(2,TimeUnit.SECONDS));
            assertTimeoutPreemptively(Duration.ofMillis(500),()->w.state());
        }finally{release.countDown();}
        run.get(5,TimeUnit.SECONDS);
        assertEquals(2,w.state().library.size());
        for(var r:w.state().routines){assertEquals("1 papers found; 1 new papers saved",r.lastResult);assertFalse(r.lastRun.isBlank());}
    }
}
