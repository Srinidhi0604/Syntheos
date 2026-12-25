"""Strata report: every metric with n and a 95% cluster-bootstrap CI per cell, plus negative controls.

Usage: python strata.py <scored.jsonl> <seqs.json> <out.json> [--family-weights weights.json]

Predictors: Syntheos geometry+ESM linear (cluster-grouped CV), ESM-2 35M llr, Syntheos
composite, MAESTRO (S669 baseline). Controls reported beside the real rows: a seeded random
predictor and the CV model refit on shuffled labels; both must sit near 0 at any n.
Strata not derivable from the data are listed as unavailable, never imputed.
--family-weights: {"<cluster or family id>": weight} to add the prevalence-reweighted column
(Swiss-Prot prevalence comes from frame.py; without it only the unweighted column is printed).
"""
import json
import sys

import numpy as np

from folds import assign_folds
from models import fit_predict, load
from stats import bootstrap_ci, spearman, weighted_spearman


def cv_pred(d, y, seed=None):
    folds = assign_folds(d["group"], 5)
    out = np.zeros(len(y))
    for f in range(5):
        tr, te = folds != f, folds == f
        p = fit_predict(d["X"][tr], y[tr], d["X"][te])
        out[te] = (p - p.mean()) / (p.std() or 1)
    return out


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    d = load(pos[0], pos[1])
    rows, y, g = d["rows"], d["y"], d["group"]
    seqs = {k: v["seq"] for k, v in json.load(open(pos[1]))["proteins"].items()}
    rng = np.random.default_rng(0)
    preds = {
        "Syntheos geometry+ESM (cluster-CV)": cv_pred(d, y),
        "ESM-2 35M llr": np.array([r["metrics"]["esm_llr"] for r in rows], float),
        "Syntheos composite": np.array([r["syntheos_composite"] for r in rows], float),
        "MAESTRO": np.array([r["baselines"]["MAESTRO"] for r in rows], float),
        "CONTROL random predictor": rng.standard_normal(len(y)),
        "CONTROL CV model, shuffled labels": cv_pred(d, rng.permutation(y)),
    }
    rsa = np.array([r["diagnostics"]["rsa"] or 0.0 for r in rows])
    dv = np.array([r["diagnostics"]["delta_vol_A3"] for r in rows])
    L = np.array([len(seqs[p]) for p in d["protein"]])
    ss = np.array([r["diagnostics"].get("secondary_structure") or "-" for r in rows])
    strata = {
        "burial (rsa)": [("buried <0.2", rsa < 0.2), ("intermediate 0.2-0.5", (rsa >= 0.2) & (rsa < 0.5)),
                         ("exposed >=0.5", rsa >= 0.5)],
        "direction (measured)": [("destabilizing", y < 0), ("stabilizing", y > 0)],
        "volume change (A^3)": [("shrinks < -30", dv < -30), ("small |dv|<=30", np.abs(dv) <= 30),
                                ("grows > 30", dv > 30)],
        "fold class (backbone ss)": [("helix H", ss == "H"), ("strand E", ss == "E"),
                                     ("other", ~np.isin(ss, ["H", "E"]))],
        "length band": [("<150", L < 150), ("150-300", (L >= 150) & (L < 300)), (">=300", L >= 300)],
        "structure source": [("pdb (experimental)", np.ones(len(y), bool))],
    }
    unavailable = {"family (Pfam/CATH)": "needs frame.py + UniProt mapping for these PDB chains",
                   "source-organism thermophily": "S669 carries no organism field (only assay temperature)"}
    weights = None
    if "--family-weights" in argv:
        wmap = json.load(open(argv[argv.index("--family-weights") + 1]))
        weights = np.array([wmap.get(str(x), 0.0) for x in g])
    out = {"n": len(y), "unavailable": unavailable, "cells": []}
    hdr = f"{'stratum':30s} {'n':>4s}  " + "  ".join(f"{k[:22]:>22s}" for k in preds)
    print(hdr)

    def cell(label, m):
        row = {"stratum": label, "n": int(m.sum()), "groups": int(len(np.unique(g[m])))}
        txt = f"{label:30s} {int(m.sum()):4d}  "
        for k, p in preds.items():
            pt, lo, hi, _ = bootstrap_ci(spearman, p[m], y[m], groups=g[m], n_boot=300)
            row[k] = {"rho": pt, "lo": lo, "hi": hi}
            if weights is not None and m.sum() > 5:
                row[k]["rho_reweighted"] = weighted_spearman(p[m], y[m], weights[m])
            txt += f"  {pt:+.2f} [{lo:+.2f},{hi:+.2f}]".rjust(24)
        out["cells"].append(row)
        print(txt)

    cell("ALL", np.ones(len(y), bool))
    for dim, defs in strata.items():
        print(f"-- {dim}")
        for label, m in defs:
            if m.sum() >= 15:
                cell(label, m)
            else:
                print(f"{label:30s} {int(m.sum()):4d}  (n < 15, not reported)")
    for k, why in unavailable.items():
        print(f"-- {k}: UNAVAILABLE ({why})")
    json.dump(out, open(pos[2], "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
