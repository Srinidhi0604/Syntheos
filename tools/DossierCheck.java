import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.litreview.service.DossierStore;
import dev.litreview.service.GateClient;
import dev.litreview.service.HypothesisDossier;
import dev.litreview.service.MutationEvidence;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/** The Hypothesis Dossier chain: four steps in order, each with its own source, failures contained, and never a composite score. */
public class DossierCheck {
    static final ObjectMapper JSON = new ObjectMapper();

    public static void main(String[] args) throws Exception {
        JsonNode answer = JSON.readTree("""
            {"pdb_id":"1LYZ","chain_id":"A","protected_sites":[35,52],"sites_absent":[],"clearance_A":6.0,
             "source":{"url":"https://files.rcsb.org/download/1LYZ.pdb","retrieved":"2026-12-28T08:00:00Z"},
             "results":[
              {"variant":"E35A","status":"REJECTED","reasons":["Active-site breach: 0.00 A from catalytic site"],"error":null,
               "gate":{"active_site_dist_A":0.0},"measured":{"rsa":0.15,"neighbor_count":9,"delta_vol_A3":-49.8,"esm_llr":null},"composite_score_100":61.0},
              {"variant":"L75A","status":"PASSED","reasons":[],"error":null,
               "gate":{"active_site_dist_A":13.61},"measured":{"rsa":0.45,"neighbor_count":7,"delta_vol_A3":-78.1,"esm_llr":null}},
              {"variant":"Q1A","status":"ERROR","reasons":[],"error":"Chain A has K at 1 in 1LYZ, not Q.","gate":null,"measured":null}]}""");
        var pin = new MutationEvidence.Pin("E35A", 35, "agree", "harmful", "abolish", "0.91", "LPath", "note", "E35A abolished lysozyme activity.",
            "10.1/x", "Lysozyme study", "2020", "library", "abstract", "abolish");
        MutationEvidence.Evidence papers = new MutationEvidence.Evidence("P00698", List.of(pin), List.of(), 4, null, List.of());
        var ctx = HypothesisDossier.context("E35 is essential", "KVFGRCELAAAMKRHGLDNYRGYSLGNWVCAAKFESNFNTQATNRNTDGSTDYGILQINSRWWCNDGRTPGSRNLCNIPCSALLSSDITASVNCAKKIVSDGNGMNAWVAWRNRCKGTDVQAWIRGCRL",
            null, null, List.of("1LYZ", "P00698"), List.of("E35A", "L75A", "Q1A"), "A", List.of(35, 52));

        // 1. Four steps, in order, each with its own source and a timestamp, and the schema the brief names
        var seen = new ArrayList<String>();
        var full = new HypothesisDossier((pdb, chain, v, sites) -> answer, acc -> papers).run(ctx, e -> seen.add(e.step()));
        require(seen.equals(List.of("workpad", "gate", "benchmarks", "literature")) && full.evidence().size() == 4, "Four steps, in order, emitted as each finishes: " + seen);
        for (var e : full.evidence()) {
            require(e.status().equals("done") && e.evidenceLine() != null && !e.evidenceLine().isBlank(), e.step() + " answers: " + e);
            require(e.source() != null && e.source().href() != null && !e.source().href().isBlank(), e.step() + " carries a source");
            require(e.finished() != null && !e.finished().isBlank(), e.step() + " is timestamped");
        }
        var byStep = new java.util.HashMap<String, HypothesisDossier.Evidence>();
        for (var e : full.evidence()) byStep.put(e.step(), e);
        require(byStep.get("gate").evidenceLine().contains("E35A: REJECTED") && byStep.get("gate").evidenceLine().contains("Active-site breach") && byStep.get("gate").evidenceLine().contains("L75A: PASSED, 13.61"), "Gate: verdict and the measured distance per variant: " + byStep.get("gate").evidenceLine());
        require(byStep.get("gate").evidenceLine().contains("Q1A: not checked (Chain A has K at 1"), "A numbering mismatch is reported, not evaluated: " + byStep.get("gate").evidenceLine());
        require(byStep.get("gate").source().href().equals("https://files.rcsb.org/download/1LYZ.pdb"), "Gate source is the structure file");
        require(byStep.get("benchmarks").evidenceLine().contains("relative solvent exposure 0.15") && byStep.get("benchmarks").evidenceLine().contains("none of these is a stability prediction"), "Benchmarks: measured values, labelled as such");
        require(byStep.get("literature").source().href().equals("https://doi.org/10.1/x") && byStep.get("literature").evidenceLine().contains("1 reporting it as a failure") && byStep.get("literature").quotes().get(0).contains("abolished lysozyme activity"), "Literature: the paper, its DOI and the verbatim quote");

        // 2. No single score: the composite the worker may send never reaches the dossier
        String saved = JSON.writeValueAsString(full).toLowerCase();
        require(!saved.contains("composite") && !saved.contains("score_100"), "No composite score anywhere in the saved dossier");
        require(byStep.get("benchmarks").more().stream().anyMatch(s -> s.href().equals("/app/chance-line")), "The benchmark line points at why no score is shown");

        // 3. A step that cannot run says why, and the chain goes on
        var down = new HypothesisDossier((p, c, v, s) -> { throw new GateClient.Unavailable("The benchmark service is not reachable, so the structure could not be checked."); }, acc -> papers).run(ctx, e -> { });
        require(down.evidence().size() == 4, "A dead worker still gives a four-step dossier");
        require(down.evidence().get(1).status().equals("unavailable") && down.evidence().get(1).evidenceLine().contains("not reachable"), "Gate says why it did not run");
        require(down.evidence().get(2).status().equals("unavailable") && down.evidence().get(2).evidenceLine().contains("gate"), "Benchmarks say they needed the gate");
        require(down.evidence().get(3).status().equals("done"), "The literature step is unaffected by the worker being down");
        var boom = new HypothesisDossier((p, c, v, s) -> answer, acc -> { throw new IllegalStateException("library unreadable"); }).run(ctx, e -> { });
        require(boom.evidence().get(3).status().equals("unavailable") && boom.evidence().get(3).evidenceLine().contains("library unreadable") && boom.evidence().get(1).status().equals("done"), "An unexpected failure is contained in its own step");

        // 4. An empty sketch is still a dossier, and says what to add
        var bare = new HypothesisDossier((p, c, v, s) -> answer, acc -> papers).run(HypothesisDossier.context(null, null, null, null, null, null, null, null), e -> { });
        require(bare.evidence().size() == 4 && bare.evidence().stream().allMatch(e -> e.status().equals("unavailable")), "An empty Workpad gives four honest unavailable lines");
        require(bare.evidence().get(1).evidenceLine().contains("Name a PDB id") && bare.evidence().get(3).evidenceLine().contains("Name a UniProt accession"), "Each says what to add");

        // 5. Storage: a round trip, newest first, and an id is a UUID or it is refused
        var dir = Files.createTempDirectory("dossiers");
        var store = new DossierStore(dir);
        store.save(full);
        Thread.sleep(5);
        store.save(bare);
        require(store.read(full.id()).orElseThrow().evidence().size() == 4 && store.read(full.id()).orElseThrow().context().hypothesis().equals("E35 is essential"), "A saved dossier reads back whole");
        require(store.list().size() == 2 && store.list().get(0).id().equals(bare.id()) || store.list().get(0).created().compareTo(store.list().get(1).created()) >= 0, "Listed newest first");
        require(store.read("11111111-1111-1111-1111-111111111111").isEmpty(), "An unknown id is empty, not an error");
        for (String bad : new String[] {"../etc/passwd", "x", "", null, full.id() + "/../x"})
            try { store.read(bad); require(false, "Refused " + bad); } catch (IllegalArgumentException expected) { }

        System.out.println("PASS: hypothesis dossier chain order, per-step sources, contained failures, no composite score, empty sketch and storage");
    }

    static void require(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
