package dev.litreview.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OutboundUrlsTest {
    @Test void rejectsInternalAndNonWebDestinations(){
        for(String u:new String[]{"http://127.0.0.1:8000/a.pdf","http://localhost/a.pdf","https://localhost:8443/a.pdf","http://[::1]/a.pdf","http://169.254.169.254/latest/meta-data/","http://10.0.0.5/a.pdf","http://192.168.1.1/a.pdf","http://172.16.0.1/a.pdf","file:///etc/passwd","jar:file:///x!/y","http://0.0.0.0/","not a url","http://[fd00::1]/","http://svc.localhost/","http://printer.local/"})
            assertFalse(OutboundUrls.allowed(u),u);
    }
    @Test void allowsPublicHosts(){
        // Host names are not resolved here (no network in tests); the resolve-then-check path is covered by inspection only.
        for(String u:new String[]{"https://www.nature.com/articles/x.pdf","https://europepmc.org/articles/PMC123?pdf=render","http://example.org/a.pdf"})
            assertNotNull(OutboundUrls.checked(u,false),u);
    }
    @Test void rejectionNamesTheReason(){
        assertTrue(assertThrows(IllegalArgumentException.class,()->OutboundUrls.checked("file:///etc/passwd")).getMessage().contains("scheme"));
        assertTrue(assertThrows(IllegalArgumentException.class,()->OutboundUrls.checked("http://127.0.0.1/")).getMessage().contains("loopback"));
        assertTrue(assertThrows(IllegalArgumentException.class,()->OutboundUrls.checked("http://localhost/")).getMessage().contains("local name"));
    }
}
