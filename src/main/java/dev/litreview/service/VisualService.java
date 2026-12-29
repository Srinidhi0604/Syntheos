package dev.litreview.service;

import dev.litreview.research.AgnesApi;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Service;

/** Report visuals: the Agnes image and video calls, the files under data/visuals, the local storyboard film and the background video worker.
 *  The controller validates requests and answers HTTP; everything that touches the network or disk lives here. */
@Service
public class VisualService {
    /** Flash is locked to 720P by the API; the full model also does 1080P, which is the hq route. Sizes, prices and limits: docs/agnes-models.md. */
    public static final String VIDEO="agnes-video-2.5-flash",VIDEO_HQ="agnes-video-2.5";
    private final WorkspaceService workspace;
    private final Path dir;
    private final JsonStore files=new JsonStore(new com.fasterxml.jackson.databind.ObjectMapper(),false);
    /** A queued Agnes job can wait a long time; give up on it only after this. */
    private static final long WAIT_MS=30*60_000L;
    private final Set<String> running=ConcurrentHashMap.newKeySet();
    private final ExecutorService worker=Executors.newSingleThreadExecutor(r->{Thread t=new Thread(r,"local-video");t.setDaemon(true);return t;});

    @org.springframework.beans.factory.annotation.Autowired public VisualService(WorkspaceService workspace){this(workspace,Path.of("data","visuals"));}
    VisualService(WorkspaceService workspace,Path dir){this.workspace=workspace;this.dir=dir;}
    @jakarta.annotation.PreDestroy void stop(){worker.shutdownNow();}

    /** A conceptual illustration or three-panel storyboard, saved to disk and recorded on the session. size is an Agnes tier: 1K, 2K, 3K or 4K. */
    public Map<String,Object> image(String sessionId,String kind,String style,String finding,Set<Integer> refs,String size)throws Exception{
        // Agnes' documented prompt order: subject and scene, style, lighting, composition, quality. The safety clauses are a trust boundary for a science tool, not style.
        String prompt="Subject and scene: depict only this cited material, with its uncertainty preserved: "+finding.substring(0,Math.min(1400,finding.length()))
            +" Style: "+style+" conceptual science illustration. Lighting: soft, even, natural. Composition: one clear focal subject with room around it. Quality: crisp, detailed, publication grade."
            +" No text, statistics, data plots, medical advice or fabricated measurements.";
        if(kind.equals("storyboard"))prompt+=" Compose a coherent three-panel horizontal storyboard. Left: context. Middle: observation. Right: implication. Consistent subjects and palette, clear panel gutters.";
        String uid=UUID.randomUUID().toString();
        Map<String,Object> v=base(uid,kind,finding,refs,style);
        v.put("size",size);
        Map<String,Object> extra=new LinkedHashMap<>();
        extra.put("response_format","b64_json");
        String earlier=sameStyleImage(sessionId,style);
        if(earlier!=null)extra.put("image",List.of(earlier));// the first 3 reference images are free; one keeps the palette across a session
        Map<String,Object> body=new LinkedHashMap<>();
        body.put("model","agnes-image-2.5-flash");body.put("prompt",prompt);body.put("size",size);body.put("ratio",kind.equals("storyboard")?"21:9":"16:9");
        body.put("return_base64",true);body.put("extra_body",extra);
        double cost=AgnesBudget.image(size);
        AgnesBudget.ensure(cost);
        var result=AgnesApi.post("/images/generations",body).path("data").path(0);
        AgnesBudget.charge(cost);
        String encoded=result.path("b64_json").asText("");
        if(!encoded.isBlank()){
            byte[] bytes=Base64.getDecoder().decode(encoded.substring(encoded.indexOf(',')+1));
            if(bytes.length<16)throw new IllegalStateException();
            files.writeBytes(dir.resolve(uid),bytes);
            v.put("url","/api/agent/sessions/"+sessionId+"/visuals/"+uid+"/image");
        }else v.put("url",media(result.path("url").asText("")));
        v.put("status","completed");
        return record(sessionId,uid,v);
    }

    /** The newest picture on this session in the same style, as a data URI for Agnes, or null. Agnes needs a public URL or a data URI; the app's own image URLs sit behind sign-in. */
    private String sameStyleImage(String sessionId,String style){
        try{
            var found=workspace.session(sessionId).map(s->{
                String last=null;
                for(var x:s.visuals)if(style.equals(x.get("style"))&&!"video".equals(x.get("kind"))&&x.get("id") instanceof String id&&Files.isRegularFile(dir.resolve(id)))last=id;
                return last;
            }).orElse(null);
            if(found==null)return null;
            byte[] bytes=Files.readAllBytes(dir.resolve(found));
            String type=bytes[0]==(byte)0xff?"image/jpeg":bytes[0]==82?"image/webp":"image/png";
            return "data:"+type+";base64,"+Base64.getEncoder().encodeToString(bytes);
        }catch(IOException|RuntimeException unreadable){return null;}// a missing reference only costs the shared palette
    }

    /** A short video of 4 to 12 seconds. auto: hosted by Agnes flash (720P), else rendered locally. hq: Agnes' full model at 1080P, with no silent fall back to the free renderer. free and local never call Agnes. */
    public Map<String,Object> video(String sessionId,String style,String route,String scene,String finding,Set<Integer> refs,int seconds)throws Exception{
        String uid=UUID.randomUUID().toString();
        Map<String,Object> v=base(uid,"video",finding,refs,style);
        boolean hq=route.equals("hq"),hosted=hq||route.equals("auto");
        v.put("videoRoute",route);v.put("videoPrompt",scene);v.put("started",System.currentTimeMillis());v.put("seconds",seconds);
        v.put("status",hosted?"queued":"rendering");
        if(hosted)try{
            String model=hq?VIDEO_HQ:VIDEO;
            double cost=AgnesBudget.video(model,seconds,hq?"1080P":"720P");
            AgnesBudget.ensure(cost);
            var task=AgnesApi.post("/videos",Map.of("model",model,"prompt",scene,"mode","text","seconds",String.valueOf(seconds),"size",hq?"1080P":"720P","aspect_ratio","16:9","n",1));
            String job=task.path("video_id").asText("");
            if(!job.matches("[a-zA-Z0-9_-]{1,160}"))throw new IllegalStateException("Agnes returned no usable video ID.");
            AgnesBudget.charge(cost);
            v.put("job",job);v.put("origin",model);v.put("model",model);
        }catch(IOException|IllegalStateException unavailable){
            if(hq){v.put("status","failed");v.put("message",String.valueOf(unavailable.getMessage()));}
            else{v.put("status","rendering");v.put("message",String.valueOf(unavailable.getMessage()));}// say why Agnes was skipped, e.g. its video queue is full
        }
        return record(sessionId,uid,v);
    }

    private static Map<String,Object> base(String uid,String kind,String finding,Set<Integer> refs,String style){
        Map<String,Object> v=new LinkedHashMap<>();
        v.put("id",uid);v.put("kind",kind);v.put("finding",finding);v.put("cites",refs);v.put("style",style);
        return v;
    }
    private Map<String,Object> record(String sessionId,String uid,Map<String,Object> v){
        workspace.updateSession(sessionId,x->x.visuals.add(new LinkedHashMap<>(v)));
        if("rendering".equals(v.get("status")))schedule(sessionId,uid);
        return v;
    }
    private static String media(String url){
        if(!url.startsWith("https://"))throw new IllegalStateException("Agnes returned no media URL.");
        return url;
    }

    public byte[] imageBytes(UUID uid)throws IOException{return Files.readAllBytes(dir.resolve(uid.toString()));}
    public Path moviePath(UUID uid){return dir.resolve(uid+".mp4");}

    /** Turns a saved storyboard into a three-cut film with FFmpeg and records it on the session. */
    public Map<String,Object> film(String sessionId,Map<String,Object> source,UUID uid)throws Exception{
        Path input=dir.resolve(uid.toString());
        if(!"storyboard".equals(source.get("kind"))||!Files.isRegularFile(input))return null;
        String ffmpeg=LocalVideo.encoder();
        String key=UUID.randomUUID().toString();
        Path output=dir.resolve(key+".mp4");
        // Three timed cuts between the original panels.
        String filter="crop=w=trunc(iw/6)*2:h=ih:x=floor(t/2)*out_w:y=0,"
            +"scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:white,"
            +"setsar=1,fade=in:0:8:color=white,fade=out:136:8:color=white,format=yuv420p";
        Process encoder;
        try{
            encoder=new ProcessBuilder(ffmpeg,"-nostdin","-loglevel","error","-loop","1","-framerate","24",
                "-i",input.toString(),"-vf",filter,"-frames:v","144","-c:v","libx264","-threads","2",
                "-movflags","+faststart",output.toString()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        }catch(IOException e){throw new IllegalStateException("Agnes storyboard saved. Install FFmpeg to render a video.");}
        if(!encoder.waitFor(60,TimeUnit.SECONDS)||encoder.exitValue()!=0){
            encoder.destroyForcibly();Files.deleteIfExists(output);throw new IllegalStateException();
        }
        var film=new LinkedHashMap<>(source);
        film.put("kind","video");film.put("id",key);film.put("origin","Locally rendered storyboard");
        film.put("url","/api/agent/sessions/"+sessionId+"/visuals/"+key+"/film");
        workspace.updateSession(sessionId,s->s.visuals.add(film));
        return film;
    }

    public void update(String id,String uid,Map<String,Object> values){
        workspace.updateSession(id,s->s.visuals.stream().filter(x->uid.equals(x.get("id"))).forEach(x->x.putAll(values)));
    }
    public void schedule(String id,String uid){
        if(!running.add(uid))return;
        worker.submit(()->{
            try{
                var v=workspace.session(id).flatMap(s->s.visuals.stream().filter(x->uid.equals(x.get("id"))).findFirst()).orElse(null);
                if(v==null||!"rendering".equals(v.get("status")))return;
                String origin=null;
                String route=Objects.toString(v.get("videoRoute"),"local");
                if(!route.equals("local")&&v.get("videoPrompt") instanceof String prompt){
                    try{origin=HostedVideo.render(UUID.fromString(uid),prompt);}
                    catch(IOException unavailable){System.getLogger("HostedVideo").log(System.Logger.Level.INFO,"Hosted video unavailable");}
                }
                if(origin==null)origin=LocalVideo.render(UUID.fromString(uid).toString(),v.get("finding").toString(),
                    v.get("style").toString(),v.get("cites").toString(),route.equals("local"));
                update(id,uid,Map.of("status","completed","origin",origin,"url","/api/agent/sessions/"+id+"/visuals/"+uid+"/film"));
            }catch(InterruptedException e){Thread.currentThread().interrupt();}
            catch(Exception e){update(id,uid,Map.of("status","failed"));}
            finally{running.remove(uid);}
        });
    }

    /** Brings a hosted video's status up to date from Agnes; returns the visual to show. */
    public Map<String,Object> poll(String id,String key,Map<String,Object> v)throws Exception{
        if("rendering".equals(v.get("status"))){schedule(id,key);return v;}
        if(!v.containsKey("job")||List.of("completed","failed").contains(v.get("status")))return v;
        try{
            var job=AgnesApi.send("/agnesapi?video_id="+v.get("job")+"&model_name="+v.getOrDefault("model",VIDEO),null);
            String status=job.path("status").asText("queued").toLowerCase(Locale.ROOT);
            if(status.equals("completed")){
                v.put("url",media(job.path("url").asText("")));
                v.put("status",status);update(id,key,v);return v;
            }
            long started=((Number)v.getOrDefault("started",0L)).longValue();
            if(!List.of("failed","cancelled","canceled","error","expired","rejected").contains(status)
                    &&System.currentTimeMillis()-started<WAIT_MS){
                if(v.containsKey("pollErrors")&&((Number)v.get("pollErrors")).intValue()!=0)update(id,key,Map.of("pollErrors",0));
                v.put("status",status);v.put("progress",job.path("progress").asInt());return v;
            }
        }catch(IOException|IllegalStateException unavailable){
            int errors=((Number)v.getOrDefault("pollErrors",0)).intValue()+1;
            if(errors<10){update(id,key,Map.of("pollErrors",errors));return v;}
        }
        if("hq".equals(v.get("videoRoute"))){v.put("status","failed");update(id,key,Map.of("status","failed"));return v;}// the user asked for 1080P: say it failed, don't swap in a 512x704 clip
        v.put("status","rendering");update(id,key,Map.of("status","rendering"));schedule(id,key);
        return v;
    }
}
