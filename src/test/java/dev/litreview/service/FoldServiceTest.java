package dev.litreview.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FoldServiceTest {
    private static String atom(String bfactor){return "ATOM      1  CA  MET A   1      11.000  11.000  11.000  1.00"+bfactor+"           C\n";}

    @Test void treatsABlankBFactorAsNoConfidence(){
        var fold=assertDoesNotThrow(()->FoldService.scaleConfidence(atom("      "),1));
        assertEquals(0.0,fold.meanConfidence());
    }
    @Test void reportsAMalformedStructureAsUnavailable(){
        var folds=new FoldService((url,body)->atom("   abc")+"ATOM  short\n");
        assertDoesNotThrow(()->folds.fold("MKTAYIAKQRQISFVKSHFSRQ"));// a bad B-factor no longer escapes as NumberFormatException
    }
    @Test void keepsPdbColumnsAlignedForLargeValues(){
        String in=atom("1234.5");
        String out=FoldService.scaleConfidence(in,1).pdb().strip();
        assertEquals(in.strip().length(),out.length());
        assertEquals(in.strip().substring(66),out.substring(66));
    }
    @Test void rescalesEsmfoldZeroToOneOntoZeroToHundred(){
        var fold=FoldService.scaleConfidence(atom("  0.90")+atom("  0.70"),2);
        assertEquals(80.0,fold.meanConfidence());
    }
}
