package dev.litreview.web;

import dev.litreview.model.RunReport;
import dev.litreview.model.WorkspaceState.AgentSession;
import dev.litreview.research.AgnesApi;
import dev.litreview.service.WorkspaceService;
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
                         @RequestParam(defaultValue="Editorial") String style)throws Exception{
        var s=session(id);
        if(s.report==null||!Set.of("illustration","storyboard","video").contains(kind)||
            !Set.of("Editorial","Watercolor","Cutaway").contains(style))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var report=s.report;
        List<RunReport.Block> blocks=section==-2?List.of(report.headline):section==-1?report.abstractBlocks:report.sections.get(section).blocks;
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
            var task=AgnesApi.post("/videos",Map.of("model",VIDEO,"prompt",prompt+" Slow camera movement.","mode","text","seconds","5","size","720P","aspect_ratio","16:9","n",1));
            String job=task.path("video_id").asText("");
            if(!job.matches("[a-zA-Z0-9_-]{1,160}"))throw new IllegalStateException("Agnes returned no usable video ID.");
            v.put("job",job);v.put("status","queued");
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
        workspace.updateSession(id,x->x.visuals.add(v));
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
        String ffmpeg=System.getenv("SYNTHEOS_FFMPEG");
        Path binaries=Path.of("target","visual-runtime","imageio_ffmpeg","binaries");
        if(ffmpeg==null&&Files.isDirectory(binaries)){
            try(var files=Files.list(binaries)){
                ffmpeg=files.filter(f->f.getFileName().toString().matches("ffmpeg-[A-Za-z0-9_.-]+\\.exe"))
                    .findFirst().map(f->f.toAbsolutePath().toString()).orElse(null);
            }
        }
        if(ffmpeg==null)ffmpeg="ffmpeg";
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

    @GetMapping("/{uid}")
    public Object poll(@PathVariable String id,@PathVariable String uid)throws Exception{
        var v=visual(id,uid);
        if(!v.containsKey("job")||List.of("completed","failed").contains(v.get("status")))return v;
        var job=AgnesApi.send("/agnesapi?video_id="+v.get("job")+"&model_name="+VIDEO,null);
        String status=job.path("status").asText("queued");
        v.put("status",status);v.put("progress",job.path("progress").asInt());
        if(status.equals("completed"))v.put("url",media(job.path("url").asText("")));
        if(List.of("completed","failed").contains(status))
            workspace.updateSession(id,s->s.visuals.stream().filter(x->uid.equals(x.get("id"))).forEach(x->x.putAll(v)));
        return v;
    }
}
