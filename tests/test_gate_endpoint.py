"""The gate-only endpoint: what a caller may ask for, and how a failure is reported. Geometry needs a structure and is checked live against RCSB."""
import pytest
from fastapi.testclient import TestClient

import main

client = TestClient(main.app)
GOOD = {"pdb_id": "1LYZ", "chain_id": "A", "variants": ["E35A"], "protected_sites": [35, 52]}


@pytest.fixture
def seen(monkeypatch):
    calls = []

    def fake(pdb_id, chain_id, variants, sites):
        calls.append((pdb_id, chain_id, variants, sites))
        return {"pdb_id": pdb_id, "results": [{"variant": v} for v in variants]}

    monkeypatch.setattr(main, "run_gate", fake)
    return calls


def test_a_valid_request_reaches_the_gate_with_exactly_what_was_asked(seen):
    response = client.post("/api/v1/gate", json=GOOD)
    assert response.status_code == 200
    assert seen == [("1LYZ", "A", ["E35A"], [35, 52])]
    assert [r["variant"] for r in response.json()["results"]] == ["E35A"]


@pytest.mark.parametrize("change,field", [
    ({"pdb_id": "0ABC"}, "pdb_id"),
    ({"pdb_id": "../x"}, "pdb_id"),
    ({"chain_id": "ABC"}, "chain_id"),
    ({"variants": []}, "variants"),
    ({"variants": ["L99A"] * 11}, "variants"),
    ({"protected_sites": [-1]}, "protected_sites"),
])
def test_a_request_outside_a_limit_is_a_422_naming_the_field_and_never_reaches_the_gate(seen, change, field):
    response = client.post("/api/v1/gate", json={**GOOD, **change})
    assert response.status_code == 422
    assert field in str(response.json()["detail"])
    assert seen == []


def test_a_bad_chain_is_the_callers_422_and_an_unreachable_source_is_a_502(monkeypatch):
    def refuse(*_):
        raise ValueError("Chain Z is absent from PDB 1LYZ; choose an observed chain")

    monkeypatch.setattr(main, "run_gate", refuse)
    bad = client.post("/api/v1/gate", json=GOOD)
    assert bad.status_code == 422 and "Chain Z" in bad.json()["detail"]

    def down(*_):
        raise ConnectionError("rcsb unreachable")

    monkeypatch.setattr(main, "run_gate", down)
    assert client.post("/api/v1/gate", json=GOOD).status_code == 502
