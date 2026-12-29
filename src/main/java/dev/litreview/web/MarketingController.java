package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@Controller
public class MarketingController {
    private final dev.litreview.service.WorkspaceService workspace;
    private final dev.litreview.service.CompetitorService competitors;
    public MarketingController(dev.litreview.service.WorkspaceService workspace,dev.litreview.service.CompetitorService competitors){this.workspace=workspace;this.competitors=competitors;}
    public record Feature(String slug,String name,String subtitle,String title,String description,String action,String number){}
    public record Industry(String slug,String name,String subtitle,String title,String description,List<String> useCases){}
    public record Panel(String title,String text,String label,List<String> lines){}
    private static final List<Feature> FEATURES=List.of(
        new Feature("research-agent","Research agent","Work through complex questions","Follow the evidence, wherever it leads.","Ask a research question, discover relevant papers, and keep every source visible as your investigation grows.","Open agent","01"),
        new Feature("reports","Reports","Turn sources into a clear brief","A research report you can trace back to the source.","Build a report from the papers you have saved, with abstracts, conclusions, and extracted findings together in one place.","Create a report","02"),
        new Feature("systematic-review","Systematic reviews","Screen with a clear method","A transparent path from search to synthesis.","Define criteria, gather papers, record inclusion decisions and reasons, then inspect an evidence extraction table.","Start a review","03"),
        new Feature("search","Literature search","Find the work that matters","Search the literature with a question in mind.","Explore scholarly papers from OpenAlex, inspect abstracts and DOIs, and save the papers you want to examine further.","Search papers","04"),
        new Feature("library","Library","Keep your evidence together","Your research, organized and ready to reuse.","Save papers by DOI and bring them into new reports and reviews without rebuilding your collection each time.","Open library","05"),
        new Feature("routines","Scheduled searches","Keep up with new research","Let your literature search run again.","Schedule a topic search daily or weekly and save newly discovered papers to your library.","Schedule a search","06")
    );
    private static final List<Industry> INDUSTRIES=List.of(
        new Industry("medtech","Medtech","Evidence for safer medical devices","Research across the device lifecycle","Explore the literature on device design, performance, safety and clinical outcomes, then organize the papers into a review.",List.of("Preclinical evidence","Clinical endpoints","Device safety","Comparative effectiveness","Literature review for submissions")),
        new Industry("consumer-goods","Consumer goods","Evidence for products people use","Research behind better products","Search and compare published research on ingredients, materials, effectiveness and consumer outcomes.",List.of("Ingredient evidence","Product safety","Performance comparisons","Consumer health outcomes")),
        new Industry("policy","Policy","Research for public decisions","Make policy evidence easier to inspect","Collect studies around a policy question, record inclusion decisions and trace each extracted claim to a paper.",List.of("Public health","Education","Labor and economics","Environment","Housing and communities")),
        new Industry("academia","Academia","Tools for students and researchers","Move from question to literature review","Search scholarly work, save a library, screen papers and export a source-linked comparison table.",List.of("Literature discovery","Research proposals","Systematic reviews","Evidence tables","Citation management"))
    );
    private void common(Model model){model.addAttribute("features",FEATURES);model.addAttribute("industries",INDUSTRIES);}
    @GetMapping({"/","/welcome"}) public String landing(Model model){common(model);model.addAttribute("compare",competitors.view());return "landing";}
    @GetMapping("/compare") public String compare(Model model){common(model);model.addAttribute("compare",competitors.view());return "compare";}
    @GetMapping("/architecture") public String architecture(Model model){common(model);return "architecture";}
    @GetMapping("/solutions/{slug}") public String solution(@PathVariable String slug,Model model){
        Feature feature=FEATURES.stream().filter(f->f.slug.equals(slug)).findFirst().orElse(null);
        if(feature==null)return "redirect:/";
        model.addAttribute("feature",feature);common(model);
        model.addAttribute("savedPapers",workspace.state().library);
        if(slug.equals("search")){
            List<dev.litreview.model.Paper> library=List.copyOf(workspace.state().library);
            model.addAttribute("demoPapers",library.subList(0,Math.min(5,library.size())));
            model.addAttribute("librarySize",library.size());
            return "solution-search";
        }
        model.addAttribute("panels",switch(slug){
            case "research-agent" -> List.of(new Panel("Work through your toughest questions","Start with a question and follow the relevant literature. Keep the papers you discover available for the next step.","A research session",List.of("Ask a focused research question","Discover relevant scholarly papers","Inspect titles and verified DOIs")),new Panel("Make the source of each finding visible","Review source excerpts, check context and correct extracted fields before using the results.","From paper to evidence",List.of("Upload the original PDF","Read supporting text snippets","Correct and export the evidence table")),new Panel("Build on your work over time","Your saved library carries sources into reports, reviews and future research sessions.","Your research workspace",List.of("Library","Research reports","Systematic reviews")));
            case "reports" -> List.of(new Panel("Start with a research question","Gather relevant papers in your library, then create a report that brings their evidence together.","Research report",List.of("Question and source list","Abstracts and conclusions","Extracted findings")),new Panel("Keep control of the evidence","Inspect the source text and correct extractions. Reports currently assemble the findings in your saved library.","Review before sharing",List.of("Read the original sources","Check gaps and limitations","Export the comparison table")));
            case "search" -> List.of(new Panel("Search with a question in mind","Use a natural language question or keywords to discover scholarly papers through OpenAlex.","Literature discovery",List.of("Enter your topic","Review abstracts and metadata","Save relevant papers by DOI")),new Panel("How does literature search work?","Search returns scholarly metadata and available abstracts. Follow each DOI to the publisher and upload a PDF when full text is needed.","From query to paper",List.of("Search the scholarly index","Inspect the source metadata","Build your research library")));
            case "systematic-review" -> List.of(new Panel("A clear method at every step","Record your question and eligibility criteria before screening papers in the library.","Review protocol",List.of("Define research question","Set inclusion and exclusion criteria","Gather candidate papers")),new Panel("Make screening decisions explicit","Include or exclude each paper and record the reason. Review the extraction for included papers.","Screening and extraction",List.of("Pending","Include with reason","Exclude with reason")));
            case "library" -> List.of(new Panel("A home for your research","Add papers by DOI or save them from search. Reuse the library across the workspace.","Saved sources",List.of("Title, authors and year","DOI and abstract","Reusable source collection")),new Panel("Bring your own papers","Upload PDFs alongside DOIs or BibTeX to extract source text and build a comparison.","Add papers",List.of("Import references","Attach corresponding PDFs","Inspect source evidence")));
            default -> List.of(new Panel("Keep a topic in view","Create a daily or weekly literature search and save newly discovered papers while the application is running.","Recurring literature search",List.of("Choose a query","Set a schedule","Review the latest run")),new Panel("Stay in control of the schedule","Run a search immediately, inspect its result count, or pause and resume a scheduled search.","Schedule controls",List.of("Run now","Pause","Resume")));
        });
        model.addAttribute("destination",switch(slug){case "research-agent"->"/app/agent";case "systematic-review"->"/reviews";default->"/"+slug;});
        return "solution";
    }
    @GetMapping("/industries/{slug}") public String industry(@PathVariable String slug,Model model){
        if(slug.equals("edu"))slug="academia";
        if(slug.equals("cpg"))slug="consumer-goods";
        String selectedSlug=slug;
        Industry industry=INDUSTRIES.stream().filter(i->i.slug.equals(selectedSlug)).findFirst().orElse(null);
        if(industry==null)return "redirect:/";
        common(model);model.addAttribute("industry",industry);return "industry";
    }
    @GetMapping({"/pricing","/customer-stories","/resources","/ai-for-pharma"}) public String publicPage(jakarta.servlet.http.HttpServletRequest request,Model model){
        common(model);
        String path=request.getRequestURI();
        if ("/resources".equals(path)) return "guides";
        if ("/pricing".equals(path)) { model.addAttribute("compare",competitors.view()); return "pricing"; }
        model.addAttribute("page",switch(path){case "/pricing"->"pricing";case "/customer-stories"->"stories";case "/ai-for-pharma"->"landscape";default->"resources";});
        return "public-page";
    }
}
