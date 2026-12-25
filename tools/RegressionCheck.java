import dev.litreview.service.*;
import dev.litreview.model.*;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;

public class RegressionCheck {
    static void require(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    public static void main(String[] args)throws Exception{
        // Worker threads keep the JVM alive, so every exit is explicit: without this a failed assertion hangs CI instead of failing it.
        try{ run(args); }catch(Throwable failure){ failure.printStackTrace(); System.exit(1); }
    }
    static void run(String[] args)throws Exception{
        require(DoiService.parseInput("10.1002/test;2-G,10.1234/ending(x)").equals(List.of("10.1002/test;2-G","10.1234/ending(x)")),"DOI punctuation preserved");
        var llm=new LlmExtractionService();var pdf=new PdfExtractionService(llm);
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        try(var doc=new PDDocument()){
            var page=new PDPage();doc.addPage(page);try(var stream=new PDPageContentStream(doc,page)){
                stream.beginText();stream.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),11);stream.setLeading(16);stream.newLineAtOffset(45,750);
                for(String line:List.of("Example research paper","Abstract - We evaluate a new method on 20 datasets.","1 Introduction","This is the introduction, which must not leak into the abstract.","2 Results","Our method improves accuracy by 12 percent.","3 Limitations","Our study is limited to small datasets.","4 Future Work","Future work will study larger datasets.","V. Conclusion","The method improved measured accuracy across the evaluated datasets.","References","This bibliography must not appear in the conclusion.")){stream.showText(line);stream.newLine();}stream.endText();}
            doc.save(bytes);
        }
        Paper p=pdf.process(new Paper("PDF paper 1","Unknown","2026",""),bytes.toByteArray(),"example.pdf");
        require(p.getAbstractText().equals("We evaluate a new method on 20 datasets."),"Inline abstract boundary");
        require(p.getConclusionText().contains("improved measured accuracy"),"Roman numeral conclusion");
        require(!p.getConclusionText().contains("bibliography"),"Reference exclusion");
        require(p.getInsights().size()==5,"Five extraction fields");
        for(Insight field:p.getInsights())require(field.getEvidence().isBlank()||p.getFullText().replaceAll("\\s+"," ").contains(field.getEvidence()),"Exact evidence: "+field.getField());
        require(p.getInsights().get(3).getEvidence().contains("limited"),"Explicit limitation");
        require(p.getInsights().get(4).getEvidence().contains("Future work"),"Explicit future work");
        var workspace=new WorkspaceService(new DoiService(),new DoiContentService(pdf,llm),new dev.litreview.service.LibraryEvents());int before=workspace.state().library.size();workspace.importPapers(List.of(p));
        require(workspace.state().library.stream().anyMatch(x->x.getId().equals(p.getId())),"DOI-less PDFs persist");
        var reloaded=new WorkspaceService(new DoiService(),new DoiContentService(pdf,llm),new dev.litreview.service.LibraryEvents());require(reloaded.state().library.size()==before+1,"Library reload");
        Paper verified=new Paper("Title","Author","2024","10.1234/example");verified.setOriginalBibtex("@article{official,title={Title},doi={10.1234/example}}");require(new BibService().create(List.of(verified)).contains("title={Title}"),"Official BibTeX retained");
        var imports=new CorpusImportService(workspace,new DoiService(),new DoiContentService(pdf,llm));require(imports.spreadsheet(Files.readAllBytes(Path.of(args[0]))).size()==101,"All spreadsheet rows parsed");
        var report=workspace.report("Regression report");require(report.content.contains(p.getTitle()),"Report uses saved paper");
        var review=workspace.review("Regression review","Does it work?","Original experiments");workspace.screen(review.id,p.getDoi(),"include","Relevant original experiment");
        require(workspace.state().reviews.get(0).decisions.get(p.getDoi()).equals("include"),"Screening persists");
        var routine=workspace.routine("Regression routine","federated learning","weekly");workspace.toggleRoutine(routine.id);require(!workspace.state().routines.get(0).enabled,"Routine pause");
        var controller=new dev.litreview.web.ReviewController(new DoiService(),new BibService(),pdf,new DoiContentService(pdf,llm),workspace,imports);
        var session=session();controller.home(new org.springframework.ui.ExtendedModelMap(),session);
        controller.save(Map.of("insight_0_0","Reviewer corrected this field"),session);
        var newSession=session();controller.home(new org.springframework.ui.ExtendedModelMap(),newSession);
        require(controller.csv(newSession).getBody().contains("Reviewer corrected this field"),"Reviewer correction survives new session and CSV export");
        require(controller.bib(newSession).getBody().contains("@article"),"BibTeX in new session");
        ByteArrayOutputStream blank=new ByteArrayOutputStream();try(var doc=new PDDocument()){doc.addPage(new PDPage());doc.save(blank);}
        boolean needsOcr=false;try{pdf.process(new Paper(),blank.toByteArray(),"scan.pdf");}catch(IOException e){needsOcr=e.getMessage().contains("OCR");}require(needsOcr,"Scanned PDF gets actionable OCR status");
        // Retrying a paper with no conclusion must add what is missing without discarding stored data.
        Paper kept=new Paper("My corrected title","Author","2024","10.1234/retry");kept.setFullText("Stored full text from my PDF.");kept.setAbstractText("Stored abstract.");kept.setMetadataVerified(true);
        kept.setInsights(new ArrayList<>(List.of(new Insight("Abstract Focus","Reviewer note","Stored abstract.",kept.getDoi()))));workspace.importPapers(List.of(kept));
        var offlineDois=new DoiService(){@Override public List<Paper> fetch(String doi){return List.of();}@Override public Paper exactTitle(String title){return null;}};
        var offlineContent=new DoiContentService(pdf,llm){@Override public void enrich(Paper x){x.setAbstractText("Fetched abstract.");x.setFullText("Fetched full text.");x.setConclusionText("Fetched conclusion.");}};
        new CorpusImportService(workspace,offlineDois,offlineContent).retry();
        Paper after=null;for(int i=0;i<100;i++){after=workspace.state().library.stream().filter(x->x.getDoi().equals("10.1234/retry")).findFirst().orElseThrow();if(!after.getConclusionText().isBlank())break;Thread.sleep(50);}
        require(after.getConclusionText().equals("Fetched conclusion."),"Retry fills the missing conclusion");
        require(after.getId().equals(kept.getId()),"Retry keeps the paper id");
        require(after.getTitle().equals("My corrected title"),"Retry keeps the title");
        require(after.getFullText().equals("Stored full text from my PDF."),"Retry keeps full text");
        require(after.getAbstractText().equals("Stored abstract."),"Retry keeps the abstract");
        require(after.getInsights().size()==1&&after.getInsights().get(0).getValue().equals("Reviewer note"),"Retry keeps findings");
        System.out.println("PASS: PDF sections, five evidence fields, limitations/future work, DOI-less persistence, reload, official BibTeX, 101-row import, retry keeps stored data");
        System.exit(0); // retry starts non-daemon worker threads
    }
    static jakarta.servlet.http.HttpSession session(){var data=new HashMap<String,Object>();return (jakarta.servlet.http.HttpSession)java.lang.reflect.Proxy.newProxyInstance(RegressionCheck.class.getClassLoader(),new Class[]{jakarta.servlet.http.HttpSession.class},(proxy,method,args)->{switch(method.getName()){case "getAttribute":return data.get(args[0]);case "setAttribute":data.put((String)args[0],args[1]);return null;case "removeAttribute":return data.remove(args[0]);default:return null;}});}
}
