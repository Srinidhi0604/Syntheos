package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** The Chance Line moved into the benchmarks page as its Measured accuracy tab; this keeps the old address working. */
@Controller
public class ChanceLinePageController {
    @GetMapping("/app/chance-line")
    public String page(){
        return "redirect:/app/benchmarks?view=accuracy";
    }
}
