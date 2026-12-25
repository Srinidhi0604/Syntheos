"""Common loader + small linear model shared by generalize / power / strata / sample.

Features are the nine geometry features combine.py uses plus the `esm_llr` already stored in
each scorecard (35M wt-marginal). Nothing here changes how a variant is scored.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import cluster  # noqa: E402

GEOM_NAMES = ["ddG_kcal_mol", "predicted_dTm_C", "salt_bridge_delta", "solubility_score",
              "blosum62_score", "ss_compatible", "rsa", "neighbor_count", "delta_vol_A3"]


def feature_row(r):
    m, d = r["metrics"], r["diagnostics"]
    return [float(m["ddG_kcal_mol"]), float(m["predicted_dTm_C"]), float(m["salt_bridge_delta"]),
            float(m["solubility_score"]), float(m["blosum62_score"]),
            1.0 if m["secondary_structure_compatible"] else 0.0,
            float(d["rsa"] or 0.0), float(d["neighbor_count"]), float(d["delta_vol_A3"]),
            float(m["esm_llr"] if m.get("esm_llr") is not None else 0.0)]


def load(scored_jsonl, seqs_json=None):
    """-> dict(rows, X, y, protein, group). group = ~30% identity cluster when seqs given,
    else the protein itself (stated, not hidden)."""
    rows = [json.loads(l) for l in open(scored_jsonl) if l.strip()]
    rows.sort(key=lambda r: r["variant"])            # deterministic regardless of worker order
    X = np.array([feature_row(r) for r in rows])
    y = np.array([r["experimental_ddg"] for r in rows], float)
    protein = np.array([r["variant"].split()[0] for r in rows])
    if seqs_json:
        seqs = {k: v["seq"] for k, v in json.load(open(seqs_json))["proteins"].items()}
        cl = cluster(seqs)
        group = np.array([cl[p] for p in protein])
    else:
        group = protein
    return dict(rows=rows, X=X, y=y, protein=protein, group=group)


def fit_predict(Xtr, ytr, Xte):
    """Standardised least squares with a tiny ridge; the 'linear' model of combine.py, plus stability."""
    mu, sd = Xtr.mean(0), Xtr.std(0)
    sd[sd == 0] = 1.0
    A = np.column_stack([(Xtr - mu) / sd, np.ones(len(Xtr))])
    B = np.column_stack([(Xte - mu) / sd, np.ones(len(Xte))])
    reg = 1e-3 * np.eye(A.shape[1]); reg[-1, -1] = 0
    beta = np.linalg.solve(A.T @ A + reg, A.T @ ytr)
    return B @ beta
