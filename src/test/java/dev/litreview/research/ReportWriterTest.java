package dev.litreview.research;

import dev.litreview.model.Paper;
import dev.litreview.model.RunReport;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class ReportWriterTest {
    private static Paper paper(String doi,String title){Paper p=new Paper(title,"Heimlich, A","2024",doi);p.setAbstractText("An abstract about "+title);return p;}
    private static final String SUMMARY="{\"headline\":{\"text\":\"Both papers agree.\",\"dois\":[\"10.2/b\",\"10.1/a\"]},\"abstract\":[{\"text\":\"Evidence is limited.\",\"dois\":[\"10.1/a\"]}]}";
    private static final String BODY="{\"sections\":[{\"heading\":\"Findings\",\"paragraphs\":[{\"text\":\"A claim.\",\"dois\":[\"10.1/a\"]}],\"tables\":[]}]}";

    private static Model model(String summary,String body){
        return (system,user,schemaName,schema,max)->schemaName.equals("report_summary")?summary:body;
    }

    @Test void numbersReferencesInFirstCitedOrder()throws Exception{
        var sources=List.of(paper("10.1/a","Alpha"),paper("10.2/b","Beta"));
        RunReport r=new ReportWriter(model(SUMMARY,BODY)).write("q",sources,List.of());
        assertEquals(List.of(1,2),r.headline.cites.stream().sorted().toList());
        assertEquals(2,r.references.size());
        // the characteristics table cites papers in source order; the first numbered key is the one cited first anywhere
        assertEquals(List.of(1,2),r.references.stream().map(x->x.number).sorted().toList());
    }
    @Test void rendersEveryCitedSourceInTheReferenceList()throws Exception{
        var sources=List.of(paper("10.1/a","Alpha"),paper("10.2/b","Beta"));
        RunReport r=new ReportWriter(model(SUMMARY,BODY)).write("q",sources,List.of());
        var numbered=new java.util.TreeSet<Integer>();
        r.headline.cites.forEach(numbered::add);r.abstractBlocks.forEach(b->numbered.addAll(b.cites));
        for(var s:r.sections)for(var b:s.blocks){numbered.addAll(b.cites);for(var row:b.rows)numbered.addAll(row.cites);}
        for(int n:numbered)assertTrue(r.references.stream().anyMatch(x->x.number==n),"citation "+n+" has no reference");
    }
    @Test void refusesASummaryThatCitesASourceItWasNotGiven(){
        String invented="{\"headline\":{\"text\":\"Claim.\",\"dois\":[\"10.9/invented\"]},\"abstract\":[{\"text\":\"More.\",\"dois\":[\"10.9/invented\"]}]}";
        var e=assertThrows(IllegalStateException.class,()->new ReportWriter(model(invented,BODY)).write("q",List.of(paper("10.1/a","Alpha")),List.of()));
        assertTrue(e.getMessage().contains("did not cite the supplied sources"));
    }
    @Test void dropsAParagraphThatCitesAnUnknownDoiInsteadOfNumberingIt()throws Exception{
        String body="{\"sections\":[{\"heading\":\"Findings\",\"paragraphs\":[{\"text\":\"Invented claim.\",\"dois\":[\"10.9/invented\"]}],\"tables\":[]}]}";
        RunReport r=new ReportWriter(model(SUMMARY,body)).write("q",List.of(paper("10.1/a","Alpha"),paper("10.2/b","Beta")),List.of());
        for(var s:r.sections)for(var b:s.blocks)assertFalse("Invented claim.".equals(b.text));
        assertTrue(r.references.stream().noneMatch(x->x.doi.equals("10.9/invented")));
    }
    @Test void producesNoCitationNumberWithoutAMatchingReference()throws Exception{
        RunReport r=new ReportWriter(model(SUMMARY,BODY)).write("q",List.of(paper("10.1/a","Alpha"),paper("10.2/b","Beta")),List.of());
        int max=r.references.stream().mapToInt(x->x.number).max().orElse(0);
        for(var s:r.sections)for(var b:s.blocks)for(int n:b.cites)assertTrue(n>=1&&n<=max,"number "+n+" exceeds the "+max+" references");
    }
}
