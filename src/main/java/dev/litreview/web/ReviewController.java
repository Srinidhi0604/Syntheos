package dev.litreview.web;

import dev.litreview.model.*;
import dev.litreview.service.*;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

@Controller
public class ReviewController {
    private final DoiService doiService; private final BibService bibService; private final PdfExtractionService pdfService; private final DoiContentService doiContentService; private final WorkspaceService workspace;
    public ReviewController(DoiService d,BibService b,PdfExtractionService p,DoiContentService c,WorkspaceService w){doiService=d;bibService=b;pdfService=p;doiContentService=c;workspace=w;}
    @SuppressWarnings("unchecked") private List<Paper> papers(HttpSession s){List<Paper> saved=(List<Paper>)s.getAttribute("papers");return saved==null?new ArrayList<>(workspace.state().library):saved;}
    @GetMapping("/ingest") public String home(Model m,HttpSession s){s.setAttribute("papers",new ArrayList<>(workspace.state().library));m.addAttribute("papers",papers(s));return "index";}
    @PostMapping("/ingest") public String ingest(@RequestParam(name="dois",required=false) String dois,@RequestParam(name="bib",required=false) MultipartFile bib,@RequestParam(name="pdfs",required=false) List<MultipartFile> pdfs,HttpSession session,Model model){
        List<Paper> list=new ArrayList<>();
        try {
            if(bib!=null&&!bib.isEmpty()) list.addAll(bibService.parse(new String(bib.getBytes(),StandardCharsets.UTF_8)));
            else if(dois!=null&&!dois.isBlank()) list.addAll(doiService.fetch(dois));
            for(int i=0;i<list.size();i++) if(pdfs==null||i>=pdfs.size()||pdfs.get(i).isEmpty()) doiContentService.enrich(list.get(i));
            if(pdfs!=null) for(int i=0;i<pdfs.size();i++) if(!pdfs.get(i).isEmpty()) {
                Paper p=i<list.size()?list.get(i):new Paper("PDF paper "+(i+1),"—","—","");
                try{pdfService.process(p,pdfs.get(i));
                    Paper extracted=p;workspace.state().library.stream().filter(old->!extracted.getDoi().isBlank()&&old.getDoi().equalsIgnoreCase(extracted.getDoi())).findFirst().ifPresent(old->{extracted.setTitle(old.getTitle());extracted.setAuthors(old.getAuthors());extracted.setYear(old.getYear());extracted.setMetadataVerified(old.isMetadataVerified());extracted.setOriginalBibtex(old.getOriginalBibtex());});
                }catch(Exception error){p.setRetrievalStatus("PDF processing failed: "+error.getMessage());}
                if(i>=list.size())list.add(p);
            }
            session.setAttribute("papers",list); workspace.importPapers(list);
            if(list.isEmpty()) model.addAttribute("error","Add DOIs, a BibTeX file, or PDFs to begin. For DOI lists, separate entries with a newline or comma.");
        } catch(Exception ex){model.addAttribute("error","Could not process this upload: "+ex.getMessage());session.setAttribute("papers",list);}
        model.addAttribute("papers",papers(session)); return "index";
    }
    @PostMapping("/save") public String save(@RequestParam Map<String,String> fields,HttpSession session){List<Paper> list=papers(session);if(list!=null)for(int i=0;i<list.size();i++){Paper p=list.get(i);p.setTitle(fields.getOrDefault("title_"+i,p.getTitle()));p.setAuthors(fields.getOrDefault("authors_"+i,p.getAuthors()));p.setYear(fields.getOrDefault("year_"+i,p.getYear()));for(int j=0;j<p.getInsights().size();j++)p.getInsights().get(j).setValue(fields.getOrDefault("insight_"+i+"_"+j,p.getInsights().get(j).getValue()));}if(list!=null)workspace.importPapers(list);return "redirect:/ingest";}
    @GetMapping(value="/references.bib",produces="application/x-bibtex") @ResponseBody public ResponseEntity<String> bib(HttpSession s){String content=bibService.create(Optional.ofNullable(papers(s)).orElse(List.of()));return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"references.bib\"").body(content);}
    @GetMapping(value="/comparison.csv",produces="text/csv") @ResponseBody public ResponseEntity<String> csv(HttpSession s){StringBuilder b=new StringBuilder("Title,Authors,Year,DOI,Paper Abstract,Paper Conclusion,Abstract Focus,Conclusion,Key Contributions,Drawbacks / Gaps,Future Work\n");for(Paper p:Optional.ofNullable(papers(s)).orElse(List.of())){List<String> row=new ArrayList<>(List.of(p.getTitle(),p.getAuthors(),p.getYear(),p.getDoi(),p.getAbstractText(),p.getConclusionText()));for(int i=0;i<5;i++)row.add(i<p.getInsights().size()?p.getInsights().get(i).getValue():"");b.append(row.stream().map(ReviewController::csvCell).collect(Collectors.joining(","))).append("\n");}return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"comparison.csv\"").contentType(new MediaType("text","csv",StandardCharsets.UTF_8)).body(b.toString());}
    private static String csvCell(String s){return "\""+(s==null?"":s.replace("\"","\"\"").replaceAll("[\\r\\n]+"," "))+"\"";}
}
