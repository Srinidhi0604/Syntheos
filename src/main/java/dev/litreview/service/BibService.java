package dev.litreview.service;

import dev.litreview.model.Paper;
import org.jbibtex.*;
import org.springframework.stereotype.Service;
import java.io.StringReader;
import java.util.*;

@Service
public class BibService {
    public List<Paper> parse(String bib) throws Exception {
        // doi.org records often use bare month names (for example month=July).
        // JBibTeX treats undefined bare words as string macros, so quote those
        // standard literals before parsing while leaving normal macros intact.
        String normalized=bib.replaceAll("(?i)(\\bmonth\\s*=\\s*)([A-Za-z]+)(\\s*[,}])", "$1{$2}$3");
        BibTeXDatabase db = new BibTeXParser().parse(new StringReader(normalized));
        List<Paper> out = new ArrayList<>();
        for (BibTeXEntry entry : db.getEntries().values()) {
            String title = field(entry, BibTeXEntry.KEY_TITLE, "Untitled paper");
            String author = field(entry, BibTeXEntry.KEY_AUTHOR, "Unknown authors");
            String year = field(entry, BibTeXEntry.KEY_YEAR, "—");
            String doi = field(entry, new Key("doi"), "");
            out.add(new Paper(title, author, year, doi));
        }
        return out;
    }
    private String field(BibTeXEntry entry, Key key, String fallback) {
        Value value = entry.getField(key);
        return value == null ? fallback : value.toUserString();
    }
    public String create(List<Paper> papers) {
        StringBuilder b = new StringBuilder();
        for (int i=0;i<papers.size();i++) {
            Paper p=papers.get(i); String key="paper"+(i+1);
            if(!p.getOriginalBibtex().isBlank()){String record=p.getOriginalBibtex().replaceFirst("(?is)(@\\w+\\s*\\{)\\s*[^,]+,","$1"+key+",");b.append(record).append("\n\n");continue;}
            b.append("@article{").append(key).append(",\n  title = {").append(escape(p.getTitle())).append("},\n  author = {").append(escape(p.getAuthors())).append("},\n  year = {").append(escape(p.getYear())).append("},\n  doi = {").append(escape(p.getDoi())).append("}\n}\n\n");
        }
        return b.toString();
    }
    private String escape(String s){return s==null?"":s.replace("\\","\\\\").replace("{","\\{").replace("}","\\}");}
}
