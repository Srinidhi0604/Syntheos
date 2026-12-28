package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.service.DossierStore;
import dev.litreview.service.HypothesisDossier;
import dev.litreview.service.HypothesisDossier.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletRequest;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class DossierControllerTest {
    @Test void streamAndExportOnlyWhenRequested(@TempDir Path dir)throws Exception{
        var store=new DossierStore(dir);
        var chain=new HypothesisDossier((p,c,v,s)->null,a->null,ctx->{
            assertTrue(ctx.deep());
            var quote="The quoted passage is reproduced here from the saved paper.";
            var objection=new Objection("1","weakens","Limited sample.",quote,"Uncertain precision.","high",
                "Repeat independently.","10.1234/example",quote,null,null,false);
            var report=new Report(List.of(objection),2,List.of("search"),3,1,List.of(),List.of("1. Example"),Map.of(),false);
            return new Evidence("reviewer2","Reviewer 2","done","One objection",null,List.of(),List.of(),"",report);
        });
        var api=new DossierController(chain,store);
        var json=new ObjectMapper();
        for(Object flag:List.of("false","true",false,true)){
            var out=new ByteArrayOutputStream();
            api.run(Map.of("hypothesis","<script>Example</script>","reviewer2",flag,"deep",true),new MockHttpServletRequest()).writeTo(out);
            var lines=out.toString(StandardCharsets.UTF_8).lines().toList();
            boolean on=Boolean.TRUE.equals(flag);
            assertEquals(on?6:5,lines.size());
            var id=json.readTree(lines.get(lines.size()-1)).get("dossier").asText();
            var export=api.markdown(id);
            assertEquals(on?200:404,export.getStatusCode().value());
            if(on){
                assertEquals("reviewer2",json.readTree(lines.get(4)).get("step").asText());
                String md=export.getBody();
                assertFalse(md.contains("<script>"));
                assertTrue(md.contains("draft for researcher review, not a finding"));
                assertTrue(md.contains("Repeat independently."));
                assertTrue(md.contains("2 dropped"));
            }
        }
    }
    @Test void fifthStepFailureKeepsAllFourLines(){
        var chain=new HypothesisDossier((p,c,v,s)->null,a->null,c->{throw new IllegalStateException("offline");});
        var d=chain.run(DossierController.context(Map.of("hypothesis","Test","reviewer2",true)),e->{});
        assertEquals(5,d.evidence().size());
        assertEquals("unavailable",d.evidence().get(4).status());
    }
}
