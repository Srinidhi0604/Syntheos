package dev.litreview.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** The Protein structures page. Its data comes from StructureController. */
@Controller
public class ProteinPageController {
    @GetMapping("/app/proteins")
    public String page(){return "protein-workspace";}
}
