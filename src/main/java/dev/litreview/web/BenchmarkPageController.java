package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;

/** The Stability benchmarks page. Runs and scorecards come from the Python benchmark service (main.py). */
@Controller
public class BenchmarkPageController {
    @GetMapping("/app/benchmarks")
    public String page(Model model){
        String api=System.getenv("SYNTHEOS_BENCHMARK_API");
        model.addAttribute("benchmarkApi",(api==null||api.isBlank())?"http://localhost:8000":api.trim());
        return "benchmark-workspace";
    }
}
