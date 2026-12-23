"""Can a non-linear model on geometry + ESM-2 reach the published tools?

Same grouped 5-fold CV as combine.py: folds are split by protein, so no
structure appears in both train and test. Usage:
    python nonlinear.py <scored_full.json> <esm.json>
"""
import json
import math
import sys

import numpy as np
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor

scored = json.load(open(sys.argv[1]))["scored"]
esm_scores = json.load(open(sys.argv[2]))["scores"]
rows = [r for r in scored if r["variant"] in esm_scores]
exp = np.array([r["experimental_ddg"] for r in rows])
stab = exp > 0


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


def auc(s, l):
    pos, neg = [x for x, y in zip(s, l) if y], [x for x, y in zip(s, l) if not y]
    return sum((p > n) + 0.5 * (p == n) for p in pos for n in neg) / (len(pos) * len(neg))


NAMES = [
    "ddG_kcal_mol", "predicted_dTm_C", "salt_bridge_delta", "solubility_score",
    "blosum62_score", "ss_compatible", "rsa", "neighbor_count", "delta_vol_A3", "esm2_650M",
]


def feature_row(r):
    m, d = r["metrics"], r["diagnostics"]
    return [
        float(m["ddG_kcal_mol"]), float(m["predicted_dTm_C"]), float(m["salt_bridge_delta"]),
        float(m["solubility_score"]), float(m["blosum62_score"]),
        1.0 if m["secondary_structure_compatible"] else 0.0,
        float(d["rsa"] or 0.0), float(d["neighbor_count"]), float(d["delta_vol_A3"]),
        esm_scores[r["variant"]]["esm_masked_marginal"],
    ]


X = np.array([feature_row(r) for r in rows])
groups = np.array([r["variant"].split()[0][:4] for r in rows])
uniq = sorted(set(groups))
fold_of = np.array([{p: i % 5 for i, p in enumerate(uniq)}[g] for g in groups])


def cv(model_factory, cols):
    pred = np.zeros(len(rows))
    for f in range(5):
        tr, te = fold_of != f, fold_of == f
        m = model_factory()
        m.fit(X[tr][:, cols], exp[tr])
        p = m.predict(X[te][:, cols])
        pred[te] = (p - p.mean()) / (p.std() or 1.0)
    return pred


GEOM = list(range(9))
ESM = [9]
ALL = list(range(10))

print(f"n={len(rows)}, {len(uniq)} proteins, grouped 5-fold CV\n")
print(f"{'model':44s} {'rho':>7s} {'AUC':>6s}")
print("-" * 60)
for label, factory, cols in [
    ("GBM, geometry only", lambda: GradientBoostingRegressor(random_state=0), GEOM),
    ("GBM, ESM-2 only", lambda: GradientBoostingRegressor(random_state=0), ESM),
    ("GBM, geometry + ESM-2", lambda: GradientBoostingRegressor(random_state=0), ALL),
    ("Random forest, geometry + ESM-2",
     lambda: RandomForestRegressor(n_estimators=400, random_state=0, n_jobs=-1), ALL),
]:
    p = cv(factory, cols)
    print(f"{label:44s} {spearman(p, exp):+7.3f} {auc(p, stab):6.3f}")

full = GradientBoostingRegressor(random_state=0).fit(X, exp)
print("\nGBM feature importance (fit on all data, for reading only):")
for nm, imp in sorted(zip(NAMES, full.feature_importances_), key=lambda t: -t[1]):
    print(f"  {nm:20s} {imp:.3f}")
