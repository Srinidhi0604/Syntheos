package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.jupiter.api.Assertions.*;

class OcrServiceTest {
    @Test void keepsValidGroundingAndRejectsInvertedBoxes(){
        var regions=OcrService.regions("<|ref|>note<|/ref|> <|det|>[[10,20,40,50],[80,90,1,2]]<|/det|>");
        org.junit.jupiter.api.Assertions.assertEquals(java.util.List.of(new OcrService.Region("note",10,20,40,50)),regions);
    }

    private static final String IMAGE="data:image/png;base64,iVBORw0KGgo=";

    @Test void cleansDeepSeekMarkup(){
        String raw="<|ref|>Lysozyme<|/ref|><|det|>[[10, 20, 300, 40]]<|/det|>\n<|grounding|>T4L L99A\r\n\n\n\n\n<|ref|>Tm +4 C<|/ref|><|det|>[[1,2,3,4]]<|/det|>  ";
        assertEquals("Lysozyme\nT4L L99A\n\n\nTm +4 C",OcrService.clean(raw));
        assertEquals("",OcrService.clean(null));
    }
    @Test void normalizesEndpoint(){
        assertEquals("http://h:8000/v1/chat/completions",OcrService.endpoint("http://h:8000/v1/"));
        assertEquals("http://h:8000/v1/chat/completions",OcrService.endpoint("http://h:8000/v1/chat/completions"));
    }
    @Test void notConfiguredDoesNotCallAnything(){
        var s=new OcrService(new OcrService.Config(null,"deepseek-ai/DeepSeek-OCR",null,"Free OCR.",Duration.ofSeconds(5),null,null));
        assertFalse(s.configured());
        assertThrows(IllegalStateException.class,()->s.recognize(IMAGE));
    }
    @Test void readsChatCompletionFromServer()throws Exception{
        var seen=new AtomicReference<String>();var auth=new AtomicReference<String>();
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/v1/chat/completions",ex->{
            seen.set(new String(ex.getRequestBody().readAllBytes(),StandardCharsets.UTF_8));
            auth.set(ex.getRequestHeaders().getFirst("Authorization"));
            byte[] out="{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"<|ref|>BRCA1<|/ref|><|det|>[[1,2,3,4]]<|/det|> C61G\"}}]}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type","application/json");ex.sendResponseHeaders(200,out.length);
            ex.getResponseBody().write(out);ex.close();
        });
        server.start();
        try{
            String base="http://127.0.0.1:"+server.getAddress().getPort()+"/v1/";
            var s=new OcrService(new OcrService.Config(base,"deepseek-ai/DeepSeek-OCR","secret","Free OCR.",Duration.ofSeconds(5),
                "{\"vllm_xargs\":{\"ngram_size\":30,\"window_size\":90,\"whitelist_token_ids\":[128821,128822]}}",null));
            var r=s.recognize(IMAGE);
            assertEquals("BRCA1 C61G",r.text());
            assertEquals("deepseek-ai/DeepSeek-OCR",r.model());
            assertEquals("Bearer secret",auth.get());
            JsonNode req=new ObjectMapper().readTree(seen.get());
            assertEquals("deepseek-ai/DeepSeek-OCR",req.path("model").asText());
            assertEquals(0,req.path("temperature").asInt());
            assertEquals(2048,req.path("max_tokens").asInt());
            JsonNode content=req.path("messages").path(0).path("content");
            assertEquals("user",req.path("messages").path(0).path("role").asText());
            assertEquals("image_url",content.path(0).path("type").asText());
            assertEquals(IMAGE,content.path(0).path("image_url").path("url").asText());
            assertEquals("text",content.path(1).path("type").asText());
            assertEquals("Free OCR.",content.path(1).path("text").asText());
            assertEquals(30,req.path("vllm_xargs").path("ngram_size").asInt());
            assertEquals(128822,req.path("vllm_xargs").path("whitelist_token_ids").path(1).asInt());
        }finally{server.stop(0);}
    }
    @Test void invalidExtraBodyIsIgnored(){
        for(String bad:new String[]{"not json","[1,2]"}){
            var s=new OcrService(new OcrService.Config("http://127.0.0.1:1/v1","m",null,"Free OCR.",Duration.ofSeconds(3),bad,null));
            assertTrue(s.configured());
        }
    }
    @Test void picksThePromptForTheMode(){
        var s=new OcrService(new OcrService.Config("http://h/v1","m",null,"Free OCR.",Duration.ofSeconds(5),null,null));
        assertEquals("Free OCR.",s.promptFor(OcrService.Mode.TEXT));
        assertEquals(OcrService.DEFAULT_FIGURE_PROMPT,s.promptFor(OcrService.Mode.FIGURE));
        assertEquals("<|grounding|>Convert the document to markdown.",OcrService.DEFAULT_FIGURE_PROMPT);
        var custom=new OcrService(new OcrService.Config("http://h/v1","m",null,"Free OCR.",Duration.ofSeconds(5),null,"Describe the diagram."));
        assertEquals("Describe the diagram.",custom.promptFor(OcrService.Mode.FIGURE));
        assertEquals(OcrService.Mode.FIGURE,OcrService.Mode.of("Figure"));
        assertEquals(OcrService.Mode.TEXT,OcrService.Mode.of(null));
        assertEquals(OcrService.Mode.TEXT,OcrService.Mode.of("text"));
        assertEquals("figure",OcrService.Mode.FIGURE.wire());
    }
    @Test void unreachableServerIsAnOcrError(){
        var s=new OcrService(new OcrService.Config("http://127.0.0.1:1/v1","m",null,"Free OCR.",Duration.ofSeconds(3),null,null));
        assertThrows(OcrService.OcrException.class,()->s.recognize(IMAGE));
    }
}
