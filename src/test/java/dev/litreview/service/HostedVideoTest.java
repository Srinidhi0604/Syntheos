package dev.litreview.service;

import java.io.IOException;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class HostedVideoTest {
    private final String url="https://lightricks-ltx-video-distilled.hf.space/gradio_api/file=/tmp/gradio/abc123/output_12.mp4";
    private String event(String value){
        return "event: heartbeat\ndata: null\n\nevent: complete\ndata: [{\"video\":{\"url\":\""+value+"\"}},42]\n";
    }
    @Test void readsOnlyCompletedEvents()throws Exception{
        assertEquals(url,HostedVideo.completedUrl(event(url)));
        assertThrows(IOException.class,()->HostedVideo.completedUrl(event(url).replace("complete","error")));
    }
    @Test void rejectsUnrelatedHostsAndInvalidFileTypes(){
        assertThrows(IOException.class,()->HostedVideo.completedUrl(event(url.replace("hf.space","example.org"))));
        assertThrows(IOException.class,()->HostedVideo.completedUrl(event(url.replace(".mp4",".html"))));
    }
}
