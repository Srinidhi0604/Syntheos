package dev.litreview.service;

import org.junit.jupiter.api.Test;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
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
