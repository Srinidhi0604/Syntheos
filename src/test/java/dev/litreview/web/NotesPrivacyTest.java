package dev.litreview.web;

import dev.litreview.model.WorkspaceState.AgentSession;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.junit.jupiter.api.Assertions.*;

class NotesPrivacyTest {
    private static MockHttpServletRequest as(String header){var r=new MockHttpServletRequest();if(header!=null)r.addHeader("X-Syntheos-User",header);return r;}
    @Test void runsFromNotesShowOnlyToTheirOwner(){
        var mine=new AgentSession();mine.owner="ana+lab@x.org";
        assertTrue(SignedIn.maySee(mine,as("Ana%2Blab%40x.org")));
        assertFalse(SignedIn.maySee(mine,as("bo%40x.org")));
        assertFalse(SignedIn.maySee(mine,as(null)));assertFalse(SignedIn.maySee(mine,as("%zz")));
        assertTrue(SignedIn.maySee(new AgentSession(),as(null)),"ordinary runs stay shared");
    }
}
