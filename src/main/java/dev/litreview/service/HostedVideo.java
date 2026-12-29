package dev.litreview.service;

import com.fasterxml.jackson.databind.*;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;

/** Anonymous Gradio queue on Lightricks' public Hugging Face Space. Never forward workspace credentials. */
public final class HostedVideo {
    private HostedVideo(){}
    private static final String ROOT="https://lightricks-ltx-video-distilled.hf.space/gradio_api/";
    private static final String CALL=ROOT+"call/text_to_video";
    private static final HttpClient CLIENT=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private static final ObjectMapper JSON=new ObjectMapper();
    private static HttpRequest.Builder request(String url,int seconds){
        return HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(seconds));
    }
    private static String send(HttpRequest request)throws IOException,InterruptedException{
        var result=CLIENT.send(request,HttpResponse.BodyHandlers.ofString());
        if(result.statusCode()!=200)throw new IOException("Video queue unavailable");
        return result.body();
    }
    /** One clip of about 5 seconds, written to out. */
    public static void render(String prompt,Path out)throws IOException,InterruptedException{
        var payload=Map.of("data",Arrays.asList(prompt,"text, watermark, blurry, jittery",null,null,
            512,704,"text-to-video",5,9,42,true,1,true));
        var job=JSON.readTree(send(request(CALL,20).header("Content-Type","application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(payload))).build()));
        String event=job.path("event_id").asText();
        if(!event.matches("[a-fA-F0-9]{32}"))throw new IOException("Invalid video job");
        String events=send(request(CALL+"/"+event,150).GET().build());
        fetch(completedUrl(events),out);
    }

    /** Downloads a finished Agnes clip. The URL comes from the API reply, so only Agnes' own hosts are followed; the client never follows redirects. */
    public static void fetchAgnes(String url,Path out)throws IOException,InterruptedException{
        if(!agnesMedia(url))throw new IOException("Unexpected Agnes media host");
        fetch(url,out);
    }
    static boolean agnesMedia(String url){
        try{
            URI u=URI.create(url);
            return "https".equals(u.getScheme())&&u.getUserInfo()==null&&u.getPort()==-1&&u.getHost()!=null&&u.getHost().endsWith(".agnes-ai.space");
        }catch(IllegalArgumentException malformed){return false;}
    }

    private static void fetch(String url,Path out)throws IOException,InterruptedException{
        var result=CLIENT.send(request(url,45).GET().build(),HttpResponse.BodyHandlers.ofByteArray());
        byte[] bytes=result.body();
        if(result.statusCode()!=200||bytes.length<1024||bytes.length>64000000||
            bytes[4]!='f'||bytes[5]!='t'||bytes[6]!='y'||bytes[7]!='p')throw new IOException("Expected MP4");
        Files.write(out,bytes);
    }

    static String completedUrl(String events)throws IOException{
        boolean complete=false;
        for(String line:events.split("\\R")){
            if(line.startsWith("event:"))complete=line.substring(6).trim().equals("complete");
            if(complete&&line.startsWith("data:")){
                JsonNode data=JSON.readTree(line.substring(5));
                String url=data.path(0).path("video").path("url").asText();
                String prefix=ROOT+"file=/tmp/gradio/";
                if(url.startsWith(prefix)&&url.substring(prefix.length()).matches("[a-f0-9]+/[A-Za-z0-9_-]+[.]mp4"))return url;
            }
        }
        throw new IOException("No video returned by hosted queue");
    }
}
