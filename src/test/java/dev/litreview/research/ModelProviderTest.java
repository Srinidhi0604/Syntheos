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
}
