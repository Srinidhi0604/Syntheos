package dev.litreview.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.model.Paper;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.springframework.web.client.RestClient;

/** The free sources beside OpenAlex and Crossref: Semantic Scholar, PubMed, Europe PMC and ClinicalTrials.gov. */
public final class ExtraSources {
    private static final RestClient CLIENT = HttpClients.bounded();
    private static final ObjectMapper JSON = new ObjectMapper();
    private ExtraSources() {}

    static List<Paper> semanticScholar(List<String> terms) throws Exception {
        var request = CLIENT.get().uri(URI.create("https://api.semanticscholar.org/graph/v1/paper/search?limit=40&fields=title,abstract,year,authors,venue,citationCount,externalIds,openAccessPdf&query=" + encode(String.join(" ", terms))));
        String key = env("S2_API_KEY");
        if (!key.isBlank()) request.header("x-api-key", key);
        List<Paper> out = new ArrayList<>();
        for (JsonNode n : JSON.readTree(request.retrieve().body(String.class)).path("data")) {
            String doi = n.path("externalIds").path("DOI").asText(""), pmid = n.path("externalIds").path("PubMed").asText("");
            if (doi.isBlank() && pmid.isBlank()) continue;
            List<String> authors = new ArrayList<>();
            n.path("authors").forEach(a -> authors.add(a.path("name").asText()));
            Paper p = paper(n.path("title").asText(), authors, n.path("year").asText(""), doi, n.path("abstract").asText(""), n.path("venue").asText(""));
            if (doi.isBlank()) p.setSourceUrl("https://pubmed.ncbi.nlm.nih.gov/" + pmid);
            p.setCitedBy(n.path("citationCount").asInt(0));
            p.setOpenAccessUrl(n.path("openAccessPdf").path("url").asText(""));
            out.add(p);
        }
        return out;
    }

    static List<Paper> pubMed(List<String> terms) throws Exception {
        String base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
        String common = "&tool=evidencelab" + parameter("email", env("NCBI_EMAIL")) + parameter("api_key", env("NCBI_API_KEY"));
        List<String> ids = new ArrayList<>();
        // PubMed requires every term to match, so retry with fewer when a long question finds nothing.
        for (int size : new int[] {6, 3}) {
            String term = String.join(" ", terms.subList(0, Math.min(size, terms.size())));
            JSON.readTree(get(base + "esearch.fcgi?db=pubmed&retmode=json&retmax=30&sort=relevance&term=" + encode(term) + common)).path("esearchresult").path("idlist").forEach(i -> ids.add(i.asText()));
            if (!ids.isEmpty()) break;
        }
        return ids.isEmpty() ? List.of() : parsePubMed(get(base + "efetch.fcgi?db=pubmed&retmode=xml&id=" + String.join(",", ids) + common));
    }

    /** Package-visible so the checks can parse a sample record without the network. */
    static List<Paper> parsePubMed(String xml) {
        List<Paper> out = new ArrayList<>();
        for (Element article : Jsoup.parse(xml, "", Parser.xmlParser()).select("PubmedArticle")) {
            List<String> authors = new ArrayList<>();
            for (Element a : article.select("AuthorList > Author")) {
                String name = (a.select("ForeName").text() + " " + a.select("LastName").text()).trim();
                if (!name.isBlank()) authors.add(name);
            }
            StringBuilder abstractText = new StringBuilder();
            for (Element part : article.select("Abstract > AbstractText")) {
                if (!part.attr("Label").isBlank()) abstractText.append(part.attr("Label")).append(": ");
                abstractText.append(part.text()).append(' ');
            }
            String year = article.select("JournalIssue > PubDate > Year").text();
            if (year.isBlank()) year = article.select("JournalIssue > PubDate > MedlineDate").text().replaceAll("^(\\d{4}).*", "$1");
            Element doi = article.selectFirst("PubmedData > ArticleIdList > ArticleId[IdType=doi]");
            Paper p = paper(article.select("ArticleTitle").text(), authors, year, doi == null ? "" : doi.text(), abstractText.toString().trim(), article.select("Journal > Title").text());
            p.setSourceUrl("https://pubmed.ncbi.nlm.nih.gov/" + article.select("MedlineCitation > PMID").text());
            out.add(p);
        }
        return out;
    }

    static List<Paper> europePmc(List<String> terms) throws Exception {
        List<Paper> out = new ArrayList<>();
        // Like PubMed, every term must match, so retry with fewer when nothing does.
        for (int size : new int[] {6, 3}) {
            String term = String.join(" ", terms.subList(0, Math.min(size, terms.size())));
            for (JsonNode n : JSON.readTree(get("https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=30&query=" + encode(term))).path("resultList").path("result")) {
                String doi = n.path("doi").asText(""), pmid = n.path("pmid").asText("");
                if (doi.isBlank() && pmid.isBlank()) continue;
                List<String> authors = new ArrayList<>();
                for (JsonNode a : n.path("authorList").path("author")) {
                    String name = (a.path("firstName").asText("") + " " + a.path("lastName").asText("")).trim();
                    if (!name.isBlank()) authors.add(name);
                }
                Paper p = paper(Jsoup.parse(n.path("title").asText("")).text(), authors, n.path("pubYear").asText(""), doi,
                        Jsoup.parse(n.path("abstractText").asText("")).text(), n.path("journalInfo").path("journal").path("title").asText(""));
                if (!pmid.isBlank()) p.setSourceUrl("https://pubmed.ncbi.nlm.nih.gov/" + pmid);
                p.setCitedBy(n.path("citedByCount").asInt(0));
                out.add(p);
            }
            if (!out.isEmpty()) break;
        }
        return out;
    }

    /** Registered trials as citable records. A registry entry describes a plan; it is labelled so reports do not read it as a result. */
    public static List<Paper> clinicalTrials(List<String> terms, int limit) throws Exception {
        List<Paper> out = new ArrayList<>();
        for (int size : new int[] {5, 2}) {
            String term = String.join(" ", terms.subList(0, Math.min(size, terms.size())));
            for (JsonNode study : JSON.readTree(get("https://clinicaltrials.gov/api/v2/studies?format=json&pageSize=" + limit + "&query.term=" + encode(term))).path("studies")) {
                JsonNode s = study.path("protocolSection");
                String id = s.path("identificationModule").path("nctId").asText("");
                if (id.isBlank()) continue;
                List<String> interventions = new ArrayList<>(), conditions = new ArrayList<>(), phases = new ArrayList<>();
                s.path("armsInterventionsModule").path("interventions").forEach(i -> interventions.add(i.path("name").asText()));
                s.path("conditionsModule").path("conditions").forEach(i -> conditions.add(i.asText()));
                s.path("designModule").path("phases").forEach(i -> phases.add(i.asText()));
                String text = "Trial registry record (not a published result). Status: " + s.path("statusModule").path("overallStatus").asText("Unknown")
                        + ". Phase: " + String.join(", ", phases) + ". Conditions: " + String.join(", ", conditions) + ". Interventions: " + String.join(", ", interventions)
                        + ". " + s.path("descriptionModule").path("briefSummary").asText("");
                Paper p = paper(s.path("identificationModule").path("briefTitle").asText("Untitled trial"),
                        List.of(s.path("sponsorCollaboratorsModule").path("leadSponsor").path("name").asText("Unknown sponsor")),
                        s.path("statusModule").path("startDateStruct").path("date").asText("").replaceAll("-.*", ""), "", text, "ClinicalTrials.gov");
                p.setSourceUrl("https://clinicaltrials.gov/study/" + id);
                p.setRetrievalStatus("ClinicalTrials.gov candidate");
                out.add(p);
            }
            if (!out.isEmpty()) break;
        }
        return out;
    }

    private static Paper paper(String title, List<String> authors, String year, String doi, String abstractText, String venue) {
        Paper p = new Paper(title, String.join(" and ", authors), year, doi);
        p.setAbstractText(abstractText);
        p.setVenue(venue);
        p.setMetadataVerified(true);
        return p;
    }

    private static String get(String url) { return CLIENT.get().uri(URI.create(url)).retrieve().body(String.class); }
    private static String encode(String s) { return URLEncoder.encode(s, StandardCharsets.UTF_8); }
    private static String parameter(String name, String value) { return value.isBlank() ? "" : "&" + name + "=" + encode(value); }
    private static String env(String name) { String v = System.getenv(name); return v == null ? "" : v.trim(); }
}
