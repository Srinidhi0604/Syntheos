import dev.litreview.model.*;
import dev.litreview.research.*;
import dev.litreview.service.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.*;

/** Offline check of a research run, its analysis and gap finding, with a fake search and a fake model. */
public class ResearchRunCheck {
    static void require(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    static List<Paper> corpus() {
        List<Paper> out = new ArrayList<>();
        for (int i = 0; i < 50; i++) {
            Paper p = new Paper("Exercise and adolescent depression trial " + i, "A. Author", "2024", "10.5555/ex." + i);
            p.setMetadataVerified(true);
            p.setVenue("Journal " + i);
            p.setCitedBy(i);
            p.setOriginalBibtex("@article{x" + i + ",doi={10.5555/ex." + i + "}}");
            p.setAbstractText("We tested exercise for adolescent depression in study " + i + ". Aerobic exercise reduced depressive symptoms in school settings.");
            p.setConclusionText("Exercise reduced depressive symptoms in adolescents over twelve weeks.");
            p.setFullText("Discussion. However, this study is limited to urban schools and short follow-up periods. Future research should test rural adolescents.");
            out.add(p);
        }
        return out;
    }

    public static void main(String[] args) throws Exception {
        AtomicInteger calls = new AtomicInteger();
        Set<String> failing = new HashSet<>(), sawNotes = Collections.synchronizedSet(new TreeSet<>()), sawJudgeLater = Collections.synchronizedSet(new TreeSet<>());
        Model fake = (system, user, name, schema, maxTokens) -> {
            calls.incrementAndGet();
            if (user.contains("private bench note")) sawNotes.add(String.valueOf(name));
            if (user.contains("never say whether the evidence supports")) sawJudgeLater.add(String.valueOf(name));
            if (failing.contains(String.valueOf(name))) throw new AiProvider.AiException("fake model offline");
            if ("search_plan".equals(name)) return "{\"queries\":[\"exercise adolescent depression\"]}";
            if ("screening_criteria".equals(name)) return "{\"criteria\":[{\"name\":\"Exercise\",\"question\":\"Is exercise studied?\"},{\"name\":\"Depression\",\"question\":\"Is depression measured?\"}]}";
            if ("screening_decisions".equals(name)) {
                StringBuilder b = new StringBuilder("{\"papers\":[");
                Matcher m = Pattern.compile("(?m)^(\\d+)\\. ").matcher(user.substring(user.indexOf("\n\n", user.indexOf("For every paper"))));
                boolean comma = false;
                while (m.find()) { b.append(comma ? "," : "").append("{\"index\":").append(m.group(1)).append(",\"verdicts\":[\"yes\",\"").append(m.group(1).equals("3") ? "no" : "maybe").append("\"]}"); comma = true; }
                return b.append("]}").toString();
            }
            if ("extraction_columns".equals(name)) return "{\"columns\":[{\"name\":\"Study design\",\"instruction\":\"Design of the study.\"}]}";
            if ("extraction_rows".equals(name)) {
                StringBuilder b = new StringBuilder("{\"rows\":[");
                for (int i = 0; i < 4; i++) b.append(i == 0 ? "" : ",").append("{\"paper\":").append(i).append(",\"values\":[{\"column\":\"Study design\",\"value\":\"Trial\",\"quote\":\"Aerobic exercise reduced depressive symptoms\"},{\"column\":\"Conclusion\",\"value\":\"Invented\",\"quote\":\"exercise cured every adolescent in the world\"},{\"column\":\"Drawbacks / Gaps\",\"value\":\"Urban schools only\",\"quote\":\"this study is limited to urban schools\"}]}");
                return b.append("]}").toString();
            }
            if ("report_summary".equals(name)) return "{\"headline\":{\"text\":\"Exercise helps (10.5555/ex.1).\",\"dois\":[\"10.5555/ex.1\"]},\"abstract\":[{\"text\":\"Trials agree.\",\"dois\":[\"10.5555/ex.0\"]},{\"text\":\"Made up claim.\",\"dois\":[\"10.9999/outside\"]}]}";
            if ("report_body".equals(name)) return "{\"sections\":[{\"heading\":\"Synthesis\",\"paragraphs\":[{\"text\":\"Uncited claim.\",\"dois\":[]}],\"tables\":[{\"title\":\"T\",\"columns\":[\"Study\"],\"rows\":[{\"cells\":[\"Invented et al.\"],\"dois\":[\"10.5555/ex.0\"]},{\"cells\":[\"y\"],\"dois\":[\"10.9999/outside\"]}]}]}]}";
            if ("result_grid".equals(name)) {
                StringBuilder b = new StringBuilder("{\"title\":\"T\",\"labelA\":\"Raises\",\"labelB\":\"Helps\",\"items\":[");
                for (String[] x : new String[][]{{"Aerobic exercise", "10.5555/ex.0", "b"}, {"depressive symptoms", "10.5555/ex.0", "a"}, {"school settings", "10.5555/ex.0", "unclear"}, {"Invented drug", "10.5555/ex.0", "a"}, {"exercise", "10.9999/outside", "a"}})
                    b.append("{\"name\":\"").append(x[0]).append("\",\"kind\":\"K\",\"direction\":\"").append(x[2]).append("\",\"doi\":\"").append(x[1]).append("\",\"quote\":\"Aerobic exercise reduced depressive symptoms\"},");
                b.setLength(b.length() - 1);
                return b.append("]}").toString();
            }
            if ("verdict".equals(name)) {
                StringBuilder b = new StringBuilder("{\"papers\":[");
                for (Matcher m = Pattern.compile("\"number\":(\\d+)").matcher(user); m.find();) b.append(b.charAt(b.length() - 1) == '[' ? "" : ",").append("{\"number\":").append(m.group(1)).append(",\"stance\":\"").append(m.group(1).equals("0") ? "contradicts" : "supports").append("\",\"quote\":\"").append(m.group(1).equals("0") ? "Exercise made it worse in every school." : "Aerobic exercise reduced depressive symptoms in school settings.").append("\"}");
                return b.append("]}").toString();
            }
            if ("screening".equals(name)) { StringBuilder b = new StringBuilder("{\"relevant\":["); for (int i = 0; i < 40; i++) b.append(i == 0 ? "" : ",").append(i); return b.append("]}").toString(); }
            if ("cross_paper_analysis".equals(name)) return "{\"abstractFocus\":[{\"text\":\"Trials of exercise for depression\",\"dois\":[\"10.5555/ex.0\"]},{\"text\":\"Invented\",\"dois\":[\"10.9999/outside\"]}],\"conclusion\":[],\"contributions\":[],\"gaps\":[{\"text\":\"Rural schools untested\",\"dois\":[\"https://doi.org/10.5555/ex.1\"]}],\"futureWork\":[]}";
            if ("research_gaps".equals(name)) {
                String proposal = "{\"researchQuestion\":\"Does exercise help rural adolescents?\",\"hypothesis\":\"H\",\"method\":\"RCT\",\"dataNeeded\":\"D\",\"expectedContribution\":\"C\",\"risks\":\"R\"}";
                String outline = "{\"workingTitle\":\"W\",\"abstract\":\"A\",\"introduction\":\"I\",\"relatedWork\":\"See 10.5555/ex.0\",\"method\":\"M\",\"evaluation\":\"E\",\"expectedResults\":\"X\",\"limitations\":\"L\"}";
                return "{\"gaps\":[{\"title\":\"Fabricated\",\"statement\":\"S\",\"whyItMatters\":\"W\",\"evidence\":[{\"doi\":\"10.5555/ex.0\",\"quote\":\"exercise cured every adolescent in the world\"}],\"proposal\":" + proposal + ",\"outline\":" + outline + "},"
                        + "{\"title\":\"Rural adolescents\",\"statement\":\"No trial covers rural schools.\",\"whyItMatters\":\"W\",\"evidence\":[{\"doi\":\"10.5555/ex.0\",\"quote\":\"this study is limited to urban schools\"}],\"proposal\":" + proposal + ",\"outline\":" + outline + "}]}";
            }
            Matcher m = Pattern.compile("10\\.5555/ex\\.\\d+").matcher(user);
            return "Exercise reduced symptoms (" + (m.find() ? m.group() : "none") + ").";
        };
        var llm = new LlmExtractionService();
        var pdf = new PdfExtractionService(llm);
        var workspace = new WorkspaceService(new DoiService(), new DoiContentService(pdf, llm), new LibraryEvents());
        PaperSearch search = q -> new LiteratureSearchService.Result(corpus(), List.of("fake search: 50 papers"));
        var run = new ResearchRun(workspace, search, fake, llm);

        var fast = wait(workspace, run.start("Does exercise help adolescent depression?", "fast").id, false);
        require(calls.get() == 0, "Fast mode makes no model calls");
        require("complete".equals(fast.phase) && fast.sources.size() == 10 && fast.sourcesScreened == 10, "Fast mode keeps top 10");
        try { run.startGaps(fast.id); throw new AssertionError("Fast runs must refuse gap finding"); } catch (IllegalStateException expected) {}

        var deep = wait(workspace, run.start("Does exercise help adolescent depression?", "deep").id, false);
        require("complete".equals(deep.phase), "Deep run completes: " + deep.response);
        require(deep.candidatesRetrieved == 50 && deep.sourcesScreened == 50 && deep.candidates.size() == 50, "Screened count is what the model saw");
        require(deep.steps.size() == 4 && deep.steps.stream().allMatch(x -> x.status.equals("done")), "All four steps finish");
        require(deep.criteria.size() == 2 && deep.decisions.size() == 50 && deep.sources.size() == 24, "Criteria screening stored, capped at 24");
        RunReport report = deep.report;
        require(report != null && report.excluded.get("Depression") == 1 && report.excluded.values().stream().mapToInt(Integer::intValue).sum() == report.screened - report.included, "Flow counts add up: " + (report == null ? deep.response : report.excluded));
        require(deep.dataPoints == 48, "Only quote-verified values count, got " + deep.dataPoints);
        require(deep.sources.get(0).getInsights().stream().anyMatch(i -> i.getField().equals("Conclusion") && i.getEvidence().isEmpty() && i.getValue().startsWith("Supporting passage failed")), "Fabricated quote rejected");
        require(report.headline.text.equals("Exercise helps.") && report.headline.cites.equals(List.of(1)) && report.references.get(0).doi.equals("10.5555/ex.1"), "References numbered in citation order, DOI removed from text");
        require(report.abstractBlocks.size() == 1 && !deep.response.contains("Made up claim") && !deep.response.contains("Uncited claim") && !deep.response.contains("10.9999"), "Outside and uncited claims dropped");
        require(report.sections.stream().flatMap(x -> x.blocks.stream()).filter(b -> b.text.equals("T")).allMatch(b -> b.rows.size() == 1 && b.rows.get(0).cells.get(0).equals("Author, 2024")), "Study names come from the record, not the model");
        require(deep.grid != null && deep.grid.items.size() == 3 && deep.grid.items.get(0).row == 1 && deep.grid.columns.equals(List.of("K")), "Grid drops invented names and outside DOIs");
        require(report.references.size() == 24, "Every included source is listed");
        require(deep.response.contains("10.5555/ex."), "Cited answer kept");
        Paper first = deep.sources.get(0);
        require(first.getOriginalBibtex().startsWith("@article") && first.getVenue().startsWith("Journal") && first.getCitedBy() >= 0, "Source copies keep BibTeX and venue");
        require(deep.analysis != null && deep.analysis.abstractFocus.size() == 1 && deep.analysis.abstractFocus.get(0).dois.equals(List.of("10.5555/ex.0")), "Outside DOI point dropped");
        require(deep.analysis.gaps.get(0).dois.equals(List.of("10.5555/ex.1")), "DOI link form normalised");
        require(deep.analysis.papersAnalysed == 24, "Every included source is extracted");

        run.startGaps(deep.id);
        var withGaps = wait(workspace, deep.id, true);
        require("done".equals(withGaps.gapStatus) && withGaps.gaps.size() == 1, "Fabricated gap dropped, real gap kept: " + withGaps.gapNote);
        ResearchGap gap = withGaps.gaps.get(0);
        require(gap.title.equals("Rural adolescents") && gap.proposal.method.equals("RCT") && gap.outline.relatedWork.contains("10.5555/ex.0"), "Proposal and outline kept");
        require(ResearchMarkdown.gaps(withGaps).contains("### Paper outline"), "Gaps download has the outline");

        var noted = wait(workspace, run.startFromNotes("Exercise reduces adolescent depression.", "balanced", "research", false, "", "", "ana@x.org", "A private bench note.", "").id, false);
        require("complete".equals(noted.phase) && noted.steps.size() == 5 && noted.steps.stream().allMatch(x -> x.status.equals("done")), "A run from notes ends with the verdict step: " + noted.response);
        require(noted.verdict != null && noted.verdict.result.equals("supported") && noted.verdict.supports == 11 && noted.verdict.unverified == 1 && noted.verdict.contradicts == 0, "An invented quote does not count against the hypothesis");
        require(noted.verdict.papers.stream().allMatch(x -> x.reference > 0), "Every judged paper points at its reference");
        require(sawNotes.equals(Set.of("search_plan", "report_summary", "report_body")), "Notes guide the plan and the report only, never the judging: " + sawNotes);
        require(ResearchMarkdown.report(noted).contains("## Verdict on the hypothesis: Supported") && !ResearchMarkdown.report(noted).contains("private bench note"), "The download has the verdict and not the notes");
        require(deep.verdict == null && deep.owner.isEmpty(), "Ordinary runs have no verdict and no owner");
        require(sawJudgeLater.equals(Set.of("report_summary", "report_body")), "Only the report of a run from notes is told to leave the verdict to the rules: " + sawJudgeLater);

        var sent = new ArrayList<Integer>();
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", x -> {
            sent.add(new com.fasterxml.jackson.databind.ObjectMapper().readTree(x.getRequestBody()).path("max_tokens").asInt());
            byte[] answer = ("{\"choices\":[{\"message\":{\"content\":\"" + (sent.size() == 3 ? "{ cut" : "{}") + "\"}}]}").getBytes();
            x.sendResponseHeaders(200, answer.length); x.getResponseBody().write(answer); x.close();
        });
        server.start();
        var local = new AiProvider.Config("Agnes", "http://127.0.0.1:" + server.getAddress().getPort(), "", "stand-in", List.of(), "");
        var forNotes = new AiProvider.Config("Agnes", "http://127.0.0.1:" + server.getAddress().getPort(), "", "stand-in", List.of(), "", true);
        AiProvider.chat(local, "s", "u", null, null, 400);
        try { AiProvider.chat(forNotes, "s", "u", null, null, 400); } catch (AiProvider.AiException e) { throw new AssertionError(e); }
        var repaired = new ArrayList<String>();
        try { repaired.add(AiProvider.chat(forNotes, "s", "u", "report_body", Map.of("type", "object"), 4000)); } catch (AiProvider.AiException e) { throw new AssertionError(e); }
        server.stop(0);
        require(sent.equals(List.of(400, 16000, 16000, 16000)) && repaired.equals(List.of("{}")), "Only runs from notes get the larger answer limit, and a damaged answer is asked for once more: " + sent + repaired);

        failing.add("screening_decisions");
        failing.add("extraction_rows");
        failing.add("report_summary");
        var degraded = wait(workspace, run.start("Does exercise help adolescent depression?", "balanced").id, false);
        require("complete".equals(degraded.phase) && degraded.report == null && degraded.sources.size() == 12 && degraded.response.contains("10.5555/ex."), "Model failures still finish with a brief: " + degraded.response);
        require(degraded.retrievalSummary.contains("criteria screening unavailable"), "Screening fallback says why");

        failing.add("research_gaps");
        run.startGaps(deep.id);
        var fallback = wait(workspace, deep.id, true);
        require("done".equals(fallback.gapStatus) && !fallback.gaps.isEmpty() && fallback.gaps.stream().allMatch(g -> g.origin.equals("From paper limitations")), "Model failure falls back to stated limitations: " + fallback.gapNote);
        require(fallback.gapNote.contains("fake model offline"), "Fallback says why");
        failing.clear();
        var pharma = wait(workspace, run.start("Does exercise help adolescent depression?", "balanced", "pharma", false, "", "").id, false);
        require("complete".equals(pharma.phase) && pharma.kind.equals("pharma") && pharma.report != null, "Pharma run writes a report: " + pharma.response);
        require(pharma.columns.get(0).name.equals("Study Design") && pharma.columns.stream().anyMatch(c -> c.group.equals("Findings")), "Structured columns, with a fallback outcome table");
        var findings = pharma.report.sections.stream().filter(x -> x.heading.equals("Findings")).findFirst().orElseThrow();
        require(findings.blocks.get(0).rows.size() == pharma.sources.size() && findings.blocks.get(0).rows.get(0).cells.get(1).equals("No mention found"), "One row per source, gaps say so");
        require(findings.blocks.stream().anyMatch(b -> b.text.contains("we didn't find mention of it in any of the " + pharma.sources.size())), "Missing outcomes are counted");

        var mine = wait(workspace, run.start("Does exercise help adolescent depression?", "balanced", "review", false, "Adults: Are participants adults?", "Remission: Remission rate").id, false);
        require(mine.criteria.size() == 1 && mine.criteria.get(0).name.equals("Adults") && mine.columns.stream().anyMatch(c -> c.name.equals("Remission")), "User criteria and columns are used");

        require(mine.decisions.stream().allMatch(d -> d.missed.isEmpty()), "Review criteria are never relaxed");

        System.out.println("PASS: research run modes, screened count, full source copies, cross-paper DOI checks, per-paper cap, gap quote checks, proposal/outline, fallback");
        System.exit(0);
    }

    static WorkspaceState.AgentSession wait(WorkspaceService workspace, String id, boolean gaps) throws InterruptedException {
        for (int i = 0; i < 400; i++) {
            var s = workspace.session(id).orElseThrow();
            boolean runDone = Set.of("complete", "failed").contains(s.phase);
            if (runDone && (!gaps || Set.of("done", "failed").contains(s.gapStatus))) return s;
            Thread.sleep(50);
        }
        throw new AssertionError("Timed out waiting for session " + id);
    }
}
