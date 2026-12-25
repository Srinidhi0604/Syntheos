package dev.litreview.web;
import dev.litreview.service.*;
import dev.litreview.model.*;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.ui.Model;
import java.util.*;

@Controller
public class CorpusController {
    private final CorpusImportService imports;private final WorkspaceService workspace;
    public CorpusController(CorpusImportService i,WorkspaceService w){imports=i;workspace=w;}
    @GetMapping("/imports")public String page(Model m){m.addAttribute("papers",workspace.state().library);return "imports";}
    @PostMapping("/imports")public String upload(@RequestParam(required=false) MultipartFile file,Model m){if(file==null||file.isEmpty()){m.addAttribute("message","Choose a spreadsheet to import.");m.addAttribute("papers",workspace.state().library);return "imports";}
        try{int count=imports.start(imports.spreadsheet(file.getBytes()));m.addAttribute("message",count+" papers queued. You can continue working while sources are retrieved.");}catch(Exception e){m.addAttribute("message","Import failed: "+e.getMessage());}m.addAttribute("papers",workspace.state().library);return "imports";}
    @PostMapping("/imports/retry")public String retry(){imports.retry();return "redirect:/imports";}
    @PostMapping("/imports/publishers")public String publishers(){imports.publishers();return "redirect:/imports";}
    @PostMapping("/imports/extract")public String extract(@RequestParam(required=false) String id,Model m){try{imports.extract(id);return "redirect:/imports";}catch(IllegalStateException e){m.addAttribute("message",e.getMessage());m.addAttribute("papers",workspace.state().library);return "imports";}}
    @PostMapping("/imports/reparse")public String reparse(){imports.reparse();return "redirect:/imports";}
    @PostMapping("/imports/resolve")public String resolve(){imports.resolveUnverified();return "redirect:/imports";}
    @GetMapping("/api/papers")@ResponseBody public List<Paper> papers(){return List.copyOf(workspace.state().library);}
    @GetMapping("/api/import-status")@ResponseBody public List<Map<String,Object>> status(){return workspace.state().library.stream().map(p->{Map<String,Object> row=new LinkedHashMap<>();row.put("id",p.getId());row.put("title",p.getTitle());row.put("doi",p.getDoi());row.put("metadataVerified",p.isMetadataVerified());row.put("abstractText",!p.getAbstractText().isBlank());row.put("conclusionText",!p.getConclusionText().isBlank());row.put("retrievalStatus",p.getRetrievalStatus());row.put("extractionMode",p.getExtractionMode());row.put("citationWarning",p.getCitationWarning());return row;}).toList();}
}
