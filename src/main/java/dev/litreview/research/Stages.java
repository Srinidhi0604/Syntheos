package dev.litreview.research;

import dev.litreview.service.LlmExtractionService;

/** The stages of one run, all built on the same Model, so the provider a run uses travels with the run and not with a thread. */
record Stages(ResearchAgent agent, Screening screening, Extraction extraction, ReportWriter writer, GridBuilder grid, CrossPaperAnalysis crossPaper, ChartData chart, VerdictJudge verdicts, GapFinder gaps) {
    static Stages of(Model model, LlmExtractionService llm) {
        Model heavy = model.heavy();// the long reasoning stages; screening and extraction stay on the cheap model
        return new Stages(new ResearchAgent(model), new Screening(model), new Extraction(model, new PaperAnalysis(llm, model)), new ReportWriter(heavy),
                new GridBuilder(model), new CrossPaperAnalysis(heavy), new ChartData(model), new VerdictJudge(heavy), new GapFinder(heavy));
    }
}
