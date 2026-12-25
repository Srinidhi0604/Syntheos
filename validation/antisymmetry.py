"""Ssym antisymmetry: a sound predictor satisfies s(A->B) = -s(B->A).

Usage: python antisymmetry.py <ssym/scored.jsonl> <out.json>
For each pair (scored on the direct and the inverse crystal structure) reports, per score:
Pearson r between direct and inverse values (ideal -1, but a shared offset can fake it:
ESM llr gets r=-0.96 while scoring both directions as destabilizing), the share of pairs whose signs oppose,
the median |s_dir + s_inv| relative to median |s_dir|, and rho against experiment on each
direction. Experimental values are antisymmetric by construction, so this tests the scorer only.
Scores are oriented so that positive = stabilizing: -ddG_kcal_mol, esm_llr, composite - 60 (60 is
the composite's base, benchmarks.COMPOSITE_BASE-like constant observed in RESULTS.md; used only for sign).
"""
import json
import sys

import numpy as np

from stats import bootstrap_ci, pearson, spearman

rows = {}
for l in open(sys.argv[1]):
    r = json.loads(l)
    pair, d = r["variant"].rsplit("_", 1)
    rows.setdefault(pair, {})[d] = r
pairs = [v for v in rows.values() if "dir" in v and "inv" in v]
SCORES = {
    "ddG proxy (-ddG_kcal_mol)": lambda r: -r["metrics"]["ddG_kcal_mol"],
    "ESM-2 35M llr": lambda r: r["metrics"]["esm_llr"],
    "composite - 60": lambda r: r["syntheos_composite"] - 60.0,
}
out = {"n_pairs": len(pairs), "scores": {}}
print(f"{len(pairs)} pairs")
print(f"{'score':28s} {'r(dir,inv)':>10s} {'signs oppose':>13s} {'med|sum|/med|dir|':>18s} {'rho dir':>8s} {'rho inv':>8s}")
y = np.array([p["dir"]["experimental_ddg"] for p in pairs])
for name, f in SCORES.items():
    a = np.array([f(p["dir"]) for p in pairs], float)
    b = np.array([f(p["inv"]) for p in pairs], float)
    nz = (a != 0) & (b != 0)
    opp = float((np.sign(a[nz]) == -np.sign(b[nz])).mean()) if nz.any() else float("nan")
    ratio = float(np.median(np.abs(a + b)) / (np.median(np.abs(a)) or 1.0))
    rd, ri = spearman(a, y), spearman(b, -y)
    _, lo, hi, _ = bootstrap_ci(pearson, a, b, n_boot=500)
    out["scores"][name] = {"r_dir_inv": pearson(a, b), "ci": [lo, hi], "signs_oppose": opp, "n_nonzero_pairs": int(nz.sum()),
                           "median_ratio": ratio, "rho_dir": rd, "rho_inv": ri}
    print(f"{name:28s} {pearson(a, b):+10.3f} {opp:13.2f} {ratio:18.2f} {rd:+8.3f} {ri:+8.3f}   r CI [{lo:+.2f},{hi:+.2f}], {int(nz.sum())} nonzero pairs")
json.dump(out, open(sys.argv[2], "w"), indent=1)
