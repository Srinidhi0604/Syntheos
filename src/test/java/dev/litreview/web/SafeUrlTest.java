package dev.litreview.web;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SafeUrlTest {
    @Test void dropsEverythingThatIsNotAWebLink(){
        for(String u:new String[]{"javascript:alert(1)","JaVaScRiPt:alert(1)","  javascript:alert(1)","java\tscript:alert(1)","data:text/html,<script>","vbscript:x","file:///etc/passwd","//evil.example/x",null,"","   "})
            assertEquals("",SafeUrl.webLink(u),String.valueOf(u));
    }
    @Test void passesWebLinksThroughUnchanged(){
        assertEquals("https://www.nature.com/articles/x",SafeUrl.webLink("https://www.nature.com/articles/x"));
        assertEquals("http://example.org/a.pdf",SafeUrl.webLink("http://example.org/a.pdf"));
        assertEquals("HTTPS://EXAMPLE.ORG/A",SafeUrl.webLink("HTTPS://EXAMPLE.ORG/A"));
    }
}
