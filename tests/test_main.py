"""Characterization tests for the design archive summary, and for what a design request may contain."""
import pytest
from fastapi.testclient import TestClient

import main
import pipeline
from main import recorded_rounds


def test_only_rounds_present_in_the_archive_are_summarised_in_order():
    run = {"evaluated": [
        {"round": 3, "status": "PASSED"}, {"round": 1, "status": "rejected"}, {"round": 1, "status": "weird"},
        {"round": 3, "status": "REJECTED"}, {"round": 3},
    ]}
    assert recorded_rounds(run) == [
        {"round": 1, "total": 2, "passed": 0, "rejected": 1},
        {"round": 3, "total": 3, "passed": 1, "rejected": 1},
    ]  # round 2 is not inferred


def test_entries_without_a_real_round_number_are_skipped():
    # type(number) is not int is deliberate: True is an int in Python, and isinstance() would let it through.
    run = {"evaluated": ["x", None, {"round": True}, {"round": 0}, {"round": -1}, {"round": 2.0}, {"round": "1"}, {"round": 2, "status": "PASSED"}]}
    assert recorded_rounds(run) == [{"round": 2, "total": 1, "passed": 1, "rejected": 0}]


def test_a_run_with_nothing_evaluated_has_no_rounds():
    assert recorded_rounds({}) == []
    assert recorded_rounds({"evaluated": None}) == []


# --- what a request may contain. FastAPI's TestClient validates without a network call. ---
client = TestClient(main.app)


def _stub_run(calls):
    def run_design(**kwargs):
        calls.append(kwargs)
        return {"run_id": "r1", "protein": {"pdb_id": kwargs["pdb_id"].upper(), "chain_id": kwargs["chain_id"]}, "scorecards": [],
                "ranked_verdicts": [], "executive_recommendation": "", "benchmarks": {}, "viewer": {}}
    return run_design


@pytest.mark.parametrize("pdb_id", ["../../etc/passwd", "../1LYZ", "/tmp/x", "1LY", "1LYZZ", "ABCD", "1LY.", "", "0ABC"])
def test_a_pdb_id_that_is_not_four_characters_of_a_pdb_id_is_refused_before_any_work(pdb_id, monkeypatch):
    calls = []
    monkeypatch.setattr(main, "run_design", _stub_run(calls))
    response = client.post("/api/v1/design", json={"pdb_id": pdb_id})
    assert response.status_code == 422 and calls == []  # a bad input is a 422, not a 502 from the upstream wrapper


@pytest.mark.parametrize("rounds", [0, -5, 11, 100000])
def test_a_round_count_outside_1_to_10_is_refused(rounds, monkeypatch):
    calls = []
    monkeypatch.setattr(main, "run_design", _stub_run(calls))
    assert client.post("/api/v1/design", json={"pdb_id": "1LYZ", "rounds": rounds}).status_code == 422 and calls == []


@pytest.mark.parametrize("body", [{"protected_sites": [-1]}, {"protected_sites": list(range(201))}, {"goal": "x" * 2001}, {"chain_id": "../a"}, {"chain_id": ""}, {"chain_id": "ABC"}])
def test_the_other_fields_are_bounded_too(body, monkeypatch):
    calls = []
    monkeypatch.setattr(main, "run_design", _stub_run(calls))
    assert client.post("/api/v1/design", json={"pdb_id": "1LYZ", **body}).status_code == 422 and calls == []


def test_a_lower_case_pdb_id_and_the_usual_request_are_accepted(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(main, "run_design", _stub_run(calls))
    monkeypatch.setattr(main, "RUNS_DIR", str(tmp_path))
    response = client.post("/api/v1/design", json={"pdb_id": "1lyz", "chain_id": "A", "protected_sites": [35, 52], "rounds": 10})
    assert response.status_code == 200 and response.json()["pdb_id"] == "1LYZ"
    assert calls[0]["pdb_id"] == "1lyz" and calls[0]["rounds"] == 10 and calls[0]["catalytic_sites"] == [35, 52]
    assert client.post("/api/v1/design", json={"pdb_id": "1LYZ"}).status_code == 200  # the defaults alone are a valid request


@pytest.mark.parametrize("pdb_id", ["../1LYZ", "/tmp/x", "1LY", "1LYZ/../1LYZ", "0ABC"])
def test_the_pipeline_refuses_a_bad_id_itself_before_any_request(pdb_id, monkeypatch):
    # run_benchmark_suite.py calls run_design directly, past the request model.
    monkeypatch.setattr(pipeline.requests, "get", lambda *a, **k: pytest.fail("a request was made for " + pdb_id))
    with pytest.raises(ValueError, match="invalid pdb_id"):
        pipeline.InputProcessor.fetch_and_prepare(pdb_id, "A", "", [])


def test_the_pipeline_lets_a_real_id_through_to_the_download(monkeypatch, tmp_path):
    class Reached(Exception):
        pass

    def get(url, **kwargs):
        assert url == "https://files.rcsb.org/download/1LYZ.pdb"
        raise Reached
    monkeypatch.setattr(pipeline.requests, "get", get)
    with pytest.raises(Reached):
        pipeline.InputProcessor.fetch_and_prepare("1lyz", "A", "", [], cache_dir=str(tmp_path))


def test_the_request_model_and_the_pipeline_read_one_definition_of_a_valid_id():
    # A request the API accepts must not die inside the pipeline as a 502, so neither side may keep its own pattern.
    import request_ids as validation
    assert main.DesignRequest.model_fields["pdb_id"].metadata[0].pattern == validation.PDB_ID_PATTERN
    assert main.DesignRequest.model_fields["chain_id"].metadata[0].pattern == validation.CHAIN_ID_PATTERN
    for pdb_id in ("1LYZ", "9abc", "4HHB"):
        assert validation.valid_pdb_id(pdb_id)
    for pdb_id in ("0ABC", "1LY", "1LYZZ", "../1L"):
        assert not validation.valid_pdb_id(pdb_id)
