package dev.litreview.research;

import dev.litreview.service.AiProvider;
import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.concurrent.Executors;
import static org.junit.jupiter.api.Assertions.*;

/** A private run's provider is a property of the run, so it must hold on whatever thread a stage runs on. */
class ModelProviderTest {
    private static final AiProvider.Config AGNES = new AiProvider.Config("Agnes", "http://127.0.0.1:1", "", "stand-in", List.of(), "", true);

    @Test void aPrivateRunsProviderSurvivesAThreadHop()throws Exception{
        var pool=Executors.newSingleThreadExecutor();
        try{
            var model=Model.using(AGNES);
            assertSame(AGNES,pool.submit(model::provider).get(),"the provider is on the model, not on the thread that built it");
            assertSame(AGNES,pool.submit(()->model.forNotes().provider()).get());
        }finally{pool.shutdown();}
    }
    @Test void aModelFromNotesKeepsTheNotesBehavioursOnTheConfig(){
        assertTrue(AGNES.notes(),"the larger answer limit and the second try travel on the config");
        assertFalse(new AiProvider.Config("Agnes","http://127.0.0.1:1","","m",List.of(),"").notes(),"an ordinary Agnes config does not get them");
    }
    @Test void aFakeModelAnswersForItselfWhenAskedForTheNotesModel(){
        Model fake=(s,u,n,schema,max)->"fake";
        assertSame(fake,fake.forNotes(),"checks pass fakes, and a fake must not be swapped for Agnes");
    }
    @Test void theLiveModelSwitchesToAgnesForNotesAndOtherwiseFollowsTheApp(){
        var notes=Model.live().forNotes().provider();
        assertEquals("Agnes",notes.name());assertTrue(notes.notes());
        var ordinary=Model.live().provider();
        assertTrue(ordinary==null||!ordinary.notes(),"an ordinary run never gets the notes behaviours");
    }

    @Test void anOrdinaryAgnesConfigMovesToTheHeavyModelAndOtherProvidersAreLeftAlone(){
        var cheap=new AiProvider.Config("Agnes","http://127.0.0.1:1","k","agnes-3.0-flash",List.of(),"");
        var heavy=AiProvider.heavyFor(cheap);
        assertEquals("agnes-3.0-pro",heavy.model());assertTrue(heavy.notes(),"heavy jobs get thinking, room and a second try");
        assertEquals("k",heavy.key(),"the key travels with it");
        assertEquals(cheap.endpoint(),heavy.endpoint(),"so does the endpoint");
        assertTrue(heavy.fallbacks().contains("agnes-2.5-pro"),"2.5-pro is only the failover");
        assertSame(heavy,AiProvider.heavyFor(heavy),"a config already heavy stays as it is");
        var gemini=new AiProvider.Config("Gemini","http://127.0.0.1:1","k","gemini-x",List.of(),"");
        assertSame(gemini,AiProvider.heavyFor(gemini),"only Agnes has a heavier tier");
        assertNull(AiProvider.heavyFor(null));
        Model fake=(s,u,n,schema,max)->"fake";
        assertSame(fake,fake.heavy(),"a fake must not be swapped for Agnes");
    }
}
