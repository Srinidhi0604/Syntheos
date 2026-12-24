package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** The Protein structures page. Its data comes from StructureController. */
@Controller
public class ProteinPageController {
    @GetMapping("/app/protein-research")
    public String research(org.springframework.ui.Model model){
        String api=System.getenv("SYNTHEOS_BENCHMARK_API");
        model.addAttribute("benchmarkApi",(api==null||api.isBlank())?"http://localhost:8000":api.trim());
        return "protein-research";
    }

    @GetMapping("/app/proteins")
    public String page(){return "protein-workspace";}
}
