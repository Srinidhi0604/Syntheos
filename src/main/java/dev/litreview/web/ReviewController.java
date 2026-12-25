package dev.litreview.web;

import dev.litreview.model.*;
import dev.litreview.service.*;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

@Controller
public class ReviewController {
    private final DoiService doiService; private final BibService bibService; private final PdfExtractionService pdfService; private final DoiContentService doiContentService; private final WorkspaceService workspace; private final CorpusImportService imports;
    public ReviewController(DoiService d,BibService b,PdfExtractionService p,DoiContentService c,WorkspaceService w,CorpusImportService i){doiService=d;bibService=b;pdfService=p;doiContentService=c;workspace=w;imports=i;}
    @SuppressWarnings("unchecked") private List<Paper> papers(HttpSession s){List<Paper> saved=(List<Paper>)s.getAttribute("papers");return saved==null?new ArrayList<>(workspace.state().library):saved;}
    @GetMapping(value="/app/compare",params="!added") public String home(Model m,HttpSession s){s.setAttribute("papers",new ArrayList<>(workspace.state().library));m.addAttribute("papers",papers(s));return "index";}
    /** Only the papers from the last upload; the CSV and .bib exports follow the same list. */
    @GetMapping(value="/app/compare",params="added") public String added(Model m,HttpSession s){m.addAttribute("papers",papers(s));m.addAttribute("added",true);return "index";}
    /** One box for everything: each file goes to the service for its type, whichever form field it came in. The two older addresses post here too. */
    @PostMapping({"/app/add-papers","/ingest","/imports"}) public String add(@RequestParam(required=false) String dois,@RequestParam(defaultValue="false") boolean paired,@RequestParam MultiValueMap<String,MultipartFile> uploads,HttpSession session,Model model){
        List<Paper> list=new ArrayList<>();List<MultipartFile> pdfs=new ArrayList<>();List<String> problems=new ArrayList<>();int queued=0;
        if(dois!=null&&!dois.isBlank()){list.addAll(doiService.fetch(dois));if(list.isEmpty())problems.add("No DOI was found in the text box. A DOI starts with 10. and contains a slash.");}
        for(MultipartFile file:uploads.values().stream().flatMap(List::stream).toList()){
            String name=Objects.toString(file.getOriginalFilename(),"");if(name.isBlank())continue;// a file field left empty
            try{
                List<Paper> found=null;
                switch(name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT)){
                    case "pdf" -> pdfs.add(file);
                    case "xlsx" -> queued+=imports.start(imports.spreadsheet(file.getBytes()));
                    case "bib" -> found=bibService.parse(text(file));
                    case "ris" -> found=LibraryController.parseRis(text(file));
                    case "txt" -> found=text(file).stripLeading().startsWith("@")?bibService.parse(text(file)):doiService.fetch(text(file));
                    default -> problems.add(name+" was not added. Use a PDF, .bib, .ris, .txt or .xlsx file.");
                }
                if(found!=null&&found.isEmpty())problems.add("No papers were found in "+name+".");
                if(found!=null)list.addAll(found);
            }catch(Exception e){problems.add(name+" could not be read: "+e.getMessage());}
        }
        int references=list.size();
        try{
            // shortcut: abstracts are looked up while the person waits, as /ingest always did; queue them when long reference lists are common
            for(int i=0;i<references;i++)if(!paired||i>=pdfs.size())doiContentService.enrich(list.get(i));
            if(!paired)workspace.importPapers(list);// so a PDF finds the reference that carries its DOI
            for(int i=0;i<pdfs.size();i++){
                boolean matched=paired&&i<references;
                Paper p=matched?list.get(i):new Paper("PDF paper "+(i+1),"—","—","");
                try{pdfService.process(p,pdfs.get(i));
                    workspace.state().library.stream().filter(old->!p.getDoi().isBlank()&&old.getDoi().equalsIgnoreCase(p.getDoi())).findFirst().ifPresent(old->{p.setTitle(old.getTitle());p.setAuthors(old.getAuthors());p.setYear(old.getYear());p.setMetadataVerified(old.isMetadataVerified());p.setOriginalBibtex(old.getOriginalBibtex());});
                }catch(Exception error){p.setRetrievalStatus("PDF processing failed: "+error.getMessage());problems.add(pdfs.get(i).getOriginalFilename()+" is listed, but its text could not be read: "+error.getMessage());}
                if(!matched){list.removeIf(x->!p.getDoi().isBlank()&&x.getDoi().equalsIgnoreCase(p.getDoi()));list.add(p);}
            }
            workspace.importPapers(list);
        }catch(Exception ex){problems.add("Could not finish this upload: "+ex.getMessage());}
        session.setAttribute("papers",list);
        List<String> done=new ArrayList<>();
        if(!list.isEmpty())done.add(count(list.size())+" added to your library.");
        if(queued>0)done.add(count(queued)+" queued from the spreadsheet. You can keep working while the sources are retrieved.");
        if(done.isEmpty()&&problems.isEmpty())problems.add("Add a DOI or a file to begin.");
        if(!done.isEmpty())model.addAttribute("message",String.join(" ",done));
        model.addAttribute("problems",problems);model.addAttribute("added",!list.isEmpty());
        model.addAttribute("papers",workspace.state().library);return "imports";
    }
    private static String text(MultipartFile file)throws java.io.IOException{return new String(file.getBytes(),StandardCharsets.UTF_8);}
    private static String count(int n){return n+(n==1?" paper":" papers");}
    @PostMapping("/save") public String save(@RequestParam Map<String,String> fields,HttpSession session){List<Paper> list=papers(session);if(list!=null)for(int i=0;i<list.size();i++){Paper p=list.get(i);p.setTitle(fields.getOrDefault("title_"+i,p.getTitle()));p.setAuthors(fields.getOrDefault("authors_"+i,p.getAuthors()));p.setYear(fields.getOrDefault("year_"+i,p.getYear()));for(int j=0;j<p.getInsights().size();j++)p.getInsights().get(j).setValue(fields.getOrDefault("insight_"+i+"_"+j,p.getInsights().get(j).getValue()));}if(list!=null)workspace.importPapers(list);return "redirect:/app/compare";}
    @GetMapping(value="/references.bib",produces="application/x-bibtex") @ResponseBody public ResponseEntity<String> bib(HttpSession s){String content=bibService.create(Optional.ofNullable(papers(s)).orElse(List.of()));return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"references.bib\"").body(content);}
    @GetMapping(value="/comparison.csv",produces="text/csv") @ResponseBody public ResponseEntity<String> csv(HttpSession s){StringBuilder b=new StringBuilder("Title,Authors,Year,DOI,Paper Abstract,Paper Conclusion,Abstract Focus,Conclusion,Key Contributions,Drawbacks / Gaps,Future Work\n");for(Paper p:Optional.ofNullable(papers(s)).orElse(List.of())){List<String> row=new ArrayList<>(List.of(p.getTitle(),p.getAuthors(),p.getYear(),p.getDoi(),p.getAbstractText(),p.getConclusionText()));for(int i=0;i<5;i++)row.add(i<p.getInsights().size()?p.getInsights().get(i).getValue():"");b.append(row.stream().map(ReviewController::csvCell).collect(Collectors.joining(","))).append("\n");}return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"comparison.csv\"").contentType(new MediaType("text","csv",StandardCharsets.UTF_8)).body(b.toString());}
    private static String csvCell(String s){return Csv.field(s);}
}
