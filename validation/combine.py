"""Final table: Syntheos, ESM-2, the S669 baselines, and Syntheos+ESM combined.

Usage: python combine.py <scored_full.json> <esm.json> [seqs.json]

With seqs.json (from extract_seqs.py) the CV rows are reported twice: the original
PDB-ID-grouped folds and folds grouped by ~30% sequence-identity cluster.
"""
import json
import math
import sys

import numpy as np

sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from stats import auc, pearson, ranks, spearman  # noqa: E402,F401
from folds import cluster_folds, pdb_id_folds  # noqa: E402

scored = json.load(open(sys.argv[1]))["scored"]
esm = json.load(open(sys.argv[2]))
esm_scores = esm["scores"]

rows = [r for r in scored if r["variant"] in esm_scores]
exp = np.array([r["experimental_ddg"] for r in rows])
stab = np.array([r["experimental_ddg"] > 0 for r in rows])


fold_old, groups = pdb_id_folds([r["variant"] for r in rows])
uniq = sorted(set(groups))
fold_new = None
if len(sys.argv) > 3:
    seqs = {k: v["seq"] for k, v in json.load(open(sys.argv[3]))["proteins"].items()}
    fold_new, clusters = cluster_folds([r["variant"] for r in rows], seqs)


def cv_fit(cols, fold_of):
    """Held-out predictions, z-scored within each fold.

    Each fold fits its own slope and intercept, so pooling the raw predictions
    would mix five different scales and depress the pooled rank correlation for
    reasons that have nothing to do with the features. Standardising per fold
    removes that artifact and keeps these rows comparable with the raw ones.
    """
    X = np.column_stack(cols + [np.ones(len(rows))])
    pred = np.zeros(len(rows))
    for f in range(5):
        tr, te = fold_of != f, fold_of == f
        beta, *_ = np.linalg.lstsq(X[tr], exp[tr], rcond=None)
        p = X[te] @ beta
        pred[te] = (p - p.mean()) / (p.std() or 1.0)
    return pred


SYNTHEOS = [
    np.array([float(r["metrics"]["ddG_kcal_mol"]) for r in rows]),
    np.array([float(r["metrics"]["predicted_dTm_C"]) for r in rows]),
    np.array([float(r["metrics"]["salt_bridge_delta"]) for r in rows]),
    np.array([float(r["metrics"]["solubility_score"]) for r in rows]),
    np.array([float(r["metrics"]["blosum62_score"]) for r in rows]),
    np.array([1.0 if r["metrics"]["secondary_structure_compatible"] else 0.0 for r in rows]),
    np.array([float(r["diagnostics"]["rsa"] or 0.0) for r in rows]),
    np.array([float(r["diagnostics"]["neighbor_count"]) for r in rows]),
    np.array([float(r["diagnostics"]["delta_vol_A3"]) for r in rows]),
]
esm_masked = np.array([esm_scores[r["variant"]]["esm_masked_marginal"] for r in rows])
esm_wt = np.array([esm_scores[r["variant"]]["esm_wt_marginal"] for r in rows])

CV_DEFS = [
    ("Syntheos features refit (CV)", SYNTHEOS),
    ("ESM-2 alone refit (CV)", [esm_masked]),
    ("Syntheos + ESM-2 refit (CV)", SYNTHEOS + [esm_masked]),
]
table = [
    ("Syntheos ddG proxy", np.array([-r["metrics"]["ddG_kcal_mol"] for r in rows])),
    ("Syntheos composite", np.array([float(r["syntheos_composite"]) for r in rows])),
    (f"{esm['model']} wt-marginal", esm_wt),
    (f"{esm['model']} masked-marginal", esm_masked),
] + [(n + " [PDB-ID folds]", cv_fit(c, fold_old)) for n, c in CV_DEFS]
if fold_new is not None:
    table += [(n + " [cluster folds]", cv_fit(c, fold_new)) for n, c in CV_DEFS]
for nm in sorted(rows[0]["baselines"]):
    xs = [r["baselines"][nm] for r in rows]
    if not any(x is None for x in xs):
        table.append((f"  [baseline] {nm}", np.array(xs, float)))

print(f"n = {len(rows)} variants, {int(stab.sum())} stabilizing, {len(uniq)} PDB IDs")
if fold_new is not None:
    print(f"{len(set(clusters))} sequence clusters at 30% identity; fold sizes old={np.bincount(fold_old).tolist()} new={np.bincount(fold_new).tolist()}")
print(f"ESM model: {esm['model']}\n")
print(f"{'predictor':34s} {'rho':>7s} {'r':>7s} {'AUC':>6s}")
print("-" * 58)
for name, xs in sorted(table, key=lambda t: -spearman(t[1], exp)):
    print(f"{name:34s} {spearman(xs, exp):+7.3f} {pearson(xs, exp):+7.3f} {auc(xs, stab):6.3f}")

if fold_new is not None:
    print("\nOld vs new folds (rho, 95% cluster-bootstrap CI over clusters for the new folds):")
    for n, c in CV_DEFS:
        o, nw = cv_fit(c, fold_old), cv_fit(c, fold_new)
        _, lo, hi, _ = __import__("stats").bootstrap_ci(spearman, nw, exp, groups=clusters, n_boot=500)
        print(f"  {n:32s} old {spearman(o, exp):+.3f}  new {spearman(nw, exp):+.3f}  [{lo:+.3f}, {hi:+.3f}]  gap {spearman(nw, exp) - spearman(o, exp):+.3f}")
