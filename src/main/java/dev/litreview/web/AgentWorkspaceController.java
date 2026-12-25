package dev.litreview.web;

import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import dev.litreview.research.ResearchMarkdown;
import dev.litreview.research.ResearchRun;
import dev.litreview.service.AiProvider;
import dev.litreview.service.BibService;
import dev.litreview.service.DoiService;
import dev.litreview.service.PdfExtractionService;
import dev.litreview.service.WorkspaceService;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

@Controller
public class AgentWorkspaceController {
    private final WorkspaceService workspace;
    private final PdfExtractionService pdf;
    private final BibService bib;
    private final DoiService dois;
    private final ResearchRun research;
    private final ProteinProjectController projects;
    private final jakarta.servlet.http.HttpServletRequest request;
    public AgentWorkspaceController(WorkspaceService workspace,PdfExtractionService pdf,BibService bib,DoiService dois,ResearchRun research,ProteinProjectController projects,jakarta.servlet.http.HttpServletRequest request){this.request=request;this.projects=projects;this.workspace=workspace;this.pdf=pdf;this.bib=bib;this.dois=dois;this.research=research;}

    /** One shell, three pages. The feature name decides the title, composer fields and which runs are listed. */
    @GetMapping({"/app/agent","/app/reports","/app/reviews"}) public String page(jakarta.servlet.http.HttpServletRequest request,org.springframework.ui.Model model){
        String path=request.getRequestURI().substring(request.getContextPath().length());
        model.addAttribute("feature",PAGES.entrySet().stream().filter(e->e.getValue().equals(path)).map(Map.Entry::getKey).findFirst().orElse("research"));
        String feature=(String)model.getAttribute("feature");
        model.addAllAttributes(COPY.get(feature));
        model.addAttribute("saved",feature.equals("report")?"/reports?saved=1":feature.equals("review")?"/reviews?saved=1":null);
        return "agent-workspace";
    }
    private static final Map<String,Map<String,Object>> COPY=Map.of(
        "research",copy("Research agent","Ask a research question about the evidence…","Begin with a research question","Search the literature, inspect the evidence, and open the report, table, or chart generated from your sources.",
            "Does sleep deprivation impair immune response in adults?","What affects the thermostability of proteins?"),
        "report",copy("Reports","What should this report answer?","Write a cited report","A report from a fresh search, or only from the papers you saved in your library.",
            "How well does eGFR slope work as a surrogate endpoint in kidney disease trials?","What biomarkers are associated with Lennox-Gastaut syndrome outcomes?"),
        "review",copy("Systematic reviews","State the review question…","Run a systematic review","Screen sources against your criteria, extract your columns, and get tables with counted findings.",
            "Does exercise reduce depressive symptoms in adolescents?","Is intermittent fasting better than calorie restriction for weight loss in adults?"));
    private static Map<String,Object> copy(String title,String placeholder,String heading,String blurb,String... examples){return Map.of("title",title,"placeholder",placeholder,"heading",heading,"blurb",blurb,"examples",List.of(examples));}
    private static final Map<String,String> PAGES=Map.of("research","/app/agent","report","/app/reports","review","/app/reviews");
    @GetMapping("/app/agent/{id}/report") public String print(@PathVariable String id,org.springframework.ui.Model model){var s=find(id);if(s.report==null)throw new ResponseStatusException(HttpStatus.NOT_FOUND,"This run has no report to print");model.addAttribute("run",s);model.addAttribute("back",PAGES.getOrDefault(s.kind,"/app/agent"));return "agent-report";}

    @GetMapping("/api/agent/sessions") @ResponseBody
    public List<Map<String,Object>> sessions(){return workspace.state().sessions.stream().filter(s->SignedIn.maySee(s,request)).map(s->{Map<String,Object> item=new LinkedHashMap<>();item.put("id",s.id);item.put("question",s.question);item.put("phase",s.phase);item.put("created",s.created);item.put("sourceCount",s.sources.size());item.put("kind",s.kind);item.put("labLinks",s.labLinks);return item;}).toList();}

    @GetMapping("/api/agent/sessions/{id}") @ResponseBody
    public WorkspaceState.AgentSession session(@PathVariable String id){return find(id);}



    @PostMapping("/api/agent/sessions/{id}/lab") @ResponseBody
    public Map<String,Boolean> lab(@PathVariable String id,@RequestParam java.util.UUID project,
                                    @RequestParam int stage,@RequestParam(defaultValue="true") boolean attach)
                                    throws java.io.IOException {
        if(stage<0||stage>4)throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        projects.read(project);
        String link=project+"/"+stage;
        find(id);
        if(!workspace.updateSession(id,s->{if(attach)s.labLinks.add(link);else s.labLinks.remove(link);}))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return Map.of("linked",attach);
    }

    @PostMapping(value="/api/agent/ask",consumes=MediaType.MULTIPART_FORM_DATA_VALUE) @ResponseBody
    public Map<String,String> ask(@RequestParam String question,@RequestParam(defaultValue="balanced") String mode,@RequestParam(defaultValue="research") String kind,@RequestParam(defaultValue="false") boolean useLibrary,@RequestParam(defaultValue="") String criteria,@RequestParam(defaultValue="") String columns,@RequestParam(name="files",required=false) List<MultipartFile> files){
        if(question==null||question.isBlank())throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Enter a research question");
        List<Paper> imported=new ArrayList<>();
        String notes="",owner=SignedIn.email(request);
        try {
            List<MultipartFile> pdfFiles=new ArrayList<>();
            if(files!=null)for(MultipartFile file:files)if(!file.isEmpty()){
                String name=Optional.ofNullable(file.getOriginalFilename()).orElse("upload").toLowerCase(Locale.ROOT);
                if(name.endsWith(".bib"))imported.addAll(bib.parse(new String(file.getBytes(),StandardCharsets.UTF_8)));
                else if(name.endsWith(".pdf"))pdfFiles.add(file);
                else if(name.endsWith(".md")){
                    if(!notes.isEmpty())throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Attach one notes (.md) file at a time");
                    if(file.getSize()>400_000)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"This notes file is too large");
                    if(owner.isEmpty())throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,"Sign in to attach notes, so only you can see them");
                    if(!AiProvider.notesAgnes().problem().isBlank())throw new ResponseStatusException(HttpStatus.CONFLICT,AiProvider.notesAgnes().problem());
                    notes=new String(file.getBytes(),StandardCharsets.UTF_8).trim();
                }
                else throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Attach PDF, BibTeX or notes (.md) files only");
            }
            for(int i=0;i<pdfFiles.size();i++){
                Paper paper=i<imported.size()?imported.get(i):new Paper("PDF paper "+(i+1),"Unknown authors","—","");
                pdf.process(paper,pdfFiles.get(i));
                if(!paper.getDoi().isBlank()&&!paper.isMetadataVerified()){
                    List<Paper> matches=dois.fetch(paper.getDoi());
                    if(!matches.isEmpty()&&matches.get(0).isMetadataVerified()){
                        Paper citation=matches.get(0);paper.setTitle(citation.getTitle());paper.setAuthors(citation.getAuthors());paper.setYear(citation.getYear());paper.setOriginalBibtex(citation.getOriginalBibtex());paper.setMetadataVerified(true);
                    }
                }
                if(i>=imported.size())imported.add(paper);
            }
            if(!imported.isEmpty())workspace.importPapers(imported);
        }catch(ResponseStatusException e){throw e;}catch(Exception e){throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Could not import attachment: "+e.getMessage(),e);}
        WorkspaceState.AgentSession session;
        try{session=notes.isEmpty()?research.start(question,mode,kind,useLibrary,criteria,columns):research.startFromNotes(question,mode.equals("fast")?"balanced":mode,kind,useLibrary,criteria,columns,owner,notes,"");}catch(IllegalArgumentException e){throw new ResponseStatusException(HttpStatus.BAD_REQUEST,e.getMessage());}
        return Map.of("id",session.id,"attached",String.valueOf(imported.size()));
    }

    @PostMapping("/api/agent/sessions/{id}/remove") @ResponseBody
    public Map<String,Boolean> remove(@PathVariable String id){find(id);workspace.removeSession(id);return Map.of("removed",true);}

    @GetMapping("/api/agent/sessions/{id}/report.md") @ResponseBody
    public ResponseEntity<String> report(@PathVariable String id){var s=find(id);return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"research-agent-report.md\"").contentType(MediaType.parseMediaType("text/markdown;charset=UTF-8")).body(ResearchMarkdown.report(s));}

    /** Starts gap finding for a finished Balanced or Deep session. */
    @PostMapping("/api/agent/sessions/{id}/gaps") @ResponseBody
    public Map<String,String> findGaps(@PathVariable String id){
        find(id);
        try{research.startGaps(id);}catch(IllegalStateException e){throw new ResponseStatusException(HttpStatus.CONFLICT,e.getMessage());}catch(NoSuchElementException e){throw new ResponseStatusException(HttpStatus.NOT_FOUND,e.getMessage());}
        return Map.of("gapStatus","queued");
    }

    @GetMapping("/api/agent/sessions/{id}/gaps.md") @ResponseBody
    public ResponseEntity<String> gaps(@PathVariable String id){var s=find(id);if(s.gaps.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"No research gaps for this session yet");return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"research-gaps.md\"").contentType(MediaType.parseMediaType("text/markdown;charset=UTF-8")).body(ResearchMarkdown.gaps(s));}

    /** The evidence table as shown on screen; ids limits it to the ticked rows. */
    @GetMapping("/api/agent/sessions/{id}/table.csv") @ResponseBody
    public ResponseEntity<String> table(@PathVariable String id,@RequestParam(required=false) List<String> ids){
        var s=find(id);
        List<String> columns=s.columns.isEmpty()?List.of("Abstract Focus","Conclusion","Drawbacks / Gaps","Future Work"):s.columns.stream().map(c->c.name).toList();
        StringBuilder out=new StringBuilder("Title,Authors,Year,DOI or ID,").append(columns.stream().map(AgentWorkspaceController::csv).collect(Collectors.joining(","))).append('\n');
        for(Paper p:s.sources){
            if(ids!=null&&!ids.contains(p.getId()))continue;
            List<String> row=new ArrayList<>(List.of(p.getTitle(),p.getAuthors(),p.getYear(),p.getCiteKey()));
            for(String field:columns)row.add(p.getInsights().stream().filter(i->i.getField().equals(field)&&!i.getEvidence().isBlank()).map(i->i.getValue()).findFirst().orElse("No mention found"));
            out.append(row.stream().map(AgentWorkspaceController::csv).collect(Collectors.joining(","))).append('\n');
        }
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"research-agent-table.csv\"").contentType(new MediaType("text","csv",StandardCharsets.UTF_8)).body(out.toString());
    }

    @GetMapping("/api/agent/sessions/{id}/references.bib") @ResponseBody
    public ResponseEntity<String> references(@PathVariable String id){var s=find(id);return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"references.bib\"").contentType(MediaType.parseMediaType("application/x-bibtex;charset=UTF-8")).body(bib.create(s.sources));}

    @PostMapping("/api/agent/sessions/{id}/decision")
    @ResponseBody public Object decide(@PathVariable String id,@RequestParam int index,@RequestParam String choice){
        var s=find(id);
        if(s.screenedPapers.isEmpty() && s.candidates.size()==s.decisions.size()){
            for(int i=0;i<s.candidates.size();i++){
                var candidate=s.candidates.get(i);
                if(!Objects.equals(candidate.title,s.decisions.get(i).title))throw new ResponseStatusException(HttpStatus.CONFLICT);
                Paper snapshot=s.sources.stream().filter(p->p.getTitle().equals(candidate.title)&&Objects.equals(p.getDoi(),candidate.doi)).findFirst().orElseGet(()->{
                    Paper p=new Paper(candidate.title,candidate.authors,candidate.year,candidate.doi);
                    p.setAbstractText(candidate.abstractText);p.setVenue(candidate.venue);p.setCitedBy(candidate.citedBy);return p;
                });
                s.screenedPapers.add(snapshot);
            }
        }
        if(index<0||index>=s.decisions.size()||s.screenedPapers.size()!=s.decisions.size()||
           !List.of("include","exclude","").contains(choice))throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        workspace.updateSession(id,x->{if(x.screenedPapers.isEmpty())x.screenedPapers=s.screenedPapers;
            x.decisions.get(index).override=choice;
            x.reportStale=x.decisions.stream().anyMatch(d->!d.override.isBlank());});
        return find(id);
    }
    @PostMapping("/api/agent/sessions/{id}/regenerate")
    @ResponseBody public Object regenerate(@PathVariable String id){
        find(id);
        try{return Map.of("id",research.regenerate(id).id);}
        catch(IllegalStateException e){throw new ResponseStatusException(HttpStatus.CONFLICT,"Select papers first");}
    }

    private WorkspaceState.AgentSession find(String id){return workspace.session(id).filter(s->SignedIn.maySee(s,request)).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Session not found"));}
    private static String csv(String value){return Csv.field(value);}
}
