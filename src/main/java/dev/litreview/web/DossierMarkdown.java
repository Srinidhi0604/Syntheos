package dev.litreview.web;

import dev.litreview.service.HypothesisDossier.Evidence;
import dev.litreview.service.HypothesisDossier.Objection;

/** Review export uses only the saved, verified report. */
final class DossierMarkdown {
    private static String plain(String text){
        return text==null?"":text.replaceAll("\\s+"," ").replaceAll("([\\\\<>\\[\\]()*_#~|!`&])","\\\\$1");
    }
    static String render(String hypothesis,Evidence line){
        var r=line.report();
        var md=new StringBuilder("# Reviewer 2\n\n**draft for researcher review, not a finding**\n\n")
            .append("A verified quote proves the text exists. Its interpretation may still be wrong.\n\n## Summary\n\n")
            .append(plain(hypothesis)).append("\n\n").append(plain(line.evidenceLine())).append("\n\n")
            .append(r.objections().size()).append(r.objections().size()==1?" objection, ":" objections, ").append(r.dropped_count())
            .append(" dropped for failing the quote check, ").append(r.papers_screened()).append(r.papers_screened()==1?" paper searched\n\n":" papers searched\n\n");
        for(String claim:r.subclaims())md.append(plain(claim)).append("\n\n");
        for(String s:r.coverage_notes())md.append("- ").append(plain(s)).append("\n");
        for(String group:new String[]{"Major concerns","Minor concerns","Cue-word excerpts"}){
            if(group.equals("Cue-word excerpts")&&!r.fallback())continue;
            md.append("\n## ").append(group).append("\n");
            int count=0;
            for(Objection o:r.objections()){
                boolean excerpt=o.objection().isBlank();
                String section=excerpt?"Cue-word excerpts":"low".equals(o.severity())?"Minor concerns":"Major concerns";
                if(!group.equals(section))continue;
                count++;
                md.append("\n### ").append(o.self_critique()?"Supporting paper · ":"").append(plain(o.doi())).append("\n\n");
                if(!excerpt)md.append(plain(o.subclaim_id())).append(" · ").append(plain(o.stance())).append(" · ")
                    .append(plain(o.severity())).append("\n\n").append(plain(o.objection())).append("\n\n")
                    .append(plain(o.why_it_matters())).append("\n\n");
                md.append("> ").append(plain(o.quote())).append("\n\nQuote verified\n");
            }
            if(count==0)md.append("\nNone reported.\n");
        }
        md.append("\n## Requested experiments\n\n");
        int n=0;
        for(var o:r.objections())if(o.resolving_experiment()!=null&&!o.resolving_experiment().isBlank()){
            md.append("- ").append(plain(o.doi())).append(" — ").append(plain(o.resolving_experiment())).append("\n");
            n++;
        }
        if(n==0)md.append("None proposed.\n");
        return md.toString();
    }
}
