package dev.litreview.service;

import dev.litreview.model.Paper;
import dev.litreview.web.ReviewController;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.*;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.util.*;
import org.springframework.web.multipart.MultipartFile;
import java.nio.file.Path;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** The one Add papers box: every file reaches the service for its type, and one bad file does not lose the rest. */
class AddPapersTest {
    @TempDir Path dir;
    private WorkspaceService workspace;
    private int queued;
    private final ExtendedModelMap model=new ExtendedModelMap();
    private final MockHttpSession session=new MockHttpSession();

    private List<Paper> add(String dois,boolean paired,String... files){
        workspace=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));
        var fetch=new DoiService(){@Override public List<Paper> fetch(String input){return DoiService.parseInput(input).stream().filter(DoiService::isDoi).map(d->new Paper("Title of "+d,"A","2024",d)).toList();}};
        var pdf=new PdfExtractionService(null){@Override public Paper process(Paper p,MultipartFile file)throws java.io.IOException{
            String text=new String(file.getBytes());if(text.isEmpty())throw new java.io.IOException("No readable PDF text.");
            p.setFullText(text);if(p.getDoi().isBlank())p.setDoi(text);return p;}};
        var enrich=new DoiContentService(null,null){@Override public void enrich(Paper p){}};
        var imports=new CorpusImportService(workspace,fetch,enrich){@Override public List<Seed> spreadsheet(byte[] b){return List.of(new Seed("S","2024","10.1000/sheet",""));}@Override public int start(List<Seed> seeds){queued+=seeds.size();return seeds.size();}};
        MultiValueMap<String,MultipartFile> uploads=new LinkedMultiValueMap<>();
        for(int i=0;i<files.length;i+=2)uploads.add("files",new MockMultipartFile("files",files[i],null,files[i+1].getBytes()));
        assertEquals("imports",new ReviewController(fetch,new BibService(),pdf,enrich,workspace,imports).add(dois,paired,uploads,session,model));
        return workspace.state().library;
    }
    @SuppressWarnings("unchecked") private List<String> problems(){return (List<String>)model.get("problems");}

    @Test void sortsAMixedDropByType(){
        var library=add("10.1000/typed",false,
            "refs.BIB","@article{a,title={From bib},doi={10.1000/bib}}",
            "refs.ris","TY  - JOUR\nTI  - From ris\nDO  - 10.1000/ris\nER  - \n",
            "list.txt","10.1000/txt","table.xlsx","x","paper.pdf","10.1000/pdf","notes.doc","x");
        assertEquals(Set.of("10.1000/typed","10.1000/bib","10.1000/ris","10.1000/txt","10.1000/pdf"),new HashSet<>(library.stream().map(Paper::getDoi).toList()));
        assertEquals(1,queued);
        assertEquals(1,problems().size());assertTrue(problems().get(0).startsWith("notes.doc was not added"));
    }
    @Test void aPdfJoinsTheReferenceWithItsDoi(){
        var library=add("10.1000/one 10.1000/two",false,"two.pdf","10.1000/two");
        assertEquals(2,library.size());
        Paper two=library.stream().filter(p->p.getDoi().equals("10.1000/two")).findFirst().orElseThrow();
        assertEquals("Title of 10.1000/two",two.getTitle());assertEquals("10.1000/two",two.getFullText());
        assertEquals(2,((List<?>)session.getAttribute("papers")).size());
    }
    @Test void pairedPdfsFollowTheOrderOfTheReferences(){
        var library=add("10.1000/one 10.1000/two",true,"a.pdf","text a","b.pdf","text b");
        assertEquals(List.of("text a","text b"),library.stream().map(Paper::getFullText).toList());
    }
    @Test void oneBadFileKeepsTheOthersAndSaysWhy(){
        var library=add("",false,"scan.pdf","","broken.bib","@article{","good.bib","@article{a,title={Good},doi={10.1000/good}}");
        assertTrue(library.stream().anyMatch(p->p.getTitle().equals("Good")));
        assertEquals(2,problems().size());
    }
    @Test void anEmptyFormAsksForSomething(){
        assertTrue(add("",false,"","").isEmpty());
        assertEquals(List.of("Add a DOI or a file to begin."),problems());
    }
}
