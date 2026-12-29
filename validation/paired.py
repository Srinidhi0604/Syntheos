"""Can the cold Syntheos model be told apart from each published tool? Paired, on the variants both scored.

Usage: python paired.py <out_dir>        (reads <out_dir>/s669_table.json, writes <out_dir>/paired.json)

Two intervals that overlap do not say two tools are equal, and two that do not overlap are not the only way to be
different. The question is the interval on the DIFFERENCE, with both tools scored on the same variants and the same
resampled protein clusters. The gap is Syntheos minus the tool, so a verdict is always about Syntheos: syntheos_better, syntheos_worse or
indistinguishable, by whether that interval clears zero.

Indistinguishable is not "as good as": at 669 variants an interval on a difference is wide, so it means the data
cannot say, not that the tools are equal. The cold model is trained on 468k variants from another assay, and the
published tools' training sets are not known here, so a verdict is about this comparison only.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stats import paired_bootstrap  # noqa: E402

N_BOOT = 1000
SEED = 0


def r6(x):
    return round(float(x), 6)


def verdict(lo, hi):
    if lo > 0:
        return "syntheos_better"
    if hi < 0:
        return "syntheos_worse"
    return "indistinguishable"


def conservation_pairs(rows, y, group, tools):
    """Does adding the conservation columns change anything, and against the published tools? Same resampled clusters."""
    def pair(a, b):
        gap, lo, hi, n = paired_bootstrap(a, b, y, group, n_boot=N_BOOT, seed=SEED)
        return {"n": n, "gap": r6(gap), "lo": r6(lo), "hi": r6(hi), "verdict": verdict(lo, hi)}
    col = lambda k: np.array([r[k] for r in rows])  # noqa: E731
    vs_tools = []
    for t in tools:
        v = np.array([np.nan if r["baselines"].get(t) is None else r["baselines"][t] for r in rows], float)
        ok = ~np.isnan(v)
        gap, lo, hi, n = paired_bootstrap(col("cold_cons")[ok], v[ok], y[ok], group[ok], n_boot=N_BOOT, seed=SEED)
        vs_tools.append({"tool": t, "n": n, "gap": r6(gap), "lo": r6(lo), "hi": r6(hi), "verdict": verdict(lo, hi)})
    tally = {k: sum(r["verdict"] == k for r in vs_tools) for k in ("syntheos_better", "indistinguishable", "syntheos_worse")}
    return {"gap_is": "with conservation minus without; verdict wording is about the first",
            "cold": pair(col("cold_cons"), col("cold")), "cv": pair(col("cv_cons_z"), col("cv_z")),
            "tools_tally": tally, "tools": vs_tools}


def main(out_dir):
    rows = json.load(open(os.path.join(out_dir, "s669_table.json")))["rows"]
    y = np.array([r["y"] for r in rows])
    cold = np.array([r["cold"] for r in rows])
    group = np.array([r["cluster"] for r in rows])
    tools = sorted({k for r in rows for k in r["baselines"]})

    result = []
    for t in tools:
        v = np.array([np.nan if r["baselines"].get(t) is None else r["baselines"][t] for r in rows], float)
        ok = ~np.isnan(v)
        gap, lo, hi, n = paired_bootstrap(cold[ok], v[ok], y[ok], group[ok], n_boot=N_BOOT, seed=SEED)
        result.append({"tool": t, "n": n, "gap": r6(gap), "lo": r6(lo), "hi": r6(hi), "verdict": verdict(lo, hi)})
    # Sanity row, not a tool: a predictor against itself must give a gap of exactly zero.
    own, _, _, _ = paired_bootstrap(cold, cold, y, group, n_boot=20, seed=SEED)
    assert own == 0.0, own

    result.sort(key=lambda r: -r["gap"])
    tally = {k: sum(r["verdict"] == k for r in result) for k in ("syntheos_better", "indistinguishable", "syntheos_worse")}
    out = {"versus": "Syntheos geometry + ESM-2, linear (trained off-S669)", "gap_is": "Syntheos minus the tool",
           "n_boot": N_BOOT, "seed": SEED, "tally": tally, "tools": result}
    out["conservation"] = conservation_pairs(rows, y, group, tools)
    json.dump(out, open(os.path.join(out_dir, "paired.json"), "w"), indent=1, sort_keys=True)
    print(f"Syntheos (cold) against {len(result)} tools: {tally}")
    for r in sorted(result, key=lambda r: r["gap"]):
        print(f"  {r['tool']:16s} n={r['n']:3d} gap {r['gap']:+.3f} [{r['lo']:+.3f},{r['hi']:+.3f}]  {r['verdict']}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
