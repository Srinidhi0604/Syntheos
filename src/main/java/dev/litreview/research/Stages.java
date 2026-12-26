package dev.litreview.research;

import dev.litreview.service.LlmExtractionService;

/** The stages of one run, all built on the same Model, so the provider a run uses travels with the run and not with a thread. */
record Stages(ResearchAgent agent, Screening screening, Extraction extraction, ReportWriter writer, GridBuilder grid, CrossPaperAnalysis crossPaper, ChartData chart, VerdictJudge verdicts, GapFinder gaps) {
    static Stages of(Model model, LlmExtractionService llm) {
        return new Stages(new ResearchAgent(model), new Screening(model), new Extraction(model, new PaperAnalysis(llm, model)), new ReportWriter(model),
                new GridBuilder(model), new CrossPaperAnalysis(model), new ChartData(model), new VerdictJudge(model), new GapFinder(model));
    }
}
