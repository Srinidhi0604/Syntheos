import dev.litreview.service.BibService;
public class BibliographyCheck {
    public static void main(String[] args)throws Exception{
        String bib=new String(java.net.URI.create("http://localhost:8080/references.bib").toURL().openStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        var papers=new BibService().parse(bib);
        if(papers.size()!=101)throw new AssertionError("Expected 101 parsed citations, got "+papers.size());
        System.out.println("PASS: JBibTeX parses all 101 exported citations");
    }
}
