package dev.litreview.service;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.WorkspaceState.AgentSession;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;

/** Every route must end in a playable film of ten seconds. Needs FFmpeg, like the feature itself. */
class VisualServiceTest {
    @TempDir Path dir;
    private WorkspaceService workspace;
    private VisualService visuals;
    private double spent;
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final String FINDING="Hen lysozyme with two cross-links was 20.8 degrees more stable than wild type. ".repeat(6);

    private static int ffmpeg(String... args)throws Exception{
        var all=new ArrayList<>(List.of(LocalVideo.encoder(),"-y","-nostdin","-loglevel","error"));all.addAll(List.of(args));
        return new ProcessBuilder(all).inheritIO().start().waitFor();
    }
    private static void clip(Path out,String seconds,boolean sound)throws IOException,InterruptedException{
        try{
            var args=new ArrayList<>(List.of("-f","lavfi","-i","testsrc=size=640x360:rate=24:duration="+seconds));
            if(sound)args.addAll(List.of("-f","lavfi","-i","sine=duration="+seconds));
            args.addAll(List.of("-pix_fmt","yuv420p","-f","mp4",out.toString()));
            if(ffmpeg(args.toArray(String[]::new))!=0)throw new IOException("no clip");
        }catch(IOException|InterruptedException e){throw e;}catch(Exception e){throw new IOException(e);}
    }
    /** Frames in the film, counted by decoding it. */
    private long frames(Path film)throws Exception{
        Path log=dir.resolve("frames.txt");
        assertEquals(0,ffmpeg("-i",film.toString(),"-map","0:v","-f","framecrc",log.toString()));
        try(var lines=Files.lines(log)){return lines.filter(l->!l.startsWith("#")).count();}
    }

    @BeforeEach void setUp()throws Exception{
        Assumptions.assumeTrue(available(),"FFmpeg is not installed");
        workspace=new WorkspaceService(null,null,null,dir.resolve("workspace.json"));
        AgentSession s=new AgentSession();s.id="s1";workspace.addSession(s);
        visuals=new VisualService(workspace,dir);
        visuals.charge=usd->spent+=usd;visuals.retryMs=0;
        visuals.agnes=(path,body)->{throw new IllegalStateException("Agnes is off in tests");};
        visuals.agnesClip=visuals.freeClip=(source,out)->{throw new IOException("offline");};
    }
    @AfterEach void stop(){if(visuals!=null)visuals.stop();}
    private static boolean available(){try{return ffmpeg("-version")==0;}catch(Exception e){return false;}}

    private Map<String,Object> visual(String uid){
        return workspace.session("s1").orElseThrow().visuals.stream().filter(v->uid.equals(v.get("id"))).findFirst().orElseThrow();
    }
    private Map<String,Object> settle(String uid)throws Exception{
        for(int i=0;i<600;i++){
            var v=visual(uid);
            if(List.of("completed","failed").contains(v.get("status")))return v;
            Thread.sleep(100);
        }
        throw new AssertionError("still "+visual(uid).get("status"));
    }
    private String hosted(String route)throws Exception{
        String uid=UUID.randomUUID().toString();
        Map<String,Object> v=new LinkedHashMap<>(Map.of("id",uid,"kind","video","finding",FINDING,"cites",List.of(1,2),"style","Editorial",
            "videoRoute",route,"videoPrompt","a protein","status","queued","jobs",List.of("a","b"),"model","agnes-video-2.5-flash"));
        v.put("started",System.currentTimeMillis());
        workspace.updateSession("s1",s->s.visuals.add(v));
        return uid;
    }
    private void replies(Map<String,String> byJob){
        visuals.agnes=(path,body)->JSON.readTree(byJob.get(path.replaceAll(".*video_id=([^&]+).*","$1")));
    }
    private static final String DONE="{\"status\":\"completed\",\"url\":\"https://platform-outputs.agnes-ai.space/x.mp4\"}";

    @Test void twoAgnesScenesBecomeOneFilm()throws Exception{
        String uid=hosted("auto");
        visuals.agnesClip=(source,out)->clip(out,"5.184",true);
        replies(Map.of("a",DONE,"b","{\"status\":\"processing\",\"progress\":40}"));
        var half=visuals.poll("s1",uid,visual(uid));
        assertEquals("generating",half.get("status"));assertEquals(70,half.get("progress"));
        replies(Map.of("a",DONE,"b",DONE));
        assertEquals("rendering",visuals.poll("s1",uid,visual(uid)).get("status"));
        var v=settle(uid);
        assertEquals("completed",v.get("status"));assertEquals("agnes-video-2.5-flash",v.get("origin"));
        assertEquals("/api/agent/sessions/s1/visuals/"+uid+"/film",v.get("url"));
        assertEquals(240,frames(visuals.moviePath(UUID.fromString(uid))));
        try(var left=Files.list(dir)){assertTrue(left.noneMatch(f->f.getFileName().toString().matches("scene-.*|.*[.](part|caption|last)[.].*")));}
    }
    /** Agnes refused a real request this way: a busy moment must not cost the user the film. */
    @Test void aFullQueueIsWaitedForAndEachSceneIsSentOnce()throws Exception{
        visuals.agnesClip=(source,out)->clip(out,"5.184",false);
        var full=new IllegalStateException("Agnes video queue is full. No job started.");
        var sent=new ArrayList<String>();
        visuals.agnes=(path,body)->{throw full;};
        var made=visuals.video("s1","Editorial","auto","a protein",FINDING,Set.of(1));
        String uid=made.get("id").toString();
        assertEquals("queued",made.get("status"));
        visuals.agnes=(path,body)->{
            if(sent.size()==1&&visual(uid).get("jobs").equals(List.of()))throw full;// room for one scene only
            sent.add(((Map<?,?>)body).get("prompt").toString());return JSON.readTree("{\"video_id\":\"job"+sent.size()+"\"}");
        };
        assertEquals(List.of("job1"),visuals.poll("s1",uid,visual(uid)).get("jobs"));
        workspace.updateSession("s1",x->x.visuals.get(0).put("started",System.currentTimeMillis()-11*60_000L));// a paid scene is not dropped at ten minutes
        assertEquals(List.of("job1","job2"),visuals.poll("s1",uid,visual(uid)).get("jobs"));
        assertEquals(2,new HashSet<>(sent).size());assertEquals(0.25,spent,1e-9);
        visuals.agnes=(path,body)->JSON.readTree(DONE);
        visuals.poll("s1",uid,visual(uid));
        assertEquals("agnes-video-2.5-flash",settle(uid).get("origin"));
    }
    /** Seen live: one scene paid for, then "HTTP 429". Neither sending nor checking may drop it. */
    @Test void tooManyRequestsIsWaitedOut()throws Exception{
        visuals.agnesClip=(source,out)->clip(out,"5.184",false);
        String uid=hosted("auto");
        workspace.updateSession("s1",s->s.visuals.get(0).put("jobs",List.of("a")));
        visuals.agnes=(path,body)->{throw new IllegalStateException("Agnes request failed (HTTP 429).");};
        for(int i=0;i<30;i++)assertEquals("queued",visuals.poll("s1",uid,visual(uid)).get("status"));
        visuals.agnes=(path,body)->JSON.readTree("{\"video_id\":\"b\"}");
        assertEquals(List.of("a","b"),visuals.poll("s1",uid,visual(uid)).get("jobs"));
        visuals.agnes=(path,body)->{throw new IllegalStateException("Agnes request failed (HTTP 429).");};
        for(int i=0;i<30;i++)assertNotEquals("rendering",visuals.poll("s1",uid,visual(uid)).get("status"));
        replies(Map.of("a",DONE,"b",DONE));
        visuals.poll("s1",uid,visual(uid));
        assertEquals("agnes-video-2.5-flash",settle(uid).get("origin"));
    }
    @Test void thePageAsksOftenButAgnesIsAskedRarely()throws Exception{
        visuals.retryMs=60_000;
        String uid=hosted("auto");
        int[] calls={0};
        visuals.agnes=(path,body)->{calls[0]++;return JSON.readTree("{\"status\":\"processing\",\"progress\":30}");};
        for(int i=0;i<5;i++)assertEquals("generating",visuals.poll("s1",uid,visual(uid)).get("status"));
        assertEquals(2,calls[0]);// once per scene
    }
    @Test void aQueueThatStaysFullFallsBack()throws Exception{
        visuals.agnes=(path,body)->{throw new IllegalStateException("Agnes video queue is full. No job started.");};
        String uid=visuals.video("s1","Editorial","auto","a protein",FINDING,Set.of(1)).get("id").toString();
        workspace.updateSession("s1",s->s.visuals.get(0).put("started",System.currentTimeMillis()-11*60_000L));
        assertEquals("rendering",visuals.poll("s1",uid,visual(uid)).get("status"));
        visuals.poll("s1",uid,visual(uid));
        assertEquals("Syntheos citation card",settle(uid).get("origin"));
    }
    @Test void aShortSilentClipIsHeldToTenSeconds()throws Exception{
        Path a=dir.resolve("a.mp4"),b=dir.resolve("b.mp4"),out=dir.resolve("out.mp4");
        clip(a,"3",false);clip(b,"5",true);
        LocalVideo.join(a,b,FINDING,"[1]",true,out);
        assertEquals(240,frames(out));
    }
    @Test void aFailedAgnesSceneFallsBackToTheFreeService()throws Exception{
        String uid=hosted("auto");
        visuals.freeClip=(source,out)->clip(out,"5",false);
        replies(Map.of("a",DONE,"b","{\"status\":\"failed\"}"));
        visuals.poll("s1",uid,visual(uid));
        assertEquals("LTX Video · Lightricks",settle(uid).get("origin"));
        assertEquals(240,frames(visuals.moviePath(UUID.fromString(uid))));
    }
    @Test void withNothingOnlineThereIsStillATenSecondFilm()throws Exception{
        String uid=visuals.video("s1","Editorial","auto","a protein",FINDING,Set.of(1)).get("id").toString();
        var v=settle(uid);
        assertEquals("completed",v.get("status"));assertEquals("Syntheos citation card",v.get("origin"));
        assertEquals(240,frames(visuals.moviePath(UUID.fromString(uid))));
    }
    @Test void highQualityFailsRatherThanSwapInAFreeClip()throws Exception{
        visuals.freeClip=(source,out)->clip(out,"5",false);
        assertEquals("failed",visuals.video("s1","Editorial","hq","a protein",FINDING,Set.of(1)).get("status"));
        String uid=hosted("hq");
        replies(Map.of("a",DONE,"b",DONE));
        visuals.poll("s1",uid,visual(uid));
        assertEquals("failed",settle(uid).get("status"));
    }
    @Test void anOlderSingleClipVideoStillFinishes()throws Exception{
        String uid=hosted("auto");
        workspace.updateSession("s1",s->{var v=s.visuals.get(0);v.remove("jobs");v.put("job","a");});
        replies(Map.of("a",DONE));
        var v=visuals.poll("s1",uid,visual(uid));
        assertEquals("completed",v.get("status"));assertEquals("https://platform-outputs.agnes-ai.space/x.mp4",v.get("url"));
    }
    @Test void aStoryboardFilmIsTenSecondsAndACutOffFileIsRefused()throws Exception{
        Path board=dir.resolve("board.png"),out=dir.resolve("board.mp4"),cut=dir.resolve("cut.mp4");
        assertEquals(0,ffmpeg("-f","lavfi","-i","testsrc=size=1260x540","-frames:v","1",board.toString()));
        LocalVideo.storyboard(board,out);
        assertEquals(240,frames(out));
        clip(cut,"6",false);
        assertThrows(IOException.class,()->LocalVideo.publish(cut,dir.resolve("never.mp4")));
        assertFalse(Files.exists(dir.resolve("never.mp4")));
    }
    @Test void onlyAgnesHostsAreDownloaded(){
        assertTrue(HostedVideo.agnesMedia("https://platform-outputs.agnes-ai.space/videos/a.mp4"));
        for(String bad:List.of("http://platform-outputs.agnes-ai.space/a.mp4","https://agnes-ai.space.example.org/a","https://x@platform-outputs.agnes-ai.space/a","https://127.0.0.1/a","https://evilagnes-ai.space/a","not a url"))
            assertFalse(HostedVideo.agnesMedia(bad),bad);
    }
}
