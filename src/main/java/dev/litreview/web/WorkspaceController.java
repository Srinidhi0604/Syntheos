package dev.litreview.web;

import dev.litreview.model.*;
import dev.litreview.research.ResearchRun;
import dev.litreview.service.RoutineService;
import dev.litreview.service.WorkspaceService;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@Controller
public class WorkspaceController {
    private final WorkspaceService workspace;
    private final ResearchRun research;
    private final RoutineService routines;
    public WorkspaceController(WorkspaceService workspace,ResearchRun research,RoutineService routines){this.workspace=workspace;this.research=research;this.routines=routines;}
    @GetMapping({"/workspace","/search","/library","/agent","/reports","/reviews","/routines","/admin"})
    public String page(@RequestParam(name="q",required=false) String q,Model model,jakarta.servlet.http.HttpServletRequest request){
        String path=request.getRequestURI();String view=path.equals("/")?"workspace":path.substring(1);
        if(path.equals("/agent"))return "redirect:/app/agent";
        // The agent pages replace these; ?saved=1 still opens the earlier library reports and manual screening.
        if((path.equals("/reports")||path.equals("/reviews"))&&request.getParameter("saved")==null)return "redirect:/app"+path;
        if(path.equals("/library"))return "redirect:/app/library";
        var state=workspace.state();state.sessions.removeIf(s->!SignedIn.maySee(s,request));
        model.addAttribute("view",view);model.addAttribute("state",state);model.addAttribute("query",q==null?"":q);
        List<Paper> results=path.equals("/search")&&q!=null&&!q.isBlank()?workspace.search(q):List.of();
        if(path.equals("/search")&&q!=null&&!q.isBlank())workspace.recordSearch(q,results.size());
        model.addAttribute("total",results.size());
        model.addAttribute("results",results.subList(0,Math.min(100,results.size())));
        Set<String> saved=new HashSet<>();for(Paper p:workspace.state().library)saved.add(p.getDoi().toLowerCase(Locale.ROOT));
        model.addAttribute("savedDois",saved);
        model.addAttribute("searchMessages",workspace.searchMessages());return "workspace";
    }
    @PostMapping("/search/history/remove") public String forgetSearch(@RequestParam String q){workspace.forgetSearch(q);return "redirect:/search";}
    @PostMapping("/search/history/clear") public String clearSearches(){workspace.clearSearchHistory();return "redirect:/search";}
    @PostMapping("/library/add") public String add(jakarta.servlet.http.HttpServletRequest request){String[] dois=request.getParameterValues("doi");if(dois!=null)for(String d:dois)workspace.add(d);/* raw values: Spring's List binding would split DOIs containing commas */return "redirect:/library";}
    @PostMapping("/library/remove") public String remove(@RequestParam String doi){workspace.remove(doi);return "redirect:/library";}
    @PostMapping("/reports/create") public String report(@RequestParam String question){if(question.isBlank())return "redirect:/reports?saved=1";workspace.report(question);return "redirect:/reports?saved=1";}
    @GetMapping("/reports/{id}/download")@ResponseBody public org.springframework.http.ResponseEntity<String> reportDownload(@PathVariable String id){var report=workspace.state().reports.stream().filter(r->r.id.equals(id)).findFirst().orElseThrow(()->new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));return org.springframework.http.ResponseEntity.ok().header("Content-Disposition","attachment; filename=\"research-report.md\"").contentType(org.springframework.http.MediaType.parseMediaType("text/markdown;charset=UTF-8")).body(report.content);}
    @PostMapping("/reviews/create") public String review(@RequestParam String title,@RequestParam String question,@RequestParam(defaultValue="") String criteria){if(title.isBlank()||question.isBlank())return "redirect:/reviews?saved=1";workspace.review(title,question,criteria);return "redirect:/reviews?saved=1";}
    @PostMapping("/reviews/screen") public String screen(@RequestParam String id,@RequestParam String doi,@RequestParam String decision,@RequestParam(defaultValue="") String reason){workspace.screen(id,doi,decision,reason);return "redirect:/reviews?saved=1";}
    /** A blank name or query, or an unknown frequency, saved a routine that could never run as the reviewer expected. */
    @PostMapping("/routines/create") public String routine(@RequestParam String name,@RequestParam String query,@RequestParam(defaultValue="weekly") String frequency){if(name.isBlank()||query.isBlank()||!List.of("daily","weekly","monthly").contains(frequency))return "redirect:/routines";workspace.routine(name,query,frequency);return "redirect:/routines";}
    @PostMapping("/routines/toggle") public String toggle(@RequestParam String id){workspace.toggleRoutine(id);return "redirect:/routines";}
    @PostMapping("/routines/run") public String run(@RequestParam String id){routines.runRoutine(id);return "redirect:/routines";}
    @PostMapping("/agent/ask") public String ask(@RequestParam String question,@RequestParam(defaultValue="agent") String engine){if(question.isBlank())return "redirect:/app/agent";var session=research.start(question,engine.equals("evidence")?"fast":"balanced");/* "evidence" = excerpts, no model */return "redirect:/app/agent?session="+session.id;}
    @PostMapping("/agent/remove") public String removeAgentSession(@RequestParam String id,jakarta.servlet.http.HttpServletRequest request){if(workspace.session(id).filter(s->SignedIn.maySee(s,request)).isPresent())workspace.removeSession(id);return "redirect:/agent";}
    @PostMapping("/admin/members/add") public String member(@RequestParam String name){workspace.addMember(name);return "redirect:/admin";}
    @PostMapping("/admin/members/remove") public String removeMember(@RequestParam String name){workspace.removeMember(name);return "redirect:/admin";}
}
