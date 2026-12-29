"""Train on de-duplicated Tsuboyama, test cold on all 669 S669 variants, and write the table the other measurements read.

Usage: python cold_model.py <data_dir> <seqs.json> <out_dir>

Why this exists: the published tools were trained elsewhere and applied to S669 cold, so the like-for-like number
for Syntheos is a model that has never seen S669 either. Every Tsuboyama chain within 30% identity of an S669 chain
is removed first (dedup.json, built by dedup.py). The same ten features and the same models.fit_predict as the
shipped model, nothing else.

Writes, to <out_dir>:
  s669_table.json  one row per S669 variant: features, measured ddG, the cold prediction, the S669 cluster-CV
                   predictions (raw kcal/mol and z-scored within fold), Syntheos's own scores and all published
                   tools' predictions. baselines.py, paired.py, calibration.py, ablation.py and per_protein.py
                   read only this file, so they re-run without the 566 MB dataset.
  cold.json        the cold model's rho and AUC with a cluster-bootstrap interval, and what it was trained on.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import assign_folds  # noqa: E402
from models import FEATURE_NAMES, N_BASE, feature_row, fit_predict, load  # noqa: E402
from stats import auc, bootstrap_ci, spearman  # noqa: E402

FEATURES = FEATURE_NAMES  # ten shipped features, then the five conservation columns
N_BOOT = 1000
SEED = 0


def r6(x):
    return round(float(x), 6)


def train_set(data_dir):
    """Tsuboyama variants whose protein is not a homolog of any S669 chain. Tsuboyama's ddG is positive = stabilizing,
    the same sign as S669's, so no flip."""
    dedup = json.load(open(os.path.join(data_dir, "dedup.json")))["tsuboyama"]
    homologous = set(dedup["homologous"])
    rows = [json.loads(line) for line in open(os.path.join(data_dir, "tsuboyama", "scored.jsonl")) if line.strip()]
    proteins = np.array([r["variant"].split()[0] for r in rows])
    keep = ~np.isin(proteins, list(homologous))
    X = np.array([feature_row(r) for r, k in zip(rows, keep) if k])
    y = np.array([r["experimental_ddg"] for r, k in zip(rows, keep) if k], float)
    return X, y, {"variants": int(keep.sum()), "proteins": int(len(np.unique(proteins[keep]))),
                  "removed_proteins": int(dedup["n_homologous"]), "all_proteins": int(dedup["proteins"])}


def cluster_cv(X, y, group):
    """Held-out predictions from cluster-grouped 5-fold CV on S669. `raw` keeps kcal/mol (what calibration needs);
    `z` is standardised within each fold, which is how RESULTS.md has always reported the CV rho."""
    folds = assign_folds(group, 5)
    raw, z = np.zeros(len(y)), np.zeros(len(y))
    for f in range(5):
        te = folds == f
        p = fit_predict(X[~te], y[~te], X[te])
        raw[te] = p
        z[te] = (p - p.mean()) / (p.std() or 1.0)
    return raw, z


def main(data_dir, seqs_json, out_dir):
    test = load(os.path.join(data_dir, "S669", "scored.jsonl"), seqs_json)
    X, y, group, rows = test["X"], test["y"], test["group"], test["rows"]

    Xtr, ytr, trained_on = train_set(data_dir)
    # The published rows are the ten shipped features; the *_cons rows add the five conservation columns.
    cold = fit_predict(Xtr[:, :N_BASE], ytr, X[:, :N_BASE])
    cold_cons = fit_predict(Xtr, ytr, X)
    cv_raw, cv_z = cluster_cv(X[:, :N_BASE], y, group)
    cv_cons_raw, cv_cons_z = cluster_cv(X, y, group)

    rho, lo, hi, _ = bootstrap_ci(spearman, cold, y, groups=group, n_boot=N_BOOT, seed=SEED)
    cv_rho, cv_lo, cv_hi, _ = bootstrap_ci(spearman, cv_z, y, groups=group, n_boot=N_BOOT, seed=SEED)
    rho_c, lo_c, hi_c, _ = bootstrap_ci(spearman, cold_cons, y, groups=group, n_boot=N_BOOT, seed=SEED)
    cvc_rho, cvc_lo, cvc_hi, _ = bootstrap_ci(spearman, cv_cons_z, y, groups=group, n_boot=N_BOOT, seed=SEED)
    summary = {
        "trained_on": {"set": "Tsuboyama mega-scale, de-duplicated against S669", **trained_on},
        "tested_on": {"set": "S669", "variants": int(len(y)), "clusters": int(len(np.unique(group)))},
        "cold": {"rho": r6(rho), "lo": r6(lo), "hi": r6(hi), "auc": r6(auc(cold, y > 0))},
        "s669_cv": {"rho": r6(cv_rho), "lo": r6(cv_lo), "hi": r6(cv_hi), "auc": r6(auc(cv_z, y > 0)),
                    "note": "five folds, whole sequence clusters held out, fit on S669 only"},
        "cold_cons": {"rho": r6(rho_c), "lo": r6(lo_c), "hi": r6(hi_c), "auc": r6(auc(cold_cons, y > 0)),
                      "note": "same training set and model plus the five conservation columns"},
        "s669_cv_cons": {"rho": r6(cvc_rho), "lo": r6(cvc_lo), "hi": r6(cvc_hi), "auc": r6(auc(cv_cons_z, y > 0))},
        "n_boot": N_BOOT, "seed": SEED, "features": FEATURES,
    }

    table = {"features": FEATURES, "rows": []}
    for i, r in enumerate(rows):
        table["rows"].append({
            "variant": r["variant"], "protein": str(test["protein"][i]), "cluster": str(group[i]),
            "x": [r6(v) for v in X[i]], "y": r6(y[i]),
            "cold": r6(cold[i]), "cv_raw": r6(cv_raw[i]), "cv_z": r6(cv_z[i]),
            "cold_cons": r6(cold_cons[i]), "cv_cons_raw": r6(cv_cons_raw[i]), "cv_cons_z": r6(cv_cons_z[i]),
            "composite": r6(r["syntheos_composite"]), "ddg_proxy": r6(r["syntheos_ddg_flipped"]),
            "baselines": {k: (None if v is None else r6(v)) for k, v in sorted(r["baselines"].items())},
        })

    os.makedirs(out_dir, exist_ok=True)
    json.dump(table, open(os.path.join(out_dir, "s669_table.json"), "w"), separators=(",", ":"), sort_keys=True)
    json.dump(summary, open(os.path.join(out_dir, "cold.json"), "w"), indent=1, sort_keys=True)
    c, v = summary["cold"], summary["s669_cv"]
    print(f"trained on {trained_on['variants']:,} variants, {trained_on['proteins']} proteins "
          f"({trained_on['removed_proteins']} of {trained_on['all_proteins']} removed as homologs of S669)")
    print(f"cold  (never saw S669):   rho {c['rho']:+.4f} [{c['lo']:+.3f}, {c['hi']:+.3f}]  AUC {c['auc']:.3f}")
    print(f"CV    (fit on S669 folds): rho {v['rho']:+.4f} [{v['lo']:+.3f}, {v['hi']:+.3f}]  AUC {v['auc']:.3f}")
    c = summary["cold_cons"]
    print(f"cold + conservation:      rho {c['rho']:+.4f} [{c['lo']:+.3f}, {c['hi']:+.3f}]  AUC {c['auc']:.3f}")
    v = summary["s669_cv_cons"]
    print(f"CV   + conservation:      rho {v['rho']:+.4f} [{v['lo']:+.3f}, {v['hi']:+.3f}]  AUC {v['auc']:.3f}")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:4])
