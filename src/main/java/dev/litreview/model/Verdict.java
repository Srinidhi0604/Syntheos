package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;

/** What the included papers say about one hypothesis. Fixed rules pick the result; see VerdictJudge. */
public class Verdict {
    public static class Finding {
        public String title = "", study = "", doi = "", url = "";
        /** The paper's number in the report's reference list, 0 when it has none. */
        public int reference;
        /** supports, contradicts, silent, unverified (its quote is not in the paper) or unread (the model gave no answer). */
        public String stance = "unread", quote = "";
        /** The direction the model gave, kept even when the quote failed its check, so a counter-claim is never reported as an absence. "" when it gave none. */
        public String claimed = "";
    }
    /** supported, contradicted, mixed, insufficient or unavailable. */
    public String result = "unavailable", label = "No verdict", reason = "", hypothesis = "", judgedBy = "";
    public int supports, contradicts, silent, unverified;
    public List<Finding> papers = new ArrayList<>();
}
