"""Does a predicted ddG in kcal/mol mean that many kcal/mol? Reported for the cold model and the S669 cross-validated one.

Usage: python calibration.py <out_dir>        (reads <out_dir>/s669_table.json, writes <out_dir>/calibration.json)

A rank correlation says only that candidates come out in a sensible order. This measures the numbers themselves:
the spread of the predictions against the spread of the measurements, the error in kcal/mol against the error of
always guessing the average, and the slope of measured on predicted (1.0 and 0.0 would be perfect).

The recalibration is two numbers, a slope and an intercept, fit on S669. Reporting its error on the same S669 would be
a little optimistic, so the error is estimated by fitting those two numbers on four folds of whole sequence clusters and
applying them to the fifth. What the app prints beside a predicted value is that cross-validated error.

Rescaling cannot add information. Stretching the predictions to the spread of the measurements makes them worse than
guessing the average, because a model that explains little variance should shrink toward the mean; that comparison is
recorded here so nobody has to repeat the experiment.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import assign_folds  # noqa: E402
from stats import spearman  # noqa: E402


def r6(x):
    return round(float(x), 6)


def affine(pred, y):
    """Least-squares slope and intercept of measured on predicted."""
    slope, intercept = np.linalg.lstsq(np.column_stack([pred, np.ones(len(pred))]), y, rcond=None)[0]
    return float(slope), float(intercept)


def errors(pred, y):
    return {"mae": r6(np.abs(pred - y).mean()), "rmse": r6(np.sqrt(((pred - y) ** 2).mean()))}


def heldout_recalibration(pred, y, group):
    """Recalibrated predictions and the always-guess-the-training-mean baseline, both with the fold held out."""
    folds = assign_folds(group, 5)
    recal, mean_guess = np.zeros(len(y)), np.zeros(len(y))
    for f in range(5):
        te = folds == f
        slope, intercept = affine(pred[~te], y[~te])
        recal[te] = slope * pred[te] + intercept
        mean_guess[te] = y[~te].mean()
    return recal, mean_guess


def deciles(pred, recal_full, y):
    edges = np.quantile(pred, np.linspace(0, 1, 11))
    out = []
    for i in range(10):
        m = (pred >= edges[i]) & ((pred <= edges[i + 1]) if i == 9 else (pred < edges[i + 1]))
        out.append({"decile": i + 1, "n": int(m.sum()), "predicted": r6(pred[m].mean()),
                    "recalibrated": r6(recal_full[m].mean()), "measured": r6(y[m].mean())})
    return out


def measure(pred, y, group):
    slope, intercept = affine(pred, y)
    recal_full = slope * pred + intercept
    recal_cv, mean_guess = heldout_recalibration(pred, y, group)
    stretched = (pred - pred.mean()) * (y.std() / pred.std()) + y.mean()
    return {
        "rho": r6(spearman(pred, y)),
        "slope": r6(slope), "intercept": r6(intercept),
        "sd_predicted": r6(pred.std()), "sd_measured": r6(y.std()),
        "as_is": errors(pred, y),
        "recalibrated_heldout": errors(recal_cv, y),
        "always_the_average_heldout": errors(mean_guess, y),
        "stretched_to_measured_spread": {**errors(stretched, y), "sd": r6(stretched.std())},
        "deciles": deciles(pred, recal_full, y),
    }


def main(out_dir):
    rows = json.load(open(os.path.join(out_dir, "s669_table.json")))["rows"]
    y = np.array([r["y"] for r in rows])
    group = np.array([r["cluster"] for r in rows])
    result = {
        "n": int(len(y)),
        "cold": measure(np.array([r["cold"] for r in rows]), y, group),
        "cross_validated": measure(np.array([r["cv_raw"] for r in rows]), y, group),
        "note": "recalibrated_heldout fits the slope and intercept on four folds of whole sequence clusters and applies "
                "them to the fifth; the app shows this error, not the in-sample one",
    }
    json.dump(result, open(os.path.join(out_dir, "calibration.json"), "w"), indent=1, sort_keys=True)
    for name in ("cold", "cross_validated"):
        m = result[name]
        print(f"{name}: measured = {m['slope']:.3f} x predicted {m['intercept']:+.3f}; "
              f"spread {m['sd_predicted']:.2f} vs measured {m['sd_measured']:.2f}")
        print(f"  mean abs error  as is {m['as_is']['mae']:.2f}   recalibrated (held out) {m['recalibrated_heldout']['mae']:.2f}   "
              f"always the average {m['always_the_average_heldout']['mae']:.2f}   stretched to measured spread "
              f"{m['stretched_to_measured_spread']['mae']:.2f}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
