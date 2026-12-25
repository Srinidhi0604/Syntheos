package dev.litreview.research;

import dev.litreview.model.ResearchGap;
import dev.litreview.model.RunAnalysis;
import dev.litreview.model.RunReport;
import dev.litreview.model.Verdict;
import dev.litreview.model.WorkspaceState.AgentSession;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** Markdown downloads for a research session: the report (with its analysis) and the gap proposals. */
public final class ResearchMarkdown {
    private ResearchMarkdown() {}

    public static String report(AgentSession s) {
        StringBuilder b = new StringBuilder("# ").append(s.question).append("\n\n").append(s.response).append("\n");
        verdict(b, s.verdict);
        RunAnalysis a = s.analysis;
        if (a == null) return b.toString();
        b.append("\n## Analysis across sources\n\n_").append(a.note).append("_\n");
        section(b, "Abstract focus", a.abstractFocus);
        section(b, "Conclusion", a.conclusion);
        section(b, "Key contributions", a.contributions);
        section(b, "Gaps", a.gaps);
        section(b, "Future work", a.futureWork);
        return b.toString();
    }

    private static void verdict(StringBuilder b, Verdict v) {
        if (v == null) return;
        b.append("\n## Verdict on the hypothesis: ").append(v.label).append("\n\n> ").append(v.hypothesis).append("\n\n").append(v.reason)
                .append(" ").append(v.silent).append(" did not address it.").append(v.unverified == 0 ? "" : " " + v.unverified + " did not count, because the quote given was not found in the paper.")
                .append("\n\n_For researcher review. ").append(v.judgedBy).append(" judged each paper found and fixed rules picked the verdict. It does not say whether the hypothesis is true._\n\n");
        for (Verdict.Finding f : v.papers) if (!f.quote.isBlank()) b.append("- **").append(f.stance.equals("supports") ? "Supports" : "Contradicts").append(":** \"").append(f.quote).append("\" (").append(f.study).append(", ").append(f.title).append(f.url.isBlank() ? "" : ", " + f.url).append(")\n");
    }

    /** The written report as markdown, with numbered references. */
    static String body(RunReport r) {
        StringBuilder b = new StringBuilder();
        b.append(r.headline.text).append(marks(r.headline.cites)).append("\n\n## Abstract\n\n");
        for (RunReport.Block p : r.abstractBlocks) b.append(p.text).append(marks(p.cites)).append("\n\n");
        for (RunReport.Section section : r.sections) {
            b.append("## ").append(section.heading).append("\n\n");
            for (RunReport.Block block : section.blocks) {
                if (block.columns.isEmpty()) { b.append(block.text).append(marks(block.cites)).append("\n\n"); continue; }
                if (!block.text.isBlank()) b.append("**").append(block.text).append("**\n\n");
                b.append(row(block.columns, "Source")).append("|").append(" --- |".repeat(block.columns.size() + 1)).append("\n");
                for (RunReport.Row line : block.rows) b.append(row(line.cells, marks(line.cites).trim()));
                b.append("\n");
            }
        }
        b.append("## References\n\n");
        for (RunReport.Reference x : r.references)
            b.append(x.number).append(". ").append(x.authors).append(" (").append(x.year).append("). ").append(x.title).append(". ").append(x.venue).append(". ").append(!x.url.isBlank() ? x.url : x.doi.startsWith("lib:") ? "(from your library)" : "https://doi.org/" + x.doi).append("\n");
        return b.toString();
    }

    private static String marks(List<Integer> cites) {
        return cites.isEmpty() ? "" : " [" + String.join(", ", cites.stream().map(String::valueOf).toList()) + "]";
    }

    private static String row(List<String> cells, String last) {
        StringBuilder b = new StringBuilder("|");
        for (String cell : cells) b.append(' ').append(cell.replace("|", "\\|").replaceAll("\\s+", " ")).append(" |");
        return b.append(' ').append(last).append(" |\n").toString();
    }

    public static String gaps(AgentSession s) {
        StringBuilder b = new StringBuilder("# Research gaps: ").append(s.question).append("\n\n> ").append(ResearchGap.DRAFT_NOTICE).append("\n\n").append(s.gapNote).append("\n");
        int n = 0;
        for (ResearchGap g : s.gaps) {
            b.append("\n## ").append(++n).append(". ").append(g.title).append("\n\n_").append(g.origin).append("_\n\n").append(g.statement).append("\n\n**Why it matters:** ").append(g.whyItMatters).append("\n\n**Evidence**\n\n");
            for (ResearchGap.Evidence e : g.evidence) b.append("- \"").append(e.quote).append("\" (https://doi.org/").append(e.doi).append(")\n");
            b.append("\n### Mini research proposal\n\n");
            fields(b, g.proposal, List.of(
                    Map.entry("Research question", (ResearchGap.Proposal p) -> p.researchQuestion),
                    Map.entry("Hypothesis", p -> p.hypothesis),
                    Map.entry("Method", p -> p.method),
                    Map.entry("Data needed", p -> p.dataNeeded),
                    Map.entry("Expected contribution", p -> p.expectedContribution),
                    Map.entry("Risks", p -> p.risks)));
            b.append("\n### Paper outline\n\n");
            fields(b, g.outline, List.of(
                    Map.entry("Working title", (ResearchGap.Outline o) -> o.workingTitle),
                    Map.entry("Abstract", o -> o.abstractText),
                    Map.entry("1. Introduction", o -> o.introduction),
                    Map.entry("2. Related work", o -> o.relatedWork),
                    Map.entry("3. Method", o -> o.method),
                    Map.entry("4. Evaluation", o -> o.evaluation),
                    Map.entry("5. Expected results", o -> o.expectedResults),
                    Map.entry("6. Limitations", o -> o.limitations)));
        }
        return b.toString();
    }

    private static void section(StringBuilder b, String title, List<RunAnalysis.Point> points) {
        if (points.isEmpty()) return;
        b.append("\n### ").append(title).append("\n\n");
        for (RunAnalysis.Point p : points) b.append("- ").append(p.text).append(" (").append(String.join(", ", p.dois)).append(")\n");
    }

    private static <T> void fields(StringBuilder b, T value, List<Map.Entry<String, Function<T, String>>> fields) {
        for (var f : fields) b.append("**").append(f.getKey()).append(":** ").append(f.getValue().apply(value)).append("\n\n");
    }
}
