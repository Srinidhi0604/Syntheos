"""Per-feature signal in the Syntheos scorecard, and the ceiling if the weights were refit.

The refit is 5-fold cross-validated with folds split by PROTEIN, not by variant:
mutations in one structure share a fold, so a model cannot see a protein in
training and be scored on it in test. Without that, the number is inflated.
"""
import json
import math
import sys

import numpy as np

rows = json.load(open(sys.argv[1]))["scored"]
exp = np.array([r["experimental_ddg"] for r in rows])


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


def spearman(a, b):
    ra, rb = ranks(a), ranks(b)
    ra, rb = ra - ra.mean(), rb - rb.mean()
    d = math.sqrt((ra**2).sum() * (rb**2).sum())
    return float((ra * rb).sum() / d) if d else float("nan")


FEATURES = [
    ("ddG_kcal_mol", lambda r: r["metrics"]["ddG_kcal_mol"]),
    ("predicted_dTm_C", lambda r: r["metrics"]["predicted_dTm_C"]),
    ("salt_bridge_delta", lambda r: r["metrics"]["salt_bridge_delta"]),
    ("solubility_score", lambda r: r["metrics"]["solubility_score"]),
    ("blosum62_score", lambda r: r["metrics"]["blosum62_score"]),
    ("ss_compatible", lambda r: 1.0 if r["metrics"]["secondary_structure_compatible"] else 0.0),
    ("rsa", lambda r: r["diagnostics"]["rsa"] if r["diagnostics"]["rsa"] is not None else 0.0),
    ("neighbor_count", lambda r: r["diagnostics"]["neighbor_count"]),
    ("delta_vol_A3", lambda r: r["diagnostics"]["delta_vol_A3"]),
]

print("Per-feature Spearman vs experimental ddG (negative = destabilizing):")
cols = []
for name, get in FEATURES:
    xs = np.array([float(get(r)) for r in rows])
    cols.append(xs)
    print(f"  {name:20s} rho={spearman(xs, exp):+.3f}")

X = np.column_stack(cols + [np.ones(len(rows))])
groups = np.array([r["variant"].split()[0][:4] for r in rows])
uniq = sorted(set(groups))
folds = {p: i % 5 for i, p in enumerate(uniq)}
fold_of = np.array([folds[g] for g in groups])

# Each fold fits its own slope and intercept, so pooling raw predictions would
# mix five scales and depress the pooled rank correlation for reasons unrelated
# to the features. Standardise within each fold before pooling. combine.py does
# the same, so the two scripts report the same number.
pred = np.zeros(len(rows))
for f in range(5):
    tr, te = fold_of != f, fold_of == f
    beta, *_ = np.linalg.lstsq(X[tr], exp[tr], rcond=None)
    p_fold = X[te] @ beta
    pred[te] = (p_fold - p_fold.mean()) / (p_fold.std() or 1.0)

print(f"\nRefit ceiling: all 9 features, linear, 5-fold CV grouped by protein")
print(f"  held-out rho = {spearman(pred, exp):+.3f}   (n={len(rows)}, {len(uniq)} proteins)")

beta_all, *_ = np.linalg.lstsq(X, exp, rcond=None)
print("\nFitted weights on the full set (sign is on the S669 convention):")
for (name, _), b in zip(FEATURES, beta_all):
    print(f"  {name:20s} {b:+.4f}")
print(f"  {'intercept':20s} {beta_all[-1]:+.4f}")
