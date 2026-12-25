import dev.litreview.model.Insight;
import dev.litreview.model.Paper;
import dev.litreview.service.*;
import java.util.ArrayList;
import java.util.List;

/** Writes a small library into data/workspace.json under the current directory, so the export checks
 *  that need a running server have something to export. Offline: no DOI lookup, no model call.
 *  Run with the working directory set to a throwaway folder (run_regressions.py does this). */
public class SeedLibrary {
    public static void main(String[] args)throws Exception{
        var llm=new LlmExtractionService();
        var workspace=new WorkspaceService(new DoiService(),new DoiContentService(new PdfExtractionService(llm),llm),new LibraryEvents());
        List<Paper> papers=new ArrayList<>();
        for(int i=1;i<=3;i++){
            // Each quote below is copied out of the text it is attached to, which is what validate_corpus.py checks.
            String abstractText="We evaluate approach "+i+" across "+(i*7)+" clinical datasets.";
            String conclusion="Approach "+i+" improved measured accuracy, and the gain held after correction.";
            Paper p=new Paper("Seeded paper "+i,"Author "+i,"202"+i,"10.1234/seed-"+i);
            p.setAbstractText(abstractText);
            p.setConclusionText(conclusion);
            p.setConclusionLabel("Conclusion");
            p.setFullText(abstractText+" "+conclusion);
            p.setRetrievalStatus("Seeded for the export checks");
            p.setMetadataVerified(true);
            p.setInsights(new ArrayList<>(List.of(
                new Insight("Abstract Focus","What the paper measures.",abstractText,p.getDoi()),
                new Insight("Conclusion","What the authors conclude.",conclusion,p.getDoi()))));
            papers.add(p);
        }
        workspace.importPapers(papers);
        int saved=workspace.state().library.size();
        if(saved!=papers.size())throw new AssertionError("Seeded "+papers.size()+" papers but the library holds "+saved);
        long quotes=workspace.state().library.stream().flatMap(p->p.getInsights().stream()).filter(f->!f.getEvidence().isBlank()).count();
        if(quotes!=papers.size()*2L)throw new AssertionError("Expected "+papers.size()*2+" evidence quotes to survive the import, kept "+quotes);
        System.out.println("Seeded "+saved+" papers with "+quotes+" evidence quotes");
        System.exit(0);// the workspace keeps a non-daemon flush thread
    }
}
