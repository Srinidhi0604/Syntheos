package dev.litreview.service;

import java.util.*;
import java.util.regex.Pattern;

/** Return original passages and offsets. A document match is never a residue assignment. */
public final class LibraryPassages {
    private LibraryPassages(){}
    public record Passage(String title,String doi,String field,int offset,String quote,String topic,boolean nearby){}
    public record Result(int matchedPapers,int fullTexts,List<Passage> passages,boolean limited){}
    private static final Pattern TERMS=Pattern.compile(
        "(?iu)(?<![\\p{L}\\d])(?:(T[ _-]?m|melting temperature|thermal midpoint)|"+
        "(k[ _]?cat\\s*[/⁄]\\s*k[ _]?m|catalytic efficiency)|(pH)|(expression host|expressed in|host organism))(?![\\p{L}])");
    private static final Pattern BREAK=Pattern.compile("(?<=[.!?])\\s+(?=[A-Z\\[(])|\\n\\s*\\n");
    private static final Pattern NUMBER=Pattern.compile("\\d");
    public static Result search(List<MutationEvidence.Doc> docs,String target){
        var match=Pattern.compile("(?iu)(?<![\\p{L}\\d])"+Pattern.quote(target)+"(?![\\p{L}\\d])");
        var out=new ArrayList<Passage>();
        var seen=new HashSet<String>();
        int papers=0,full=0;
        boolean limited=false;
        for(var doc:docs){
            if(doc.fields().values().stream().noneMatch(s->s!=null&&match.matcher(s).find()))continue;
            papers++;
            if(!Objects.toString(doc.fields().get("full text"),"").isBlank())full++;
            int count=0;
            fields: for(var field:List.of("full text","abstract","conclusion")){
                String text=doc.fields().get(field);
                if(text==null)continue;
                var terms=TERMS.matcher(text);
                while(terms.find()){
                    if(count>=12||out.size()>=80){limited=true;break fields;}
                    int a=Math.max(0,terms.start()-180),b=Math.min(text.length(),terms.end()+220);
                    var boundary=BREAK.matcher(text).region(a,b);
                    while(boundary.find()){
                        if(boundary.end()<=terms.start())a=boundary.end();
                        if(boundary.start()>=terms.end()){b=boundary.start();break;}
                    }
                    String quote=text.substring(a,b);
                    if(terms.group(4)==null&&!NUMBER.matcher(quote).find())continue;
                    String topic=terms.group(1)!=null?"Thermal":terms.group(2)!=null?"Kinetics":terms.group(3)!=null?"pH":"Host";
                    if(!seen.add(doc.doi()+"\n"+doc.title()+"\n"+topic+"\n"+quote))continue;
                    if(!text.startsWith(quote,a))continue;
                    out.add(new Passage(doc.title(),doc.doi(),field,a,quote,topic,match.matcher(quote).find()));
                    count++;
                }
            }
        }
        out.sort(Comparator.comparing(Passage::nearby).reversed());
        return new Result(papers,full,out,limited);
    }
}
