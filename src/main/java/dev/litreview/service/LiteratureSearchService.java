package dev.litreview.service;

import com.fasterxml.jackson.databind.*;
import dev.litreview.model.Paper;
import org.springframework.stereotype.Service;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Public-corpus discovery followed by explainable local ranking. */
@Service
public class LiteratureSearchService {
    private final org.springframework.web.client.RestClient client=HttpClients.bounded();
    private final ObjectMapper json=new ObjectMapper();
    private static final int MAX_CANDIDATES=1000;
    private static final Set<String> STOP=Set.of("the","and","for","are","what","with","does","how","from","that","this","into","using","about","their","have","been","can","will","could","should","paper","study","research","identify","compare","novel","target","targets","include","including","perform","assess","assessment","build","make","list","every","much","many","say","find","findings","evidence","question","based","among","across","effect","effects","impact","impacts","use","used","role","roles","associated","related","review","systematic","analysis","analyze","evaluate","evaluation","investigate","investigated");
    public record Result(List<Paper> papers,List<String> messages){}

    public Result search(String query,List<Paper> library){
        if(query==null||query.isBlank())return new Result(List.of(),List.of());
        List<String> messages=new ArrayList<>();LinkedHashMap<String,Paper> papers=new LinkedHashMap<>();
        Set<String> queryTerms=scoreTerms(query);
        library.stream().map(p->new Scored(p,score(p,queryTerms))).filter(x->x.score()>0).sorted(Comparator.comparingDouble(Scored::score).reversed()).forEach(x->papers.put(key(x.paper()),x.paper()));
        int localCount=papers.size();messages.add(localCount+" matching papers in your library");

        // Semantic retrieval finds conceptually related work even when it uses different terminology.
        int semanticCount=0;
        try{
            String semantic=URLEncoder.encode(query.substring(0,Math.min(2000,query.length())),StandardCharsets.UTF_8);
            JsonNode works=json.readTree(openAlexGet(client,"https://api.openalex.org/works?search.semantic="+semantic+"&per_page=50")).path("results");
            for(JsonNode work:works)if(addWork(work,papers,"OpenAlex semantic candidate"))semanticCount++;
            messages.add("OpenAlex semantic search: "+semanticCount+" candidate papers");
        }catch(Exception e){messages.add("OpenAlex semantic search unavailable; continuing with broad text search.");}

        int retrieved=0,pages=0;
        try{
            String q=URLEncoder.encode(query,StandardCharsets.UTF_8);
            // OpenAlex permits at most 100 works per page. Scan 10 pages, not an invalid 200-row request.
            for(int page=1;page<=MAX_CANDIDATES/100;page++){
                String url="https://api.openalex.org/works?search="+q+"&per_page=100&page="+page;
                JsonNode works=json.readTree(openAlexGet(client,url)).path("results");pages++;
                if(!works.isArray()||works.isEmpty())break;
                for(JsonNode work:works){retrieved++;addWork(work,papers,"OpenAlex text candidate");}
                if(works.size()<100)break;
            }
            messages.add("OpenAlex text search: scanned "+retrieved+" candidates across "+pages+" pages");
        }catch(Exception e){messages.add("OpenAlex text search unavailable or rate limited.");}

        List<String> terms=terms(query);
        if(!terms.isEmpty()){
            Map<String,java.util.concurrent.CompletableFuture<List<Paper>>> extra=new LinkedHashMap<>();
            extra.put("Semantic Scholar",async(()->ExtraSources.semanticScholar(terms)));
            extra.put("PubMed",async(()->ExtraSources.pubMed(terms)));
            extra.put("Europe PMC",async(()->ExtraSources.europePmc(terms)));
            extra.forEach((name,future)->{
                try{List<Paper> found=future.join();found.forEach(p->{p.setRetrievalStatus(name+" candidate");merge(p,papers,name);});messages.add(name+": "+found.size()+" records");}
                catch(Exception e){messages.add(name+" unavailable ("+reason(e)+")");}
            });
        }

        if(papers.size()-localCount<5)try{
            JsonNode works=json.readTree(client.get().uri(URI.create("https://api.crossref.org/works?query.bibliographic="+URLEncoder.encode(query,StandardCharsets.UTF_8)+"&rows=20")).retrieve().body(String.class)).path("message").path("items");
            int count=0;for(JsonNode w:works){String doi=w.path("DOI").asText("");if(doi.isBlank())continue;List<String>a=new ArrayList<>();w.path("author").forEach(n->a.add((n.path("given").asText("")+" "+n.path("family").asText("")).trim()));Paper p=new Paper(w.path("title").path(0).asText("Untitled"),String.join(" and ",a),w.path("published").path("date-parts").path(0).path(0).asText(""),doi);p.setMetadataVerified(true);p.setAbstractText(org.jsoup.Jsoup.parse(w.path("abstract").asText("")).text());p.setRetrievalStatus("Crossref text candidate");p.setVenue(w.path("container-title").path(0).asText(""));p.setCitedBy(w.path("is-referenced-by-count").asInt(0));merge(p,papers,"Crossref");count++;}messages.add("Crossref fallback: "+count+" additional records");
        }catch(Exception e){messages.add("Crossref unavailable; local and OpenAlex candidates remain searchable.");}

        List<Paper> ranked=papers.values().stream().map(p->new Scored(p,score(p,queryTerms)+(p.getRetrievalStatus().startsWith("OpenAlex semantic")?6:0)+2*p.getRetrievalStatus().chars().filter(c->c=='+').count())).sorted(Comparator.comparingDouble(Scored::score).reversed()).map(Scored::paper).toList();
        messages.add("Screened "+ranked.size()+" distinct candidates; results ordered by title/abstract/full-text relevance");
        return new Result(ranked,messages);
    }

    private boolean addWork(JsonNode work,Map<String,Paper> papers,String status){
        String doi=DoiService.stripResolver(work.path("doi").asText(""));if(doi.isBlank())return false;
        List<String> authors=new ArrayList<>();work.path("authorships").forEach(a->authors.add(a.path("author").path("display_name").asText()));
        Paper p=new Paper(work.path("title").asText(),String.join(" and ",authors),work.path("publication_year").asText(),doi);p.setMetadataVerified(true);p.setSourceUrl(work.path("primary_location").path("landing_page_url").asText(""));
        TreeMap<Integer,String> words=new TreeMap<>();work.path("abstract_inverted_index").fields().forEachRemaining(e->e.getValue().forEach(pos->words.put(pos.asInt(),e.getKey())));p.setAbstractText(String.join(" ",words.values()));p.setRetrievalStatus(status);
        p.setVenue(work.path("primary_location").path("source").path("display_name").asText(""));p.setCitedBy(work.path("cited_by_count").asInt(0));p.setOpenAccessUrl(work.path("open_access").path("oa_url").asText(""));
        return merge(p,papers,"OpenAlex");
    }
    /** Adds a record, or fills blanks on the one already held under the same DOI or id. True when it was new. */
    private boolean merge(Paper p,Map<String,Paper> papers,String source){
        String k=key(p);Paper existing=papers.get(k);if(existing==null){papers.put(k,p);return true;}
        if(existing.getVenue().isBlank())existing.setVenue(p.getVenue());
        if(existing.getCitedBy()==0)existing.setCitedBy(p.getCitedBy());
        if(existing.getOpenAccessUrl().isBlank())existing.setOpenAccessUrl(p.getOpenAccessUrl());
        if(existing.getSourceUrl().isBlank())existing.setSourceUrl(p.getSourceUrl());
        if(existing.getAbstractText().isBlank()&&!p.getAbstractText().isBlank())existing.setAbstractText(p.getAbstractText());
        if(existing.getTitle().isBlank()||existing.getTitle().equals("Untitled paper"))existing.setTitle(p.getTitle());
        String status=existing.getRetrievalStatus();
        // Library papers keep their own status; only search candidates record which other sources found them.
        if(status.endsWith("candidate")){
            if(source.equals("OpenAlex")&&status.startsWith("OpenAlex")){if(status.contains("semantic"))existing.setRetrievalStatus("OpenAlex semantic and text candidate");}
            else if(!status.contains(source))existing.setRetrievalStatus(status.replaceFirst(" candidate$","")+" + "+source+" candidate");
        }
        return false;
    }
    private static java.util.concurrent.CompletableFuture<List<Paper>> async(java.util.concurrent.Callable<List<Paper>> call){
        return java.util.concurrent.CompletableFuture.supplyAsync(()->{try{return call.call();}catch(Exception e){throw new java.util.concurrent.CompletionException(e);}}).orTimeout(15,java.util.concurrent.TimeUnit.SECONDS);
    }
    private static String reason(Throwable e){
        Throwable cause=e.getCause()==null?e:e.getCause();
        if(cause instanceof org.springframework.web.client.RestClientResponseException http)return "HTTP "+http.getStatusCode().value();
        return cause.getClass().getSimpleName();
    }
    /** The meaningful words of a query, in order. */
    public static List<String> terms(String query){
        Set<String> terms=new LinkedHashSet<>();for(String t:query.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}-]+"))if(t.length()>2&&!STOP.contains(t))terms.add(t);
        return terms.stream().limit(8).toList();
    }
    private String key(Paper p){return p.getCiteKey().isBlank()?p.getId():p.getCiteKey().toLowerCase(Locale.ROOT);}
    private record Scored(Paper paper,double score){}
    /** The query's scoring terms. Depends only on the query, so compute it once per search, never per paper. */
    private static Set<String> scoreTerms(String query){Set<String> terms=new LinkedHashSet<>();for(String t:query.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+"))if(t.length()>2&&!STOP.contains(t))terms.add(t);return terms;}
    private double score(Paper p,Set<String> terms){
        String title=Objects.toString(p.getTitle(),"").toLowerCase(Locale.ROOT),abstractText=Objects.toString(p.getAbstractText(),"").toLowerCase(Locale.ROOT),full=Objects.toString(p.getFullText(),"").toLowerCase(Locale.ROOT),conclusion=Objects.toString(p.getConclusionText(),"").toLowerCase(Locale.ROOT);
        if(terms.isEmpty())return 0;
        double score=0;int matched=0;for(String term:terms){boolean inTitle=title.contains(term),inAbstract=abstractText.contains(term),inBody=full.contains(term)||conclusion.contains(term);if(inTitle||inAbstract||inBody)matched++;if(inTitle)score+=5;if(inAbstract)score+=2;if(inBody)score+=1;}
        double coverage=(double)matched/terms.size();return score*(0.55+0.45*coverage);
    }
    /** GETs an OpenAlex URL with OPENALEX_API_KEY, retrying with OPENALEX_API_KEY_FALLBACK if the first is rate-limited or rejected. */
    static String openAlexGet(org.springframework.web.client.RestClient client,String url){
        String key=env("OPENALEX_API_KEY"),fallback=env("OPENALEX_API_KEY_FALLBACK");
        try{return client.get().uri(openAlexUri(url,key.isBlank()?fallback:key)).retrieve().body(String.class);}
        catch(org.springframework.web.client.RestClientResponseException ex){
            int code=ex.getStatusCode().value();
            if(key.isBlank()||fallback.isBlank()||code!=429&&code!=401&&code!=403)throw ex;
            return client.get().uri(openAlexUri(url,fallback)).retrieve().body(String.class);
        }
    }
    private static String env(String name){String v=System.getenv(name);return v==null?"":v.trim();}
    private static URI openAlexUri(String url,String key){
        return URI.create(key.isBlank()?url:url+(url.contains("?")?"&":"?")+"api_key="+URLEncoder.encode(key,StandardCharsets.UTF_8));
    }
}
