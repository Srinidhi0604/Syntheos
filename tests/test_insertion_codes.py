"""A residue number can belong to more than one residue (52 and 52A). Every lookup here addresses the one with no insertion code,
the same residue chain[res_num] returns in the physics gate, even when the lettered one is listed first in the file."""
import numpy as np
from Bio.PDB import PDBParser

import benchmarks
import compute_benchmark_pipeline as cbp
import esm_scorer


def _structure(tmp_path, residues):
    lines = []
    for serial, (name, number, icode, x) in enumerate(residues, start=1):
        lines.append(f"ATOM  {serial:5d}  CA  {name} A{number:4d}{icode}   {x:8.3f}{0:8.3f}{0:8.3f}{1:6.2f}{20:6.2f}           C")
    path = tmp_path / "ins.pdb"
    path.write_text("\n".join(lines) + "\nEND\n", encoding="ascii")
    return str(path), PDBParser(QUIET=True).get_structure("ins", str(path))[0]


# 2A is listed before 2, so a lookup by bare number lands on the wrong residue.
RESIDUES = [("ALA", 1, " ", 0.0), ("GLY", 2, "A", 3.8), ("SER", 2, " ", 7.6), ("VAL", 3, " ", 11.4)]


def test_the_esm_position_is_that_of_the_residue_with_no_insertion_code(tmp_path, monkeypatch):
    _, model = _structure(tmp_path, RESIDUES)
    engine = benchmarks.StabilityBenchmarkEngine.__new__(benchmarks.StabilityBenchmarkEngine)
    engine.model, engine._chain_sequences = model, {}
    asked = []
    monkeypatch.setattr(esm_scorer, "score_mutation", lambda seq, position, wt, mut: asked.append((seq, position, wt, mut)) or 0.5)
    assert engine.benchmark_esm("A", 2, "SER", "ALA") == 0.5
    assert asked == [("AGSV", 3, "S", "A")]  # position 3 is SER; a bare-number lookup would say 2, which is GLY 2A


def test_a_residue_that_exists_only_with_an_insertion_code_is_not_found(tmp_path, monkeypatch):
    _, model = _structure(tmp_path, [("ALA", 1, " ", 0.0), ("GLY", 2, "A", 3.8), ("VAL", 3, " ", 7.6)])
    engine = benchmarks.StabilityBenchmarkEngine.__new__(benchmarks.StabilityBenchmarkEngine)
    engine.model, engine._chain_sequences = model, {}
    monkeypatch.setattr(esm_scorer, "score_mutation", lambda *a: 1.0)
    assert engine.benchmark_esm("A", 2, "GLY", "ALA") is None


def _pipeline(model):
    pipe = cbp.ComputeBenchmarkPipeline.__new__(cbp.ComputeBenchmarkPipeline)
    pipe.model, pipe._centrality_cache = model, {}
    return pipe


def test_the_centrality_percentile_reads_the_residue_with_no_insertion_code(tmp_path, monkeypatch):
    _, model = _structure(tmp_path, RESIDUES)
    pipe = _pipeline(model)
    monkeypatch.setattr(cbp.ComputeBenchmarkPipeline, "_betweenness_centrality", staticmethod(lambda adjacency: np.array([0.0, 5.0, 1.0, 2.0])))
    # Index 2 (SER 2, centrality 1) has one residue below it of four; index 1 (GLY 2A, centrality 5) would have three.
    assert pipe._hinge_centrality_percentile(model["A"], 2) == 25.0


def test_the_centrality_graph_is_built_once_per_chain(tmp_path, monkeypatch):
    _, model = _structure(tmp_path, RESIDUES)
    pipe = _pipeline(model)
    calls = []
    monkeypatch.setattr(cbp.ComputeBenchmarkPipeline, "_betweenness_centrality",
                        staticmethod(lambda adjacency: calls.append(1) or np.array([0.0, 5.0, 1.0, 2.0])))
    assert [pipe._hinge_centrality_percentile(model["A"], n) for n in (1, 2, 3)] == [0.0, 25.0, 50.0]
    assert len(calls) == 1


def test_a_chain_past_the_residue_ceiling_has_no_percentile_rather_than_a_zero(tmp_path, monkeypatch):
    _, model = _structure(tmp_path, RESIDUES)
    pipe = _pipeline(model)
    monkeypatch.setattr(cbp, "MAX_CENTRALITY_RESIDUES", 3)
    monkeypatch.setattr(cbp.ComputeBenchmarkPipeline, "_betweenness_centrality", staticmethod(lambda adjacency: pytest_fail()))
    assert pipe._hinge_centrality_percentile(model["A"], 2) is None


def pytest_fail():
    raise AssertionError("the graph was searched past the ceiling")


def test_a_chain_of_two_residues_has_no_percentile_rather_than_a_zero(tmp_path):
    _, model = _structure(tmp_path, [("ALA", 1, " ", 0.0), ("GLY", 2, " ", 3.8)])
    assert _pipeline(model)._hinge_centrality_percentile(model["A"], 1) is None


def test_a_residue_with_no_blank_insertion_code_has_no_percentile_rather_than_a_zero(tmp_path):
    _, model = _structure(tmp_path, [("ALA", 1, " ", 0.0), ("GLY", 2, "A", 3.8), ("VAL", 3, " ", 7.6), ("SER", 4, " ", 11.4)])
    assert _pipeline(model)._hinge_centrality_percentile(model["A"], 2) is None
