"""Power analysis: how precise is rho at n, and could n=669 separate the table's rows?

Usage: python power.py <scored.jsonl> <out.json> [seqs.json]

Computed, not asserted:
  1. Bootstrap 95% CI half-width of Spearman vs n, simulated at rho = 0.1/0.3/0.5.
  2. Observed S669 CIs (variant bootstrap and cluster bootstrap) for each predictor.
  3. Paired-bootstrap SE of the rho difference between predictor pairs, and the n needed to
     resolve a 0.02 difference at 80% power / 5% two-sided (n scales as SE^-2).
"""
import json
import sys

import numpy as np

from models import fit_predict, load
from stats import bootstrap_ci, spearman
from folds import assign_folds


def sim_halfwidth(rho, n, reps=400, seed=0):
    rng = np.random.default_rng(seed)
    hw = []
    for _ in range(reps):
        x = rng.standard_normal(n)
        y = rho * x + np.sqrt(1 - rho**2) * rng.standard_normal(n)
        b = [spearman(x[i], y[i]) for i in (rng.integers(0, n, n) for _ in range(100))]
        lo, hi = np.percentile(b, [2.5, 97.5])
        hw.append((hi - lo) / 2)
    return float(np.mean(hw))


def paired_se(a, b, y, groups, B=500, seed=0):
    rng = np.random.default_rng(seed)
    keys = np.unique(groups)
    members = [np.flatnonzero(groups == g) for g in keys]
    diffs = []
    for _ in range(B):
        idx = np.concatenate([members[k] for k in rng.integers(0, len(keys), len(keys))])
        diffs.append(spearman(a[idx], y[idx]) - spearman(b[idx], y[idx]))
    return float(np.std(diffs))


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    d = load(pos[0], pos[2] if len(pos) > 2 else None)
    y, g, rows = d["y"], d["group"], d["rows"]
    n = len(y)
    out = {"n": n, "simulated_halfwidth": {}}
    for rho in (0.1, 0.3, 0.5):
        out["simulated_halfwidth"][rho] = {m: sim_halfwidth(rho, m) for m in (100, 300, 669, 2000, 10000)}
    folds = assign_folds(g, 5)
    cv = np.zeros(n)
    for f in range(5):
        tr, te = folds != f, folds == f
        p = fit_predict(d["X"][tr], y[tr], d["X"][te]); cv[te] = (p - p.mean()) / (p.std() or 1)
    preds = {"Syntheos geometry+ESM linear (cluster-CV)": cv,
             "ESM-2 35M wt-marginal": np.array([r["metrics"]["esm_llr"] for r in rows], float),
             "Syntheos composite": np.array([r["syntheos_composite"] for r in rows], float)}
    for nm in rows[0]["baselines"]:
        v = [r["baselines"][nm] for r in rows]
        if None not in v:
            preds[f"[baseline] {nm}"] = np.array(v, float)
    out["observed"] = {}
    for nm, p in preds.items():
        pt, lo, hi, _ = bootstrap_ci(spearman, p, y, n_boot=500)
        _, clo, chi, _ = bootstrap_ci(spearman, p, y, groups=g, n_boot=500)
        out["observed"][nm] = {"rho": pt, "ci_variant": [lo, hi], "ci_cluster": [clo, chi]}
    ours, maestro = preds["Syntheos geometry+ESM linear (cluster-CV)"], preds["[baseline] MAESTRO"]
    se = paired_se(ours, maestro, y, g)
    delta = spearman(ours, y) - spearman(maestro, y)
    z = 1.96 + 0.84
    out["vs_maestro"] = {"delta_rho": delta, "paired_cluster_se": se,
                         "z": delta / se if se else None,
                         "n_to_resolve_0.02": int(n * (z * se / 0.02) ** 2)}
    json.dump(out, open(pos[1], "w"), indent=1)
    print(f"n={n}; simulated 95% CI half-width of rho (rows rho, cols n=100/300/669/2000/10000)")
    for rho, row in out["simulated_halfwidth"].items():
        print(f"  rho={rho}: " + "  ".join(f"{v:.3f}" for v in row.values()))
    print("observed rho with 95% CI (variant bootstrap | cluster bootstrap):")
    for nm, o in out["observed"].items():
        print(f"  {nm:46s} {o['rho']:+.3f} [{o['ci_variant'][0]:+.3f},{o['ci_variant'][1]:+.3f}] | "
              f"[{o['ci_cluster'][0]:+.3f},{o['ci_cluster'][1]:+.3f}]")
    v = out["vs_maestro"]
    print(f"ours - MAESTRO = {v['delta_rho']:+.3f}, paired cluster SE {v['paired_cluster_se']:.3f}, "
          f"z {v['z']:+.2f}; n to resolve a 0.02 gap at 80% power: {v['n_to_resolve_0.02']}")


if __name__ == "__main__":
    main(sys.argv[1:])
