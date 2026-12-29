package dev.litreview.web;

import dev.litreview.model.RunReport;
import dev.litreview.model.WorkspaceState.AgentSession;
import dev.litreview.service.VisualService;
import dev.litreview.service.WorkspaceService;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/agent/sessions/{id}/visuals")
public class VisualController {
    private final WorkspaceService workspace;
    private final VisualService visuals;
    private final jakarta.servlet.http.HttpServletRequest request;

    public VisualController(WorkspaceService workspace,VisualService visuals,jakarta.servlet.http.HttpServletRequest request){this.workspace=workspace;this.visuals=visuals;this.request=request;}
    private AgentSession session(String id){
        return workspace.session(id).filter(s->SignedIn.maySee(s,request)).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND));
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
                         @RequestParam(defaultValue="") String videoPrompt,
                         @RequestParam(defaultValue="2K") String size,
                         @RequestParam(defaultValue="8") int seconds)throws Exception{
        var s=session(id);
        if(s.report==null||!Set.of("illustration","storyboard","video").contains(kind)||
            !Set.of("Editorial","Watercolor","Cutaway").contains(style))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Set<Integer> refs=new LinkedHashSet<>();
        String finding=citedText(s.report,section,block,refs);
        if(refs.isEmpty()||finding.isBlank())throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(!kind.equals("video")){
            if(!Set.of("1K","2K","3K","4K").contains(size))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            return visuals.image(id,kind,style,finding,refs,size);
        }
        // 4 to 12 seconds is what Agnes documents for both video models.
        if(!Set.of("auto","hq","free","local").contains(videoRoute)||videoPrompt.length()>600||seconds<4||seconds>12)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String scene=videoPrompt.isBlank()?style+" conceptual visualization. "+finding.substring(0,Math.min(480,finding.length())):videoPrompt.strip();
        return visuals.video(id,style,videoRoute,scene,finding,refs,seconds);
    }

    /** The cited text of the chosen report part (section -2 headline, -1 abstract, else a section; block -1 for all blocks), filling refs with the reference numbers it cites. */
    private String citedText(RunReport report,int section,int block,Set<Integer> refs){
        if(section< -2||section>=report.sections.size()||block< -1||(section==-2&&report.headline==null))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        List<RunReport.Block> blocks=section==-2?List.of(report.headline):section==-1?report.abstractBlocks:report.sections.get(section).blocks;
        if(block>=blocks.size())throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if(block>=0)blocks=List.of(blocks.get(block));
        StringJoiner text=new StringJoiner(" ");
        for(var b:blocks){
            if(!b.cites.isEmpty()){refs.addAll(b.cites);text.add(b.text);}
            for(var row:b.rows)if(!row.cites.isEmpty()){refs.addAll(row.cites);text.add(String.join(" - ",row.cells));}
        }
        refs.removeIf(n->report.references.stream().noneMatch(r->r.number==n));
        return text.toString().trim();
    }

    private Map<String,Object> visual(String id,String uid){
        return session(id).visuals.stream().filter(x->uid.equals(x.get("id"))).findFirst().orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND));
    }
    @GetMapping("/{uid}/image")
    public ResponseEntity<byte[]> image(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        visual(id,uid.toString());
        byte[] bytes=visuals.imageBytes(uid);
        return ResponseEntity.ok().contentType(bytes[0]==(byte)0xff?MediaType.IMAGE_JPEG:bytes[0]==82?MediaType.parseMediaType("image/webp"):MediaType.IMAGE_PNG).body(bytes);
    }
    @PostMapping("/{uid}/film")
    public Object film(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        var film=visuals.film(id,visual(id,uid.toString()),uid);
        if(film==null)throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return film;
    }
    @GetMapping(value="/{uid}/film",produces="video/mp4")
    public org.springframework.core.io.Resource movie(@PathVariable String id,@PathVariable UUID uid){
        visual(id,uid.toString());
        return new org.springframework.core.io.FileSystemResource(visuals.moviePath(uid));
    }

    @PostMapping("/{uid}/retry")
    public synchronized Object retry(@PathVariable String id,@PathVariable UUID uid){
        var v=visual(id,uid.toString());
        if(!"video".equals(v.get("kind"))||!"failed".equals(v.get("status")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        visuals.update(id,uid.toString(),Map.of("status","rendering"));
        visuals.schedule(id,uid.toString());
        return visual(id,uid.toString());
    }

    @GetMapping("/{uid}")
    public Object poll(@PathVariable String id,@PathVariable UUID uid)throws Exception{
        return visuals.poll(id,uid.toString(),visual(id,uid.toString()));
    }
}
