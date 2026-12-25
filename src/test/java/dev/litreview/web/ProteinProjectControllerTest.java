package dev.litreview.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.web.ProteinProjectController.Entry;
import dev.litreview.web.ProteinProjectController.Project;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class ProteinProjectControllerTest {
    @TempDir Path dir;
    private ProteinProjectController api;
    private final UUID id=UUID.randomUUID();
    @BeforeEach void init(){api=new ProteinProjectController(new ObjectMapper(),dir);}
    private Project project(int rev,Entry... entries){
        return new Project(id,rev,"","Example","","","","",List.of(entries),List.of());
    }
    @Test void optionalViewSurvivesLegacyWrites() throws Exception {
        var mapper=new ObjectMapper();
        var legacy=mapper.valueToTree(project(0));
        ((com.fasterxml.jackson.databind.node.ObjectNode)legacy).remove("workspaceView");
        var initial=api.save(id,mapper.treeToValue(legacy,Project.class));
        assertNull(initial.workspaceView());
        var payload=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.valueToTree(initial);
        payload.putObject("workspaceView").put("pdbId","1LYZ").put("ph",6.4);
        var saved=api.save(id,mapper.treeToValue(payload,Project.class));
        assertEquals("1LYZ",saved.workspaceView().get("pdbId"));
        var updated=api.save(id,project(2));
        assertEquals(saved.workspaceView(),updated.workspaceView());
        assertEquals(saved.workspaceView(),api.revision(id,2).workspaceView());
        assertEquals(409,assertThrows(ResponseStatusException.class,()->api.save(id,saved)).getStatusCode().value());
    }
    @Test void structureReferencePersistsAcrossLegacyWritesAndValidatesSource()throws Exception{
        var ref=new ProteinProjectController.Structure("af","predicted","P04637","af-P04637-F1","P04637",
            "AF-P04637-F1","6","AlphaFold Protein Structure Database","Cellular tumor antigen p53","A","175","R","2026-12-25T00:00:00Z");
        var initial=api.save(id,new Project(id,0,"","Example","P04637","af","","",List.of(),List.of(),null,ref));
        assertEquals(ref,initial.structure());
        var legacy=api.save(id,new Project(id,1,"","Example","P04637","af","","",List.of(),List.of()));
        assertEquals(ref,legacy.structure());
        assertEquals(ref,api.revision(id,1).structure());
        var bad=new ProteinProjectController.Structure("af","experimental","P04637",null,null,null,null,null,null,null,null,null,null);
        assertEquals(400,assertThrows(ResponseStatusException.class,()->
            api.save(id,new Project(id,2,"","Example","P04637","af","","",List.of(),List.of(),null,bad))).getStatusCode().value());
    }

    @Test void keepsReviewsAcrossLegacyWritesAndRevisions()throws Exception{
        var r=new ProteinProjectController.Review("P04637","pdb","1TUP","B","150","T",
            "Question","Check numbering","","","",null,"","154",2);
        var saved=api.save(id,new Project(id,0,"","Example","","","","",List.of(),List.of(r)));
        assertFalse(saved.reviews().get(0).recorded().isBlank());
        assertEquals(saved.reviews(),api.save(id,project(1)).reviews());
        assertEquals(saved,api.revision(id,1));
        assertThrows(ResponseStatusException.class,()->api.save(id,
            new Project(id,2,"","Example","","","","",List.of(),List.of(r))));
    }
    private Entry item(int stage,String name,String value,UUID... links){
        return new Entry(UUID.randomUUID(),stage,List.of(name,"",value),"","","","","","",List.of(links));
    }
    @Test void savesSnapshotsAndRefusesStaleWrites()throws Exception{
        var original=api.save(id,project(0));
        var newer=api.save(id,project(1,item(0,"S","")));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->api.save(id,original)).getStatusCode().value());
        init();
        assertEquals(newer,api.read(id));
        assertEquals(original,api.revision(id,1));
        assertEquals(List.of(1),api.revisions(id));
        assertEquals(id,api.list().get(0).id());
    }
    @Test void validatesMaterialLinksWithinThisProject()throws Exception{
        var antibody=item(2,"A","V");
        var lot=item(3,"L","2025-01-01");
        var observation=item(4,"R","example",antibody.id(),lot.id());
        assertThrows(ResponseStatusException.class,()->api.save(id,project(0,antibody,observation)));
        api.save(id,project(0,antibody,lot,observation));
        assertEquals(observation,api.read(id).entries().get(2));
    }
    @Test void rejectsInvalidFieldsAndAmbiguousIdentifiers(){
        for(var bad:List.of(project(0,item(1,"B","NaN")),project(0,item(1,"B","101")),
                project(0,item(0,"S",""),item(0," s ","")),project(0,item(3,"L","2025-02-29")),
                project(0,item(5,"unknown","")))){
            assertEquals(400,assertThrows(ResponseStatusException.class,()->api.save(id,bad)).getStatusCode().value());
        }
    }
}
