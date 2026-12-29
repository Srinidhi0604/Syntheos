package dev.litreview.model;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The written report of one run. Text carries no DOIs; every block cites by reference number. */
public class RunReport {
    /** One pipeline stage shown in the status sidebar. status: pending, running, done or failed. */
    public static class Step {
        public String key = "", label = "", status = "pending", detail = "";
        public Step() {}
        public Step(String key, String label) { this.key = key; this.label = label; }
    }
    public static class Candidate {
        public String title = "", authors = "", year = "", venue = "", doi = "", abstractText = "";
        public int citedBy;
    }
    public static class Criterion { public String name = "", question = ""; }
    public static class Decision {
        public String method="Existing screening", override="";
        public List<String> passages=new ArrayList<>();
        public List<Double> confidence=new ArrayList<>();
        public int inputTokens;
        /** The batch screener's verdicts and name when a second screener then read this paper; conflict is one yes where the other said no. */
        public List<String> firstPass=new ArrayList<>();
        public String firstMethod="";
        public boolean conflict;
        public boolean selected(){return override.isBlank()?excludedBy.isBlank():override.equals("include");}
        /** missed names the one criterion a near match was kept despite. */
        public String title = "", doi = "", excludedBy = "", missed = "";
        public List<String> verdicts = new ArrayList<>();
    }
    /** group is the outcome table this column belongs to, or "" for a study characteristic or standard field. */
    public static class Column { public String name = "", instruction = "", group = ""; }
    /** One plottable number with the quote it was checked against. ciLow and ciHigh are null when none was stated. */
    public static class Point {
        public String outcome = "", measure = "", group = "", study = "", doi = "", quote = "";
        public double value;
        public Double ciLow, ciHigh;
    }
    public static class Row {
        public List<String> cells = new ArrayList<>();
        public List<Integer> cites = new ArrayList<>();
    }
    /** A paragraph (text + cites) or, when columns is not empty, a table titled by text. */
    public static class Block {
        public String text = "";
        public List<Integer> cites = new ArrayList<>();
        public List<String> columns = new ArrayList<>();
        public List<Row> rows = new ArrayList<>();
    }
    public static class Section {
        public String heading = "";
        public List<Block> blocks = new ArrayList<>();
    }
    public static class Reference {
        public int number;
        public String authors = "", year = "", title = "", venue = "", doi = "", url = "";
    }

    /** Items placed by kind (column) and effect direction (row). */
    public static class Grid {
        public String title = "";
        public List<String> rows = new ArrayList<>(), columns = new ArrayList<>();
        public List<Item> items = new ArrayList<>();
    }
    public static class Item {
        public String name = "", doi = "", quote = "";
        public int row, column;
    }

    public Block headline = new Block();
    public List<Block> abstractBlocks = new ArrayList<>();
    public List<Section> sections = new ArrayList<>();
    public List<Reference> references = new ArrayList<>();
    public int retrieved, screened, included;
    public Map<String, Integer> excluded = new LinkedHashMap<>();
}
