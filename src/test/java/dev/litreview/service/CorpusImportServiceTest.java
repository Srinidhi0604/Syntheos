package dev.litreview.service;

import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import static org.junit.jupiter.api.Assertions.*;

class CorpusImportServiceTest {
    private static byte[] xlsx(String sheetRows,String sharedStrings)throws IOException{
        var out=new ByteArrayOutputStream();
        try(var zip=new ZipOutputStream(out)){
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));zip.write(("<worksheet><sheetData>"+sheetRows+"</sheetData></worksheet>").getBytes());zip.closeEntry();
            if(sharedStrings!=null){zip.putNextEntry(new ZipEntry("xl/sharedStrings.xml"));zip.write(("<sst>"+sharedStrings+"</sst>").getBytes());zip.closeEntry();}
        }
        return out.toByteArray();
    }
    private final CorpusImportService service=new CorpusImportService(null,null,null);

    @TempDir Path dir;
    /** Imports one tagged paper, makes {@code edit} while its metadata lookup is still running, and returns the library once the lookup has finished. */
    private List<Paper> editedDuringALookup(BiConsumer<WorkspaceService,String> edit)throws Exception{
        var started=new CountDownLatch(1);var release=new CountDownLatch(1);var finished=new CountDownLatch(1);
        var w=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json")){
            @Override public boolean workOnPaper(String id,boolean overwrite,PaperWork work)throws Exception{try{return super.workOnPaper(id,overwrite,work);}finally{finished.countDown();}}};
        var lookup=new DoiService(){@Override public List<Paper> fetch(String input){var p=new Paper("Official title","Official authors","2024",input);p.setMetadataVerified(true);return List.of(p);}};
        var slow=new DoiContentService(null,null){@Override public void enrich(Paper p){started.countDown();try{release.await(5,TimeUnit.SECONDS);}catch(InterruptedException e){throw new IllegalStateException(e);}p.setAbstractText("Found abstract.");p.setRetrievalStatus("Abstract available");}};
        var paper=new Paper("Imported title","X","2024","10.1234/a");paper.getTags().add("kept");w.importPapers(List.of(paper));
        String id=w.state().library.get(0).getId();
        new CorpusImportService(w,lookup,slow).enrichImported(List.of(id));
        try{assertTrue(started.await(5,TimeUnit.SECONDS));edit.accept(w,id);}finally{release.countDown();}
        assertTrue(finished.await(5,TimeUnit.SECONDS));
        return w.state().library;
    }
    @Test void aLookupFillsInAnImportedPaper()throws Exception{
        var p=editedDuringALookup((w,id)->{}).get(0);
        assertEquals("Official title",p.getTitle());assertTrue(p.isMetadataVerified());assertEquals("Found abstract.",p.getAbstractText());assertEquals("Abstract available",p.getRetrievalStatus());assertEquals(List.of("kept"),p.getTags());
    }
    @Test void aPaperDeletedWhileAJobRunsDoesNotComeBack()throws Exception{
        assertTrue(editedDuringALookup(WorkspaceService::remove).isEmpty());
    }
    @Test void aTagRemovedWhileAJobRunsStaysRemoved()throws Exception{
        var p=editedDuringALookup((w,id)->w.tagPapers(List.of(id),"kept",false)).get(0);
        assertEquals(List.of(),p.getTags());assertEquals("Found abstract.",p.getAbstractText());
    }
    @Test void anEditDuringAJobIsNotOverwritten()throws Exception{
        var p=editedDuringALookup((w,id)->w.updatePaper(id,x->x.setTitle("Reviewer's title"))).get(0);
        assertEquals("Reviewer's title",p.getTitle());assertEquals("Official authors",p.getAuthors(),"fields nobody touched still get the lookup's values");
    }
    @Test void explainsAWorkbookWithoutItsSharedStringsPart()throws Exception{
        byte[] book=xlsx("<row><c r=\"A1\" t=\"s\"><v>0</v></c></row>",null);
        var e=assertThrows(IOException.class,()->service.spreadsheet(book));
        assertTrue(e.getMessage().contains("shared-strings"));
    }
    @Test void explainsASharedStringCellWithANonNumericIndex()throws Exception{
        byte[] book=xlsx("<row><c r=\"A1\" t=\"s\"><v>abc</v></c></row>","<si><t>x</t></si>");
        var e=assertThrows(IOException.class,()->service.spreadsheet(book));
        assertTrue(e.getMessage().contains("cannot interpret"));
    }
    @Test void readsAWellFormedWorkbook()throws Exception{
        byte[] book=xlsx("<row><c r=\"C1\" t=\"s\"><v>0</v></c><c r=\"E1\" t=\"s\"><v>1</v></c></row><row><c r=\"C2\" t=\"s\"><v>2</v></c><c r=\"E2\" t=\"s\"><v>3</v></c></row>","<si><t>Paper Title</t></si><si><t>DOI</t></si><si><t>A study</t></si><si><t>10.1234/abc</t></si>");
        var seeds=service.spreadsheet(book);
        assertEquals(1,seeds.size());
        assertEquals("10.1234/abc",seeds.get(0).doi());
        assertEquals("A study",seeds.get(0).title());
    }
}
