package dev.litreview.research;

import dev.litreview.model.Paper;
import java.util.Locale;

/** The one definition of "this text is in the paper". Public so the workspace's import check uses the same corpus and normalisation as extraction. */
public final class QuoteCheck {
    private QuoteCheck(){}

    /** Only text that came from the paper itself. The corpus a quote must be verified against. */
    public static String paperText(Paper p){
        return normalize(safe(p.getTitle())+" "+safe(p.getAbstractText())+" "+safe(p.getConclusionText())+" "+safe(p.getFullText()));
    }
    /** paperText plus evidence we previously extracted. For display and search only; NEVER for verifying a quote, because derived text would then prove itself. */
    public static String paperTextWithFindings(Paper p){
        StringBuilder b=new StringBuilder(paperText(p));
        for(var i:p.getInsights())b.append(' ').append(safe(i.getEvidence()));
        return normalize(b.toString());
    }
    /** True when quote appears word for word (ignoring whitespace runs, smart quotes and case) in the paper's own text. No length floor: see Citations.quoteFound for that. */
    public static boolean appearsIn(String quote,Paper p){
        return paperText(p).toLowerCase(Locale.ROOT).contains(normalize(quote).toLowerCase(Locale.ROOT));
    }
    static String normalize(String s){return safe(s).replace('\u2019','\'').replace('\u201c','"').replace('\u201d','"').replaceAll("\\s+"," ").trim();}
    private static String safe(String s){return s==null?"":s;}
}
