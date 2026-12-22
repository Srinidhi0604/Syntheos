import dev.litreview.service.BibService;
/** Run against a live server: java BibliographyCheck [baseUrl]. Expects one parsed citation per paper in the library. */
public class BibliographyCheck {
    public static void main(String[] args)throws Exception{
        String base=args.length>0?args[0]:"http://localhost:8080";
        String bib=new String(java.net.URI.create(base+"/references.bib").toURL().openStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        int expected=new com.fasterxml.jackson.databind.ObjectMapper().readTree(java.net.URI.create(base+"/api/papers").toURL()).size();
        if(expected==0)throw new AssertionError("The library is empty: nothing to check. Import the corpus first.");
        var papers=new BibService().parse(bib);
        if(papers.size()!=expected)throw new AssertionError("Expected "+expected+" parsed citations, got "+papers.size());
        System.out.println("PASS: JBibTeX parses all "+expected+" exported citations");
    }
}
