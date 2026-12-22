package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class JsonStoreTest {
    @TempDir Path dir;
    private final JsonStore store=new JsonStore(new ObjectMapper(),false);

    @Test void writesAndReadsBackARecordCreatingFolders()throws Exception{
        Path f=dir.resolve("a/b/record.json");
        store.write(f,Map.of("k","v"));
        assertEquals("v",store.read(f,Map.class).get("k"));
    }
    @Test void leavesNoTempFileAndKeepsTheOldFileWholeWhenReplacing()throws Exception{
        Path f=dir.resolve("record.json");
        store.write(f,Map.of("n",1));store.write(f,Map.of("n",2));
        assertEquals(2,store.read(f,Map.class).get("n"));
        try(var files=Files.list(dir)){assertEquals(List.of("record.json"),files.map(p->p.getFileName().toString()).toList());}
    }
    @Test void failsLoudlyWhenTheTargetCannotBeWritten()throws Exception{
        Path blocker=Files.writeString(dir.resolve("blocker"),"x");
        assertThrows(java.io.IOException.class,()->store.write(blocker.resolve("child.json"),Map.of()));
    }
    @Test void listsMatchingFilesAndToleratesAMissingFolder()throws Exception{
        store.write(dir.resolve("one.json"),Map.of());Files.writeString(dir.resolve("two.txt"),"x");
        assertEquals(1,store.list(dir,"*.json").size());
        assertEquals(0,store.list(dir.resolve("missing"),"*.json").size());
    }
}
