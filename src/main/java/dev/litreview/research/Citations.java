package dev.litreview.research;

import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import java.util.*;
import java.util.regex.Pattern;

/** DOI and quote checks shared by every model answer in a research run. */
final class Citations {
    private static final Pattern DOI = Pattern.compile("(?i)10\\.\\d{4,9}/[-._;()/:A-Z0-9]+|nct:NCT\\d{8}|pmid:\\d+|lib:[0-9a-f]{8}");
    private Citations() {}

    static Set<String> allowed(List<Paper> sources) {
        Set<String> out = new HashSet<>();
        for (Paper p : sources) if (!safe(p.getCiteKey()).isBlank()) out.add(p.getCiteKey().toLowerCase(Locale.ROOT));
        return out;
    }

    /** True when raw names an allowed DOI, allowing trailing punctuation such as "10.1/x)." */
    static boolean isAllowed(String raw, Set<String> allowed) {
        String doi = raw.trim().replaceFirst("(?i)^(?:https?://(?:dx\\.)?doi\\.org/|doi:)", "").toLowerCase(Locale.ROOT);
        return allowed.stream().anyMatch(d -> doi.equals(d) || (doi.startsWith(d) && doi.substring(d.length()).matches("[.,;)]{1,3}")));
    }

    /** The canonical (source) spelling of an allowed DOI, or null. */
    static String canonical(String raw, List<Paper> sources) {
        Set<String> one = new HashSet<>();
        for (Paper p : sources) {
            one.clear();
            one.add(safe(p.getCiteKey()).toLowerCase(Locale.ROOT));
            if (!safe(p.getCiteKey()).isBlank() && isAllowed(raw, one)) return p.getCiteKey();
        }
        return null;
    }

    /** Throws when text cites no DOI or any DOI outside the sources. */
    static int requireOnlyAllowed(String text, Set<String> allowed) {
        var matcher = DOI.matcher(text);
        int count = 0;
        while (matcher.find()) {
            if (!isAllowed(matcher.group(), allowed)) throw new IllegalStateException("the answer cited a DOI outside its supplied sources");
            count++;
        }
        if (count == 0) throw new IllegalStateException("the answer did not cite a supplied DOI");
        return count;
    }

    /** Everything a quote may be checked against for one paper. */
    static String sourceText(Paper p) {
        StringBuilder b = new StringBuilder();
        b.append(safe(p.getTitle())).append(' ').append(safe(p.getAbstractText())).append(' ').append(safe(p.getConclusionText())).append(' ').append(safe(p.getFullText()));
        for (Insight i : p.getInsights()) b.append(' ').append(safe(i.getEvidence()));
        return normalize(b.toString());
    }

    /** True when quote appears word for word (ignoring whitespace runs) in the paper's stored text. */
    static boolean quoteFound(String quote, Paper p) {
        String q = normalize(quote);
        return q.length() >= 12 && sourceText(p).toLowerCase(Locale.ROOT).contains(q.toLowerCase(Locale.ROOT));
    }

    static String normalize(String s) { return safe(s).replace('\u2019', '\'').replace('\u201c', '"').replace('\u201d', '"').replaceAll("\\s+", " ").trim(); }
    static String safe(String s) { return s == null ? "" : s; }
    static String clip(String s, int max) { s = safe(s); return s.substring(0, Math.min(max, s.length())); }
}
