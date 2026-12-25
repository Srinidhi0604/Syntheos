package dev.litreview.service;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import java.time.Duration;
import java.time.LocalDateTime;

/** Runs saved searches. It works from copies and takes no lock of its own, so a slow search never blocks page loads. */
@Service
public class RoutineService {
    private static final System.Logger LOG=System.getLogger(RoutineService.class.getName());
    private final WorkspaceService workspace;
    public RoutineService(WorkspaceService workspace){this.workspace=workspace;}

    public void runRoutine(String id){workspace.state().routines.stream().filter(r->r.id.equals(id)).findFirst().ifPresent(r->workspace.finishRoutine(id,workspace.search(r.query)));}
    @Scheduled(fixedDelay=3600000) public void scheduledRoutines(){for(var r:workspace.state().routines){if(!r.enabled)continue;try{LocalDateTime last=r.lastRun.isBlank()?LocalDateTime.MIN:LocalDateTime.parse(r.lastRun);if(Duration.between(last,LocalDateTime.now()).toHours()>=hoursBetweenRuns(r.frequency))runRoutine(r.id);}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"scheduled routine failed: "+e);}}}
    /** "monthly" is 30 days, not a calendar month: the scheduler and lastRun both work in hours. An unknown value stays weekly, so one odd routine cannot stop the rest. */
    private static long hoursBetweenRuns(String frequency){return switch(frequency==null?"":frequency){case "daily"->24;case "monthly"->720;default->168;};}
}
