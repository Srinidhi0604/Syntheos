"""Stratified benchmark sample: family x fold class x length band x direction.

Usage: python sample.py <scored.jsonl> <seqs.json> <out.json> [--per-stratum K] [--seed S]

Fixed seed; every draw is recorded with its stratum and reason. Each drawn variant carries a
design weight (stratum size / drawn) so estimates can be corrected for the sampling design.
Family = 30% identity cluster here (Pfam once frame.py is available); fold class = DSSP-like
class from the scorecard (H/E/other); length band from the chain sequence; direction = sign
of the measured value. Strata with no candidates are listed, not silently dropped.
"""
import json
import sys

import numpy as np

from models import load


def band(n):
    return "<150" if n < 150 else "150-300" if n < 300 else ">=300"


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    opt = lambda n, d: int(argv[argv.index(n) + 1]) if n in argv else d  # noqa: E731
    K, seed = opt("--per-stratum", 2), opt("--seed", 0)
    d = load(pos[0], pos[1])
    seqs = {k: v["seq"] for k, v in json.load(open(pos[1]))["proteins"].items()}
    strata = {}
    for i, r in enumerate(d["rows"]):
        ss = r["diagnostics"].get("secondary_structure") or "-"
        key = (f"fam{d['group'][i]}", {"H": "helix", "E": "strand"}.get(ss, "other"),
               band(len(seqs[d["protein"][i]])), "stabilizing" if d["y"][i] > 0 else "destabilizing")
        strata.setdefault(key, []).append(i)
    rng = np.random.default_rng(seed)
    draws = []
    for key in sorted(strata):
        idx = strata[key]
        take = sorted(rng.choice(idx, size=min(K, len(idx)), replace=False).tolist())
        for i in take:
            draws.append({"variant": d["rows"][i]["variant"], "stratum": "|".join(key),
                          "reason": f"drew {len(take)} of {len(idx)} in stratum, seed {seed}",
                          "design_weight": len(idx) / len(take)})
    json.dump({"seed": seed, "per_stratum": K, "n_pool": len(d["rows"]), "n_strata": len(strata),
               "n_drawn": len(draws), "draws": draws}, open(pos[2], "w"), indent=1)
    print(f"pool {len(d['rows'])}, {len(strata)} non-empty strata, drew {len(draws)} (K={K}, seed {seed})")


if __name__ == "__main__":
    main(sys.argv[1:])
