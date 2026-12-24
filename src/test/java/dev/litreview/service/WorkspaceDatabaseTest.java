package dev.litreview.service;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.WorkspaceState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.sql.*;
import static org.junit.jupiter.api.Assertions.*;

class WorkspaceDatabaseTest {
    @TempDir Path dir;
    final ObjectMapper json=new ObjectMapper();
    @Test void importsOnceAndWritesOnlyChangedRows()throws Exception{
        var file=dir.resolve("workspace.json");var db=dir.resolve("test.sqlite");
        WorkspaceState original=new WorkspaceState();
        original.sessions.add(new WorkspaceState.AgentSession());
        original.sessions.add(new WorkspaceState.AgentSession());
        original.teamMembers.addAll(java.util.List.of("one","one","two"));
        json.writeValue(file.toFile(),original);
        var first=new WorkspaceDatabase(db,json);
        var state=first.load(file);
        assertEquals(json.valueToTree(original),json.valueToTree(state));
        var stale=new WorkspaceDatabase(db,json);
        var older=stale.load(file);
        try(var c=DriverManager.getConnection("jdbc:sqlite:"+db);var s=c.createStatement()){
            s.execute("CREATE TABLE writes(k TEXT)");
            s.execute("CREATE TRIGGER changes AFTER INSERT ON workspace_records BEGIN INSERT INTO writes VALUES(new.key); END");
            state.sessions.get(0).question="Edited";first.save(state);
            try(var r=s.executeQuery("SELECT count(*) FROM writes")){assertTrue(r.next());assertEquals(1,r.getInt(1));}
        }
        older.teamMembers.clear();
        assertThrows(SQLException.class,()->stale.save(older));
        state.teamMembers.remove(0);state.sessions.remove(1);first.save(state);
        assertEquals(json.valueToTree(state),json.valueToTree(new WorkspaceDatabase(db,json).load(file)));
        assertArrayEquals(json.writeValueAsBytes(original),Files.readAllBytes(file));
    }
    @Test void providerTotalsPersistWithoutBodies()throws Exception{
        var file=dir.resolve("ledger.json");
        var ledger=new ProviderLedger(file);
        ledger.record("Agnes",null);
        ledger.record("Agnes",json.readTree("{\"usage\":{\"total_tokens\":17},\"prompt\":\"private\"}"));
        ledger.record("Agnes",null);
        assertEquals(new ProviderLedger.Count(2,1,1,17),new ProviderLedger(file).current().providers().get("Agnes"));
        assertFalse(Files.readString(file).contains("private"));
    }
    @Test void receiptIsBoundedAndRequestScoped(){
        String url="https://data.rcsb.org/rest/v1/core/entry/1ABC";
        try(var scope=new SourceReceipt()){
            SourceReceipt.capture(url+"?key=private","body",java.time.Instant.EPOCH,false);
            SourceReceipt.capture(url,"{}",java.time.Instant.EPOCH,true);
            SourceReceipt.capture(url,"a".repeat(256000),java.time.Instant.EPOCH,false);
            var entries=scope.drain();
            assertEquals(2,entries.size());
            assertEquals("{}",entries.get(0).response());
            assertTrue(entries.get(0).cached());
            assertNull(entries.get(1).response());
            assertTrue(scope.drain().isEmpty());
        }
    }
    @Test void unreadableJsonDoesNotInitializeEmptyDatabase()throws Exception{
        var file=dir.resolve("workspace.json");Files.writeString(file,"{");
        var db=new WorkspaceDatabase(dir.resolve("test.sqlite"),json);
        assertThrows(java.io.IOException.class,()->db.load(file));
        Files.writeString(file,"{\"teamMembers\":[\"ok\"]}");
        assertEquals("ok",db.load(file).teamMembers.get(0));
    }
}
