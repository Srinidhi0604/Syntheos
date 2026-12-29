"""What run_design lets a model proposal do. A proposal is untrusted input: its count, its shape and its failures are all bounded."""
from Bio.PDB import PDBParser

import pipeline
from pipeline import InputProcessor

from test_stage_a import PDB


def _run(tmp_path, monkeypatch, rounds_of_proposals, scorer=None, rounds=1, use_judge=False):
    path = tmp_path / "1ABC.pdb"
    path.write_text(PDB, encoding="ascii")
    structure = PDBParser(QUIET=True).get_structure("fixture", str(path))
    ctx = {"pdb_file": str(path), "pdb_id": "1ABC", "chain_id": "A", "goal": "test",
           "catalytic_sites": [], "sites_absent": [], "residue_map": {1: "ALA", 2: "GLY"}, "total_residues": 2}
    monkeypatch.setattr(InputProcessor, "fetch_and_prepare", lambda *args, **kwargs: ctx)
    seen_logs = []

    class Physics:
        def __init__(self, *_):
            self.structure = structure

        def evaluate(self, chain, res_num, mut_res3, *_):
            return {"mutation": f"ALA{res_num}->{mut_res3}", "chain": chain, "res_num": res_num, "wt_res3": "ALA",
                    "mut_res3": mut_res3, "status": "PASSED", "metrics": {"active_site_dist_A": 10}, "reasons": [],
                    "estimated_ddG_kcal_mol": 0.0}

    class Scorer:
        def __init__(self, *_):
            pass

        def interface_contacts(self, *_):
            return 0

        def score(self, *args):
            return scorer(*args) if scorer else {"mutation": "x", "composite_score_100": 50.0, "metrics": {
                "ddG_kcal_mol": 0.0, "predicted_dTm_C": 0.0, "salt_bridge_delta": 0, "solubility_score": 50, "blosum62_score": 0,
                "secondary_structure_compatible": True},
                "diagnostics": {"conservative_swap": False, "caution_flag": False}}

    class Agent:
        provider = "test"
        model = "test"
        calls = 0

        def poll_proposals(self, ctx, round_num, rejection_logs):
            seen_logs.append(list(rejection_logs))
            return rounds_of_proposals[min(round_num, len(rounds_of_proposals)) - 1]

    monkeypatch.setattr(pipeline, "LocalPhysicsEngine", Physics)
    monkeypatch.setattr(pipeline, "StabilityBenchmarkEngine", Scorer)
    monkeypatch.setattr(pipeline, "LiveAgnesAIAgent", Agent)
    return pipeline.run_design("1ABC", "A", "test", [], rounds=rounds, min_candidates=99, use_judge=use_judge), seen_logs


def _proposal(n):
    return {"chain": "A", "res_num": 1 + n % 2, "mut_res3": "VAL", "rationale": str(n)}


def test_a_round_never_evaluates_more_than_the_prompted_number_of_proposals(tmp_path, monkeypatch):
    run, _ = _run(tmp_path, monkeypatch, [[_proposal(n) for n in range(50)]])
    assert len(run["evaluated"]) == pipeline.MAX_PROPOSALS_PER_ROUND == 5


def test_benchmark_1_reports_only_the_round_that_can_show_a_problem(tmp_path, monkeypatch):
    # The final rate was over proposals that had already passed the same two conditions, so it could not fall below 100.
    run, _ = _run(tmp_path, monkeypatch, [[_proposal(0)]])
    assert set(run["benchmarks"]["benchmark_1_active_site_safety_rate"]) == {"round_1_raw_llm_pct", "total_proposed"}


def test_a_proposal_that_is_not_an_object_is_rejected_with_a_reason_not_a_crash(tmp_path, monkeypatch):
    run, seen = _run(tmp_path, monkeypatch, [["ALA1VAL", None, 7, _proposal(0)], [_proposal(1)]], rounds=2)
    rejected = [r for r in run["evaluated"] if r["status"] == "REJECTED"]
    assert len(rejected) == 3 and all(r["reasons"] for r in rejected)
    # The reason reaches the model in the next round, so it can stop making the same mistake.
    assert len(seen[1]) == 3


def test_a_chain_the_structure_lacks_is_rejected_naming_the_chain(tmp_path, monkeypatch):
    bad = {"chain": "Z", "res_num": 1, "mut_res3": "VAL", "rationale": ""}
    run, _ = _run(tmp_path, monkeypatch, [[bad, _proposal(0)]])
    entry = next(r for r in run["evaluated"] if r["chain"] == "Z")
    assert entry["status"] == "REJECTED" and any("chain Z" in reason for reason in entry["reasons"])


def test_a_candidate_that_fails_scoring_is_recorded_not_dropped(tmp_path, monkeypatch):
    def boom(*_):
        raise KeyError("CB")
    run, _ = _run(tmp_path, monkeypatch, [[_proposal(0)]], scorer=boom)
    assert run["scorecards"] == []
    failed = run["evaluated"][0]
    assert "KeyError" in failed["scoring_error"]
    assert any("could not be scored" in warning for warning in run["warnings"])


def test_the_judge_is_handed_the_measured_features_of_every_scored_candidate(tmp_path, monkeypatch):
    sent = []
    monkeypatch.setattr(pipeline, "evaluate_with_agnes_reasoning",
                        lambda pdb, goal, cards: sent.extend(cards) or {"status": "ok"})
    card = {"mutation": "x", "composite_score_100": 50.0,
            "metrics": {"ddG_kcal_mol": 0.0, "predicted_dTm_C": 0.0, "salt_bridge_delta": 0, "solubility_score": 50,
                        "blosum62_score": 0, "secondary_structure_compatible": True, "esm_llr": -1.5},
            "diagnostics": {"rsa": 0.2, "neighbor_count": 9, "delta_vol_A3": 31.0, "secondary_structure": "H",
                            "conservative_swap": False, "caution_flag": False}}
    _run(tmp_path, monkeypatch, [[_proposal(0)]], scorer=lambda *_: dict(card), use_judge=True)
    from agnes_judge import build_judge_payload
    measured = build_judge_payload("1ABC", "test", sent)["candidates"][0]["measured"]
    assert measured == {"rsa": 0.2, "neighbor_count": 9, "delta_vol_A3": 31.0, "secondary_structure": "H", "esm_llr": -1.5}
