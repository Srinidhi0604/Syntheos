package dev.litreview.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import dev.litreview.model.Note;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** The free tier's refusals, played back by a local stand-in for Google. */
class NoteReaderTest {
    @TempDir Path dir;
    private HttpServer google;
    private final List<String> asked=new ArrayList<>();
    private final Map<String,Object[]> answers=new HashMap<>();
    private Instant now=Instant.parse("2026-12-25T20:00:00Z");
    private static final String DAILY="{\"error\":{\"code\":429,\"message\":\"Quota exceeded for metric generate_content_free_tier_requests, limit: 20\",\"details\":[{\"violations\":[{\"quotaId\":\"GenerateRequestsPerDayPerProjectPerModel-FreeTier\",\"quotaValue\":\"20\"}]},{\"retryDelay\":\"31s\"}]}}";
    private static final String MINUTE="{\"error\":{\"code\":429,\"message\":\"Quota exceeded, limit: 5. Please retry in 31.2s.\",\"details\":[{\"violations\":[{\"quotaId\":\"GenerateRequestsPerMinutePerProjectPerModel-FreeTier\",\"quotaValue\":\"5\"}]}]}}";

    @BeforeEach void start()throws Exception{
        google=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        google.createContext("/",x->{
            String model=new ObjectMapper().readTree(x.getRequestBody()).path("model").asText();asked.add(model);
            Object[] a=answers.getOrDefault(model,new Object[]{200,read("R175H lowers p53 stability.")});
            byte[] body=((String)a[1]).getBytes(java.nio.charset.StandardCharsets.UTF_8);x.sendResponseHeaders((int)a[0],body.length);x.getResponseBody().write(body);x.close();
        });
        google.start();
    }
    @AfterEach void stop(){google.stop(0);}
    private static String read(String text){
        try{ObjectMapper m=new ObjectMapper();String answer=m.writeValueAsString(Map.of("pages",List.of(Map.of("page",1,"markdown",text)),"parts",List.of(Map.of("kind","variant","text","R175H"),Map.of("kind","variant","text","C176"))));
            return m.writeValueAsString(Map.of("status","completed","steps",List.of(Map.of("type","thought"),Map.of("type","model_output","content",List.of(Map.of("type","text","text",answer))))));}catch(Exception e){throw new AssertionError(e);}
    }
    private NoteReader reader(){return new NoteReader(dir.resolve("allowance.json"),URI.create("http://127.0.0.1:"+google.getAddress().getPort()+"/"),"key",()->now);}
    private static List<Note.Page> page(){Note.Page p=new Note.Page();p.number=1;return List.of(p);}
    private NoteReader.Reading read(NoteReader r,int attempt)throws Exception{return r.read(page(),List.of(new byte[]{1}),attempt);}

    @Test void readsWithTheBestModelInOneRequest()throws Exception{
        var got=read(reader(),1);
        assertEquals("## Page 1\n\nR175H lowers p53 stability.",got.text());assertEquals("gemini-3.8-flash",got.model());assertEquals(List.of("gemini-3.8-flash"),asked);
        assertEquals(List.of("R175H"),got.parts().stream().map(p->p.text).toList(),"a lone residue is not a variant");
    }
    @Test void aUsedUpDayMovesToTheNextModelAndIsNotAskedAgain()throws Exception{
        answers.put("gemini-3.8-flash",new Object[]{429,DAILY});
        var r=reader();
        assertEquals("gemini-3.6-flash",read(r,1).model());read(r,1);
        assertEquals(List.of("gemini-3.8-flash","gemini-3.6-flash","gemini-3.6-flash"),asked);
        read(reader(),1);assertEquals("gemini-3.6-flash",asked.get(3),"a restart remembers which model is used up");
        now=Instant.parse("2026-12-26T09:00:00Z");// past midnight in California
        answers.clear();assertEquals("gemini-3.8-flash",read(r,1).model());
    }
    @Test void aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice()throws Exception{
        answers.put("gemini-3.8-flash",new Object[]{429,MINUTE});answers.put("gemini-3.6-flash",new Object[]{503,"{}"});
        var r=reader();
        var later=assertThrows(NoteReader.Later.class,()->read(r,1));
        assertEquals(now.plusSeconds(15),later.at);assertEquals(List.of("gemini-3.8-flash","gemini-3.6-flash"),asked);
        now=now.plusSeconds(16);assertThrows(NoteReader.Later.class,()->read(r,2));assertEquals(3,asked.size(),"the limited one is left alone until its time");
        now=now.plusSeconds(60);
        var got=read(r,3);assertEquals("gemini-3.5-flash-lite",got.model());assertTrue(got.second());
    }
    @Test void everythingUsedUpWaitsForGooglesNextDay(){
        for(String m:NoteReader.MODELS)answers.put(m,new Object[]{429,DAILY});
        var r=reader();
        var later=assertThrows(NoteReader.Later.class,()->read(r,1));
        assertEquals(Instant.parse("2026-12-26T08:01:00Z"),later.at);assertTrue(later.limit);
        assertThrows(NoteReader.Later.class,()->read(r,1));assertEquals(4,asked.size(),"no request is spent while every model is used up");
    }
    @Test void bothStrongReadersUsingUpTheirDayFallsToALiteOneInTheSameRead()throws Exception{
        answers.put("gemini-3.8-flash",new Object[]{429,DAILY});answers.put("gemini-3.6-flash",new Object[]{429,DAILY});
        var got=read(reader(),1);
        assertEquals("gemini-3.5-flash-lite",got.model(),"the lite reader still had allowance");assertTrue(got.second());
        assertEquals(List.of("gemini-3.8-flash","gemini-3.6-flash","gemini-3.5-flash-lite"),asked,"no second call and no wait for tomorrow");
    }
    @Test void aBadKeyAndUnreadablePagesSaySo(){
        answers.put("gemini-3.8-flash",new Object[]{400,"{\"error\":{\"message\":\"API key not valid. Please pass a valid API key.\"}}"});
        assertTrue(assertThrows(NoteReader.Failed.class,()->read(reader(),1)).getMessage().contains("key"));assertEquals(1,asked.size());
        answers.put("gemini-3.8-flash",new Object[]{200,read("")});
        assertTrue(assertThrows(NoteReader.Failed.class,()->read(reader(),1)).getMessage().contains("No writing"));
    }
    @Test void aDeadServiceWaitsInsteadOfFailing(){
        for(String m:NoteReader.MODELS)answers.put(m,new Object[]{503,"{}"});
        var later=assertThrows(NoteReader.Later.class,()->read(reader(),3));
        assertEquals(now.plusSeconds(45),later.at);assertFalse(later.limit);
    }
}
