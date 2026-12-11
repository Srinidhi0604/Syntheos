import dev.litreview.model.Paper;
import java.util.List;

/** Offline checks for the new citation keys, PubMed parsing and chart number verification. */
public class SourceAndChartCheck {
    public static void main(String[] args) throws Exception {
        Paper trial = new Paper("A trial", "Sponsor", "2020", "");
        trial.setSourceUrl("https://clinicaltrials.gov/study/NCT00000001");
        require(trial.getCiteKey().equals("nct:NCT00000001") && trial.getLink().endsWith("NCT00000001"), "Trial citation key");

        require(new Paper("Upload", "A", "2020", "").getCiteKey().matches("lib:[0-9a-f]{8}"), "Uploads without a DOI can still be cited");

        var parse = Class.forName("dev.litreview.service.ExtraSources").getDeclaredMethod("parsePubMed", String.class);
        parse.setAccessible(true);
        List<?> found = (List<?>) parse.invoke(null, "<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>42</PMID><Article><Journal><Title>J</Title><JournalIssue><PubDate><Year>2021</Year></PubDate></JournalIssue></Journal><ArticleTitle>T</ArticleTitle><Abstract><AbstractText Label=\"RESULTS\">Admissions were 8.3% vs 21.2%.</AbstractText></Abstract><AuthorList><Author><LastName>Rojas</LastName><ForeName>L</ForeName></Author></AuthorList></Article></MedlineCitation><PubmedData><ArticleIdList></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>");
        Paper p = (Paper) found.get(0);
        require(p.getCiteKey().equals("pmid:42") && p.getYear().equals("2021") && p.getAbstractText().startsWith("RESULTS: Admissions"), "PubMed record parsed");

        var verify = Class.forName("dev.litreview.research.ChartData").getDeclaredMethod("verify", String.class, String.class, String.class, String.class, String.class, String.class, String.class, String.class, List.class);
        verify.setAccessible(true);
        String quote = "Admissions were 8.3% vs 21.2%.";
        require(verify.invoke(null, "Hospitalization", "%", "21.2", "", "", "aripiprazole", "pmid:42", quote, List.of(p)) != null, "Number in the quote is kept");
        require(verify.invoke(null, "Hospitalization", "%", "1.2", "", "", "x", "pmid:42", quote, List.of(p)) == null, "Part of another number is rejected");
        require(verify.invoke(null, "Hospitalization", "%", "50", "", "", "x", "pmid:42", quote, List.of(p)) == null, "Invented number is rejected");
        require(verify.invoke(null, "Hospitalization", "%", "8.3", "", "", "x", "pmid:42", "Admissions were 8.3% in a quote nobody wrote.", List.of(p)) == null, "Invented quote is rejected");
        require(verify.invoke(null, "Hospitalization", "%", "8.3", "", "", "x", "10.9999/none", quote, List.of(p)) == null, "Unknown source is rejected");
        System.out.println("PASS: citation keys, PubMed parsing, chart numbers must appear in their quote");
    }
    static void require(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
