"""Generalization curve: train on k groups, test on held-out groups, rho vs k.

Usage: python generalize.py <scored.jsonl> <out.json> [seqs.json] [--redraws R] [--seed S]

A "group" is a ~30% identity sequence cluster (Pfam family once frame.py has run and
`--group-file` is given). Per redraw: ~20% of groups are held out for testing; k of the rest
train a linear model on geometry + ESM-2 llr. A plateau is evidence of transfer; a curve
still climbing says coverage is the binding constraint. The shuffled-label curve is the
negative control: it must sit near 0. On S669 alone k tops out at ~55 clusters, so this
is a rehearsal of the experiment, not its answer (that needs the 3M-variant tiers).
"""
import json
import sys

import numpy as np

from models import fit_predict, load
from stats import spearman


def curve(d, redraws, seed, shuffle=False):
    rng = np.random.default_rng(seed)
    groups = np.unique(d["group"])
    out = {}
    for rep in range(redraws):
        perm = rng.permutation(groups)
        n_test = max(2, len(groups) // 5)
        test_g, pool = perm[:n_test], perm[n_test:]
        te = np.isin(d["group"], test_g)
        ks = sorted({k for k in (1, 2, 4, 8, 16, 32, 64, 128, len(pool)) if k <= len(pool)})
        for k in ks:
            tr = np.isin(d["group"], pool[:k])
            if tr.sum() < 12:
                continue
            ytr = rng.permutation(d["y"][tr]) if shuffle else d["y"][tr]
            p = fit_predict(d["X"][tr], ytr, d["X"][te])
            out.setdefault(k, []).append(spearman(p, d["y"][te]))
    return {k: (float(np.nanmean(v)), float(np.nanpercentile(v, 2.5)), float(np.nanpercentile(v, 97.5)),
                len(v), int(np.mean([1])))
            for k, v in sorted(out.items())}


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    opt = lambda n, dflt: int(argv[argv.index(n) + 1]) if n in argv else dflt  # noqa: E731
    d = load(pos[0], pos[2] if len(pos) > 2 else None)
    R, seed = opt("--redraws", 200), opt("--seed", 0)
    res = {"n_variants": len(d["y"]), "n_groups": int(len(np.unique(d["group"]))),
           "group_def": "30% identity cluster" if len(pos) > 2 else "protein (no seqs given)",
           "redraws": R, "real": curve(d, R, seed), "shuffled_labels": curve(d, R, seed, shuffle=True)}
    json.dump(res, open(pos[1], "w"), indent=1)
    print(f"{res['n_variants']} variants, {res['n_groups']} groups ({res['group_def']}), {R} redraws")
    print(f"{'k groups':>9s} {'rho':>7s} {'2.5%':>7s} {'97.5%':>7s} {'shuffled':>9s}")
    for k, (m, lo, hi, n, _) in res["real"].items():
        print(f"{k:9d} {m:+7.3f} {lo:+7.3f} {hi:+7.3f} {res['shuffled_labels'][k][0]:+9.3f}")


if __name__ == "__main__":
    main(sys.argv[1:])
