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
    /** How long to keep asking a full queue for a place, and how often. With one scene accepted and paid for, the other gets WAIT_MS. */
    private static final long QUEUE_MS=10*60_000L;
    long retryMs=10_000L;
    /** The last answer for each hosted video. The page asks every two seconds, and passing all of that on earned a 429. */
    private record Answer(long at,Map<String,Object> visual){}
    private final Map<String,Answer> answers=new ConcurrentHashMap<>();
    private final Set<String> running=ConcurrentHashMap.newKeySet();
    /** The outside services and the spend ledger, replaceable in tests. */
    interface Agnes{com.fasterxml.jackson.databind.JsonNode send(String path,Object body)throws Exception;}
    interface Clip{void write(String source,Path out)throws IOException,InterruptedException;}
    java.util.function.DoubleConsumer charge=AgnesBudget::charge;
    Agnes agnes=AgnesApi::send;
    Clip agnesClip=HostedVideo::fetchAgnes,freeClip=HostedVideo::render;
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

    /** A 10-second video of two joined scenes. auto: hosted by Agnes flash (720P), else the free service, else a citation card. hq: Agnes' full model at 1080P, with no silent fall back to the free renderer. free and local never call Agnes. */
    public Map<String,Object> video(String sessionId,String style,String route,String scene,String finding,Set<Integer> refs)throws Exception{
        String uid=UUID.randomUUID().toString();
        Map<String,Object> v=base(uid,"video",finding,refs,style);
        boolean hq=route.equals("hq"),hosted=hq||route.equals("auto");
        v.put("videoRoute",route);v.put("videoPrompt",scene);v.put("started",System.currentTimeMillis());v.put("seconds",LocalVideo.SECONDS);
        v.put("status",hosted?"queued":"rendering");
        if(hosted){
            v.put("model",hq?VIDEO_HQ:VIDEO);v.put("jobs",List.of());
            try{submit(v);}
            catch(IOException|IllegalStateException unavailable){giveUp(v,unavailable.getMessage());}
        }
        return record(sessionId,uid,v);
    }
    /** Sends the scenes Agnes has not accepted yet. A full queue is not a failure: the missing scenes wait for a later poll. */
    private void submit(Map<String,Object> v)throws Exception{
        String model=v.get("model").toString(),size=model.equals(VIDEO_HQ)?"1080P":"720P";
        double cost=AgnesBudget.video(model,SCENE_SECONDS,size);
        List<String> prompts=scenes(v.get("videoPrompt").toString()),jobs=new ArrayList<>(jobs(v));
        v.put("lastTry",System.currentTimeMillis());
        AgnesBudget.ensure(cost*(prompts.size()-jobs.size()));// both scenes or neither: one alone is not a film
        while(jobs.size()<prompts.size()){
            com.fasterxml.jackson.databind.JsonNode task;
            try{task=agnes.send("/v1/videos",Map.of("model",model,"prompt",prompts.get(jobs.size()),"mode","text","seconds",String.valueOf(SCENE_SECONDS),"size",size,"aspect_ratio","16:9","n",1));}
            catch(IllegalStateException e){if(busy(e))return;throw e;}
            String job=task.path("video_id").asText("");
            if(!job.matches("[a-zA-Z0-9_-]{1,160}"))throw new IllegalStateException("Agnes returned no usable video ID.");
            jobs.add(job);v.put("jobs",List.copyOf(jobs));
            charge.accept(cost);
        }
    }
    /** Agnes took nothing and charged nothing: its queue is full or it wants fewer requests. */
    private static boolean busy(Exception e){return String.valueOf(e.getMessage()).matches(".*(queue is full|HTTP 429).*");}
    private static void giveUp(Map<String,Object> v,String why){
        v.put("status","hq".equals(v.get("videoRoute"))?"failed":"rendering");
        v.put("message",String.valueOf(why));// say why Agnes was skipped
    }
    /** Videos made before the two-scene films hold one job and play straight from its URL. */
    private static List<String> jobs(Map<String,Object> v){
        return v.get("jobs") instanceof List<?> many?many.stream().map(String::valueOf).toList():v.containsKey("job")?List.of(v.get("job").toString()):List.of();
    }
    private static final int SCENE_SECONDS=5;
    private static List<String> scenes(String prompt){
        return List.of(prompt+" Opening shot: wide view, slow push in.",prompt+" Closing shot: close-up of the key detail, same subject and palette.");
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

    /** Turns a saved storyboard into a 10-second, three-cut film with FFmpeg and records it on the session. */
    public Map<String,Object> film(String sessionId,Map<String,Object> source,UUID uid)throws Exception{
        Path input=dir.resolve(uid.toString());
        if(!"storyboard".equals(source.get("kind"))||!Files.isRegularFile(input))return null;
        String key=UUID.randomUUID().toString();
        try{LocalVideo.storyboard(input,moviePath(UUID.fromString(key)));}
        catch(IOException e){throw new IllegalStateException("Agnes storyboard saved. Install FFmpeg to render a video.");}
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
                String origin=render(UUID.fromString(uid),v);
                update(id,uid,Map.of("status","completed","seconds",LocalVideo.SECONDS,"origin",origin,"url","/api/agent/sessions/"+id+"/visuals/"+uid+"/film"));
            }catch(InterruptedException e){Thread.currentThread().interrupt();}
            catch(Exception e){update(id,uid,Map.of("status","failed"));}
            finally{running.remove(uid);answers.remove(uid);}
        });
    }

    /** Writes the finished film for one video and returns who made the footage. */
    private String render(UUID uid,Map<String,Object> v)throws Exception{
        Files.createDirectories(dir);
        Path output=moviePath(uid);
        String route=Objects.toString(v.get("videoRoute"),"local"),finding=v.get("finding").toString(),cites=v.get("cites").toString();
        boolean hq=route.equals("hq");
        if(v.get("clips") instanceof Map<?,?> clips&&v.get("jobs") instanceof List<?> jobs)
            try{
                join(jobs.stream().map(j->String.valueOf(clips.get(j))).toList(),agnesClip,finding,cites,hq,output);
                return String.valueOf(v.get("model"));
            }catch(IOException unavailable){
                if(hq)throw unavailable;
                System.getLogger("VisualService").log(System.Logger.Level.WARNING,"Agnes clips could not be joined: "+unavailable.getMessage());
            }
        if(!route.equals("local")&&v.get("videoPrompt") instanceof String prompt)
            try{join(scenes(prompt),freeClip,finding,cites,false,output);return "LTX Video · Lightricks";}
            catch(IOException unavailable){System.getLogger("HostedVideo").log(System.Logger.Level.INFO,"Hosted video unavailable");}
        if(route.equals("local")&&LocalVideo.wanReady())
            try{
                String prompt=v.get("style")+" science documentary, slow camera glide, cinematic light, conceptual illustration of "+finding.substring(0,Math.min(480,finding.length()));
                join(scenes(prompt),LocalVideo::wan,finding,cites,false,output);return "Wan 2.1 T2V 1.3B";
            }catch(IOException unavailable){System.getLogger("LocalVideo").log(System.Logger.Level.WARNING,"Wan unavailable. Rendering citation card.");}
        LocalVideo.card(finding,cites,output);
        return "Syntheos citation card";
    }
    private void join(List<String> sources,Clip clip,String finding,String cites,boolean hd,Path output)throws IOException,InterruptedException{
        List<Path> parts=new ArrayList<>();
        try{
            for(String source:sources){
                Path part=Files.createTempFile(dir,"scene-",".avi");// FFmpeg reads the real type from the bytes; Wan needs this name
                parts.add(part);clip.write(source,part);
            }
            LocalVideo.join(parts.get(0),parts.get(1),finding,cites,hd,output);
        }finally{for(Path part:parts)Files.deleteIfExists(part);}
    }

    private Map<String,Object> waitForPlace(String id,String key,Map<String,Object> seen)throws Exception{
        if(!running.add(key))return seen;// another tab is asking: a second request would pay twice
        try{
            var v=workspace.session(id).flatMap(s->s.visuals.stream().filter(x->key.equals(x.get("id"))).findFirst()).orElse(seen);
            long now=System.currentTimeMillis();
            if(!"queued".equals(v.get("status"))||jobs(v).size()>=2||now-((Number)v.getOrDefault("lastTry",0L)).longValue()<retryMs)return v;
            if(now-((Number)v.get("started")).longValue()>(jobs(v).isEmpty()?QUEUE_MS:WAIT_MS))giveUp(v,"Agnes video queue stayed full.");
            else try{submit(v);if(jobs(v).size()==2)v.put("started",now);}// the render gets its own full wait
            catch(IOException|IllegalStateException unavailable){giveUp(v,unavailable.getMessage());}
            update(id,key,v);
            return v;// a video that gave up is "rendering" now, and the next poll starts the free renderer
        }finally{running.remove(key);}
    }

    /** Brings a hosted video's status up to date from Agnes; returns the visual to show. */
    public Map<String,Object> poll(String id,String key,Map<String,Object> v)throws Exception{
        if("rendering".equals(v.get("status"))){schedule(id,key);return v;}
        if(List.of("completed","failed").contains(v.get("status")))return v;
        if(v.get("jobs") instanceof List<?> sent&&sent.size()<2)return waitForPlace(id,key,v);
        List<String> jobs=jobs(v);
        if(jobs.isEmpty())return v;
        long asked=System.currentTimeMillis();
        Answer last=answers.get(key);
        if(last!=null&&asked-last.at()<retryMs)return last.visual();
        answers.put(key,new Answer(asked,v));
        try{
            Map<String,Object> clips=new LinkedHashMap<>();
            if(v.get("clips") instanceof Map<?,?> saved)saved.forEach((k,x)->clips.put(String.valueOf(k),x));
            boolean dead=false;int progress=0;
            for(String each:jobs){
                if(clips.containsKey(each)){progress+=100;continue;}
                var job=agnes.send("/agnesapi?video_id="+each+"&model_name="+v.getOrDefault("model",VIDEO),null);
                String status=job.path("status").asText("queued").toLowerCase(Locale.ROOT);
                if(status.equals("completed")){clips.put(each,media(job.path("url").asText("")));progress+=100;}
                else{dead|=List.of("failed","cancelled","canceled","error","expired","rejected").contains(status);progress+=job.path("progress").asInt();}
            }
            if(clips.size()==jobs.size()){
                if(v.containsKey("job")){v.put("url",clips.get(jobs.get(0)));v.put("status","completed");update(id,key,v);return v;}
                v.put("clips",clips);v.put("status","rendering");
                update(id,key,Map.of("clips",clips,"status","rendering"));schedule(id,key);
                return v;
            }
            long started=((Number)v.getOrDefault("started",0L)).longValue();
            if(!dead&&System.currentTimeMillis()-started<WAIT_MS){
                if(v.containsKey("pollErrors")&&((Number)v.get("pollErrors")).intValue()!=0)update(id,key,Map.of("pollErrors",0));
                v.put("status","generating");v.put("progress",progress/jobs.size());return v;
            }
        }catch(IOException|IllegalStateException unavailable){
            if(busy(unavailable)&&asked-((Number)v.getOrDefault("started",0L)).longValue()<WAIT_MS)return v;
            int errors=((Number)v.getOrDefault("pollErrors",0)).intValue()+1;
            if(errors<10){update(id,key,Map.of("pollErrors",errors));return v;}
        }
        if("hq".equals(v.get("videoRoute"))){v.put("status","failed");update(id,key,Map.of("status","failed"));return v;}// the user asked for 1080P: say it failed, don't swap in a 512x704 clip
        v.put("status","rendering");update(id,key,Map.of("status","rendering"));schedule(id,key);
        return v;
    }
}
