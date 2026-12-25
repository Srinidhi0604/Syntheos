package dev.litreview.model;

import java.util.*;

public class WorkspaceState {
    public List<Paper> library = new ArrayList<>();
    public List<Paper> deletedPapers = new ArrayList<>();
    public List<LibraryCollection> collections = new ArrayList<>();
    public List<String> ignoredDuplicatePairs = new ArrayList<>();
    public List<LibraryComment> libraryComments = new ArrayList<>();
    public List<DuplicateDecision> duplicateDecisions = new ArrayList<>();
    public String institutionResolver = "";
    public static class LibraryCollection {
        public String id=UUID.randomUUID().toString(), name="";
        public String shareToken = "";
        public List<String> paperIds=new ArrayList<>();
    }
    public static class LibraryComment {
        public String id=UUID.randomUUID().toString(), collectionId="", paperId="", author="", text="", created=java.time.Instant.now().toString();
    }
    public static class DuplicateDecision {
        public String firstId="", secondId="", reason="", method="";
        public boolean duplicate;
    }
    public List<ResearchReport> reports = new ArrayList<>();
    public List<SystematicReview> reviews = new ArrayList<>();
    public List<ResearchRoutine> routines = new ArrayList<>();
    /** Most saved research sessions kept; the oldest are dropped past this (mirrors the search history cap). Whole sessions only, never entries within one. */
    public static final int SESSION_LIMIT = 100;
    public List<AgentSession> sessions = new ArrayList<>();
    public List<String> teamMembers = new ArrayList<>();
    public long searches, extractions;
    /** Paper searches the user ran on the Search page, newest first, one entry per query. Older files have none. */
    public List<SearchEntry> searchHistory = new ArrayList<>();
    public static class SearchEntry {
        public String query="", time=java.time.LocalDateTime.now().toString();
        public int results;
    }
    public static class ResearchReport {
        public String id=UUID.randomUUID().toString(), question="", created=java.time.LocalDateTime.now().toString(), content="";
        public List<String> dois=new ArrayList<>();
    }
    public static class SystematicReview {
        public String id=UUID.randomUUID().toString(), title="", question="", criteria="", created=java.time.LocalDateTime.now().toString();
        public List<String> paperIds=new ArrayList<>();
        public Map<String,String> decisions=new LinkedHashMap<>();
        public Map<String,String> reasons=new LinkedHashMap<>();
    }
    public static class ResearchRoutine {
        public String id=UUID.randomUUID().toString(), name="", query="", frequency="weekly", lastRun="", lastResult="";
        public boolean enabled=true;
    }
    public static class AgentSession {
        public String id=UUID.randomUUID().toString(), question="", response="", created=java.time.LocalDateTime.now().toString();
        public String phase="queued", mode="balanced", retrievalSummary="";
        public List<Paper> screenedPapers=new ArrayList<>();
        public Set<String> labLinks=new LinkedHashSet<>();
        public List<Map<String,Object>> visuals=new ArrayList<>();
        public boolean reportStale, allPapers;
        public int candidatesRetrieved, sourcesScreened, sourcesSelected;
        public boolean viewOnly=false;
        public List<Paper> sources=new ArrayList<>();
        public RunAnalysis analysis;
        /** none, queued, running, done or failed; gapNote says why it failed or how the gaps were made. */
        public String gapStatus="none", gapNote="";
        public List<ResearchGap> gaps=new ArrayList<>();
        public List<RunReport.Step> steps=new ArrayList<>();
        public List<RunReport.Candidate> candidates=new ArrayList<>();
        public List<RunReport.Criterion> criteria=new ArrayList<>();
        public List<RunReport.Decision> decisions=new ArrayList<>();
        public List<RunReport.Column> columns=new ArrayList<>();
        public int dataPoints;
        public List<String> queries=new ArrayList<>();
        public RunReport report;
        public RunReport.Grid grid;
        public List<RunReport.Point> chart=new ArrayList<>();
        /** Which page owns the run: research, report, review or pharma. */
        public String kind="research";
        /** Review runs: criteria and extraction columns the user wrote, one per line. */
        public String userCriteria="", userColumns="";
        public boolean useLibrary;
        /** Set only on runs from handwritten notes: the email that may see the run, the notes as Markdown, and the note they came from. */
        public String owner="", notes="", noteId="";
        public Verdict verdict;
    }
}
