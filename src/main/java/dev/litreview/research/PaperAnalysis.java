package dev.litreview.research;

import static dev.litreview.research.Citations.safe;

import dev.litreview.model.Paper;
import dev.litreview.service.LlmExtractionService;
import java.util.List;

/** Per-paper analysis: the five slide fields for sources that do not have them yet, capped to protect the daily model cap. */
class PaperAnalysis {
    static final int PER_RUN_CAP = 6;
    private final LlmExtractionService llm;
    private final Model model;

    PaperAnalysis(LlmExtractionService llm, Model model) { this.llm = llm; this.model = model; }

    /** Fills insights on up to PER_RUN_CAP sources in place and returns how many were analysed. */
    int analyse(List<Paper> sources) {
        int done = 0;
        for (Paper p : sources) {
            if (done == PER_RUN_CAP) break;
            if (!p.getInsights().isEmpty()) continue;
            String full = Citations.normalize(p.getFullText());
            if (safe(p.getAbstractText()).isBlank() && full.isBlank() && safe(p.getConclusionText()).isBlank()) continue;
            String discussion = full.substring(Math.max(0, full.length() - 6000));
            p.setInsights(llm.extract(model.provider(), p.getDoi(), p.getAbstractText(), "", discussion, "", "", p.getConclusionText()));
            p.setExtractionMode(llm.lastMode());
            done++;
        }
        return done;
    }
}
