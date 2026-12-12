import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.service.StructureService;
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

        // 3. Resolver with a fake HTTP layer
        Path cache = Files.createTempDirectory("structure-check").resolve("structure-cache.json");
        AtomicInteger calls = new AtomicInteger();
        Function<String, String> fake = url -> {
            calls.incrementAndGet();
            if (url.contains("search?query=lysozyme")) return "{\"results\":[{\"primaryAccession\":\"P61626\",\"proteinDescription\":{\"recommendedName\":{\"fullName\":{\"value\":\"Lysozyme C\"}}},\"uniProtKBCrossReferences\":[{\"database\":\"PDB\",\"id\":\"133L\"}]}]}";
            if (url.contains("alphafold")) return "[{\"uniprotAccession\":\"P61626\"}]";
            if (url.contains("search?query=")) return "{\"results\":[]}";
            return null;
        };
        var service = new StructureService(fake, cache);
        var hit = service.resolve("lysozyme").orElseThrow();
        require(hit.uniprot().equals("P61626") && hit.pdbIds().equals(List.of("133L")) && hit.alphaFold() && hit.best().get("id").equals("133L"), "Name resolves to PDB and AlphaFold");
        int before = calls.get();
        require(service.resolve("  Lysozyme ").isPresent() && calls.get() == before, "Cache hit makes no HTTP call");
        require(service.resolve("nonsense protein").isEmpty(), "Unknown name is a miss");
        before = calls.get();
        require(service.resolve("nonsense protein").isEmpty() && calls.get() == before, "Miss is cached");
        require(new StructureService(fake, cache).resolve("lysozyme").isPresent() && calls.get() == before, "Cache survives a restart");
        for (String bad : List.of("", "<script>", "x".repeat(65), "a;b")) {
            try { service.resolve(bad); require(false, "Bad input rejected: " + bad); } catch (IllegalArgumentException expected) { }
        }
        Files.writeString(cache, "{not json");
        require(new StructureService(fake, cache).resolve("lysozyme").isPresent(), "Corrupt cache is treated as empty");

        var slow = new StructureService(url -> { try { Thread.sleep(10_000); } catch (InterruptedException e) { } return null; }, cache.resolveSibling("slow.json"));
        long start = System.nanoTime();
        try { slow.resolve("ubiquitin"); require(false, "Timeout must not return a result"); } catch (StructureService.Unavailable expected) { }
        long ms = (System.nanoTime() - start) / 1_000_000;
        require(ms < 4_800, "Timeout within the 4 s budget (" + ms + " ms)");

        var bounded = new StructureService(url -> url.contains("search?query=") ? "{\"results\":[]}" : null, cache.resolveSibling("bounded.json"));
        for (int i = 0; i < 600; i++) bounded.resolve("protein " + i);
        var size = StructureService.class.getDeclaredMethod("cacheSize");
        size.setAccessible(true);
        require((int) size.invoke(bounded) <= 500, "Cache is capped at 500 entries");
        System.out.println("PASS: structure catalog, ID patterns, resolver cache, timeout and input checks");
        System.exit(0); // the timed-out lookup is still sleeping on a pool thread
    }
    static void require(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
