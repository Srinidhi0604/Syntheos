package dev.litreview.service;

import dev.litreview.model.RunReport;
import dev.litreview.model.WorkspaceState;
import dev.litreview.research.ResearchRun;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import static org.junit.jupiter.api.Assertions.*;

/** A restart leaves no worker thread behind, so a run that was still working must be settled at startup. */
class ResearchRunRecoveryTest {
    @TempDir Path dir;
    private static WorkspaceState.AgentSession session(String phase,String gapStatus){var s=new WorkspaceState.AgentSession();s.phase=phase;s.gapStatus=gapStatus;s.response="Queued — collecting evidence";var step=new RunReport.Step("extract","Extract data");step.status="running";s.steps.add(step);return s;}
    private static WorkspaceState.AgentSession finished(String gapStatus){var s=session("complete",gapStatus);s.response="Here is the answer.";s.steps.get(0).status="done";return s;}

    @Test void aRestartMarksAnUnfinishedRunAsFailedInsteadOfLeavingItPolling(){
        var workspace=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));
        var stopped=session("reading","none");var done=finished("done");var gapping=finished("running");
        workspace.addSession(stopped);workspace.addSession(done);workspace.addSession(gapping);
        new ResearchRun(workspace,q->null,(s,u,n,schema,max)->"",null).recover();
        var after=workspace.session(stopped.id).orElseThrow();
        assertEquals("failed",after.phase);
        assertTrue(after.response.startsWith("Research failed:"),"the front end reads this prefix: "+after.response);
        assertTrue(after.response.contains("restarted"));
        assertEquals("failed",after.steps.get(0).status);
        var untouched=workspace.session(done.id).orElseThrow();
        assertEquals("complete",untouched.phase);assertEquals("Here is the answer.",untouched.response);assertEquals("done",untouched.steps.get(0).status);
        var gaps=workspace.session(gapping.id).orElseThrow();
        assertEquals("complete",gaps.phase,"a finished run stays finished");assertEquals("failed",gaps.gapStatus);assertTrue(gaps.gapNote.contains("restarted"));
    }
}
