package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;

/** The slide's five-part analysis written across all sources of one research run. Every point cites source DOIs. */
public class RunAnalysis {
    public static class Point {
        public String text = "";
        public List<String> dois = new ArrayList<>();
        public Point() {}
        public Point(String text, List<String> dois) { this.text = text; this.dois = new ArrayList<>(dois); }
    }

    public List<Point> abstractFocus = new ArrayList<>();
    public List<Point> conclusion = new ArrayList<>();
    public List<Point> contributions = new ArrayList<>();
    public List<Point> gaps = new ArrayList<>();
    public List<Point> futureWork = new ArrayList<>();
    /** How the analysis was made, e.g. "Gemini cross-paper analysis" or why it fell back to per-paper findings. */
    public String note = "";
    /** How many sources got their per-paper five-field analysis during this run. */
    public int papersAnalysed;
}
