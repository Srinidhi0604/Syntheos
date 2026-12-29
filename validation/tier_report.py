"""One benchmark table for one tier: rho with cluster-bootstrap CI, split by AlphaFold pLDDT band.

Usage: python tier_report.py <scored.jsonl> <scorable.jsonl> <destab: high|low> <out.json> [--per-assay]
                              [--s669 <s669/scored.jsonl>]
Values are oriented so positive = stabilizing/fitter before correlating. Predictors: Syntheos ddG
proxy (-ddG_kcal_mol), composite, ESM-2 35M llr, and (with --s669) the linear geometry+ESM model
fit once on all of S669 and applied here unchanged (out-of-sample, but S669 and a tier can
share proteins). Controls: random predictor, shuffled-label rho. --per-assay (fitness) reports
each assay's rho and the median, never a pooled rho. One tier per table, never pooled across tiers.
"""
import json
import sys

import numpy as np

from models import fit_predict, load
from stats import bootstrap_ci, spearman

pos = [a for a in sys.argv[1:] if not a.startswith("--")]
scored, scorable, destab, out = pos[:4]
sign = -1.0 if destab == "high" else 1.0
plddt = {}
for l in open(scorable):
    r = json.loads(l)
    plddt[r["variant_id"]] = (r.get("extra") or {}).get("mean_plddt")
rows = [json.loads(l) for l in open(scored)]
rows.sort(key=lambda r: r["variant"])
y = sign * np.array([r["experimental_ddg"] for r in rows], float)
prot = np.array([r["meta"]["protein_id"] for r in rows])
pl = np.array([plddt.get(r["variant"]) or np.nan for r in rows], float)
from models import feature_row  # noqa: E402
X = np.array([feature_row(r, conservation=False) for r in rows])
preds = {"Syntheos ddG proxy": np.array([-r["metrics"]["ddG_kcal_mol"] for r in rows], float),
         "Syntheos composite": np.array([r["syntheos_composite"] for r in rows], float),
         "ESM-2 35M llr": np.array([r["metrics"]["esm_llr"] for r in rows], float)}
if "--s669" in sys.argv:
    d = load(sys.argv[sys.argv.index("--s669") + 1], conservation=False)
    preds["S669-fit linear geometry+ESM"] = fit_predict(d["X"], d["y"], X)
rng = np.random.default_rng(0)
preds["CONTROL random"] = rng.standard_normal(len(y))
res = {"n": len(y), "n_proteins": int(len(np.unique(prot))), "bands": {}}


def table(label, m, groups):
    row = {"n": int(m.sum()), "proteins": int(len(np.unique(groups[m])))}
    txt = f"{label:22s} n={int(m.sum()):6d} prot={row['proteins']:4d}"
    for k, p in preds.items():
        pt, lo, hi, _ = bootstrap_ci(spearman, p[m], y[m], groups=groups[m], n_boot=300)
        row[k] = {"rho": pt, "lo": lo, "hi": hi}
        txt += f"  {k[:14]} {pt:+.3f} [{lo:+.2f},{hi:+.2f}]"
    shuf = spearman(preds["Syntheos composite"][m], rng.permutation(y[m]))
    row["CONTROL shuffled-label rho (composite)"] = shuf
    res["bands"][label] = row
    print(txt + f"  shuffled {shuf:+.3f}")


if "--per-assay" in sys.argv:
    per = {}
    for a in np.unique(prot):
        m = prot == a
        if m.sum() >= 30:
            per[a] = {k: spearman(p[m], y[m]) for k, p in preds.items()}
    res["per_assay"] = per
    print(f"{len(per)} assays with >=30 variants; per-assay rho, median / share>0:")
    for k in preds:
        v = np.array([x[k] for x in per.values()])
        res[f"median_{k}"] = float(np.nanmedian(v))
        print(f"  {k:32s} median {np.nanmedian(v):+.3f}   rho>0 in {np.mean(v > 0):.0%} of assays")
else:
    table("all", np.ones(len(y), bool), prot)
    for lab, m in (("pLDDT >= 90", pl >= 90), ("70 <= pLDDT < 90", (pl >= 70) & (pl < 90)), ("pLDDT < 70", pl < 70)):
        if m.sum() >= 30:
            table(lab, m, prot)
json.dump(res, open(out, "w"), indent=1, default=float)
