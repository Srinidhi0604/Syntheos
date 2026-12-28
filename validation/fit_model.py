"""Fit the model the app ranks with, on de-duplicated Tsuboyama, and write models/stability-linear.json.

Usage (from the repo root, after validation/measure_all.py has written validation/out):
  python validation/fit_model.py <data_dir> <seqs.json> <out.json> [out_dir]

  python validation/fit_model.py validation/data validation/data/baseline/seqs.json models/stability-linear.json

Why this model: it never saw S669 and still ranks S669's 669 variants at the Spearman validation/out/cold.json records,
against the hand-weighted composite's near-zero. Ten numbers in a file, no dependency beyond numpy. A gradient-boosted
model is no better on the same data (validation/RESULTS.md).

Everything the file says about its own accuracy is copied from validation/out, written by the scripts that measured it,
and the weights are checked against the very predictions those numbers were measured on. Nothing here is typed.

Sign: the target is ddG with NEGATIVE meaning destabilizing, the sign Tsuboyama and S669 share, so a higher prediction is
more stabilizing. (Syntheos's own ddG proxy uses the opposite sign.)

Units: the raw output is on the training assay's scale. The two recalibration numbers map it onto S669's scale, where
the predictions are compared with calorimetric-style measurements. They were set on S669, so the typical error in the
file is estimated with them held out by cluster (calibration.py).
"""
import hashlib
import json
import os
import sys
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cold_model import FEATURES, train_set  # noqa: E402
from models import fit_predict  # noqa: E402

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


def read(out_dir, name):
    path = os.path.join(out_dir, name)
    if not os.path.isfile(path):
        sys.exit(f"{path} is missing: run python validation/measure_all.py first")
    return json.load(open(path))


def main(data_dir, seqs_json, out_path, out_dir=None):
    out_dir = out_dir or os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
    cold, calibration = read(out_dir, "cold.json"), read(out_dir, "calibration.json")
    table, scoreboard = read(out_dir, "s669_table.json"), read(out_dir, "scoreboard.json")

    X, y, trained_on = train_set(data_dir)
    mu, sd, beta = fit(X, y)
    # The shipped fit must be the very model the measurements used: same weights, same predictions.
    assert np.allclose(predict(X[:5000], mu, sd, beta), fit_predict(X, y, X[:5000])), "fit() drifted from models.fit_predict"
    s669_x = np.array([r["x"] for r in table["rows"]])
    shipped = predict(s669_x, mu, sd, beta)
    measured = np.array([r["cold"] for r in table["rows"]])
    drift = float(np.abs(shipped - measured).max())
    if drift > 1e-4:
        sys.exit(f"the weights written here disagree with validation/out by {drift:.5f}: re-run measure_all.py")

    cal, hold = calibration["cold"], cold["cold"]
    composite = next(r for r in scoreboard["rows"] if r.get("role") == "composite")
    recalibration = {"slope": round(cal["slope"], 6), "intercept": round(cal["intercept"], 6)}
    weights = [mu.tolist(), sd.tolist(), beta[:-1].tolist(), float(beta[-1]), recalibration]
    model = {
        "kind": "linear, standardised least squares, tiny ridge",
        "target": "experimental ddG in kcal/mol (negative = destabilizing; a higher prediction is more stabilizing)",
        "feature_names": FEATURES,
        "mu": mu.tolist(), "sd": sd.tolist(), "beta": beta[:-1].tolist(), "intercept": float(beta[-1]),
        "recalibration": {**recalibration, "fit_on": "S669, two numbers; the error below holds them out by cluster"},
        "weights_id": hashlib.sha256(json.dumps(weights).encode()).hexdigest()[:12],
        "dataset": "Tsuboyama mega-scale proteolysis assay, de-duplicated against S669",
        "n_variants": trained_on["variants"], "n_proteins": trained_on["proteins"],
        "evaluated_on": f"S669, {cold['tested_on']['variants']} variants, none seen in training; every Tsuboyama chain "
                        f"related to an S669 chain was removed first",
        "holdout_spearman": round(hold["rho"], 3), "holdout_ci95": [round(hold["lo"], 3), round(hold["hi"], 3)],
        "holdout_auc": round(hold["auc"], 3),
        "typical_error_kcal": round(cal["recalibrated_heldout"]["mae"], 2),
        "mean_guess_error_kcal": round(cal["always_the_average_heldout"]["mae"], 2),
        "composite_spearman": round(composite["rho"], 3),
        "esm_model": "esm2_t12_35M_UR50D",
        "fitted_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "caveat": "Fit on one kind of stability measurement and checked against another, so this is cross-assay transfer. "
                  "It orders candidates; its predicted values are typically off by the error above, little better than "
                  "always guessing the average.",
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    json.dump(model, open(out_path, "w"), indent=2)
    print(f"{model['n_variants']:,} variants, {model['n_proteins']} proteins; weights {model['weights_id']}")
    print(f"holdout on S669: Spearman {model['holdout_spearman']:+.3f} (95% {model['holdout_ci95'][0]:+.3f} to "
          f"{model['holdout_ci95'][1]:+.3f}); typical error {model['typical_error_kcal']} kcal/mol, "
          f"{model['mean_guess_error_kcal']} for always guessing the average; weights vs measured predictions max diff {drift:.1e}")
    for n, m, s, b in zip(FEATURES, mu, sd, beta):
        print(f"  {n:20s} weight {b:+.4f}  (per 1 sd = {s:.3g})")
    print(f"wrote {out_path}")


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:5])
