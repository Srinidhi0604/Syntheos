"""Offline Stage A contract checks with a tiny synthetic coordinate fixture."""
import json
from pathlib import Path

from Bio.PDB import PDBParser

import main
import pipeline
from pipeline import InputProcessor, apply_functional_policy
from functional_site_analysis import FunctionalSite, analyze_structure
from functional_site_analysis import Ligand, assess_mutation
from protein_analysis import candidate_analysis, structure_context


PDB = """\
ATOM      1  N   ALA A   1      10.000  10.000  10.000  1.00 20.00           N
ATOM      2  CA  ALA A   1      11.000  10.000  10.000  1.00 20.00           C
ATOM      3  C   ALA A   1      12.000  10.000  10.000  1.00 20.00           C
ATOM      4  N   GLY A   2      13.000  10.000  10.000  1.00 20.00           N
ATOM      5  CA  GLY A   2      14.000  10.000  10.000  1.00 20.00           C
ATOM      6  C   GLY A   2      15.000  10.000  10.000  1.00 20.00           C
END
"""

LIGAND_LINE = f"HETATM{7:5d} {'ZN':4s} {'ZN':3s} A{101:4d}    {11:8.3f}{11:8.3f}{10:8.3f}{1:6.2f}{20:6.2f}          {'ZN':>2s}\n"
LIGAND_PDB = PDB.replace("END\n", LIGAND_LINE + "END\n")


def test_reference_contract_and_missing_data(tmp_path):
    path = tmp_path / "1ABC.pdb"
    path.write_text(PDB, encoding="ascii")
    structure = PDBParser(QUIET=True).get_structure("fixture", str(path))
    ctx = {"pdb_file": str(path), "pdb_id": "1ABC", "chain_id": "A"}
    ref = structure_context(ctx)
    assert len(ref["sha256"]) == 64
    inventory = analyze_structure(structure, "A", "1ABC", [1])
    assert inventory.ligands == []
    sites = [FunctionalSite(**site) for site in inventory.sites]
    blocked = candidate_analysis({"chain": "A", "res_num": 1, "wt_res3": "ALA",
                                  "mut_res3": "VAL", "status": "REJECTED",
                                  "reasons": ["Protected site"], "metrics": {}},
                                 structure, sites, [], ref)
    assert blocked["functional_decision"] == "BLOCK"
    assert blocked["metrics"]["ligand_distance"]["value"] is None
    assert blocked["metrics"]["ligand_distance"]["status"] == "unavailable"
    absent = candidate_analysis({"chain": "A", "res_num": 3, "mut_res3": "VAL",
                                 "status": "REJECTED", "metrics": {}}, structure, sites, [], ref)
    assert absent["functional_decision"] == "UNKNOWN"
    assert absent["metrics"]["reference_rsa"]["value"] is None
    json.dumps({"blocked": blocked, "absent": absent}, allow_nan=False)


def test_archive_round_trip_and_legacy_read(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "RUNS_DIR", str(tmp_path))
    legacy = {"run_id": "abcdef123456", "protein": {}, "ai": {}, "benchmarks": {},
              "ranked_verdicts": [], "executive_recommendation": "", "judge": {},
              "scorecards": [], "ranked_candidates": [], "viewer": {}, "latency_s": 0,
              "generated_at": "2026-01-01"}
    main._save(legacy)
    assert main.get_design(legacy["run_id"])["candidate_analyses"] == []
    assert list(Path(tmp_path).glob("*.tmp")) == []


def test_observed_ligand_distance(tmp_path):
    path = tmp_path / "metal.pdb"
    path.write_text(LIGAND_PDB, encoding="ascii")
    structure = PDBParser(QUIET=True).get_structure("metal", str(path))
    ligand = Ligand("ZN", "A", 101, is_metal=True, category="metal")
    assessment = assess_mutation(structure, "A", 1, "VAL", [], [ligand])
    assert assessment.decision == "REVIEW"
    assert assessment.nearest_ligand_distance_A is not None
    assert assessment.nearest_ligand_distance_A < 4


def test_predicted_pocket_does_not_block(tmp_path):
    path = tmp_path / "pocket.pdb"
    path.write_text(PDB, encoding="ascii")
    structure = PDBParser(QUIET=True).get_structure("pocket", str(path))
    pocket = FunctionalSite(1, "A", source="predicted", evidence_level="PREDICTED", annotation_type="pocket")
    assessment = assess_mutation(structure, "A", 1, "VAL", [pocket], [])
    assert assessment.decision != "BLOCK"


def test_invalid_pdb_identifier_never_fetches(tmp_path, monkeypatch):
    def fail_fetch(*_):
        raise AssertionError("network fetch must not happen")
    monkeypatch.setattr(InputProcessor, "_fetch_pdb", fail_fetch)
    try:
        InputProcessor.fetch_and_prepare("../secrets", "A", "", [], cache_dir=str(tmp_path))
    except ValueError:
        pass
    else:
        raise AssertionError("unsafe identifier accepted")


def test_absent_chain_is_not_silently_replaced(tmp_path, monkeypatch):
    monkeypatch.setattr(InputProcessor, "_fetch_pdb", lambda *_: PDB)
    try:
        InputProcessor.fetch_and_prepare("1ABC", "B", "", [], cache_dir=str(tmp_path))
    except ValueError as exc:
        assert "Chain B is absent" in str(exc)
    else:
        raise AssertionError("missing chain was silently remapped")


def test_rejected_proposals_keep_distinct_ids():
    base = {"status": "REJECTED", "metrics": {}, "chain": "A", "res_num": 2,
            "mut_res3": "VAL", "round": 1, "proposal_index": 1}
    first = candidate_analysis(base, None, [], [], {})
    second = candidate_analysis({**base, "mut_res3": "LEU"}, None, [], [], {})
    assert first["candidate_id"] != second["candidate_id"]
    invalid_a = candidate_analysis({"status": "REJECTED", "metrics": {}, "round": 1,
                                    "proposal_index": 1}, None, [], [], {})
    invalid_b = candidate_analysis({"status": "REJECTED", "metrics": {}, "round": 1,
                                    "proposal_index": 2}, None, [], [], {})
    assert invalid_a["candidate_id"] != invalid_b["candidate_id"]


def test_functional_block_is_authoritative():
    result = {"status": "PASSED", "reasons": []}
    apply_functional_policy(result, {"decision": "BLOCK", "findings": []})
    assert result["status"] == "REJECTED"
    assert len(result["reasons"]) == 1
    apply_functional_policy(result, {"decision": "BLOCK", "findings": []})
    assert len(result["reasons"]) == 1


def test_functional_block_never_reaches_scoring(tmp_path, monkeypatch):
    path = tmp_path / "1ABC.pdb"
    path.write_text(PDB, encoding="ascii")
    structure = PDBParser(QUIET=True).get_structure("fixture", str(path))
    ctx = {"pdb_file": str(path), "pdb_id": "1ABC", "chain_id": "A", "goal": "test",
           "catalytic_sites": [1], "sites_absent": [], "residue_map": {1: "ALA"}, "total_residues": 2}
    monkeypatch.setattr(InputProcessor, "fetch_and_prepare", lambda *args, **kwargs: ctx)

    class Physics:
        def __init__(self, *_):
            self.structure = structure

        def evaluate(self, *_):
            return {"mutation": "ALA1->VAL", "chain": "A", "res_num": 1,
                    "wt_res3": "ALA", "mut_res3": "VAL", "status": "PASSED",
                    "metrics": {"active_site_dist_A": 10}, "reasons": []}

    scored = []

    class Scorer:
        def __init__(self, *_):
            pass

        def interface_contacts(self, *_):
            return 0

        def score(self, *_):
            scored.append(True)
            raise AssertionError("blocked candidate reached scoring")

    class Agent:
        provider = "test"
        model = "test"

        def poll_proposals(self, *_):
            return [{"chain": "A", "res_num": 1, "mut_res3": "VAL"}]

    monkeypatch.setattr(pipeline, "LocalPhysicsEngine", Physics)
    monkeypatch.setattr(pipeline, "StabilityBenchmarkEngine", Scorer)
    monkeypatch.setattr(pipeline, "LiveAgnesAIAgent", Agent)
    run = pipeline.run_design("1ABC", "A", "test", [1], rounds=1, use_judge=False)
    assert run["evaluated"][0]["status"] == "REJECTED"
    assert run["candidate_analyses"][0]["decision"] == "BLOCK"
    assert run["scorecards"] == []
    assert scored == []
