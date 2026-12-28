import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** Offline checks for the AlphaFold DB P0 UI and endpoint wiring. Run after target/classes and static assets exist. */
public class AlphaFoldCheck {
    public static void main(String[] args) throws Exception {
        Path root = Path.of(args.length > 0 ? args[0] : ".");
        Path statics = root.resolve("src/main/resources/static");
        String page = Files.readString(statics.resolve("proteins.js"));
        String helper = Files.readString(statics.resolve("alphafold-view.js"));
        String mutations = Files.readString(statics.resolve("mutations.js"));
        String css = Files.readString(statics.resolve("proteins.css"));
        String template = Files.readString(root.resolve("src/main/resources/templates/protein-workspace.html"));
        String controller = Files.readString(root.resolve("src/main/java/dev/litreview/web/ProteinStructureController.java"));

        require(page.contains("/api/proteins/'+encodeURIComponent(accession)+'/predictions"), "predictions discovery endpoint used");
        require(page.contains("/api/proteins/resolve"), "resolve search endpoint used");
        require(page.contains("/metadata"), "metadata endpoint used");
        require(page.contains("/coordinates"), "coordinates endpoint used");
        require(page.contains("/pae"), "PAE endpoint used");
        require(!page.contains("api/structures/file") && !page.contains("structures.json"), "page leaves legacy file fetching to the viewer");
        require(!page.contains("const el=(tag") && !page.contains("const icon=name"), "page uses Shell helpers");
        require(page.contains("AlphaFold DB — predicted"), "predicted source badge is explicit");
        require(page.contains("RCSB PDB — experimental"), "experimental source badge is explicit");
        require(page.contains("Wild-type reference with mutation overlay"), "mutation overlay label is explicit");
        require(page.contains("not evaluated"), "unevaluated contacts/active sites are disclosed on the overlay");
        require(page.contains("No confidence data"), "no-confidence state is explicit");
        require(page.contains("PAE not provided for this model"), "missing-PAE state is explicit");
        require(page.contains("Downsampled from"), "PAE display downsampling is disclosed");
        require(page.contains("not a measured displacement"), "PAE is not described as a measured displacement");
        require(page.contains("not stability"), "pLDDT is not described as stability");
        require(page.contains("modelSelect"), "multi-model selector is wired");
        require(page.contains("affine") == false, "no fake transformation path");

        require(helper.contains("downsample") && helper.contains("paeResidue") && helper.contains("validateMutation"), "view helper exposes pure mapping/PAE/validation helpers");
        require(helper.contains("paeColor") && helper.contains("summarize"), "view helper exposes confidence/PAE scales");
        require(!helper.contains("fetch("), "view helper is offline and DOM-free");

        require(mutations.contains("protein:mutation"), "mutation check publishes selected variants for the overlay");
        require(mutations.contains("mutant:aa") && mutations.contains("mutant:c.mutant"), "mutation event includes reference change details");

        require(template.contains("id=\"modelSelect\"") && template.contains("id=\"confPanel\"") && template.contains("id=\"paePanel\""), "template contains model, confidence and PAE regions");
        require(template.contains("id=\"mutationOverlay\"") && template.contains("id=\"confCanvas\"") && template.contains("id=\"paeCanvas\""), "template contains overlay and both canvases");
        require(template.contains("/alphafold-view.js") && template.contains("/proteins.js?v=8"), "template loads the helper before the page script");

        require(css.contains(".mut-marker") && css.contains(".pae-canvas") && css.contains(".conf-plot") && css.contains(".mutation-overlay"), "styles cover markers, overlay and canvases");

        String review = Files.readString(statics.resolve("residue-review.js"));
        // The wording lives in benchmarks-logic.js; the page script calls it.
        String benchmarks = Files.readString(statics.resolve("benchmarks.js")) + Files.readString(statics.resolve("benchmarks-logic.js"));
        String research = Files.readString(statics.resolve("protein-research.js"));
        String projects = Files.readString(root.resolve("platform/projects.mjs"));
        require(controller.contains("/api/structures/compare"), "controller exposes structure comparison");
        require(controller.contains("/api/structures/cache") && controller.contains("/api/structures/cache/cleanup"), "controller exposes cache status and cleanup");
        require(controller.contains("projectProtectedIds") || Files.readString(root.resolve("src/main/java/dev/litreview/service/AlphaFoldService.java")).contains("projectProtectedIds"), "cache cleanup preserves project references");
        require(review.contains("/api/structures/compare") && review.contains("No mutant structure is built"), "compare tab calls the comparison endpoint and says no mutant is built");
        require(review.contains("Source-aware warnings") && review.contains("RMSD") && review.contains("Excluded outlier pairs"), "compare UI reports warnings, RMSD scope and excluded pairs");
        require(page.contains("saveRefBtn") && page.contains("saveRefDialog") && page.contains("structure=refDialogProject"), "structure page can save the exact structure reference");
        require(template.contains("id=\"saveRefDialog\"") && template.contains("id=\"mutStructureNote\""), "template contains save-reference dialog and mutation structure note");
        require(projects.contains("structureRef") && projects.contains("prior?.structure") && projects.contains("workspaceView"), "node project persistence validates structure and preserves it on legacy writes");
        require(Files.readString(root.resolve("src/main/java/dev/litreview/web/ProteinProjectController.java")).contains("record Structure") && Files.readString(root.resolve("src/main/java/dev/litreview/web/ProteinProjectController.java")).contains("previous.structure"), "spring project persistence validates structure and preserves it on legacy writes");
        require(mutations.contains("checksNotRun") && mutations.contains("rejectionReasons") && mutations.contains("sourceLabel"), "mutation UI shows structure provenance, checks run/not run and rejection reasons");
        require(benchmarks.contains("sourceWarning") && benchmarks.contains("runStructureNote") && benchmarks.contains("not experimental accuracy"), "benchmark screens carry source-aware structure warnings");
        require(research.contains("p.structure") && research.contains("source and version are recorded"), "project export records exact structure source and version");
        require(Files.readString(root.resolve("docs/alphafold-integration.md")).contains("SYNTHEOS_STRUCTURE_CACHE_MAX_MB") && Files.readString(root.resolve("docs/alphafold-integration.md")).contains("/api/structures/compare"), "integration documentation covers cache limits and comparison");

        for (String endpoint : List.of("/api/proteins/resolve", "/api/proteins/{accession}/predictions", "/api/structures/{id}/metadata", "/api/structures/{id}/coordinates", "/api/structures/{id}/pae")) {
            require(controller.contains(endpoint), "controller exposes " + endpoint);
        }
        require(Files.isRegularFile(root.resolve("docs/alphafold-integration.md")), "integration documentation exists");
        require(Files.isRegularFile(root.resolve("docs/alphafold-integration-audit.md")), "audit documentation exists");
        System.out.println("PASS: AlphaFold UI/endpoint wiring, provenance labels, confidence/PAE states and documentation");
    }
    static void require(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
