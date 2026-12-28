package dev.litreview.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FoldServiceTest {
    private static String atom(String bfactor){return "ATOM      1  CA  MET A   1      11.000  11.000  11.000  1.00"+bfactor+"           C\n";}

    private static String json(String pdb){return "{\"pdb\":"+new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(pdb)+"}";}

    @Test void withoutAKeyNothingIsSentAndTheReasonIsSaid(){
        var sent=new java.util.concurrent.atomic.AtomicBoolean();
        var folds=new FoldService((url,body)->{sent.set(true);return json(atom("  90.0"));},null);
        assertThrows(FoldService.NoKey.class,()->folds.fold("MKTAYIAKQRQISFVKSHFSRQ"));
        assertFalse(sent.get());
    }
    @Test void asksForThePdbExplicitlyOnTheFastModel(){
        String body=FoldService.requestBody("MKTAYIAKQR");
        assertTrue(body.contains("\"include_pdb\":true")&&body.contains("\"model\":\"esmfold2.1-fast\"")&&body.contains("\"sequence\":\"MKTAYIAKQR\""),body);
    }
    @Test void readsThePdbOutOfTheJsonAnswerAndNothingElse(){
        assertEquals("ATOM",FoldService.pdbOf("{\"pdb\":\"ATOM\",\"plddt\":[1]}"));
        assertNull(FoldService.pdbOf("{\"pdb\":null}"));
        assertNull(FoldService.pdbOf("not json"));
        assertNull(FoldService.pdbOf(null));
    }
    @Test void treatsABlankBFactorAsNoConfidence(){
        var fold=assertDoesNotThrow(()->FoldService.scaleConfidence(atom("      "),1));
        assertEquals(0.0,fold.meanConfidence());
    }
    @Test void reportsAMalformedStructureAsUnavailable(){
        var folds=new FoldService((url,body)->json(atom("   abc")+"ATOM  short\n"));
        assertDoesNotThrow(()->folds.fold("MKTAYIAKQRQISFVKSHFSRQ"));// a bad B-factor no longer escapes as NumberFormatException
    }
    @Test void keepsPdbColumnsAlignedForLargeValues(){
        String in=atom("1234.5");
        String out=FoldService.scaleConfidence(in,1).pdb().strip();
        assertEquals(in.strip().length(),out.length());
        assertEquals(in.strip().substring(66),out.substring(66));
    }
    @Test void leavesEsmfold2ZeroToHundredConfidenceAlone(){
        assertEquals(80.0,FoldService.scaleConfidence(atom(" 90.00")+atom(" 70.00"),2).meanConfidence());
    }
    @Test void rescalesEsmfoldZeroToOneOntoZeroToHundred(){
        var fold=FoldService.scaleConfidence(atom("  0.90")+atom("  0.70"),2);
        assertEquals(80.0,fold.meanConfidence());
    }
}
