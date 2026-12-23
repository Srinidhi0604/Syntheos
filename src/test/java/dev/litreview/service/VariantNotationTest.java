package dev.litreview.service;

import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class VariantNotationTest {
    private static List<String> codes(String text){return VariantNotation.scan(text).stream().map(m->m.variant().code()).toList();}

    @Test void readsEverySpellingOfATypedVariant(){
        for(String ok:new String[]{"R175H","p.R175H","Arg175His","p.Arg175His","r175h","(R175H)","ARG175HIS"," R175H "})assertEquals("R175H",VariantNotation.parse(ok).code(),ok);
    }
    @Test void rejectsMalformedTypedInput(){
        for(String bad:new String[]{"R175R","R175*","X175H","175H","R0H","Arg175Ter","R175","","R175HH","Foo175His","R17x5H"})assertThrows(IllegalArgumentException.class,()->VariantNotation.parse(bad),bad);
        assertThrows(IllegalArgumentException.class,()->VariantNotation.parse(null));
    }
    @Test void skipsCellLinesWhenScanningText(){
        assertEquals(List.of(),codes("in T47D cells"));
        assertEquals(List.of(),codes("in T47D and MCF7 lines"));
        assertEquals(List.of(),codes("T98G xenograft"));
    }
    @Test void stillFindsARealVariantNextToACellLine(){assertEquals(List.of("R175H"),codes("R175H in T47D cells"));}
    @Test void stillReadsAGenuineThr47AspWhenWrittenInThreeLetters(){assertEquals(List.of("T47D"),codes("Thr47Asp"));}
    @Test void knowsWhereEachMentionSits(){
        String sample="We studied R175H and Arg248Gln (p.R273H) in T47D cells, H2O, and BRCA1; also p.Arg175His, R175R.";
        for(var m:VariantNotation.scan(sample))assertEquals(m.written(),sample.substring(m.start(),m.end()));
        assertEquals(List.of("R175H","R248Q","R273H","R175H"),codes(sample));
    }
    @Test void findsNoChangeInIdentifiersOrLowercaseText(){assertEquals(List.of(),codes("rs12345 and e.g. A1B2"));}
}
