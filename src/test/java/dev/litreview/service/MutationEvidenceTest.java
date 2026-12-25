package dev.litreview.service;

import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/** The protein evidence routes carry no requester identity, so they must serve shared runs only. */
class MutationEvidenceTest {
    @TempDir Path dir;
    private static Paper paper(String doi,String text){var p=new Paper("Paper "+doi,"A. Author","2025",doi);p.setAbstractText(text);return p;}
    private static WorkspaceState.AgentSession session(String owner,Paper p){var s=new WorkspaceState.AgentSession();s.owner=owner;s.sources=List.of(p);return s;}

    @Test void aRunThatIsPrivateToOnePersonContributesNoDocuments(){
        var workspace=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));
        workspace.addSession(session("",paper("10.1/shared","Shared P02754 mentions L5A.")));
        workspace.addSession(session("ana@x.org",paper("10.1/private","Private P02754 mentions L5A.")));
        var evidence=new MutationEvidence(null,workspace).passages(new ProteinSources.Details("P02754","Example","LGB","Bos taurus",5,"MKCLL",List.of(),null));
        assertEquals(List.of("10.1/shared"),evidence.publications().stream().map(MutationEvidence.Publication::doi).toList(),"another person's private run must not be read");
        assertTrue(evidence.pins().stream().allMatch(pin->pin.doi().equals("10.1/shared")));
    }
}
