package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** The Chance Line page: every scorer against measured ddG. Its numbers come from static/data/chance-line.json, built from validation/RESULTS.md. */
@Controller
public class ChanceLinePageController {
    @GetMapping("/app/chance-line")
    public String page(){
        return "chance-line";
    }
}
