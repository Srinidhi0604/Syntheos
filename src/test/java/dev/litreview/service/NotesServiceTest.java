package dev.litreview.service;

import dev.litreview.model.Note;
import org.apache.pdfbox.pdmodel.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.zip.*;
import javax.imageio.ImageIO;
import static org.junit.jupiter.api.Assertions.*;

class NotesServiceTest {
    @TempDir Path dir;
    private WorkspaceService workspace;
    private NotesService notes;
    private int readings;
    private boolean quick;
    private Exception refusal;

    @BeforeEach void open(){
        workspace=new WorkspaceService(new DoiService(),null,new LibraryEvents(),dir.resolve("workspace.json"));
        notes=new NotesService(workspace,dir.resolve("notes"),new NoteReader(dir.resolve("allowance.json"),URI.create("http://127.0.0.1:1/"),"key",Instant::now){
            @Override Reading read(List<Note.Page> pages,List<byte[]> images,int attempt)throws Later,Failed{
                readings++;
                if(refusal instanceof Failed f)throw f;
                if(refusal instanceof Later l)throw l;
                return new Reading("## Page 1\n\nHypothesis: R175H lowers the thermal stability of p53.",
                    List.of(new Note.Part("hypothesis","R175H lowers the thermal stability of p53."),new Note.Part("protein","p533"),new Note.Part("variant","R175H")),"gemini-3.8-flash",quick);
            }
        });
    }
    @AfterEach void close(){notes.stop();}

    @Test void portableCopySurvivesRestartAndKeepsReviewPrivate() throws Exception {
        String owner="author@example.org", teammate="reader@example.org";
        var n=done(notes.create(owner,List.of(file("one.png",png(500,700,true)),
                file("two.png",png(600,800,true)),file("three.png",png(700,900,true)))));
        var id=UUID.fromString(n.id);
        assertThrows(IllegalStateException.class,()->notes.bundle(owner,id,n.revision));
        var reviewed=notes.confirm(owner,id,n.revision,true);
        assertThrows(ConcurrentModificationException.class,()->notes.bundle(owner,id,n.revision));
        assertThrows(NoSuchElementException.class,()->notes.bundle(teammate,id,reviewed.revision));
        var zip=notes.bundle(owner,id,reviewed.revision);
        var copy=notes.importBundle(teammate,new java.io.ByteArrayInputStream(zip));
        assertNotEquals(n.id,copy.id);
        assertEquals(1,readings);
        notes.stop();
        notes=new NotesService(workspace,dir.resolve("notes"),new NoteReader(dir.resolve("limits"),
                URI.create("http://127.0.0.1:1/"),"",Instant::now));
        var loaded=notes.find(teammate,UUID.fromString(copy.id));
        assertFalse(loaded.confirmed);
        assertEquals(n.text,loaded.text);
        assertEquals(n.parts.size(),loaded.parts.size());
        assertEquals(List.of(500,600,700),loaded.pages.stream().map(p->p.width).toList());
        assertThrows(NoSuchElementException.class,()->notes.page(owner,UUID.fromString(copy.id),1));
        for(int i=1;i<=3;i++)assertTrue(notes.page(teammate,UUID.fromString(copy.id),i).length>0);
    }

    @Test void bundledUbiquitinNotebookMatchesDepositedCoordinatesOffline() throws Exception {
        var input=getClass().getResourceAsStream("/shared-notes/ubiquitin-1ubq.zip");
        assertNotNull(input);
        var copy=notes.importBundle("b@example.org",input);
        assertEquals(3,copy.pages.size());
        assertEquals(3,copy.text.lines().filter(line->line.startsWith("Diagram:")).count());
        assertTrue(copy.text.contains("PDB 1UBQ") && copy.text.contains("10.1016/0022-2836(87)90679-6"));
        assertEquals(List.of("protein","hypothesis","test"),copy.parts.stream().map(p->p.kind).toList());
        assertEquals(0,readings);
        assertFalse(copy.confirmed);

        // Protein Lab takes an ATOM mean per residue, then equal weights across a span.
        var b=new TreeMap<Integer,DoubleSummaryStatistics>();
        try(var pdb=getClass().getResourceAsStream("/static/data/pdb/1UBQ.pdb")){
            assertNotNull(pdb);
            new String(pdb.readAllBytes(),java.nio.charset.StandardCharsets.US_ASCII).lines()
                .filter(l->l.startsWith("ATOM  ") && l.charAt(21)=='A' && " A1".indexOf(l.charAt(16))>=0)
                .forEach(l->b.computeIfAbsent(Integer.parseInt(l.substring(22,26).trim()),k->new DoubleSummaryStatistics())
                        .accept(Double.parseDouble(l.substring(60,66))));
        }
        assertEquals(76,b.size());
        for(var range:List.of(new int[]{23,34},new int[]{73,76})){
            double mean=b.subMap(range[0],true,range[1],true).values().stream()
                    .mapToDouble(DoubleSummaryStatistics::getAverage).average().orElseThrow();
            assertTrue(copy.text.contains(String.format(Locale.ROOT,"%d–%d: %.2f Å²",range[0],range[1],mean)));
        }
    }

    @Test void incompletePackageIsRejectedBeforeCreatingANote() throws Exception {
        var bytes=new ByteArrayOutputStream();
        try(var zip=new ZipOutputStream(bytes)){
            zip.putNextEntry(new ZipEntry("note.json"));
            zip.write("{\"version\":1,\"title\":\"Test\",\"text\":\"hello\",\"labels\":[],\"pages\":1}".getBytes());
        }
        assertThrows(IllegalArgumentException.class,()->notes.importBundle("a",new java.io.ByteArrayInputStream(bytes.toByteArray())));
        assertTrue(notes.list("a").isEmpty());
    }

    static byte[] png(int w,int h,boolean ink)throws Exception{
        var image=new BufferedImage(w,h,BufferedImage.TYPE_INT_RGB);var g=image.createGraphics();g.setColor(Color.WHITE);g.fillRect(0,0,w,h);
        if(ink){g.setColor(Color.BLACK);g.fillRect(w/4,h/4,w/3,20);}g.dispose();
        var out=new ByteArrayOutputStream();ImageIO.write(image,"png",out);return out.toByteArray();
    }
    private static Map.Entry<String,byte[]> file(String name,byte[] bytes){return Map.entry(name,bytes);}
    private Note done(Note n)throws Exception{
        for(int i=0;i<200;i++){Note now=notes.find(n.owner,UUID.fromString(n.id));if(!Set.of("queued","reading").contains(now.status))return now;Thread.sleep(25);}
        throw new AssertionError("still reading");
    }
    private static String refused(String name,byte[] bytes){return assertThrows(IllegalArgumentException.class,()->NotePages.read(List.of(new NotePages.Source(name,bytes)))).getMessage();}

    @Test void readsAPageAndDropsPartsThatAreNotWordForWord()throws Exception{
        Note n=done(notes.create("a@x.org",List.of(file("bench notes.png",png(900,1200,true)))));
        assertEquals("ready",n.status);assertEquals("bench notes",n.title);assertEquals("gemini-3.8-flash",n.readBy);
        assertEquals(List.of("hypothesis","variant"),n.parts.stream().map(p->p.kind).toList());assertEquals(1,n.dropped);
    }
    @Test void theSamePagesNeverCostASecondReading()throws Exception{
        var page=file("a.png",png(900,1200,true));
        done(notes.create("a@x.org",List.of(page)));
        Note again=notes.create("a@x.org",List.of(page));
        assertEquals("ready",again.status);assertEquals("a",again.reusedFrom);assertEquals(1,readings);
        assertEquals("",done(notes.create("b@x.org",List.of(page))).reusedFrom,"another person's reading is never used");assertEquals(2,readings);
    }
    @Test void aReusedReadingKeepsTheQuickReadingWarning()throws Exception{
        var page=file("a.png",png(900,1200,true));quick=true;
        Note first=done(notes.create("a@x.org",List.of(page)));
        assertTrue(first.quickReading);assertTrue(first.message.contains("letter by letter"));
        Note again=notes.create("a@x.org",List.of(page));
        assertEquals("a",again.reusedFrom);assertEquals(1,readings);assertTrue(again.quickReading);assertEquals(first.message,again.message);
        notes.delete("a@x.org",UUID.fromString(again.id));quick=false;
        Note careful=done(notes.retry("a@x.org",UUID.fromString(first.id)));
        assertFalse(careful.quickReading,"a careful reading clears the warning");assertEquals("",careful.message);
        again=notes.create("a@x.org",List.of(page));
        assertEquals("a",again.reusedFrom);assertEquals(2,readings);assertFalse(again.quickReading);assertEquals("",again.message);
    }
    @Test void aQuickReadingKeepsItsWarningWhenAFailedRereadIsAbandoned()throws Exception{
        quick=true;Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));UUID id=UUID.fromString(n.id);
        refusal=new NoteReader.Failed("No.");assertEquals("failed",done(notes.retry("a@x.org",id)).status);
        Note typed=notes.type("a@x.org",id);
        assertEquals(n.text,typed.text);assertEquals(n.message,typed.message,"the quick reading is still the text on screen");
    }
    @Test void onePersonCannotReachAnothersNotes()throws Exception{
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));UUID id=UUID.fromString(n.id);
        assertTrue(notes.list("b@x.org").isEmpty());
        assertThrows(NoSuchElementException.class,()->notes.find("b@x.org",id));assertThrows(NoSuchElementException.class,()->notes.page("b@x.org",id,1));
        assertThrows(NoSuchElementException.class,()->notes.delete("b@x.org",id));assertThrows(NoSuchElementException.class,()->notes.retry("b@x.org",id));
        assertTrue(notes.page("a@x.org",id,1).length>0);
    }
    @Test void anEditRechecksThePartsAndNeedsConfirmingAgain()throws Exception{
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));UUID id=UUID.fromString(n.id);
        n=notes.confirm("a@x.org",id,n.revision,true);assertTrue(n.confirmed);
        int stale=n.revision;
        n=notes.edit("a@x.org",id,n.revision,"Bench",n.text.replace("lowers the thermal","raises the thermal"),null);
        assertFalse(n.confirmed);assertEquals("R175H raises the thermal stability of p53.",n.parts.get(0).text,"the hypothesis follows a corrected word");
        assertThrows(ConcurrentModificationException.class,()->notes.edit("a@x.org",id,stale,"x","y",null));
        n=notes.edit("a@x.org",id,n.revision,"Bench","Nothing about it.",null);
        assertTrue(n.parts.isEmpty());assertEquals(2,n.dropped);
    }
    @Test void aFailedReadCanBeRetriedAndAWaitingOneCanBeTyped()throws Exception{
        refusal=new NoteReader.Failed("The connection dropped.");
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));UUID id=UUID.fromString(n.id);
        assertEquals("failed",n.status);assertEquals("The connection dropped.",n.message);
        refusal=new NoteReader.Later("Used up.",Instant.now().plusSeconds(3600),true);
        n=done(notes.retry("a@x.org",id));assertEquals("waiting",n.status);assertNotNull(n.retryAt);
        n=notes.type("a@x.org",id);assertEquals("ready",n.status);
        n=notes.edit("a@x.org",id,n.revision,null,"Hypothesis: T47D is a cell line.\n\nThe p.Arg175His change matters.",null);
        assertEquals("you",n.readBy);assertEquals(List.of("T47D is a cell line.","p.Arg175His"),n.parts.stream().map(p->p.text).toList());
        refusal=null;assertEquals("gemini-3.8-flash",done(notes.retry("a@x.org",id)).readBy);
    }
    @Test void aWaitingReadContinuesByItself()throws Exception{
        refusal=new NoteReader.Later("Next in a moment.",Instant.now().plusMillis(900),true);
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));assertEquals("waiting",n.status);
        refusal=null;Thread.sleep(1600);
        assertEquals("ready",done(n).status);
    }
    @Test void aWaitingNoteIsContinuedBySweepWhenItsTimerNeverFires()throws Exception{
        refusal=new NoteReader.Later("Used up.",Instant.now().plusSeconds(3600),true);
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));assertEquals("waiting",n.status);
        refusal=null;notes.sweep();
        assertEquals("waiting",notes.find("a@x.org",UUID.fromString(n.id)).status);assertEquals(1,readings,"a note that is not due is left alone");
        Path file=dir.resolve("notes").resolve(n.id).resolve("note.json");// the due time passes while the timer, an hour out, never fires
        Files.writeString(file,Files.readString(file).replace(n.retryAt,Instant.now().minusSeconds(5).toString()));
        notes.sweep();
        assertEquals("ready",notes.find("a@x.org",UUID.fromString(n.id)).status);assertEquals(2,readings);
    }
    @Test void deletingRemovesTheFilesAndTheNotesOnItsRuns()throws Exception{
        Note n=done(notes.create("a@x.org",List.of(file("a.png",png(900,1200,true)))));
        var s=new dev.litreview.model.WorkspaceState.AgentSession();s.owner="a@x.org";s.notes="private";s.noteId=n.id;s.response="report";workspace.addSession(s);
        notes.delete("a@x.org",UUID.fromString(n.id));
        assertFalse(Files.exists(dir.resolve("notes").resolve(n.id)));
        var left=workspace.session(s.id).orElseThrow();assertEquals("",left.notes);assertEquals("report",left.response);
    }
    @Test void checksFileTypesAndLimits()throws Exception{
        assertTrue(refused("IMG_1.HEIC","\0\0\0\30ftypheic0000".getBytes()).contains("JPG"));
        assertTrue(refused("old.doc",new byte[]{(byte)0xD0,(byte)0xCF,0x11,(byte)0xE0,0}).contains(".docx"));
        assertTrue(refused("a.txt","hello".getBytes()).contains("not a JPG"));
        assertTrue(refused("cut.png",Arrays.copyOf(png(400,400,true),60)).contains("could not be opened"));
        assertTrue(refused("big.png",new byte[(int)NotePages.MAX_BYTES+1]).contains("40 MB"));
        var out=new ByteArrayOutputStream();try(var doc=new PDDocument()){for(int i=0;i<21;i++)doc.addPage(new PDPage());doc.save(out);}
        assertTrue(refused("long.pdf",out.toByteArray()).contains("20 pages"));
        assertTrue(assertThrows(IllegalArgumentException.class,()->notes.create("a@x.org",List.of(file("w.png",png(400,400,false))))).getMessage().contains("blank"));assertEquals(0,readings);
    }
    @Test void aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages()throws Exception{
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\"><w:p><w:r><w:t>Hypothesis: R175H lowers stability.</w:t></w:r></w:p>%s</w:document>";
        Note typed=notes.create("a@x.org",List.of(file("plan.docx",zip(Map.of("word/document.xml",xml.formatted("").getBytes())))));
        assertEquals("ready",typed.status);assertEquals("Word file",typed.readBy);assertEquals("R175H lowers stability.",typed.parts.get(0).text);assertEquals(0,readings);
        Note scanned=done(notes.create("a@x.org",List.of(file("scan.docx",zip(Map.of("word/document.xml",xml.formatted("<w:p><a:blip r:embed=\"r1\"/></w:p>").getBytes(),
            "word/_rels/document.xml.rels","<Relationships><Relationship Id=\"r1\" Target=\"media/image1.png\"/></Relationships>".getBytes(),"word/media/image1.png",png(900,1200,true)))))));
        assertEquals(1,scanned.pages.size());assertTrue(scanned.text.startsWith("Hypothesis: R175H lowers stability."));assertEquals(1,readings);
    }
    private static NotePages.Upload docx(String body)throws Exception{
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:v=\"v\" xmlns:r=\"r\" xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\">"+body+"</w:document>";
        return NotePages.read(List.of(new NotePages.Source("a.docx",zip(Map.of("word/document.xml",xml.getBytes(),
            "word/_rels/document.xml.rels","<Relationships><Relationship Id=\"r1\" Target=\"media/image1.png\"/></Relationships>".getBytes(),"word/media/image1.png",png(900,1200,true))))));
    }
    @Test void aWordTextBoxIsNotReadTwice()throws Exception{
        String box="<w:p><w:t>Box text</w:t></w:p>";
        var upload=docx("<w:p><w:t>Before</w:t><mc:AlternateContent><mc:Choice>"+box+"<a:blip r:embed=\"r1\"/></mc:Choice><mc:Fallback>"+box+"<v:imagedata r:id=\"r1\"/></mc:Fallback></mc:AlternateContent></w:p><w:p><w:t>After</w:t></w:p>");
        assertEquals("Before\n\nBox text\n\nAfter",upload.typed());assertEquals(1,upload.pages().size());
    }
    /** Each of these kept a processor busy for minutes, or filled the memory. */
    @Test void aHostileWordFileIsRefusedOrReadQuickly()throws Exception{
        assertTimeoutPreemptively(java.time.Duration.ofSeconds(20),()->{
            assertTrue(assertThrows(IllegalArgumentException.class,()->docx("<w:p><w:t>word</w:t></w:p>".repeat(300_000))).getMessage().contains("too long"));
            assertTrue(assertThrows(IllegalArgumentException.class,()->docx("<w:x>".repeat(100_000)+"</w:x>".repeat(100_000))).getMessage().contains("could not be opened"));
            NoteParts.find("x"+"\n".repeat(199_000)+"x");
            assertTrue(NoteParts.find("A123V ".repeat(100)+java.util.stream.IntStream.range(100,30_000).mapToObj(i->"A"+i+"V").collect(java.util.stream.Collectors.joining(" "))).size()<=NoteParts.MOST);
        });
    }
    @Test void readingAWordFilesPagesAgainKeepsTheTextItAlreadyHeld()throws Exception{
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\"><w:p><w:r><w:t>Hypothesis: R175H lowers stability.</w:t></w:r></w:p><w:p><a:blip r:embed=\"r1\"/></w:p></w:document>";
        Note n=done(notes.create("a@x.org",List.of(file("mixed.docx",zip(Map.of("word/document.xml",xml.getBytes(),
            "word/_rels/document.xml.rels","<Relationships><Relationship Id=\"r1\" Target=\"media/image1.png\"/></Relationships>".getBytes(),"word/media/image1.png",png(900,1200,true)))))));
        assertTrue(n.text.startsWith("Hypothesis: R175H lowers stability."));assertEquals(1,readings);
        Note again=done(notes.retry("a@x.org",UUID.fromString(n.id)));
        assertEquals(2,readings);assertEquals("ready",again.status);
        assertTrue(again.text.startsWith("Hypothesis: R175H lowers stability."),"the typed half must survive a second reading: "+again.text);
        assertTrue(again.text.contains("R175H lowers the thermal stability of p53."),"and the re-read handwriting is there too");
    }
    /** A note written before Note.typed existed keeps its Word text in text alone, so the fallback in read() has to find it there. */
    @Test void aWordNoteSavedBeforeTheTypedFieldStillKeepsItsText()throws Exception{
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\"><w:p><w:r><w:t>Hypothesis: R175H lowers stability.</w:t></w:r></w:p><w:p><a:blip r:embed=\"r1\"/></w:p></w:document>";
        Note n=done(notes.create("a@x.org",List.of(file("legacy.docx",zip(Map.of("word/document.xml",xml.getBytes(),
            "word/_rels/document.xml.rels","<Relationships><Relationship Id=\"r1\" Target=\"media/image1.png\"/></Relationships>".getBytes(),"word/media/image1.png",png(900,1200,true)))))));
        Path file=dir.resolve("notes").resolve(n.id).resolve("note.json");
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        Map<String,Object> stored=mapper.readValue(file.toFile(),Map.class);
        stored.remove("typed");stored.put("readBy","");stored.put("text","Hypothesis: R175H lowers stability.");
        Files.writeString(file,mapper.writeValueAsString(stored));
        Note again=done(notes.retry("a@x.org",UUID.fromString(n.id)));
        assertEquals("",again.typed,"the field stays empty: this note predates it");
        assertTrue(again.text.startsWith("Hypothesis: R175H lowers stability."),"the typed half must survive for a legacy note too: "+again.text);
        assertTrue(again.text.contains("R175H lowers the thermal stability of p53."),"and the re-read handwriting is there too");
    }
    private static byte[] zip(Map<String,byte[]> files)throws Exception{var out=new ByteArrayOutputStream();try(var zip=new ZipOutputStream(out)){for(var f:files.entrySet()){zip.putNextEntry(new ZipEntry(f.getKey()));zip.write(f.getValue());}}return out.toByteArray();}

    @Test void aSidewaysPhonePhotoIsTurnedUpright()throws Exception{
        var plain=new ByteArrayOutputStream();ImageIO.write(ImageIO.read(new java.io.ByteArrayInputStream(png(800,600,true))),"jpg",plain);
        // The ink sits left of the middle and above it, so where it lands says which way the page was turned.
        for(var turn:Map.of(1,"800x600 left top",3,"800x600 right bottom",6,"600x800 right top",8,"600x800 left bottom").entrySet()){
            byte[] b=plain.toByteArray(),exif={(byte)0xFF,(byte)0xE1,0,34,'E','x','i','f',0,0,'M','M',0,42,0,0,0,8,0,1,1,0x12,0,3,0,0,0,1,0,turn.getKey().byteValue(),0,0,0,0,0,0};
            var out=new ByteArrayOutputStream();out.write(b,0,2);out.write(exif);out.write(b,2,b.length-2);
            var page=NotePages.read(List.of(new NotePages.Source("p.jpg",out.toByteArray()))).pages().get(0);
            assertEquals(turn.getValue(),page.width()+"x"+page.height()+" "+ink(page),"orientation "+turn.getKey());
        }
    }
    /** Which quarter of the page its dark pixels are centred in. */
    private static String ink(NotePages.Image page)throws Exception{
        var image=ImageIO.read(new java.io.ByteArrayInputStream(page.jpeg()));long x=0,y=0,n=0;
        for(int i=0;i<image.getHeight();i++)for(int j=0;j<image.getWidth();j++)if((image.getRGB(j,i)&255)<100){x+=j;y+=i;n++;}
        return(x/n<image.getWidth()/2?"left":"right")+" "+(y/n<image.getHeight()/2?"top":"bottom");
    }
    private static byte[] pdf(int pages,boolean ink)throws Exception{
        var out=new ByteArrayOutputStream();
        try(var doc=new PDDocument()){
            for(int i=0;i<pages;i++){var page=new PDPage();doc.addPage(page);if(ink)try(var c=new org.apache.pdfbox.pdmodel.PDPageContentStream(doc,page)){c.addRect(100,600,200,20);c.fill();}}
            doc.save(out);
        }
        return out.toByteArray();
    }
    @Test void aPdfBecomesUprightPagesInOrder()throws Exception{
        var pages=NotePages.read(List.of(new NotePages.Source("a.pdf",pdf(2,true)),new NotePages.Source("b.pdf",pdf(1,false)))).pages();
        assertEquals(List.of(false,false,true),pages.stream().map(NotePages.Image::blank).toList());
        assertEquals(2000,pages.get(0).height());assertEquals("left top",ink(pages.get(0)));
    }
    @Test void thePageLimitCountsEveryFileTogether()throws Exception{
        var eleven=new NotePages.Source("a.pdf",pdf(11,false));
        assertEquals(11,NotePages.read(List.of(eleven)).pages().size());
        assertTrue(assertThrows(IllegalArgumentException.class,()->NotePages.read(List.of(eleven,eleven))).getMessage().contains("20 pages"));
        var photo=new NotePages.Source("p.png",png(400,400,true));
        assertTrue(assertThrows(IllegalArgumentException.class,()->NotePages.read(List.of(new NotePages.Source("b.pdf",pdf(20,false)),photo))).getMessage().contains("20 pages"));
    }
}
