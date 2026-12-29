"""Every published tool in the S669 data, beside Syntheos's own scores, with the n each one actually predicted.

Usage: python baselines.py <out_dir>        (reads <out_dir>/s669_table.json, writes <out_dir>/scoreboard.json)

Nothing is chosen: all published tools are listed. A tool that predicted fewer than every variant is marked
incomplete, with its n, rather than dropped. Dropping the incomplete ones would remove seven tools that beat the
cold Syntheos model and one that does not, which is not a neutral filter.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import assign_folds  # noqa: E402
from models import ESM, fit_predict  # noqa: E402
from stats import auc, bootstrap_ci, spearman  # noqa: E402

N_BOOT = 500


def r6(x):
    return round(float(x), 6)


def cv_geometry_only(X, y, group):
    """Cluster-grouped CV of the nine geometry features alone, standardised within fold like every CV row here."""
    folds = assign_folds(group, 5)
    out = np.zeros(len(y))
    for f in range(5):
        te = folds == f
        p = fit_predict(X[~te][:, :ESM], y[~te], X[te][:, :ESM])
        out[te] = (p - p.mean()) / (p.std() or 1.0)
    return out


def score(name, kind, pred, y, group, note="", role=""):
    ok = ~np.isnan(pred)
    p, t, g = pred[ok], y[ok], group[ok]
    rho, lo, hi, _ = bootstrap_ci(spearman, p, t, groups=g, n_boot=N_BOOT)
    return {"name": name, "kind": kind, "n": int(ok.sum()), "complete": bool(ok.all()), "rho": r6(rho),
            "lo": r6(lo), "hi": r6(hi), "auc": r6(auc(p, t > 0)), "note": note, "role": role}


def main(out_dir):
    table = json.load(open(os.path.join(out_dir, "s669_table.json")))
    rows = table["rows"]
    X = np.array([r["x"] for r in rows])
    y = np.array([r["y"] for r in rows])
    group = np.array([r["cluster"] for r in rows])
    col = lambda key: np.array([np.nan if r[key] is None else r[key] for r in rows], float)  # noqa: E731

    tools = sorted({k for r in rows for k in r["baselines"]})
    result = [score(t, "published", np.array([np.nan if r["baselines"].get(t) is None else r["baselines"][t]
                                              for r in rows], float), y, group) for t in tools]
    ours = [
        ("composite", "Syntheos composite score", col("composite"), "hand-weighted, never fit to data; the score the fitted model replaced"),
        ("proxy", "Syntheos ddG proxy", col("ddg_proxy"), "one of the composite's rules; returns 0 for most variants"),
        ("esm", "ESM-2 35M zero-shot", X[:, ESM], "language-model log-likelihood ratio, no structure, no stability data; as scored by the app (esm_scorer.py)"),
        ("geometry_cv", "Syntheos geometry only, linear (cross-validated)", cv_geometry_only(X, y, group), "fit on S669 folds"),
        ("cv", "Syntheos geometry + ESM-2, linear (cross-validated)", col("cv_z"), "fit on S669 folds"),
        ("cold", "Syntheos geometry + ESM-2, linear (trained off-S669)", col("cold"),
         "fit on de-duplicated Tsuboyama, never saw S669: the like-for-like row"),
        ("cv_cons", "Syntheos geometry + ESM-2 + conservation, linear (cross-validated)", col("cv_cons_z"),
         "adds MMseqs2/UniRef50 conservation at the mutated site; fit on S669 folds"),
        ("cold_cons", "Syntheos geometry + ESM-2 + conservation, linear (trained off-S669)", col("cold_cons"),
         "adds MMseqs2/UniRef50 conservation at the mutated site; fit on de-duplicated Tsuboyama"),
    ]
    result += [score(n, "syntheos", p, y, group, note, role) for role, n, p, note in ours]
    agnes = os.path.join(out_dir, "agnes.json")  # written by agnes_rank.py, which needs an API key and is never run here
    if os.path.isfile(agnes):
        result += json.load(open(agnes))["s669"]["rows"]
    result.sort(key=lambda r: -r["rho"])

    published = [r for r in result if r["kind"] == "published"]
    out = {"title": f"S669, {len(y)} experimentally measured variants", "n_variants": int(len(y)), "n_boot": N_BOOT,
           "published": {"total": len(published), "complete": sum(r["complete"] for r in published)},
           "rows": result}
    json.dump(out, open(os.path.join(out_dir, "scoreboard.json"), "w"), indent=1, sort_keys=True)
    print(f"{out['published']['total']} published tools, {out['published']['complete']} predicted every variant")
    for r in result:
        flag = "" if r["complete"] else f"   (n={r['n']})"
        print(f"{r['rho']:+.3f} [{r['lo']:+.2f},{r['hi']:+.2f}]  AUC {r['auc']:.3f}  {r['kind'][:3]}  {r['name']}{flag}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
