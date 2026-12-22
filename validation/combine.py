"""Final table: Syntheos, ESM-2, the S669 baselines, and Syntheos+ESM combined.

Usage: python combine.py <scored_full.json> <esm.json>
"""
import json
import math
import sys

import numpy as np

scored = json.load(open(sys.argv[1]))["scored"]
esm = json.load(open(sys.argv[2]))
esm_scores = esm["scores"]

rows = [r for r in scored if r["variant"] in esm_scores]
exp = np.array([r["experimental_ddg"] for r in rows])
stab = np.array([r["experimental_ddg"] > 0 for r in rows])


def ranks(xs):
    xs = list(xs)
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    out = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            out[order[k]] = (i + j) / 2.0 + 1.0
        i = j + 1
    return np.array(out)


def pearson(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    a, b = a - a.mean(), b - b.mean()
    d = math.sqrt((a**2).sum() * (b**2).sum())
    return float((a * b).sum() / d) if d else float("nan")


def spearman(a, b):
    return pearson(ranks(a), ranks(b))


def auc(scores, labels):
    pos = [s for s, l in zip(scores, labels) if l]
    neg = [s for s, l in zip(scores, labels) if not l]
    if not pos or not neg:
        return float("nan")
    return sum((p > n) + 0.5 * (p == n) for p in pos for n in neg) / (len(pos) * len(neg))


groups = np.array([r["variant"].split()[0][:4] for r in rows])
uniq = sorted(set(groups))
fold_of = np.array([{p: i % 5 for i, p in enumerate(uniq)}[g] for g in groups])


def cv_fit(cols):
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

table = [
    ("Syntheos ddG proxy", np.array([-r["metrics"]["ddG_kcal_mol"] for r in rows])),
    ("Syntheos composite", np.array([float(r["syntheos_composite"]) for r in rows])),
    (f"{esm['model']} wt-marginal", esm_wt),
    (f"{esm['model']} masked-marginal", esm_masked),
    ("Syntheos features refit (CV)", cv_fit(SYNTHEOS)),
    ("ESM-2 alone refit (CV)", cv_fit([esm_masked])),
    ("Syntheos + ESM-2 refit (CV)", cv_fit(SYNTHEOS + [esm_masked])),
]
for nm in sorted(rows[0]["baselines"]):
    xs = [r["baselines"][nm] for r in rows]
    if not any(x is None for x in xs):
        table.append((f"  [baseline] {nm}", np.array(xs, float)))

print(f"n = {len(rows)} variants, {int(stab.sum())} stabilizing, {len(uniq)} proteins")
print(f"ESM model: {esm['model']}\n")
print(f"{'predictor':34s} {'rho':>7s} {'r':>7s} {'AUC':>6s}")
print("-" * 58)
for name, xs in sorted(table, key=lambda t: -spearman(t[1], exp)):
    print(f"{name:34s} {spearman(xs, exp):+7.3f} {pearson(xs, exp):+7.3f} {auc(xs, stab):6.3f}")
