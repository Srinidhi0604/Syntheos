import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.service.FoldService;
import dev.litreview.service.ProteinSources;
import dev.litreview.service.StructureService;
import dev.litreview.service.WebProteinSources;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.regex.Pattern;

/** Offline checks for the structure catalog, the ID patterns and the resolver cache (docs/icn3d-structure-pane.md, 11.1). */
public class StructureCheck {
    public static void main(String[] args) throws Exception {
        Path root = Path.of(args.length > 0 ? args[0] : ".");
        Path statics = root.resolve("src/main/resources/static");

        // 1. Catalog
        JsonNode catalog = new ObjectMapper().readTree(statics.resolve("data/structures.json").toFile());
        var ids = new HashSet<String>();
        for (JsonNode e : catalog) {
            String id = e.path("id").asText(), source = e.path("source").asText(), kind = e.path("kind").asText();
            require(!id.isEmpty() && ids.add(id), "Catalog id present and unique: " + id);
            require(source.equals("pdb") && kind.equals("experimental") || source.equals("af") && kind.equals("predicted"), "Kind matches source: " + id);
            require(!e.path("category").asText().isEmpty() && !e.path("name").asText().isEmpty(), "Category and name: " + id);
            require(e.hasNonNull("file"), "Offline file for every entry (D6): " + id);
            Path file = statics.resolve(e.path("file").asText().substring(1));
            require(Files.exists(file), "File exists: " + file);
            String first = Files.readAllLines(file).get(0);
            require(List.of("HEADER", "CRYST1", "ATOM", "REMARK").stream().anyMatch(first::startsWith), "PDB file starts with a record: " + file);
        }

        // 2. ID patterns
        for (String text : List.of("PDB 1CRN", "PDB ID: 4INS", "see PDB entry 1ubq")) require(StructureService.PDB_REF.matcher(text).find(), "PDB pattern matches " + text);
        require(StructureService.UNIPROT_REF.matcher("UniProt P02754").find(), "UniProt pattern matches");
        for (String text : List.of("2024", "1999 cohort", "NCT01234567", "10.1038/nature", "IL6"))
            require(!StructureService.PDB_REF.matcher(text).find() && !StructureService.UNIPROT_REF.matcher(text).find(), "No ID in " + text);
        String js = Files.readString(statics.resolve("structure-pane.js"));
        require(js.contains("/" + StructureService.PDB_REF.pattern() + "/gi") && js.contains("/" + StructureService.UNIPROT_REF.pattern() + "/g"), "JS and Java patterns are identical");

        // 3. Resolver and cache, over an in-memory ProteinSources (the second adapter: no URLs, no JSON)
        Path cache = Files.createTempDirectory("structure-check").resolve("structure-cache.json");
        var memory = new MemorySources();
        memory.entries.put("P61626", new ProteinSources.Details("P61626", "Lysozyme C", "LYZ", "Homo sapiens", 148, "KVFERC", List.of("133L"), new ProteinSources.Af(97, .9, .1, 0, 0)));
        memory.entries.put("P99998", new ProteinSources.Details("P99998", "Unstudied protein", "", "Homo sapiens", 50, "M", List.of(), null));
        memory.entries.put("P12345", new ProteinSources.Details("P12345", "Predicted only", "", "Homo sapiens", 50, "M", List.of(), new ProteinSources.Af(80, .5, .5, 0, 0)));
        memory.pdbs.put("1UBQ", new ProteinSources.PdbInfo("1UBQ", "STRUCTURE OF UBIQUITIN", "X-RAY DIFFRACTION", 1.8));
        memory.pdbs.put("1ABC", new ProteinSources.PdbInfo("1ABC", "", "", null));
        var service = new StructureService(memory, cache);
        var hit = service.resolve("lysozyme").orElseThrow();
        require(hit.uniprot().equals("P61626") && hit.pdbIds().equals(List.of("133L")) && hit.alphaFold() && hit.best().get("id").equals("133L"), "Name resolves to PDB and AlphaFold");
        int before = memory.calls.get();
        require(service.resolve("  Lysozyme ").isPresent() && memory.calls.get() == before, "Cache hit makes no lookups");
        require(service.resolve("nonsense protein").isEmpty(), "Unknown name is a miss");
        before = memory.calls.get();
        require(service.resolve("nonsense protein").isEmpty() && memory.calls.get() == before, "Miss is cached");
        require(new StructureService(memory, cache).resolve("lysozyme").isPresent() && memory.calls.get() == before, "Cache survives a restart");
        require(service.resolve("p61626").orElseThrow().name().equals("Lysozyme C") && service.resolve("UniProt P61626").isPresent(), "An accession resolves without a search");
        require(service.resolve("P99998").isEmpty(), "An entry with neither a model nor a lab structure is a miss");
        require(service.resolve("P12345").orElseThrow().best().get("kind").equals("predicted"), "A predicted-only entry opens as a model");
        var ubq = service.resolve("1ubq").orElseThrow();
        require(ubq.pdbIds().equals(List.of("1UBQ")) && ubq.name().equals("STRUCTURE OF UBIQUITIN") && ubq.best().get("kind").equals("experimental"), "A PDB ID resolves to its title");
        require(service.resolve("PDB 1ABC").orElseThrow().name().equals("PDB 1ABC") && service.resolve("9zzz").isEmpty(), "Untitled and unknown PDB entries");
        for (String bad : List.of("", "<script>", "x".repeat(65), "a;b")) {
            try { service.resolve(bad); require(false, "Bad input rejected: " + bad); } catch (IllegalArgumentException expected) { }
        }
        Files.writeString(cache, "{not json");
        require(new StructureService(memory, cache).resolve("lysozyme").isPresent(), "Corrupt cache is treated as empty");

        var slow = new MemorySources();
        slow.delayMs = 10_000;
        long start = System.nanoTime();
        try { new StructureService(slow, cache.resolveSibling("slow.json")).resolve("ubiquitin"); require(false, "Timeout must not return a result"); } catch (ProteinSources.Unavailable expected) { }
        long ms = (System.nanoTime() - start) / 1_000_000;
        require(ms < 4_800, "Timeout within the 4 s budget (" + ms + " ms)");
        var unavailable = new StructureService(slow, cache.resolveSibling("slow2.json"));
        slow.delayMs = 0; slow.down = true;
        try { unavailable.resolve("lysozyme"); require(false, "A failing service is Unavailable"); } catch (ProteinSources.Unavailable expected) { }
        slow.down = false;
        require(slow.calls.get() > 0 && unavailable.resolve("lysozyme").isEmpty(), "Unavailable is not cached as a miss");

        var bounded = new StructureService(new MemorySources(), cache.resolveSibling("bounded.json"));
        for (int i = 0; i < 600; i++) bounded.resolve("protein " + i);
        var size = StructureService.class.getDeclaredMethod("cacheSize");
        size.setAccessible(true);
        require((int) size.invoke(bounded) <= 500, "Cache is capped at 500 entries");

        // 4. The web adapter: URLs, JSON parsing, host and size limits
        String uniprotHit = "{\"primaryAccession\":\"P01308\",\"proteinDescription\":{\"recommendedName\":{\"fullName\":{\"value\":\"Insulin\"}}},\"genes\":[{\"geneName\":{\"value\":\"INS\"}}],\"organism\":{\"scientificName\":\"Homo sapiens\"},\"sequence\":{\"length\":110,\"value\":\"MALWMRLLPL\"},\"uniProtKBCrossReferences\":[{\"database\":\"PDB\",\"id\":\"1A7F\"},{\"database\":\"PDB\",\"id\":\"4INS\"},{\"database\":\"Other\",\"id\":\"x\"}]}";
        Function<String, String> pages = url -> {
            if (url.contains("search?query=insulin")) return "{\"results\":[" + uniprotHit + "]}";
            if (url.contains("uniprotkb/P01308")) return uniprotHit;
            if (url.contains("alphafold.ebi.ac.uk/api/prediction/P01308"))
                return "[{\"providerId\":\"VR3D\",\"uniprotAccession\":\"P01308\",\"globalMetricValue\":99,\"pdbUrl\":\"https://evil.example/x.pdb\"},"
                     + "{\"providerId\":\"GDM\",\"uniprotAccession\":\"P01308-2\",\"globalMetricValue\":10},"
                     + "{\"providerId\":\"GDM\",\"uniprotAccession\":\"P01308\",\"globalMetricValue\":52.9,\"fractionPlddtVeryHigh\":0.0,\"fractionPlddtConfident\":0.127,\"fractionPlddtLow\":0.364,\"fractionPlddtVeryLow\":0.509,\"pdbUrl\":\"https://alphafold.ebi.ac.uk/files/AF-P01308-F1-model_v6.pdb\"}]";
            if (url.equals("https://alphafold.ebi.ac.uk/files/AF-P01308-F1-model_v6.pdb")) return "ATOM  AF model";
            if (url.equals("https://files.rcsb.org/download/4INS.pdb")) return "ATOM  lab model";
            if (url.contains("core/entry/4INS")) return "{\"struct\":{\"title\":\"INSULIN\"},\"exptl\":[{\"method\":\"X-RAY DIFFRACTION\"}],\"rcsb_entry_info\":{\"resolution_combined\":[1.5]}}";
            return null;
        };
        var web = new WebProteinSources(pages);
        var hits = web.search("insulin");
        require(hits.size() == 1 && hits.get(0).accession().equals("P01308") && hits.get(0).gene().equals("INS") && hits.get(0).pdbCount() == 2, "Search returns name, gene and lab structure count");
        require(web.search("nothing here").isEmpty(), "Search with no hits is empty");
        var details = web.details("P01308").orElseThrow();
        require(details.pdbIds().equals(List.of("1A7F", "4INS")) && details.sequence().equals("MALWMRLLPL"), "Details list only PDB cross-references");
        require(details.alphaFold() != null && details.alphaFold().mean() == 52.9 && details.alphaFold().veryLow() == 0.509, "Details use AlphaFold's own model of exactly this entry, not isoforms or other providers");
        require(web.details("Q99999").isEmpty(), "Unknown entry is empty");
        require(web.pdb("4ins").orElseThrow().resolution() == 1.5 && web.pdb("4INS").orElseThrow().method().equals("X-RAY DIFFRACTION"), "PDB facts");
        require("ATOM  AF model".equals(web.model("af", "P01308").orElseThrow()), "AlphaFold file comes from AlphaFold's host");
        require("ATOM  lab model".equals(web.model("pdb", "4ins").orElseThrow()), "PDB file comes from RCSB");
        require(web.model("pdb", "9ZZZ").isEmpty(), "Missing PDB file is empty");
        require(new WebProteinSources(url -> url.contains("files.rcsb.org") ? "x".repeat(30_000_001) : null).model("pdb", "4INS").isEmpty(), "An oversized file is refused");
        for (String[] bad : new String[][] {{"af", "NOPE"}, {"pdb", "12"}, {"other", "P01308"}, {"af", "../../etc"}}) {
            try { web.model(bad[0], bad[1]); require(false, "Bad model request rejected: " + bad[0] + " " + bad[1]); } catch (IllegalArgumentException expected) { }
        }
        for (String bad : List.of("<script>", "x".repeat(65))) {
            try { web.search(bad); require(false, "Bad search rejected: " + bad); } catch (IllegalArgumentException expected) { }
        }
        var evil = new WebProteinSources(url -> url.contains("api/prediction") ? "[{\"providerId\":\"GDM\",\"uniprotAccession\":\"P01308\",\"pdbUrl\":\"https://evil.example/x.pdb\"}]" : "stolen");
        require(evil.model("af", "P01308").isEmpty(), "A model URL outside alphafold.ebi.ac.uk is never fetched");
        try { new WebProteinSources(url -> { throw new IllegalStateException("down"); }).search("insulin"); require(false, "A failing service is Unavailable"); } catch (ProteinSources.Unavailable expected) { }

        // 4b. Folding
        var clean = FoldService.class.getDeclaredMethod("cleanSequence", String.class);
        clean.setAccessible(true);
        require("GIVEQCCTSICSLYQLENYCN".equals(clean.invoke(null, ">sp|P01308 insulin\ngiveqcctsi\n  CSLYQLENYCN 21\n")), "Sequence cleaning drops FASTA header, spaces and digits and uppercases");
        for (String bad : new String[] {"", "ACDEF", "ACDEFGHIKX", "A".repeat(769), "ACDEFGHIKL\u00e9", null}) {
            try { clean.invoke(null, bad); require(false, "Bad sequence rejected: " + bad); } catch (java.lang.reflect.InvocationTargetException e) { require(e.getCause() instanceof IllegalArgumentException, "Sequence rule is an IllegalArgumentException"); }
        }
        require("A".repeat(768).equals(clean.invoke(null, "A".repeat(768))) && "ACDEFGHIKL".equals(clean.invoke(null, "ACDEFGHIKL")), "Sequence limits are 10 to 768 (the Biohub fold limit)");

        String esm = "HEADER\nATOM      1  N   GLY A   1      -6.128   3.072   2.553  1.00  0.81           N  \nATOM      2  CA  GLY A   1      -6.126   1.665   2.923  1.00  0.82           C  \nATOM      3  CA  ILE A   2      -3.000   1.000   2.000  1.00  0.90           C  \nEND\n";
        var scale = FoldService.class.getDeclaredMethod("scaleConfidence", String.class, int.class);
        scale.setAccessible(true);
        var folded = (FoldService.Fold) scale.invoke(null, esm, 2);
        require(folded.pdb().contains(" 1.00 81.00 ") && folded.pdb().contains(" 1.00 82.00 ") && folded.meanConfidence() == 86.0, "ESMFold confidence 0-1 is scaled to 0-100 and averaged over alpha carbons");
        String af100 = esm.replace(" 0.81 ", "81.00 ").replace(" 0.82 ", "82.00 ").replace(" 0.90 ", "90.00 ");
        require(((FoldService.Fold) scale.invoke(null, af100, 2)).meanConfidence() == 86.0, "Values already on a 0-100 scale are left alone");

        String envelope = new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(java.util.Map.of("model", "esmfold2.1-fast", "pdb", esm));
        var folder = new FoldService((url, body) -> url.equals("https://biohub.ai/api/v1/fold") && body.contains("\"sequence\":\"GIVEQCCTSICSLYQLENYCN\"") && body.contains("\"include_pdb\":true") ? envelope : null);
        require(folder.fold("giveqcctsicslyqlenycn").meanConfidence() == 86.0, "Fold sends the cleaned sequence and returns the rescaled structure");
        try { new FoldService((url, body) -> null).fold("GIVEQCCTSICSLYQLENYCN"); require(false, "An empty answer is not a structure"); } catch (ProteinSources.Unavailable expected) { }
        try { new FoldService((url, body) -> "{\"pdb\":null}").fold("GIVEQCCTSICSLYQLENYCN"); require(false, "An answer with no pdb is not a structure"); } catch (ProteinSources.Unavailable expected) { }
        try { new FoldService((url, body) -> envelope, "  ").fold("GIVEQCCTSICSLYQLENYCN"); require(false, "No key means no fold, and nothing is sent"); } catch (FoldService.NoKey expected) { }
        try { new FoldService((url, body) -> { throw new IllegalStateException("down"); }).fold("GIVEQCCTSICSLYQLENYCN"); require(false, "A failing service is Unavailable"); } catch (ProteinSources.Unavailable expected) { }
        var busy = new java.util.concurrent.atomic.AtomicBoolean();
        var gate = new java.util.concurrent.CountDownLatch(1);
        var one = new FoldService((url, body) -> { busy.set(true); try { gate.await(); } catch (InterruptedException e) { } return envelope; });
        var first = java.util.concurrent.CompletableFuture.supplyAsync(() -> one.fold("GIVEQCCTSICSLYQLENYCN"));
        while (!busy.get()) Thread.sleep(10);
        try { one.fold("GIVEQCCTSICSLYQLENYCN"); require(false, "Only one fold at a time"); } catch (FoldService.Busy expected) { }
        gate.countDown();
        require(first.get().length() == 21, "The first fold still completes");

        // 5. Viewer: one iCn3D instance, reused (no new WebGL context per protein)
        String viewerJs = Files.readString(statics.resolve("structure-viewer.js"));
        require(viewerJs.contains("loadInPlace") && viewerJs.contains("i.cam.position.setLength"), "Viewer loads into the live instance and resets the camera distance");
        require(Files.readString(statics.resolve("structure-viewer-boot.js")).contains("WEBGL_lose_context"), "Viewer frame frees iCn3D's throwaway probe contexts");

        // 6. One owner for each rule: the viewer fetches and styles structures, and one class maps failures to statuses
        String paneJs = Files.readString(statics.resolve("structure-pane.js")), pageJs = Files.readString(statics.resolve("proteins.js"));
        for (String caller : new String[] {paneJs, pageJs})
            require(!caller.contains("api/structures/file") && !caller.contains("structures.json"), "Pane and page leave structure fetching and the catalog to the viewer");
        require(viewerJs.contains("defaultColour") && !paneJs.contains("colourFor"), "The default colour for a kind of structure is decided once, in the viewer");
        String controller = Files.readString(root.resolve("src/main/java/dev/litreview/web/StructureController.java"));
        require(!controller.contains("catch(") && Files.readString(root.resolve("src/main/java/dev/litreview/web/StructureErrors.java")).contains("@RestControllerAdvice"), "Structure endpoints throw; StructureErrors maps failures to statuses");

        // 7. One owner for the page helpers: shell.js defines icon and element builders, page scripts use them
        require(Files.readString(statics.resolve("shell.js")).contains("window.Shell="), "shell.js exposes the shared helpers");
        for (String script : List.of("agent-workspace.js", "library.js", "search.js", "proteins.js", "structure-pane.js")) {
            String text = Files.readString(statics.resolve(script));
            require(!text.contains("const icon=name") && !text.contains("const icon = name") && !text.contains("createElementNS(NS"), script + " uses Shell.icon instead of its own icon helper");
            require(!text.contains("const make=(") && !text.contains("const el=(tag"), script + " uses Shell.el instead of its own element builder");
        }

        System.out.println("PASS: structure catalog, ID patterns, resolver cache, timeout, input, search, details, model files, folding and viewer checks");
        System.exit(0); // the timed-out lookup is still sleeping on a pool thread
    }
    /** The in-memory ProteinSources used by the resolver checks: facts, not URLs. */
    static class MemorySources implements ProteinSources {
        final java.util.Map<String, Details> entries = new java.util.LinkedHashMap<>();
        final java.util.Map<String, PdbInfo> pdbs = new java.util.HashMap<>();
        final AtomicInteger calls = new AtomicInteger();
        long delayMs;
        boolean down;
        private void touch() {
            calls.incrementAndGet();
            if (down) throw new Unavailable(new IllegalStateException("down"));
            try { Thread.sleep(delayMs); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        @Override public List<Match> search(String q) {
            touch();
            return entries.values().stream().filter(d -> d.name().toLowerCase().contains(q.toLowerCase()))
                .map(d -> new Match(d.accession(), d.name(), d.gene(), d.organism(), d.length(), d.pdbIds().size())).toList();
        }
        @Override public java.util.Optional<Details> details(String accession) { touch(); return java.util.Optional.ofNullable(entries.get(accession)); }
        @Override public java.util.Optional<PdbInfo> pdb(String id) { touch(); return java.util.Optional.ofNullable(pdbs.get(id.toUpperCase())); }
        @Override public java.util.Optional<String> model(String source, String id) { touch(); return java.util.Optional.empty(); }
    }
    static void require(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
