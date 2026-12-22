package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Paper;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.http.MediaType;
import org.jsoup.Jsoup;
import org.xml.sax.InputSource;
import org.w3c.dom.*;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

@Service
public class DoiContentService {
    private final RestClient client=HttpClients.bounded();
    private final ObjectMapper json=new ObjectMapper();
    private final PdfExtractionService pdf;
    private final LlmExtractionService llm;

    public DoiContentService(PdfExtractionService pdf,LlmExtractionService llm){this.pdf=pdf;this.llm=llm;}

    public void enrich(Paper paper) {
        if(paper.getDoi()==null||paper.getDoi().isBlank()) return;
        try { JsonNode work=crossref(paper.getDoi()); String abstractText=cleanXml(work.path("abstract").asText("")); if(!abstractText.isBlank())paper.setAbstractText(abstractText); } catch(Exception ignored) {/* best effort: the next source is tried */}
        if(paper.getAbstractText()==null||paper.getAbstractText().isBlank()) {
            try { JsonNode work=openAlex(paper.getDoi()); String abstractText=reconstruct(work.path("abstract_inverted_index")); if(!abstractText.isBlank())paper.setAbstractText(abstractText); } catch(Exception ignored) {/* best effort: the next source is tried */}
        }
        if(paper.getAbstractText()==null||paper.getAbstractText().isBlank()) {
            try { String abstractText=publisherAbstract(paper.getDoi()); if(!abstractText.isBlank())paper.setAbstractText(abstractText); } catch(Exception ignored) {/* best effort: the next source is tried */}
        }
        if(paper.getConclusionText()!=null&&!paper.getConclusionText().isBlank()) return;
        try { if(fetchEuropePmc(paper)) return; } catch(Exception ignored) {/* best effort: the next source is tried */}
        try { fetchOpenAlexPdf(paper); } catch(Exception ignored) {/* best effort: the next source is tried */}
        if(paper.getConclusionText().isBlank()&&!paper.getSourceUrl().isBlank())try{publisherFullText(paper);}catch(Exception ignored){/* best effort: no publisher text */}
        if(paper.getInsights().isEmpty())paper.setInsights(llm.extract(paper.getDoi(),paper.getAbstractText(),"","","","",paper.getConclusionText()));
        paper.setRetrievalStatus(!paper.getConclusionText().isBlank()?"Full text and conclusion available":!paper.getAbstractText().isBlank()?"Abstract available; upload PDF for conclusion":"Metadata only; upload source PDF");
        paper.setExtractionMode(llm.lastMode());
    }

    private JsonNode crossref(String doi) throws Exception {
        String url="https://api.crossref.org/works/"+URLEncoder.encode(doi,StandardCharsets.UTF_8);
        String body=client.get().uri(URI.create(url)).retrieve().body(String.class);
        return json.readTree(body).path("message");
    }
    public void publisherFullText(Paper paper)throws Exception{
        URI uri=URI.create(paper.getSourceUrl());String host=Optional.ofNullable(uri.getHost()).orElse("").toLowerCase(Locale.ROOT);
        if(!uri.getScheme().equals("https")||!List.of("www.mdpi.com","www.nature.com","pmc.ncbi.nlm.nih.gov","www.frontiersin.org","journals.plos.org","www.sciencedirect.com").contains(host))return;
        var doc=Jsoup.connect(uri.toString()).timeout(12000).maxBodySize(5*1024*1024).userAgent("EvidenceLab/0.1").get();
        String pageDoi=doc.select("meta[name=citation_doi],meta[name=DC.Identifier],meta[name=dc.identifier],meta[name=prism.doi]").stream().map(e->e.attr("content")).filter(v->DoiService.normalise(v).equals(DoiService.normalise(paper.getDoi()))).findFirst().orElse("");if(pageDoi.isBlank())return;
        for(var heading:doc.select("h2,h3,h4")){
            String title=heading.text().replaceFirst("^[0-9. ]+","").trim();if(!title.toLowerCase(Locale.ROOT).matches("conclusions?(?: and future (?:work|directions))?"))continue;
            var parent=heading.parent();String text="";
            if(parent!=null&&(parent.tagName().equals("section")||parent.hasClass("html-section")))text=parent.text().substring(parent.text().indexOf(heading.text())+heading.text().length()).trim();
            else {StringBuilder b=new StringBuilder();for(var next=heading.nextElementSibling();next!=null;next=next.nextElementSibling()){if(next.tagName().matches("h[1-4]"))break;b.append(next.text()).append(" ");}text=b.toString().trim();}
            if(text.length()<60||text.length()>25000)continue;
            paper.setConclusionText(text);paper.setSourceFile("Publisher full text (DOI matched)");paper.setFullText(doc.select("article").text());
            if(paper.getAbstractText().isBlank())paper.setAbstractText(doc.select("#abstract,.abstract,section[id*=abstract]").text());
            paper.setInsights(llm.extract(paper.getDoi(),paper.getAbstractText(),"",paper.getFullText(),"","",text));return;
        }
    }
    private JsonNode openAlex(String doi) throws Exception {
        String url="https://api.openalex.org/works/doi:"+doi;
        return json.readTree(LiteratureSearchService.openAlexGet(client,url));
    }
    private String reconstruct(JsonNode index) {
        if(!index.isObject()) return "";
        TreeMap<Integer,String> words=new TreeMap<>(); index.fields().forEachRemaining(e->e.getValue().forEach(p->words.put(p.asInt(),e.getKey())));
        return String.join(" ",words.values());
    }
    private String cleanXml(String text) {
        if(text==null||text.isBlank())return "";
        return text.replaceAll("(?is)<title[^>]*>.*?</title>"," ").replaceAll("(?s)<[^>]+>"," ").replace("&amp;","&").replace("&lt;","<").replace("&gt;",">").replace("&quot;","\"").replace("&apos;","'").replaceAll("\\s+"," ").trim();
    }
    private String publisherAbstract(String doi) throws Exception {
        HttpURLConnection c=OutboundUrls.open("https://doi.org/"+doi,x->{x.setConnectTimeout(8000);x.setReadTimeout(12000);x.setRequestProperty("Accept","text/html,application/xhtml+xml");x.setRequestProperty("User-Agent","LitReviewPrototype/0.1");});
        try { if(c.getResponseCode()!=200||!Optional.ofNullable(c.getContentType()).orElse("").toLowerCase(Locale.ROOT).contains("html"))return "";org.jsoup.nodes.Document doc=Jsoup.parse(c.getInputStream(),"UTF-8",c.getURL().toString());for(String selector:List.of("meta[name=citation_abstract]","meta[name=dc.description]")){String value=doc.select(selector).attr("content").trim();if(value.length()>100)return value;}return "";}finally{c.disconnect();}
    }
    private boolean fetchEuropePmc(Paper paper) throws Exception {
        String q=URLEncoder.encode("DOI:"+paper.getDoi(),StandardCharsets.UTF_8);
        String response=client.get().uri(URI.create("https://www.ebi.ac.uk/europepmc/webservices/rest/search?query="+q+"&format=json")).retrieve().body(String.class);
        JsonNode results=json.readTree(response).path("resultList").path("result");
        if(!results.isArray())return false;
        for(JsonNode result:results) {
            if(!paper.getDoi().equalsIgnoreCase(result.path("doi").asText("")))continue;
            String pmcid=result.path("pmcid").asText("");
            if(pmcid.isBlank()||!result.path("isOpenAccess").asText("N").equalsIgnoreCase("Y"))continue;
            String xml=client.get().uri(URI.create("https://www.ebi.ac.uk/europepmc/webservices/rest/"+pmcid+"/fullTextXML")).accept(MediaType.APPLICATION_XML).retrieve().body(String.class);
            if(xml==null||xml.isBlank())continue;
            DocumentBuilderFactory f=DocumentBuilderFactory.newInstance();f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);f.setFeature("http://xml.org/sax/features/external-general-entities",false);f.setFeature("http://xml.org/sax/features/external-parameter-entities",false);
            Document doc=f.newDocumentBuilder().parse(new InputSource(new StringReader(xml)));
            String abstractText=elementsText(doc,"abstract"); String conclusion=conclusionText(doc);
            paper.setFullText(elementsText(doc,"body"));paper.setSourceUrl("https://europepmc.org/articles/"+pmcid);
            if((paper.getAbstractText()==null||paper.getAbstractText().isBlank())&&!abstractText.isBlank())paper.setAbstractText(abstractText);
            if(!conclusion.isBlank()){paper.setConclusionText(conclusion);paper.setSourceFile("Europe PMC open access full text");paper.setRetrievalStatus("Full text and conclusion available");paper.setInsights(llm.extract(paper.getDoi(),paper.getAbstractText(),"",elementsText(doc,"body"),"","",conclusion));return true;}
        }
        return false;
    }
    private String elementsText(Document doc,String tag){NodeList nodes=doc.getElementsByTagName(tag);return nodes.getLength()>0?nodes.item(0).getTextContent().replaceAll("\\s+"," ").trim():"";}
    private String conclusionText(Document doc){NodeList sections=doc.getElementsByTagName("sec");for(int i=0;i<sections.getLength();i++){Element sec=(Element)sections.item(i);NodeList titles=sec.getElementsByTagName("title");if(titles.getLength()>0&&titles.item(0).getTextContent().toLowerCase(Locale.ROOT).matches(".*\\b(conclusion|conclusions|concluding remarks)\\b.*"))return sec.getTextContent().replace(titles.item(0).getTextContent(),"").replaceAll("\\s+"," ").trim();}return "";}
    private void fetchOpenAlexPdf(Paper paper) throws Exception {
        JsonNode work=openAlex(paper.getDoi());
        if(!DoiService.normalise(paper.getDoi()).equals(DoiService.normalise(work.path("doi").asText(""))))return;
        LinkedHashMap<String,JsonNode> candidates=new LinkedHashMap<>();
        JsonNode best=work.path("best_oa_location");if(!best.isMissingNode())candidates.put(best.path("pdf_url").asText(""),best);
        work.path("locations").forEach(location->candidates.putIfAbsent(location.path("pdf_url").asText(""),location));
        int attempted=0;for(var candidate:candidates.entrySet()) {
            String pdfUrl=candidate.getKey();JsonNode location=candidate.getValue();
            if(pdfUrl.isBlank()||!location.path("is_oa").asBoolean(false)||!OutboundUrls.allowed(pdfUrl))continue;
            if(attempted++>=2)break;
            HttpURLConnection c=OutboundUrls.open(pdfUrl,x->{x.setConnectTimeout(10000);x.setReadTimeout(20000);x.setRequestProperty("Accept","application/pdf");});
            try {
                if(c.getResponseCode()!=200||!Optional.ofNullable(c.getContentType()).orElse("").toLowerCase(Locale.ROOT).contains("pdf"))continue;
                try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buf=new byte[8192];int n,total=0;while((n=in.read(buf))!=-1){total+=n;if(total>40*1024*1024)break;out.write(buf,0,n);}byte[] bytes=out.toByteArray();if(bytes.length>0&&bytes[0]=='%'){pdf.process(paper,bytes,"Open access PDF");if(!paper.getConclusionText().isBlank())return;}}
            } finally { c.disconnect(); }
        }
    }
}
