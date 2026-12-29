package dev.litreview.web;

import dev.litreview.model.*;
import dev.litreview.service.*;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import jakarta.servlet.http.HttpSession;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

@Controller
public class LibraryController {
    private static final System.Logger LOG=System.getLogger(LibraryController.class.getName());
    private final WorkspaceService workspace;private final BibService bib;private final PdfExtractionService pdf;private final CorpusImportService imports;private final ZoteroImportService zotero;private final LibraryEvents events;private final SemanticDuplicateService semantic;
    private final dev.litreview.service.LibraryJobs jobs;
    public LibraryController(WorkspaceService workspace,BibService bib,PdfExtractionService pdf,CorpusImportService imports,ZoteroImportService zotero,LibraryEvents events,SemanticDuplicateService semantic,dev.litreview.service.LibraryJobs jobs){this.jobs=jobs;this.workspace=workspace;this.bib=bib;this.pdf=pdf;this.imports=imports;this.zotero=zotero;this.events=events;this.semantic=semantic;}
    @ExceptionHandler(IllegalArgumentException.class)@ResponseBody public ResponseEntity<Map<String,String>> badInput(IllegalArgumentException ex){return ResponseEntity.badRequest().body(Map.of("message",Objects.toString(ex.getMessage(),"Invalid input")));}
    @GetMapping("/app/library")public String page(){return "library-workspace";}
    @GetMapping("/api/library")@ResponseBody public Map<String,Object> data(){WorkspaceState s=workspace.state();return Map.of("papers",s.library.stream().map(this::summary).toList(),"deleted",s.deletedPapers.stream().map(this::summary).toList(),"collections",s.collections,"duplicates",workspace.duplicatePairs().stream().map(pair->pair.stream().map(this::summary).toList()).toList(),"duplicateDecisions",s.duplicateDecisions,"institutionResolver",s.institutionResolver);}
    @GetMapping("/api/library/papers/{id}")@ResponseBody public Paper paper(@PathVariable String id){return workspace.paper(id).orElseThrow();}
    @PostMapping("/api/library/action")@ResponseBody public Map<String,Object> action(@RequestBody Map<String,Object> input){String op=str(input,"operation"),id=str(input,"id"),name=str(input,"name");List<String> ids=ids(input);String redirect="",shareUrl="";
        switch(op){
            case "createCollection" -> {var c=workspace.createCollection(name);id=c.id;}
            case "shareCollection" -> {var c=workspace.shareCollection(id);shareUrl="/shared/"+c.shareToken;}
            case "stopSharing" -> workspace.stopSharing(id);
            case "institutionResolver" -> workspace.setInstitutionResolver(str(input,"url"));
            case "renameCollection" -> workspace.renameCollection(id,name);
            case "deleteCollection" -> workspace.deleteCollection(id);
            case "addToCollection" -> workspace.assignCollection(id,ids,true);
            case "removeFromCollection" -> workspace.assignCollection(id,ids,false);
            case "tag" -> workspace.tagPapers(ids,name,true);
            case "untag" -> workspace.tagPapers(ids,name,false);
            case "delete" -> workspace.deletePapers(ids);
            case "restore" -> {for(String paperId:ids)workspace.restorePaper(paperId);}
            case "merge" -> workspace.mergePapers(str(input,"keepId"),str(input,"mergeId"));
            case "keepBoth" -> workspace.keepBoth(str(input,"keepId"),str(input,"mergeId"));
            case "markDuplicate" -> workspace.recordDuplicateDecision(str(input,"keepId"),str(input,"mergeId"),true,"Marked by reviewer","Human review");
            case "report" -> {workspace.reportSelected(str(input,"question"),ids);redirect="/reports?saved=1";}
            case "review" -> {workspace.reviewSelected(name,str(input,"question"),ids);redirect="/reviews?saved=1";}
            case "extract" -> {for(String paperId:ids)imports.extract(paperId);redirect="/app/compare";}
            default -> throw new IllegalArgumentException("Unknown library action");
        }return Map.of("ok",true,"id",id,"redirect",redirect,"shareUrl",shareUrl);
    }
    @PostMapping("/api/library/zotero/connect")@ResponseBody public Map<String,Object> zoteroConnect(@RequestBody Map<String,Object> input,HttpSession session)throws Exception{boolean local=Boolean.parseBoolean(str(input,"local"));String userId=str(input,"userId"),key=str(input,"apiKey");List<Paper> papers=zotero.fetch(userId,key,local);session.setAttribute("zoteroUserId",userId);session.setAttribute("zoteroKey",key);session.setAttribute("zoteroLocal",local);queueImported(papers);syncZoteroPdfs(papers,userId,key,local);return Map.of("imported",papers.size(),"mode",local?"desktop":"cloud");}
    @PostMapping("/api/library/zotero/sync")@ResponseBody public Map<String,Object> zoteroSync(HttpSession session)throws Exception{Object local=session.getAttribute("zoteroLocal");if(local==null)throw new IllegalArgumentException("Connect Zotero first");String userId=Objects.toString(session.getAttribute("zoteroUserId"),""),key=Objects.toString(session.getAttribute("zoteroKey"),"");List<Paper> papers=zotero.fetch(userId,key,(boolean)local);queueImported(papers);syncZoteroPdfs(papers,userId,key,(boolean)local);return Map.of("imported",papers.size());}
    @PostMapping("/api/library/zotero/disconnect")@ResponseBody public Map<String,Object> zoteroDisconnect(HttpSession session){for(String key:List.of("zoteroUserId","zoteroKey","zoteroLocal"))session.removeAttribute(key);return Map.of("ok",true);}
    @GetMapping("/api/library/zotero/status")@ResponseBody public Map<String,Object> zoteroStatus(HttpSession session){return Map.of("connected",session.getAttribute("zoteroLocal")!=null,"mode",Boolean.TRUE.equals(session.getAttribute("zoteroLocal"))?"desktop":"cloud");}
    @PostMapping("/api/library/duplicates/scan")@ResponseBody public Map<String,Object> scanDuplicates(){return semantic.scan();}
    @PostMapping(value="/api/library/papers/{id}/pdf",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)@ResponseBody public Map<String,Object> attachPdf(@PathVariable String id,@RequestParam MultipartFile file)throws Exception{if(file.isEmpty()||!Objects.toString(file.getOriginalFilename(),"").toLowerCase(Locale.ROOT).endsWith(".pdf"))throw new IllegalArgumentException("Choose a PDF file");if(!workspace.workOnPaper(id,true,p->pdf.process(p,file)))throw new IllegalArgumentException("This paper is no longer in your library, so the PDF was not attached.");return Map.of("ok",true,"availability",availability(paper(id)));}
    @GetMapping("/shared/{token}")public String sharedPage(@PathVariable String token){workspace.sharedCollection(token);return "shared-library";}
    @GetMapping("/api/shared/{token}")@ResponseBody public Map<String,Object> sharedData(@PathVariable String token){var c=workspace.sharedCollection(token);return Map.of("name",c.name,"papers",workspace.sharedPapers(token).stream().map(this::summary).toList(),"comments",workspace.sharedComments(token));}
    @GetMapping(value="/api/shared/{token}/events",produces=MediaType.TEXT_EVENT_STREAM_VALUE)@ResponseBody public SseEmitter sharedEvents(@PathVariable String token){workspace.sharedCollection(token);return events.subscribe();}
    @PostMapping("/api/shared/{token}/action")@ResponseBody public Map<String,Object> sharedAction(@PathVariable String token,@RequestBody Map<String,Object> input){String op=str(input,"operation"),paperId=str(input,"paperId");switch(op){case "comment" -> workspace.sharedComment(token,paperId,str(input,"author"),str(input,"text"));case "tag" -> workspace.sharedTag(token,paperId,str(input,"tag"),true);case "untag" -> workspace.sharedTag(token,paperId,str(input,"tag"),false);default -> throw new IllegalArgumentException("Unknown shared action");}return Map.of("ok",true);}
    @PostMapping(value="/api/library/import",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)@ResponseBody public Map<String,Object> upload(@RequestParam(name="dois",required=false) String doiText,@RequestParam(required=false) List<MultipartFile> files)throws Exception{List<Paper> papers=new ArrayList<>();if(doiText!=null)for(String doi:doiText.split("[,;\\s]+")){String id=dev.litreview.service.DoiService.stripResolver(doi);if(!dev.litreview.service.DoiService.isDoi(id))continue;
            // Re-importing a known DOI queues its stored paper: a placeholder would overwrite the title, authors and year through importPapers.
            papers.add(workspace.library().stream().filter(x->dev.litreview.service.DoiService.normalise(x.getDoi()).equals(dev.litreview.service.DoiService.normalise(id))).findFirst()
                .orElseGet(()->new Paper("Retrieving "+id,"Unknown authors","",id)));}
        if(files!=null)for(MultipartFile file:files)if(!file.isEmpty()){String name=Objects.toString(file.getOriginalFilename(),"").toLowerCase(Locale.ROOT);if(name.endsWith(".bib"))papers.addAll(bib.parse(new String(file.getBytes(),StandardCharsets.UTF_8)));else if(name.endsWith(".ris"))papers.addAll(parseRis(new String(file.getBytes(),StandardCharsets.UTF_8)));else if(name.endsWith(".pdf")){Paper p=new Paper("PDF paper","Unknown authors","","");pdf.process(p,file);papers.add(p);}else throw new IllegalArgumentException("Use PDF, BibTeX, or RIS files.");}
        if(papers.size()>500)throw new IllegalArgumentException("Import up to 500 papers at a time.");queueImported(papers);return Map.of("imported",papers.size());}
    private void queueImported(List<Paper> papers){for(Paper p:papers)if(!p.getDoi().isBlank())p.setRetrievalStatus("Queued for metadata and open full text");workspace.importPapers(papers);imports.enrichImported(papers.stream().filter(p->!p.getDoi().isBlank()).map(Paper::getId).distinct().toList());}
    private void syncZoteroPdfs(List<Paper> papers,String userId,String key,boolean local){jobs.runZoteroPdfs(()->{for(Paper reference:papers)try{String id=reference.getId();if(workspace.paper(id).filter(p->p.getFullText().isBlank()).isEmpty())continue;byte[] bytes=zotero.attachedPdf(reference,userId,key,local);if(bytes==null)continue;workspace.workOnPaper(id,false,p->{if(p.getFullText().isBlank())pdf.process(p,bytes,"Zotero attached PDF");});}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"Zotero PDF attach failed: "+e);}});}
    // A large filtered selection can exceed the HTTP request-line limit.
    @PostMapping(value="/api/library/export",consumes=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> exportSelection(@RequestParam(defaultValue="bib") String format,
                                                  @RequestBody List<String> ids) {
        if (ids.isEmpty()) throw new IllegalArgumentException("Select at least one paper.");
        return export(format,ids);
    }
    @GetMapping("/api/library/export")public ResponseEntity<String> export(@RequestParam(defaultValue="bib") String format,@RequestParam(required=false) List<String> ids){Set<String> selection=ids==null?Set.of():new HashSet<>(ids);List<Paper> papers=workspace.library().stream().filter(p->selection.isEmpty()||selection.contains(p.getId())).toList();if(format.equals("bib"))return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"library.bib\"").contentType(MediaType.parseMediaType("application/x-bibtex;charset=UTF-8")).body(bib.create(papers));StringBuilder csv=new StringBuilder("Title,Authors,Year,DOI,Tags,Content availability\n");for(Paper p:papers)csv.append(row(p.getTitle())).append(',').append(row(p.getAuthors())).append(',').append(row(p.getYear())).append(',').append(row(p.getDoi())).append(',').append(row(String.join("; ",p.getTags()))).append(',').append(row(availability(p))).append('\n');return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"library.csv\"").contentType(MediaType.parseMediaType("text/csv;charset=UTF-8")).body(csv.toString());}
    private String row(String s){return Csv.field(s);}
    private String str(Map<String,Object> map,String key){return Objects.toString(map.get(key),"");}
    private List<String> ids(Map<String,Object> map){Object raw=map.get("ids");if(!(raw instanceof List<?> list))return List.of();return list.stream().map(Object::toString).toList();}
    private String availability(Paper p){return !p.getFullText().isBlank()?"Full text available":!p.getAbstractText().isBlank()?"Abstract only":"Metadata only";}
    private Map<String,Object> summary(Paper p){Map<String,Object> m=new LinkedHashMap<>();m.put("id",p.getId());m.put("title",p.getTitle());m.put("authors",p.getAuthors());m.put("year",p.getYear());m.put("doi",p.getDoi());m.put("tags",p.getTags());m.put("availability",availability(p));m.put("status",p.getRetrievalStatus());m.put("abstract",p.getAbstractText());return m;}
    static List<Paper> parseRis(String text){List<Paper> out=new ArrayList<>();String title="",year="",doi="";List<String> authors=new ArrayList<>();for(String line:text.split("\\R")){if(line.length()<6||!line.substring(2,6).equals("  - "))continue;String code=line.substring(0,2),value=line.substring(6).trim();switch(code){case "TI","T1" -> title=value;case "AU","A1" -> authors.add(value);case "PY","Y1" -> year=value.replaceAll("[^0-9].*","");case "DO" -> doi=dev.litreview.service.DoiService.stripResolver(value);case "ER" -> {out.add(new Paper(title.isBlank()?"Untitled paper":title,String.join(" and ",authors),year,doi));title="";year="";doi="";authors.clear();}}}return out;}
}
