package dev.litreview.research;

import dev.litreview.model.Paper;
import dev.litreview.model.RunReport;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/** Guards the write-time quote check (Extraction.fill): an unverified quote must never become stored evidence. Do not delete these as redundant. */
class ExtractionTest {
    private static Paper paper(){Paper p=new Paper("A trial","X","2024","10.1/x");p.setAbstractText("We enrolled 120 adults in a randomised trial of the drug.");return p;}
    private static RunReport.Column column(String name){RunReport.Column c=new RunReport.Column();c.name=name;c.instruction="i";return c;}
    private static List<dev.litreview.model.Insight> run(String value,String quote){
        Paper p=paper();
        Model m=(s,u,n,sc,max)->"{\"rows\":[{\"paper\":0,\"values\":[{\"column\":\"Population\",\"value\":\""+value+"\",\"quote\":\""+quote+"\"}]}]}";
        new Extraction(m,null).extract("q",List.of(p),List.of(column("Population")));
        return p.getInsights();
    }

    @Test void marksAValueUnverifiedWhenItsQuoteIsNotInTheSource(){
        var i=run("500 children","we enrolled 500 children in a cohort study").get(0);
        assertEquals(Extraction.UNVERIFIED,i.getValue());
    }
    @Test void clearsTheQuoteOfAnUnverifiedValue(){
        var i=run("500 children","we enrolled 500 children in a cohort study").get(0);
        assertEquals("",i.getEvidence());
    }
    @Test void keepsAValueWhoseQuoteIsInTheSource(){
        var i=run("120 adults","We enrolled 120 adults in a randomised trial").get(0);
        assertEquals("120 adults",i.getValue());
        assertEquals("We enrolled 120 adults in a randomised trial",i.getEvidence());
    }
    @Test void leavesNotReportedValuesAlone(){
        var i=run(Extraction.NOT_REPORTED,"").get(0);
        assertEquals(Extraction.NOT_REPORTED,i.getValue());
        assertEquals("",i.getEvidence());
    }
}
