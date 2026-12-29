"""Does more training data help on S669? Fit on the big tiers (homologs of S669 removed), test on S669.

Usage: python scale_fit.py <data_dir> <seqs.json> <out.json>
Training tiers: Tsuboyama (ddG, positive = stabilizing) and FireProtDB ProTherm slice (raw value flipped),
each alone and with `--no-dedup` as the leaky contrast. Test: all 669 S669 variants on crystal structures.
Models: standardised ridge-like least squares (models.fit_predict) and HistGradientBoosting, on the 9
geometry features plus esm_llr. Learning curve over training size, 3 seeds. 95% CI by resampling S669
clusters. S669's own cluster-CV (+0.346 linear) and MAESTRO (+0.463) are printed for reference.
"""
import json
import os
import sys

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models import feature_row, fit_predict, load  # noqa: E402
from stats import auc, bootstrap_ci, spearman  # noqa: E402

data, seqs_json, out = sys.argv[1:4]
dd = json.load(open(os.path.join(data, "dedup.json")))
test = load(os.path.join(data, "s669", "scored.jsonl"), seqs_json, conservation=False)
maestro = np.array([r["baselines"]["MAESTRO"] for r in test["rows"]], float)


def tier(name, flip):
    rows = [json.loads(l) for l in open(os.path.join(data, name, "scored.jsonl"))]
    X = np.array([feature_row(r, conservation=False) for r in rows])
    y = np.array([r["experimental_ddg"] for r in rows], float) * (-1.0 if flip else 1.0)
    prot = np.array([r["variant"].split()[0] for r in rows])
    return X, y, prot


def evaluate(pred):
    pt, lo, hi, _ = bootstrap_ci(spearman, pred, test["y"], groups=test["group"], n_boot=300)
    return {"rho": pt, "lo": lo, "hi": hi, "auc": auc(pred, test["y"] > 0)}


def fit_gbm(X, y, seed):
    return HistGradientBoostingRegressor(max_iter=200, random_state=seed).fit(X, y)


res = {"reference": {"MAESTRO": evaluate(maestro)}, "tiers": {}}
print(f"reference: MAESTRO rho {res['reference']['MAESTRO']['rho']:+.3f}; S669 cluster-CV linear +0.346 (combine.py)")
for name, flip in (("tsuboyama", False), ("fireprotdb", True)):
    X, y, prot = tier(name, flip)
    hom = set(dd[name]["homologous"])
    for label, keep in (("deduped", ~np.isin(prot, list(hom))), ("not deduped", np.ones(len(y), bool))):
        Xk, yk = X[keep], y[keep]
        key = f"{name} {label}"
        res["tiers"][key] = {"n_train": int(keep.sum()), "proteins": int(len(np.unique(prot[keep]))), "curve": {}}
        print(f"\n== {key}: {int(keep.sum())} variants, {len(np.unique(prot[keep]))} proteins")
        sizes = [s for s in (300, 1000, 3000, 10000, 30000, 100000, 300000, len(yk)) if s <= len(yk)]
        for n in sorted(set(sizes)):
            lin, gbm = [], []
            for seed in range(3):
                idx = np.random.default_rng(seed).choice(len(yk), n, replace=False)
                lin.append(evaluate(fit_predict(Xk[idx], yk[idx], test["X"]))["rho"])
                gbm.append(evaluate(fit_gbm(Xk[idx], yk[idx], seed).predict(test["X"]))["rho"])
            res["tiers"][key]["curve"][n] = {"linear": float(np.mean(lin)), "gbm": float(np.mean(gbm)),
                                             "linear_sd": float(np.std(lin)), "gbm_sd": float(np.std(gbm))}
            print(f"  n={n:7d}  linear {np.mean(lin):+.3f} (sd {np.std(lin):.3f})   GBM {np.mean(gbm):+.3f} (sd {np.std(gbm):.3f})")
        full_lin = evaluate(fit_predict(Xk, yk, test["X"]))
        full_gbm = evaluate(fit_gbm(Xk, yk, 0).predict(test["X"]))
        res["tiers"][key]["full"] = {"linear": full_lin, "gbm": full_gbm}
        print(f"  full: linear {full_lin['rho']:+.3f} [{full_lin['lo']:+.2f},{full_lin['hi']:+.2f}] AUC {full_lin['auc']:.3f}   "
              f"GBM {full_gbm['rho']:+.3f} [{full_gbm['lo']:+.2f},{full_gbm['hi']:+.2f}] AUC {full_gbm['auc']:.3f}")
json.dump(res, open(out, "w"), indent=1, default=float)
