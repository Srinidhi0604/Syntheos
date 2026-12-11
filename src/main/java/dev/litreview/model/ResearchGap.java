package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;

/** A gap found across a run's sources, with a proposal and paper outline for a person to develop. */
public class ResearchGap {
    public static final String DRAFT_NOTICE = "Draft for human research. Check every claim against the cited sources before use.";

    public static class Evidence {
        public String doi = "", quote = "";
        public Evidence() {}
        public Evidence(String doi, String quote) { this.doi = doi; this.quote = quote; }
    }

    public static class Proposal {
        public String researchQuestion = "", hypothesis = "", method = "", dataNeeded = "", expectedContribution = "", risks = "";
    }

    public static class Outline {
        public String workingTitle = "", abstractText = "", introduction = "", relatedWork = "", method = "", evaluation = "", expectedResults = "", limitations = "";
    }

    public String title = "", statement = "", whyItMatters = "";
    /** "AI draft" or "From paper limitations" (the fallback when no model answer could be used). */
    public String origin = "AI draft";
    public List<Evidence> evidence = new ArrayList<>();
    public Proposal proposal = new Proposal();
    public Outline outline = new Outline();
}
