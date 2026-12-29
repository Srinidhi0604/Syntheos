package dev.litreview.service;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;

class DirectivePlannerTest {
    private static final AiProvider.Config AGNES=new AiProvider.Config("Agnes","http://127.0.0.1:1","k","a",List.of(),"");
    private static final AiProvider.Config GEMINI=new AiProvider.Config("Gemini","http://127.0.0.1:1","k","g",List.of(),"");
    private final AtomicLong clock=new AtomicLong();
    private final List<String> asked=new CopyOnWriteArrayList<>();
    private final Map<String,Callable<String>> replies=new ConcurrentHashMap<>(Map.of("Agnes",()->"agnes plan","Gemini",()->"gemini plan"));
    private final DirectivePlanner planner=new DirectivePlanner(()->List.of(AGNES,GEMINI),150,clock::get);

    private String provider()throws Exception{return provider(null);}
    private String provider(String rejected)throws Exception{
        asked.clear();
        return planner.plan(rejected,c->{asked.add(c.name());return replies.get(c.name()).call();},text->{
            if(text.equals("broken"))throw new IllegalArgumentException();
            return text;}).provider();
    }

    @Test void aFastAgnesAnswerIsUsedAndGeminiIsNotAsked()throws Exception{
        assertEquals("Agnes",provider());
        assertEquals(List.of("Agnes"),asked);
    }

    @Test void aSlowAgnesIsDroppedAndGeminiStaysFirstForTenMinutes()throws Exception{
        var dropped=new CountDownLatch(1);
        replies.put("Agnes",()->{try{Thread.sleep(10_000);}catch(InterruptedException e){dropped.countDown();throw e;}return "late";});
        assertEquals("Gemini",provider());
        assertEquals(List.of("Agnes","Gemini"),asked);
        assertTrue(dropped.await(2,TimeUnit.SECONDS),"the slow call is cancelled");

        replies.put("Agnes",()->"agnes plan");
        clock.set(DirectivePlanner.PREFER_BACKUP_MS-1);
        assertEquals("Gemini",provider());
        assertEquals(List.of("Gemini"),asked,"no second wait for Agnes");

        clock.set(DirectivePlanner.PREFER_BACKUP_MS);
        assertEquals("Agnes",provider(),"Agnes gets another chance");
    }

    @Test void anErrorOrABrokenPlanSwitchesToo()throws Exception{
        replies.put("Agnes",()->{throw new AiProvider.AiException("budget reached");});
        assertEquals("Gemini",provider());
        clock.set(DirectivePlanner.PREFER_BACKUP_MS);
        replies.put("Agnes",()->"broken");
        assertEquals("Gemini",provider());
    }

    @Test void agnesCoversForGeminiAndTakesItsPlaceBack()throws Exception{
        replies.put("Agnes",()->"broken");
        assertEquals("Gemini",provider());
        replies.put("Agnes",()->"agnes plan");
        replies.put("Gemini",()->{throw new AiProvider.AiException("daily cap");});
        assertEquals("Agnes",provider());
        assertEquals(List.of("Gemini","Agnes"),asked);
        assertEquals("Agnes",provider());
        assertEquals(List.of("Agnes"),asked);
    }

    @Test void aPlanThePageCannotRunGoesStraightToTheBackup()throws Exception{
        assertEquals("Agnes",provider());
        assertEquals("Gemini",provider("Agnes"));
        assertEquals(List.of("Gemini"),asked);
        assertEquals("Gemini",provider(),"the backup stays first");
        assertEquals("Agnes",provider("Gemini"));
        assertEquals("Agnes",provider());
    }

    @Test void aStalledBackupGetsAFreshRequest()throws Exception{
        var calls=new AtomicInteger();
        replies.put("Gemini",()->{if(calls.incrementAndGet()==1)Thread.sleep(10_000);return "gemini plan";});
        assertEquals("Gemini",provider("Agnes"));
        assertEquals(List.of("Gemini","Gemini"),asked,"Agnes is not asked again for a plan the page refused");
    }

    @Test void bothFailingIsReported(){
        replies.put("Agnes",()->"broken");
        replies.put("Gemini",()->"broken");
        assertThrows(AiProvider.AiException.class,this::provider);
        assertEquals(List.of("Agnes","Gemini","Agnes","Gemini"),asked);
    }

    @Test void agnesComesBeforeGeminiWhicheverProviderTheAppUses(){
        var names=(java.util.function.Function<List<AiProvider.Config>,List<String>>)l->l.stream().map(AiProvider.Config::name).toList();
        assertEquals(List.of("Agnes","Gemini"),names.apply(AiProvider.handsFree("a","g","",GEMINI)));
        assertEquals(List.of("Gemini"),names.apply(AiProvider.handsFree("","g","",GEMINI)));
        var claude=new AiProvider.Config("Claude","","","c",List.of(),"");
        assertEquals(List.of("Claude"),names.apply(AiProvider.handsFree("a","g","claude",claude)));
        assertEquals(List.of(),AiProvider.handsFree("","","",null));
    }

    @Test void aProviderWithNoBackupGetsTheWholeWait()throws Exception{
        var alone=new DirectivePlanner(()->List.of(AGNES),80,clock::get);
        assertEquals("slow plan",alone.plan("Agnes",c->{Thread.sleep(300);return "slow plan";},text->text).plan());
    }

    @Test void theLimitsFitInsideTheBrowsersWait(){
        assertEquals(5_000,DirectivePlanner.TRY_MS);
        assertTrue(DirectivePlanner.TRIES*DirectivePlanner.TRY_MS<25_000);
        assertTrue(DirectivePlanner.ALONE_MS<25_000);
    }

    @Test void aCancelledCallSendsNoFurtherRequests()throws Exception{
        var requests=new AtomicInteger();var arrived=new CountDownLatch(1);
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.setExecutor(Executors.newCachedThreadPool(r->{Thread t=new Thread(r);t.setDaemon(true);return t;}));
        server.createContext("/",x->{requests.incrementAndGet();arrived.countDown();try{Thread.sleep(5_000);}catch(InterruptedException e){}x.close();});
        server.start();
        var pool=Executors.newSingleThreadExecutor();
        try{
            var config=new AiProvider.Config("Local model","http://127.0.0.1:"+server.getAddress().getPort(),"","one",List.of("two","three"),"");
            var ended=new AtomicReference<String>();
            var call=pool.submit(()->{try{AiProvider.chat(config,"s","u",null,null,10);}catch(AiProvider.AiException e){ended.set(e.getMessage());}});
            assertTrue(arrived.await(5,TimeUnit.SECONDS));
            call.cancel(true);
            pool.shutdown();
            assertTrue(pool.awaitTermination(3,TimeUnit.SECONDS),"the call stops promptly");
            assertEquals("the call was cancelled",ended.get(),"it stops before a retry, not after running out of them");
            Thread.sleep(300);
            assertEquals(1,requests.get());
        }finally{pool.shutdownNow();server.stop(0);}
    }
}
