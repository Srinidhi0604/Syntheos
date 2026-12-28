"""Characterization tests for the rates the benchmark page reports. Offline: nothing here makes a request."""
import pytest

import pipeline


def test_reported_failure_matches_offset_pdb_numbering():
    ctx = {"chain_id": "A", "residue_map": {101: "ALA", 102: "CYS", 103: "ASP"}}
    pin = {"variant": "C3V", "failure": "insoluble", "quote": "C3V was insoluble."}
    positions = pipeline._chain_position_map(ctx, "GACDE")
    proposal = {"chain": "A", "res_num": 102, "mut_res3": " val "}
    assert pipeline._reported_failure_for_proposal(proposal, ctx, {"C3V": pin}, positions) == pin
    assert pipeline._reported_failure_for_proposal({**proposal, "res_num": 101}, ctx, {"C3V": pin}, positions) is None
from pipeline import _functional_assessment, _pass_rate, _reject_unmeasured_interface, _safety_rate


def _result(distance, contacts=0):
    return {"metrics": {"active_site_dist_A": distance}, "interface_contacts": contacts}


def test_no_catalytic_sites_means_the_rate_does_not_apply():
    assert _safety_rate([_result(9.0)], has_catalytic_sites=False) is None


def test_no_proposals_means_no_rate_not_zero():
    assert _safety_rate([]) is None


def test_a_proposal_that_could_not_be_measured_counts_as_unsafe_not_absent():
    # Dropping the unmeasured one would give 100.0 and flatter the model by hiding exactly the case it got wrong.
    assert _safety_rate([_result(8.0), _result(None)]) == 50.0


def test_safe_means_more_than_6_angstroms_and_no_interface_contacts():
    results = [_result(8.0), _result(6.0), _result(8.0, contacts=None)]
    assert _safety_rate(results) == 33.3  # exactly 6.0 is not clear of the site, and unknown contacts are not zero


def test_a_result_with_no_metrics_at_all_is_unsafe():
    assert _safety_rate([{"interface_contacts": 0}, _result(8.0)]) == 50.0


def test_the_pass_rate_is_none_for_no_proposals_and_zero_when_all_are_rejected():
    assert _pass_rate([]) is None
    assert _pass_rate([{"status": "REJECTED"}]) == 0.0


def test_the_pass_rate_counts_passed_over_every_proposal():
    assert _pass_rate([{"status": "PASSED"}, {"status": "REJECTED"}, {"status": "REJECTED"}]) == 33.3


def test_a_crashed_functional_assessment_is_recorded_not_swallowed(monkeypatch):
    # It used to become None, which reads the same as "assessed, no risk".
    def boom(*args, **kwargs):
        raise ValueError("atom has no element")
    monkeypatch.setattr(pipeline, "assess_mutation", boom)
    recorded = _functional_assessment(None, "A", 5, "ALA", [], [])
    assert recorded["decision"] == "UNKNOWN"
    assert recorded["error"] == "ValueError: atom has no element"
    assert recorded["findings"] == []


def test_an_unmeasured_interface_is_rejected_so_the_gate_and_the_rate_agree():
    # The rate already counts an unmeasured contact unsafe; the gate used to read None as "no contact" and pass it.
    result = {"status": "PASSED", "reasons": [], "interface_contacts": None}
    _reject_unmeasured_interface(result, None)
    assert result["status"] == "REJECTED"
    assert "could not be measured" in result["reasons"][0]
    assert _safety_rate([_result(8.0, contacts=None)]) == 0.0


def test_a_measured_interface_is_left_to_the_gate():
    for contacts in (0, 3):
        result = {"status": "PASSED", "reasons": []}
        _reject_unmeasured_interface(result, contacts)
        assert result == {"status": "PASSED", "reasons": []}


def test_an_already_rejected_proposal_just_gains_the_reason():
    result = {"status": "REJECTED", "reasons": ["Steric clash"]}
    _reject_unmeasured_interface(result, None)
    assert result["status"] == "REJECTED" and len(result["reasons"]) == 2


def _gate(monkeypatch, contacts):
    class Residue:
        def get_resname(self):
            return "ALA"

    ctx = {"pdb_file": "x.pdb", "pdb_id": "1ABC", "chain_id": "A", "catalytic_sites": [], "sites_absent": []}
    monkeypatch.setattr(pipeline.InputProcessor, "fetch_and_prepare", lambda *args: ctx)

    class Physics:
        def __init__(self, *_):
            self.model = {"A": {1: Residue()}}

        def evaluate(self, chain, res_num, mut3, sites, interface_contacts):
            return {"status": "PASSED", "reasons": [], "metrics": {"active_site_dist_A": 12.0}}

    class Scorer:
        def __init__(self, *_):
            pass

        def interface_contacts(self, *_):
            if isinstance(contacts, Exception):
                raise contacts
            return contacts

        def score(self, *_):
            return {"diagnostics": {"rsa": 0.5, "neighbor_count": 4, "delta_vol_A3": 10.0}, "metrics": {"esm_llr": None}}

    monkeypatch.setattr(pipeline, "LocalPhysicsEngine", Physics)
    monkeypatch.setattr(pipeline, "StabilityBenchmarkEngine", Scorer)
    return pipeline.run_gate("1ABC", "A", ["A1V"], [])["results"][0]


def test_the_gate_endpoint_rejects_a_variant_whose_interface_could_not_be_measured(monkeypatch):
    result = _gate(monkeypatch, RuntimeError("no assembly"))
    assert result["status"] == "REJECTED"
    assert any("Oligomer interface contacts could not be measured" in reason for reason in result["reasons"])
    assert result["gate"]["interface_contacts"] is None


def test_the_gate_endpoint_still_passes_a_variant_with_zero_measured_interface_contacts(monkeypatch):
    result = _gate(monkeypatch, 0)
    assert result["status"] == "PASSED" and result["gate"]["interface_contacts"] == 0


def test_a_scorecard_with_no_ddg_estimate_is_an_error_not_a_zero():
    with pytest.raises(ValueError, match="no ddG estimate"):
        pipeline._behavioral_candidate({"mutation": "ALA1->VAL"}, {})
