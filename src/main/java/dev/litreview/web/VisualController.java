package dev.litreview.web;

import dev.litreview.model.RunReport;
import dev.litreview.model.WorkspaceState.AgentSession;
import dev.litreview.research.AgnesApi;
import dev.litreview.service.WorkspaceService;
import dev.litreview.service.LocalVideo;
import dev.litreview.service.HostedVideo;
import java.util.concurrent.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/agent/sessions/{id}/visuals")
public class VisualController {
    private final WorkspaceService workspace;
    private static final String VIDEO="agnes-video-2.5-flash";
    private static final Path DIR=Path.of("data","visuals");

    public VisualController(WorkspaceService workspace){this.workspace=workspace;}
    private AgentSession session(String id){
        return workspace.session(id).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND));
    }
    @ExceptionHandler(Exception.class)
    ResponseEntity<?> error(Exception e){
        if(e instanceof ResponseStatusException ex)return ResponseEntity.status(ex.getStatusCode()).body(Map.of("message","Unknown report or selection."));
        return ResponseEntity.status(502).body(Map.of("message",e instanceof IllegalStateException && e.getMessage()!=null && e.getMessage().startsWith("Agnes")?e.getMessage():"Visual unavailable. Your report is saved. Try again later."));
    }

    @PostMapping
    public Object create(@PathVariable String id,@RequestParam String kind,@RequestParam int section,@RequestParam int block,
                         @RequestParam(defaultValue="Editorial") String style,
                         @RequestParam(defaultValue="auto") String videoRoute,
                         @RequestParam(defaultValue="") String videoPrompt)throws Exception{
        var s=session(id);
        if(s.report==null||!Set.of("illustration","storyboard","video").contains(kind)||
            !Set.of("Editorial","Watercolor","Cutaway").contains(style))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var report=s.report;
        if(section< -2||section>=report.sections.size()||block< -1||(section==-2&&report.headline==null))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        List<RunReport.Block> blocks=section==-2?List.of(report.headline):section==-1?report.abstractBlocks:report.sections.get(section).blocks;
        if(block>=blocks.size())throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(block>=0)blocks=List.of(blocks.get(block));
        Set<Integer> refs=new LinkedHashSet<>();
        StringJoiner text=new StringJoiner(" ");
        for(var b:blocks){
            if(!b.cites.isEmpty()){refs.addAll(b.cites);text.add(b.text);}
            for(var row:b.rows)if(!row.cites.isEmpty()){refs.addAll(row.cites);text.add(String.join(" - ",row.cells));}
        }
        refs.removeIf(n->report.references.stream().noneMatch(r->r.number==n));
        String finding=text.toString().trim();
        if(refs.isEmpty()||finding.isBlank())throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String prompt=style+" conceptual science illustration. No text, statistics, data plots, medical advice or fabricated measurements. Preserve uncertainty. Depict only this cited material: "+finding.substring(0,Math.min(1400,finding.length()));
        Map<String,Object> v=new LinkedHashMap<>();
        String uid=UUID.randomUUID().toString();
        v.put("id",uid);v.put("kind",kind);v.put("finding",finding);v.put("cites",refs);v.put("style",style);
        if(kind.equals("video")){
            if(!Set.of("auto","free","local").contains(videoRoute)||videoPrompt.length()>600)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            String scene=videoPrompt.isBlank()?style+" conceptual visualization. "+finding.substring(0,Math.min(480,finding.length())):videoPrompt.strip();
            v.put("videoRoute",videoRoute);
            v.put("videoPrompt",scene);
            v.put("started",System.currentTimeMillis());
            v.put("status","queued");
            if(!videoRoute.equals("auto"))v.put("status","rendering");
            else try{
                var task=AgnesApi.post("/videos",Map.of("model",VIDEO,"prompt",scene,"mode","text","seconds","5","size","720P","aspect_ratio","16:9","n",1));
                String job=task.path("video_id").asText("");
                if(!job.matches("[a-zA-Z0-9_-]{1,160}"))throw new IllegalStateException("Agnes returned no usable video ID.");
                v.put("job",job);v.put("origin",VIDEO);
            }catch(java.io.IOException|IllegalStateException unavailable){
                v.put("status","rendering");
            }
        }else{
            if(kind.equals("storyboard"))prompt+=" Compose a coherent three-panel horizontal storyboard. Left: context. Middle: observation. Right: implication. Consistent subjects and palette, clear panel gutters.";
            var result=AgnesApi.post("/images/generations",Map.of("model","agnes-image-2.5-flash","prompt",prompt,"size","1K","ratio",kind.equals("storyboard")?"21:9":"16:9","return_base64",true,"extra_body",Map.of("response_format","b64_json"))).path("data").path(0);
            String encoded=result.path("b64_json").asText("");
            if(!encoded.isBlank()){
                byte[] bytes=Base64.getDecoder().decode(encoded.substring(encoded.indexOf(',')+1));
                if(bytes.length<16)throw new IllegalStateException();
                Files.createDirectories(DIR);Files.write(DIR.resolve(uid),bytes,StandardOpenOption.CREATE_NEW);
                v.put("url","/api/agent/sessions/"+id+"/visuals/"+uid+"/image");
            }else v.put("url",media(result.path("url").asText("")));
            v.put("status","completed");
        }
        workspace.updateSession(id,x->x.visuals.add(new LinkedHashMap<>(v)));
        if("rendering".equals(v.get("status")))schedule(id,uid);
        return v;
    }

    private String media(String url){
        if(!url.startsWith("https://"))throw new IllegalStateException("Agnes returned no media URL.");
        return url;
    }
    private Map<String,Object> visual(String id,String uid){
        return session(id).visuals.stream().filter(x->uid.equals(x.get("id"))).findFirst().orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND));
    }
    @GetMapping("/{uid}/image")
    public ResponseEntity<byte[]> image(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        visual(id,uid.toString());
        byte[] bytes=Files.readAllBytes(DIR.resolve(uid.toString()));
        return ResponseEntity.ok().contentType(bytes[0]==(byte)0xff?MediaType.IMAGE_JPEG:bytes[0]==82?MediaType.parseMediaType("image/webp"):MediaType.IMAGE_PNG).body(bytes);
    }
    @PostMapping("/{uid}/film")
    public Object film(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        var source=visual(id,uid.toString());
        Path input=DIR.resolve(uid.toString());
        if(!"storyboard".equals(source.get("kind"))||!Files.isRegularFile(input))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String ffmpeg=LocalVideo.encoder();
        String key=UUID.randomUUID().toString();
        Path output=DIR.resolve(key+".mp4");
        // Three timed cuts between the original panels.
        String filter="crop=w=trunc(iw/6)*2:h=ih:x=floor(t/2)*out_w:y=0,"
            +"scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:white,"
            +"setsar=1,fade=in:0:8:color=white,fade=out:136:8:color=white,format=yuv420p";
        Process encoder;
        try{
            encoder=new ProcessBuilder(ffmpeg,"-nostdin","-loglevel","error","-loop","1","-framerate","24",
                "-i",input.toString(),"-vf",filter,"-frames:v","144","-c:v","libx264","-threads","2",
                "-movflags","+faststart",output.toString()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        }catch(java.io.IOException e){throw new IllegalStateException("Agnes storyboard saved. Install FFmpeg to render a video.");}
        if(!encoder.waitFor(60,java.util.concurrent.TimeUnit.SECONDS)||encoder.exitValue()!=0){
            encoder.destroyForcibly();Files.deleteIfExists(output);throw new IllegalStateException();
        }
        var film=new LinkedHashMap<>(source);
        film.put("kind","video");film.put("id",key);film.put("origin","Locally rendered storyboard");
        film.put("url","/api/agent/sessions/"+id+"/visuals/"+key+"/film");
        workspace.updateSession(id,s->s.visuals.add(film));return film;
    }

    @GetMapping(value="/{uid}/film",produces="video/mp4")
    public org.springframework.core.io.Resource movie(@PathVariable String id,@PathVariable UUID uid){
        visual(id,uid.toString());
        return new org.springframework.core.io.FileSystemResource(DIR.resolve(uid+".mp4"));
    }

    private final Set<String> running=ConcurrentHashMap.newKeySet();
    private final ExecutorService worker=Executors.newSingleThreadExecutor(r->{
        Thread t=new Thread(r,"local-video");t.setDaemon(true);return t;
    });
    @jakarta.annotation.PreDestroy
    void stop(){worker.shutdownNow();}

    private void update(String id,String uid,Map<String,Object> values){
        workspace.updateSession(id,s->s.visuals.stream().filter(x->uid.equals(x.get("id"))).forEach(x->x.putAll(values)));
    }
    private void schedule(String id,String uid){
        if(!running.add(uid))return;
        worker.submit(()->{
            try{
                var v=visual(id,uid);
                if(!"rendering".equals(v.get("status")))return;
                String origin=null;
                String route=Objects.toString(v.get("videoRoute"),"local");
                if(!route.equals("local")&&v.get("videoPrompt") instanceof String prompt){
                    try{origin=HostedVideo.render(UUID.fromString(uid),prompt);}
                    catch(java.io.IOException unavailable){
                        System.getLogger("HostedVideo").log(System.Logger.Level.INFO,"Hosted video unavailable");
                    }
                }
                if(origin==null)origin=LocalVideo.render(UUID.fromString(uid).toString(),v.get("finding").toString(),
                    v.get("style").toString(),v.get("cites").toString(),route.equals("local"));
                update(id,uid,Map.of("status","completed","origin",origin,
                    "url","/api/agent/sessions/"+id+"/visuals/"+uid+"/film"));
            }catch(InterruptedException e){Thread.currentThread().interrupt();}
            catch(Exception e){update(id,uid,Map.of("status","failed"));}
            finally{running.remove(uid);}
        });
    }

    @PostMapping("/{uid}/retry")
    public synchronized Object retry(@PathVariable String id,@PathVariable UUID uid){
        var v=visual(id,uid.toString());
        if(!"video".equals(v.get("kind"))||!"failed".equals(v.get("status")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        update(id,uid.toString(),Map.of("status","rendering"));
        schedule(id,uid.toString());
        return visual(id,uid.toString());
    }

    @GetMapping("/{uid}")
    public Object poll(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        String key=uid.toString();
        var v=visual(id,key);
        if("rendering".equals(v.get("status"))){schedule(id,key);return v;}
        if(!v.containsKey("job")||List.of("completed","failed").contains(v.get("status")))return v;
        try{
            var job=AgnesApi.send("/agnesapi?video_id="+v.get("job")+"&model_name="+VIDEO,null);
            String status=job.path("status").asText("queued").toLowerCase(Locale.ROOT);
            if(status.equals("completed")){
                v.put("url",media(job.path("url").asText("")));
                v.put("status",status);update(id,key,v);return v;
            }
            long started=((Number)v.getOrDefault("started",0L)).longValue();
            if(!List.of("failed","cancelled","canceled","error","expired","rejected").contains(status)
                    &&System.currentTimeMillis()-started<600000L){
                if(v.containsKey("pollErrors")&&((Number)v.get("pollErrors")).intValue()!=0)
                    update(id,key,Map.of("pollErrors",0));
                v.put("status",status);v.put("progress",job.path("progress").asInt());return v;
            }
        }catch(java.io.IOException|IllegalStateException unavailable){
            int errors=((Number)v.getOrDefault("pollErrors",0)).intValue()+1;
            if(errors<3){update(id,key,Map.of("pollErrors",errors));return v;}
        }
        v.put("status","rendering");update(id,key,Map.of("status","rendering"));schedule(id,key);
        return v;
    }
}
