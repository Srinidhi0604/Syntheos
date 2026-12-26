package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Note;
import dev.litreview.research.ResearchRun;
import dev.litreview.service.NotesService;
import dev.litreview.service.NotesTestSupport;
import dev.litreview.service.WorkspaceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** The controller is the only gate between a browser and the notes: unconfirmed text never leaves, private fields never go out, and nobody reaches another person's notes. */
class NotesControllerTest {
    private static final String OWNER = "ana@x.org";
    @TempDir Path dir;
    private NotesService notes;
    private NotesController asAna;

    private static MockHttpServletRequest as(String email){var r=new MockHttpServletRequest();if(email!=null)r.addHeader("X-Syntheos-User",email);return r;}
    private NotesController controller(String email){
        WorkspaceService workspace=NotesTestSupport.workspace(dir);
        var research=new ResearchRun(workspace,q->null,(s,u,n,schema,max)->"",null);
        return new NotesController(notes,research,workspace,as(email));
    }
    @BeforeEach void open(){
        notes=NotesTestSupport.notes(NotesTestSupport.workspace(dir),dir);
        asAna=controller(OWNER);
    }
    /** A typed note holding one hypothesis, not yet confirmed. */
    private Note typed(String text)throws Exception{
        Note n=notes.blank(OWNER,"Bench");
        return notes.edit(OWNER,UUID.fromString(n.id),n.revision,null,text,List.of(new Note.Part("hypothesis",text)));
    }
    private Note confirmed(Note n)throws Exception{return notes.confirm(OWNER,UUID.fromString(n.id),n.revision,true);}

    @Test void unconfirmedTextCannotBeSentToTheAgent()throws Exception{
        Note n=typed("R175H lowers stability.");
        var e=assertThrows(IllegalStateException.class,()->asAna.send(UUID.fromString(n.id),new NotesController.Send(n.revision,n.parts.get(0).id,"balanced")));
        assertEquals("Check the text and confirm it first.",e.getMessage());
    }
    @Test void unconfirmedTextCannotBeDownloaded()throws Exception{
        Note n=typed("R175H lowers stability.");
        var e=assertThrows(IllegalStateException.class,()->asAna.download(UUID.fromString(n.id),""));
        assertEquals("Check the text and confirm it first.",e.getMessage());
        confirmed(n);
        assertEquals(200,asAna.download(UUID.fromString(n.id),"").getStatusCode().value(),"once confirmed, the same download is allowed");
    }
    @Test void aHypothesisStillHoldingUnclearCannotBeSent()throws Exception{
        Note n=confirmed(typed("R175H [unclear] stability."));
        var e=assertThrows(IllegalArgumentException.class,()->asAna.send(UUID.fromString(n.id),new NotesController.Send(n.revision,n.parts.get(0).id,"balanced")));
        assertTrue(e.getMessage().startsWith("Replace [unclear]"),e.getMessage());
    }
    @Test void aNoteResponseNeverCarriesTheOwnerOrTheFingerprint()throws Exception{
        Note n=typed("R175H lowers stability.");
        Map<?,?> response=(Map<?,?>)asAna.note(UUID.fromString(n.id));
        // Spelled out on purpose: a new field on Note must break this test until someone decides whether the browser may see it.
        assertEquals(Set.of("id","title","files","created","updated","revision","status","message","retryAt","readBy","reusedFrom","pages","text","typed","parts","dropped","confirmed","quickReading","unclear","runs"),response.keySet());
        for(String secret:List.of("owner","fingerprint","attempts"))assertFalse(response.containsKey(secret),secret);
    }
    @Test void whichModelReadThePagesIsNotToldToTheBrowser()throws Exception{
        Note n=typed("R175H lowers stability.");
        Path file=dir.resolve("notes").resolve(n.id).resolve("note.json");
        var mapper=new ObjectMapper();
        Map<String,Object> stored=mapper.readValue(file.toFile(),Map.class);stored.put("readBy","gemini-3.8-flash");
        Files.writeString(file,mapper.writeValueAsString(stored));
        assertEquals("gemini-3.8-flash",notes.find(OWNER,UUID.fromString(n.id)).readBy,"the model stays in the saved note");
        assertEquals("handwriting",((Map<?,?>)asAna.note(UUID.fromString(n.id))).get("readBy"));
    }
    @Test void signedOutCallersGetNoNotesAndCannotReachAnother()throws Exception{
        Note n=typed("R175H lowers stability.");UUID id=UUID.fromString(n.id);
        var signedOut=controller(null);
        Map<?,?> list=signedOut.list();
        assertEquals(false,list.get("signedIn"));assertEquals(List.of(),list.get("notes"));
        assertEquals(401,assertThrows(ResponseStatusException.class,()->signedOut.note(id)).getStatusCode().value());
        assertThrows(NoSuchElementException.class,()->controller("bo@x.org").note(id),"another signed-in person does not find it either");
        assertEquals(1,((List<?>)asAna.list().get("notes")).size(),"the owner still does");
    }
}
