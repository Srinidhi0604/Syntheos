package dev.litreview.web;
import dev.litreview.service.*;
import dev.litreview.model.*;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.ui.Model;
import java.util.*;

@Controller
public class CorpusController {
    private final CorpusImportService imports;private final WorkspaceService workspace;
    public CorpusController(CorpusImportService i,WorkspaceService w){imports=i;workspace=w;}
    @GetMapping({"/app/add-papers","/imports","/ingest"})public String page(Model m){m.addAttribute("papers",workspace.state().library);return "imports";}
    @PostMapping("/imports/retry")public String retry(){imports.retry();return "redirect:/app/add-papers";}
    @PostMapping("/imports/publishers")public String publishers(){imports.publishers();return "redirect:/app/add-papers";}
    @PostMapping("/imports/extract")public String extract(@RequestParam(required=false) String id,Model m){try{imports.extract(id);return "redirect:/app/add-papers";}catch(IllegalStateException e){m.addAttribute("message",e.getMessage());m.addAttribute("papers",workspace.state().library);return "imports";}}
    @PostMapping("/imports/reparse")public String reparse(){imports.reparse();return "redirect:/app/add-papers";}
    @PostMapping("/imports/resolve")public String resolve(){imports.resolveUnverified();return "redirect:/app/add-papers";}
    @GetMapping("/api/papers")@ResponseBody public List<Paper> papers(){return List.copyOf(workspace.state().library);}
    @GetMapping("/api/import-status")@ResponseBody public List<Map<String,Object>> status(){return workspace.state().library.stream().map(p->{Map<String,Object> row=new LinkedHashMap<>();row.put("id",p.getId());row.put("title",p.getTitle());row.put("doi",p.getDoi());row.put("metadataVerified",p.isMetadataVerified());row.put("abstractText",!p.getAbstractText().isBlank());row.put("conclusionText",!p.getConclusionText().isBlank());row.put("retrievalStatus",p.getRetrievalStatus());row.put("extractionMode",p.getExtractionMode());row.put("citationWarning",p.getCitationWarning());return row;}).toList();}
}
