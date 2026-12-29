"""What does each of the fifteen features (ten shipped + five conservation) contribute? Drop one, refit, re-score under the same cluster-grouped CV.

Usage: python ablation.py <out_dir>      (reads s669_table.json, writes ablation.json)

This measures what the fifteen features add to each other on S669. It does not show whether a new feature would
help: that claim rests on the learning curve and embed_experiment.py, not on this. With 669 variants most single drops
move rho by less than the interval on the change, and the table says so rather than ranking features by a noise-sized gap.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import assign_folds  # noqa: E402
from models import fit_predict  # noqa: E402
from stats import paired_bootstrap, spearman  # noqa: E402


def cv_predict(X, y, group, keep):
    folds = assign_folds(group, 5)
    pred = np.zeros(len(y))
    for f in range(5):
        te = folds == f
        pred[te] = fit_predict(X[~te][:, keep], y[~te], X[te][:, keep])
    return pred


def main(out_dir):
    table = json.load(open(os.path.join(out_dir, "s669_table.json")))
    names, rows = table["features"], table["rows"]
    X, y = np.array([r["x"] for r in rows]), np.array([r["y"] for r in rows])
    group = np.array([r["cluster"] for r in rows])
    every = list(range(len(names)))
    full = cv_predict(X, y, group, every)
    result = {"n": len(y), "full": round(float(spearman(full, y)), 6), "features": []}
    for i, name in enumerate(names):
        pred = cv_predict(X, y, group, [j for j in every if j != i])
        gap, lo, hi, _ = paired_bootstrap(pred, full, y, group)  # rho without the feature minus rho with it
        result["features"].append({"feature": name, "rho_without": round(float(spearman(pred, y)), 6),
                                   "change": round(gap, 6), "lo": round(lo, 6), "hi": round(hi, 6),
                                   "resolved": bool(hi < 0 or lo > 0)})
    result["features"].sort(key=lambda r: r["change"])
    result["note"] = ("This measures what the fifteen features add to each other on S669; the conservation columns are the last five. "
                      "Resolved means the interval on the change excludes zero.")
    json.dump(result, open(os.path.join(out_dir, "ablation.json"), "w"), indent=1, sort_keys=True)
    print(f"all fifteen features: rho {result['full']:+.3f}")
    for r in result["features"]:
        print(f"  without {r['feature']:20s} {r['rho_without']:+.3f}  change {r['change']:+.3f} [{r['lo']:+.3f},{r['hi']:+.3f}] "
              f"{'resolved' if r['resolved'] else 'not resolved'}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
