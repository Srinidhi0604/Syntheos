package dev.litreview.service;

import dev.litreview.model.Paper;
import java.util.Collection;
import java.util.Optional;
import java.util.regex.Pattern;

/** Only a contiguous passage from the cited paper can become a Reviewer 2 quote. */
final class DossierQuoteGate {
    record Match(String doi,String quote,String sentence){}
    private static final Pattern WRAP=Pattern.compile("(?<=\\p{L})[-\u2010\u00ad]\\h*\\R\\h*(?=\\p{L})");
    private static final Pattern SPACE=Pattern.compile("(?U)\\s+");
    private static final Pattern WORD=Pattern.compile("[\\p{L}\\p{N}]");

    static String doi(String raw){
        String key=DoiService.normalise(raw);
        return DoiService.isDoi(key)&&!SPACE.matcher(key).find()?key:"";
    }

    private static String normalize(String text){
        if(text==null)return "";
        String joined=WRAP.matcher(text).replaceAll("").replace("\u00ad","");
        return SPACE.matcher(joined).replaceAll(" ").strip();
    }

    static Optional<Match> verify(String rawDoi,String rawQuote,Collection<Paper> papers){
        String key=doi(rawDoi),quote=normalize(rawQuote);
        if(key.isEmpty()||quote.isEmpty())return Optional.empty();
        int words=0;
        for(String token:quote.split(" "))if(WORD.matcher(token).find())words++;
        if(words<10||words>60)return Optional.empty();
        // Keep fields separate. Neither generated summaries nor joins across fields are evidence.
        Pattern passage=Pattern.compile("(?<![\\p{L}\\p{N}])"+Pattern.quote(quote)+"(?![\\p{L}\\p{N}])");
        for(Paper paper:papers){
            if(!key.equals(doi(paper.getDoi())))continue;
            for(String field:new String[]{paper.getAbstractText(),paper.getConclusionText(),paper.getFullText(),paper.getTitle()}){
                String text=normalize(field);
                var hit=passage.matcher(text);
                if(!hit.find())continue;
                String sentence=MutationEvidence.sentence(text,hit.start(),hit.end());
                // MutationEvidence windows long sentences around a short variant mention.
                if(!sentence.contains(quote))sentence=text.substring(Math.max(0,hit.start()-100),Math.min(text.length(),hit.end()+100));
                return Optional.of(new Match(key,quote,sentence));
            }
        }
        return Optional.empty();
    }
}
