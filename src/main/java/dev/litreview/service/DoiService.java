package dev.litreview.service;

import dev.litreview.model.Paper;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.URL;
import java.net.HttpURLConnection;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.util.*;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

@Service
public class DoiService {
    private static final System.Logger LOG=System.getLogger(DoiService.class.getName());
    private final RestClient client=HttpClients.bounded();
    private final ObjectMapper mapper=new ObjectMapper();
    public List<Paper> fetch(String input) {
        List<Paper> papers=new ArrayList<>();
        for(String doi:parseInput(input)) {
            if(!isDoi(doi))continue;// text that is not a DOI was stored as a "Citation metadata unavailable" paper and flooded the duplicate review
            try {
                String bib=fetchBibTeX(doi);
                List<Paper> parsed=bib==null||bib.isBlank()?List.of():new BibService().parse(bib);
                if(parsed.isEmpty()) parsed=crossref(doi);
                if(parsed.isEmpty()) papers.add(new Paper("Citation metadata unavailable", "—", "—", doi));
                else { for(Paper paper:parsed) { if(paper.getDoi()==null||paper.getDoi().isBlank()) paper.setDoi(doi); paper.setMetadataVerified(true);if(bib!=null)paper.setOriginalBibtex(bib);papers.add(paper); } }
            } catch(Exception ex) {
                LOG.log(System.Logger.Level.WARNING,"DOI content negotiation failed for " + doi + ": " + ex);
                try { List<Paper> fallback=crossref(doi); if(fallback.isEmpty()) papers.add(new Paper("Citation metadata unavailable", "—", "—", doi)); else papers.addAll(fallback); }
                catch(Exception fallbackError) { LOG.log(System.Logger.Level.WARNING,"Crossref fallback failed for " + doi + ": " + fallbackError); papers.add(new Paper("Citation metadata unavailable", "—", "—", doi)); }
            }
        }
        return papers;
    }
    /** A DOI with any resolver prefix and surrounding space removed, publisher casing kept. Accepts https://doi.org/, http://doi.org/, dx.doi.org and doi:. "" for null/blank. Does not validate shape. */
    public static String stripResolver(String raw){
        if(raw==null)return "";
        return raw.strip().replaceFirst("(?i)^(?:https?://(?:dx\\.)?doi\\.org/|doi:)","").strip();
    }
    /** Whether the value has a DOI's shape (registrant prefix and a suffix), once any resolver prefix is removed. */
    public static boolean isDoi(String raw){return stripResolver(raw).matches("10\\.\\d{4,9}/.+");}
    /** A DOI as a comparison key: stripResolver, lower case. DOIs are case-insensitive, but the STORED DOI keeps the publisher's casing
     *  (Paper.getCiteKey() cites it verbatim), so use this for comparing, never for writing. */
    public static String normalise(String raw){return stripResolver(raw).toLowerCase(java.util.Locale.ROOT);}
    public static List<String> parseInput(String input){
        if(input==null)return List.of();List<String> out=new ArrayList<>();
        for(String raw:input.split("\\s+|,(?=\\s*(?:https?://(?:dx\\.)?doi\\.org/)?10\\.)")){
            String value=raw.trim();if(value.length()>2&&((value.startsWith("(")&&value.endsWith(")"))||(value.startsWith("[")&&value.endsWith("]"))))value=value.substring(1,value.length()-1);
            value=stripResolver(value);
            try{value=java.net.URLDecoder.decode(value.replace("+","%2B"),StandardCharsets.UTF_8);}catch(IllegalArgumentException ignored){/* not percent-encoded: use the text as typed */}
            if(!value.isBlank())out.add(value);
        }return out;
    }
    private String fetchBibTeX(String doi) throws Exception {
        String safeDoi=new URI("https","doi.org","/"+doi,null).toASCIIString();
        HttpURLConnection connection=OutboundUrls.open(safeDoi,c->{
            c.setConnectTimeout(12000); c.setReadTimeout(20000);
            c.setRequestProperty("Accept","application/x-bibtex");
            c.setRequestProperty("User-Agent","LitReviewPrototype/0.1 (DOI metadata lookup)");});
        int status=connection.getResponseCode();
        if(status<200||status>=300) throw new IllegalStateException("doi.org returned HTTP "+status);
        try(InputStream in=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()) { in.transferTo(out);return out.toString(StandardCharsets.UTF_8); }
        finally { connection.disconnect(); }
    }
    private List<Paper> crossref(String doi) throws Exception {
        String encoded=URLEncoder.encode(doi, StandardCharsets.UTF_8);
        String json=client.get().uri(URI.create("https://api.crossref.org/works/"+encoded)).retrieve().body(String.class);
        if(json==null||json.isBlank()) return List.of();
        JsonNode item=mapper.readTree(json).path("message");
        String title=first(item.path("title"),"Untitled paper");
        String year="—"; JsonNode date=item.path("published-print").path("date-parts"); if(!date.isArray()||date.isEmpty())date=item.path("published-online").path("date-parts");if(date.isArray()&&!date.isEmpty()&&date.get(0).isArray()&&!date.get(0).isEmpty())year=date.get(0).get(0).asText();
        List<String> authors=new ArrayList<>();item.path("author").forEach(a->{String name=(a.path("given").asText("")+" "+a.path("family").asText("")).trim();if(!name.isBlank())authors.add(name);});
        Paper paper=new Paper(title,String.join(" and ",authors),year,doi);paper.setMetadataVerified(true);return List.of(paper);
    }
    private String first(JsonNode array,String fallback){return array.isArray()&&!array.isEmpty()?array.get(0).asText(fallback):fallback;}
    public Paper exactTitle(String title){try{
        String body=client.get().uri(URI.create("https://api.crossref.org/works?rows=3&query.title="+URLEncoder.encode(title,StandardCharsets.UTF_8))).retrieve().body(String.class);
        String target=title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]","");
        for(JsonNode work:mapper.readTree(body).path("message").path("items")){String found=first(work.path("title"),"");if(found.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]","").equals(target)){List<Paper> papers=crossref(work.path("DOI").asText());if(!papers.isEmpty())return papers.get(0);}}
    }catch(Exception ignored){}return null;}
}
