"""Fit the linear geometry + ESM-2 model on S669 and write the weights the app ranks with.

Usage (from the repo root):
  python validation/fit_model.py <scored.jsonl> <seqs.json> <out.json>

  python validation/extract_seqs.py validation/data/S669/S669.csv validation/data/S669/pdbs . validation/seqs.json
  python validation/fit_model.py validation/data/s669/scored.jsonl validation/seqs.json models/stability-linear.json

Why this model: validation/RESULTS.md measures it at about +0.32 grouped-CV Spearman, against -0.058 for
the hand-weighted composite it replaces as the ranking key. A gradient-boosted model is no better on the
same folds, and this one is ten numbers in a file with no dependency beyond numpy.

The cross-validation numbers written into the file are computed here, grouped by protein, from this
run's own data. They are not copied from RESULTS.md. The fit on all variants is what ships; the CV
numbers are the honest out-of-sample estimate of it.

Sign: the target is S669's experimental ddG, where NEGATIVE means destabilizing. So a higher prediction
is more stabilizing. (Syntheos's own ddG proxy uses the opposite sign.)
"""
import json
import os
import sys
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import cluster_folds, pdb_id_folds  # noqa: E402
from models import GEOM_NAMES, feature_row, fit_predict  # noqa: E402
from stats import bootstrap_ci, spearman  # noqa: E402

FEATURES = GEOM_NAMES + ["esm_llr"]
RIDGE = 1e-3  # must match models.fit_predict


def fit(X, y):
    """Standardised least squares with the same tiny ridge as models.fit_predict. Returns (mu, sd, beta)."""
    mu, sd = X.mean(0), X.std(0)
    sd[sd == 0] = 1.0
    A = np.column_stack([(X - mu) / sd, np.ones(len(X))])
    reg = RIDGE * np.eye(A.shape[1])
    reg[-1, -1] = 0
    return mu, sd, np.linalg.solve(A.T @ A + reg, A.T @ y)


def predict(X, mu, sd, beta):
    return np.column_stack([(X - mu) / sd, np.ones(len(X))]) @ beta


def cv_pooled(X, y, folds):
    """Held-out predictions, z-scored within each fold (each fold fits its own scale), pooled."""
    out = np.zeros(len(y))
    for f in np.unique(folds):
        te = folds == f
        p = fit_predict(X[~te], y[~te], X[te])
        out[te] = (p - p.mean()) / (p.std() or 1.0)
    return out


def main(scored_jsonl, seqs_json, out_path):
    rows = [json.loads(line) for line in open(scored_jsonl) if line.strip()]
    rows.sort(key=lambda r: r["variant"])
    kept = [r for r in rows if r["metrics"].get("esm_llr") is not None]
    if len(kept) < 0.9 * len(rows):
        sys.exit(f"Only {len(kept)} of {len(rows)} variants have an ESM-2 score. Install torch and fair-esm and re-score.")
    names = [r["variant"] for r in kept]
    X = np.array([feature_row(r) for r in kept])
    y = np.array([r["experimental_ddg"] for r in kept], float)
    seqs = {k: v["seq"] for k, v in json.load(open(seqs_json))["proteins"].items()}

    mu, sd, beta = fit(X, y)
    # The shipped fit must be the very model the CV measures: fit_predict on the same data gives the same numbers.
    assert np.allclose(predict(X, mu, sd, beta), fit_predict(X, y, X)), "fit() drifted from models.fit_predict"

    fold_pdb, _ = pdb_id_folds(names)
    fold_cl, clusters = cluster_folds(names, seqs)
    rho_pdb = spearman(cv_pooled(X, y, fold_pdb), y)
    pred_cl = cv_pooled(X, y, fold_cl)
    rho_cl = spearman(pred_cl, y)
    _, lo, hi, _ = bootstrap_ci(spearman, pred_cl, y, groups=clusters, n_boot=500)
    in_sample = spearman(predict(X, mu, sd, beta), y)

    model = {
        "kind": "linear, standardised least squares, tiny ridge",
        "target": "experimental ddG (S669 convention: negative = destabilizing; a higher prediction is more stabilizing)",
        "feature_names": FEATURES,
        "mu": mu.tolist(), "sd": sd.tolist(), "beta": beta[:-1].tolist(), "intercept": float(beta[-1]),
        "dataset": "S669 (Pancotti et al. 2022)",
        "n_variants": len(kept), "n_proteins": len({n.split()[0] for n in names}),
        "n_dropped_no_esm": len(rows) - len(kept),
        "cv_spearman_pdb_folds": round(rho_pdb, 3),
        "cv_spearman_cluster_folds": round(rho_cl, 3),
        "cv_ci95_cluster_folds": [round(lo, 3), round(hi, 3)],
        "in_sample_spearman": round(in_sample, 3),
        "esm_model": "esm2_t12_35M_UR50D",
        "fitted_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "caveat": "Fitted on all of S669. A variant that is itself in S669 scores optimistically; the cross-validated figures are the out-of-sample estimate.",
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    json.dump(model, open(out_path, "w"), indent=2)
    print(f"{len(kept)} variants, {model['n_proteins']} proteins ({model['n_dropped_no_esm']} dropped for no ESM score)")
    print(f"grouped CV Spearman: PDB-ID folds {rho_pdb:+.3f}, cluster folds {rho_cl:+.3f} (95% CI {lo:+.3f} to {hi:+.3f}); in-sample {in_sample:+.3f}")
    for n, m, s, b in zip(FEATURES, mu, sd, beta):
        print(f"  {n:20s} weight {b:+.4f}  (per 1 sd = {s:.3g})")
    print(f"wrote {out_path}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
