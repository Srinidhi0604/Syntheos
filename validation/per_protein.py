"""Is the pooled correlation broad skill, or a few chains carrying it?

Usage: python per_protein.py <out_dir>   (reads s669_table.json, writes per_protein.json)

Per-chain Spearman for the cold model, only for chains with at least MIN_VARIANTS variants: a rho on three points is
noise. Chains below the cut are counted and reported, not hidden.
"""
import json
import os
import sys
from collections import defaultdict

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stats import spearman  # noqa: E402

MIN_VARIANTS = 10


def main(out_dir):
    rows = json.load(open(os.path.join(out_dir, "s669_table.json")))["rows"]
    by = defaultdict(list)
    for r in rows:
        by[r["protein"]].append(r)
    kept = []
    for protein, rs in sorted(by.items()):
        if len(rs) >= MIN_VARIANTS:
            kept.append({"protein": protein, "n": len(rs),
                         "rho": round(float(spearman(np.array([r["cold"] for r in rs]), np.array([r["y"] for r in rs]))), 6)})
    kept.sort(key=lambda r: r["rho"])
    rhos = np.array([r["rho"] for r in kept])
    covered = sum(r["n"] for r in kept)
    result = {"min_variants": MIN_VARIANTS, "chains_total": len(by), "chains_shown": len(kept),
              "variants_total": len(rows), "variants_shown": covered, "chains": kept,
              "median_rho": round(float(np.median(rhos)), 6), "positive": int((rhos > 0).sum()),
              "note": f"only chains with at least {MIN_VARIANTS} variants are scored; the rest are too small for a correlation to mean anything"}
    json.dump(result, open(os.path.join(out_dir, "per_protein.json"), "w"), indent=1, sort_keys=True)
    print(f"{len(kept)} of {len(by)} chains have >= {MIN_VARIANTS} variants ({covered} of {len(rows)} variants); "
          f"median rho {result['median_rho']:+.3f}, {result['positive']} of {len(kept)} positive")
    for r in kept:
        print(f"  {r['protein']:8s} n={r['n']:3d} rho {r['rho']:+.3f}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
