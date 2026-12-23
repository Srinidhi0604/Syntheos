package dev.litreview.service;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/** Characterization of WorkspaceService.importPapers (plan 019, stage 4): pins what it does today so a refactor cannot change it silently. */
class ImportPapersTest {
    @TempDir Path dir;
    private WorkspaceService open(){return new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));}
    private static Paper paper(String title,String doi){return new Paper(title,"A","2024",doi);}

    @Test void prefersTheIncomingValueWhenBothAreNonBlank(){
        var w=open();
        Paper old=paper("Old","10.1/a");old.setAbstractText("old abstract");old.setFullText("old full");old.setConclusionText("old conclusion");old.setSourceFile("old.pdf");old.setSourceUrl("https://old");old.setOriginalBibtex("old bib");old.setZoteroKey("OLDKEY");
        w.importPapers(List.of(old));
        Paper in=paper("New","10.1/a");in.setAbstractText("new abstract");in.setFullText("new full");in.setConclusionText("new conclusion");in.setSourceFile("new.pdf");in.setSourceUrl("https://new");in.setOriginalBibtex("new bib");in.setZoteroKey("NEWKEY");
        w.importPapers(List.of(in));
        Paper stored=w.state().library.get(0);
        assertEquals("new abstract",stored.getAbstractText());assertEquals("new full",stored.getFullText());assertEquals("new conclusion",stored.getConclusionText());
        assertEquals("new.pdf",stored.getSourceFile());assertEquals("https://new",stored.getSourceUrl());assertEquals("new bib",stored.getOriginalBibtex());assertEquals("NEWKEY",stored.getZoteroKey());
    }
    @Test void backfillsFromTheStoredPaperWhenTheIncomingFieldIsBlank(){
        var w=open();
        Paper old=paper("Old","10.1/a");old.setAbstractText("old abstract");old.setFullText("old full text with a quotable sentence");old.setConclusionText("old conclusion");old.setSourceFile("old.pdf");old.setSourceUrl("https://old");old.setOriginalBibtex("old bib");old.setZoteroKey("OLDKEY");
        old.setInsights(List.of(new Insight("Conclusion","v","old conclusion","10.1/a")));
        w.importPapers(List.of(old));
        w.importPapers(List.of(paper("New","10.1/a")));
        Paper stored=w.state().library.get(0);
        assertEquals("New",stored.getTitle());
        assertEquals("old abstract",stored.getAbstractText());assertEquals("old full text with a quotable sentence",stored.getFullText());assertEquals("old conclusion",stored.getConclusionText());
        assertEquals("old.pdf",stored.getSourceFile());assertEquals("https://old",stored.getSourceUrl());assertEquals("old bib",stored.getOriginalBibtex());assertEquals("OLDKEY",stored.getZoteroKey());
        assertEquals(1,stored.getInsights().size());
    }
    @Test void matchesAnExistingPaperByIdOrZoteroKeyOrDoi(){
        var w=open();
        Paper first=paper("First","10.1/a");first.setZoteroKey("ZK1");w.importPapers(List.of(first));
        String id=w.state().library.get(0).getId();
        Paper byDoi=paper("By DOI","10.1/A");w.importPapers(List.of(byDoi));
        assertEquals(1,w.state().library.size());assertEquals(id,w.state().library.get(0).getId());
        Paper byZotero=paper("By Zotero","10.9/other");byZotero.setZoteroKey("ZK1");w.importPapers(List.of(byZotero));
        assertEquals(1,w.state().library.size());assertEquals(id,w.state().library.get(0).getId());
        Paper byId=paper("By id","10.7/unrelated");byId.setId(id);w.importPapers(List.of(byId));
        assertEquals(1,w.state().library.size());assertEquals("By id",w.state().library.get(0).getTitle());
        w.importPapers(List.of(paper("Different","10.5/different")));
        assertEquals(2,w.state().library.size());
    }
    @Test void unionsTagsWithoutDuplicating(){
        var w=open();
        Paper old=paper("Old","10.1/a");old.getTags().addAll(List.of("kept","shared"));w.importPapers(List.of(old));
        Paper in=paper("New","10.1/a");in.getTags().add("shared");w.importPapers(List.of(in));
        assertEquals(List.of("shared","kept"),w.state().library.get(0).getTags());
    }
    @Test void recountsExtractionsAfterTheMerge(){
        var w=open();
        Paper a=paper("A","10.1/a");a.setAbstractText("some abstract text");a.setInsights(List.of(new Insight("Conclusion","v","some abstract text","10.1/a")));
        w.importPapers(List.of(a,paper("B","10.2/b")));
        assertEquals(1,w.state().extractions);
    }
    @Test void blanksEvidenceThatIsNotInThePapersOwnText(){
        var w=open();
        Paper p=paper("P","10.1/a");p.setAbstractText("The real abstract.");
        p.setInsights(List.of(new Insight("Conclusion","v","a passage that is not in the paper","10.1/a")));
        w.importPapers(List.of(p));
        Insight stored=w.state().library.get(0).getInsights().get(0);
        assertEquals("",stored.getEvidence());
        assertEquals("Supporting passage failed verification against stored source text.",stored.getValue());
        assertEquals("Some evidence failed validation; re-extract",w.state().library.get(0).getExtractionMode());
    }
    @Test void movesThePaperToTheEndOfTheLibrary(){
        var w=open();
        w.importPapers(List.of(paper("First","10.1/a"),paper("Second","10.2/b")));
        w.importPapers(List.of(paper("First again","10.1/a")));
        assertEquals(List.of("Second","First again"),w.state().library.stream().map(Paper::getTitle).toList());// today's reordering side effect, pinned on purpose
    }
}
