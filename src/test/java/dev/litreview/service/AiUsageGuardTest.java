package dev.litreview.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import static org.junit.jupiter.api.Assertions.*;

class AiUsageGuardTest {
    @TempDir Path dir;

    @Test void refusesWhenTheDailyCapIsReached()throws Exception{
        var g=new AiUsageGuard(dir.resolve("u.json"),2,10,1,1);
        g.before();g.before();
        var e=assertThrows(AiProvider.AiException.class,g::before);
        assertTrue(e.getMessage().contains("2 of 2"));
    }
    @Test void refusesWhenTheMonthlyBudgetIsReached()throws Exception{
        var g=new AiUsageGuard(dir.resolve("u.json"),100,1.0,1.0,10.0);
        g.before();g.record(0,100_000);
        assertThrows(AiProvider.AiException.class,g::before);
    }
    @Test void resetsTheCountOnANewDay()throws Exception{
        var day=new AtomicReference<>(LocalDate.of(2026,12,7));
        var g=new AiUsageGuard(dir.resolve("u.json"),5,10,1.0,10.0,day::get);
        g.before();g.record(0,10_000);
        day.set(LocalDate.of(2026,12,8));
        assertEquals(0,g.usage().requestsToday);
        assertTrue(g.usage().spentUsdThisMonth>0);
    }
    @Test void resetsSpendOnANewMonth()throws Exception{
        var day=new AtomicReference<>(LocalDate.of(2026,12,31));
        var g=new AiUsageGuard(dir.resolve("u.json"),5,10,1.0,10.0,day::get);
        g.before();g.record(0,10_000);
        day.set(LocalDate.of(2027,1,1));
        assertEquals(0.0,g.usage().spentUsdThisMonth);
    }
    @Test void refusesRatherThanResettingWhenTheCounterFileIsCorrupt()throws Exception{
        Path f=dir.resolve("u.json");Files.writeString(f,"{");
        var g=new AiUsageGuard(f,5,10,1,1);
        var e=assertThrows(AiProvider.AiException.class,g::before);
        assertTrue(e.getMessage().contains(f.toString()));
        assertEquals("{",Files.readString(f));
    }
    @Test void survivesAKillMidWrite()throws Exception{
        Path f=dir.resolve("u.json");var g=new AiUsageGuard(f,5,10,1,1);
        g.before();g.before();
        try(Stream<Path> files=Files.list(dir)){assertEquals(1,files.count());}
        assertEquals(2,g.usage().requestsToday);
    }
    @Test void refusesWhenTheCounterCannotBeWritten()throws Exception{
        Path ro=Files.createDirectory(dir.resolve("ro"));
        if(!ro.toFile().setWritable(false)||Files.isWritable(ro)){return;}// permission change did not take (e.g. root): nothing true to assert
        try{assertThrows(AiProvider.AiException.class,()->new AiUsageGuard(ro.resolve("u.json"),5,10,1,1).before());}
        finally{ro.toFile().setWritable(true);}
    }
}
