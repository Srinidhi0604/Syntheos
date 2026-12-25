"""Regression diff: legacy scored.json (score_s669.py) vs score.py JSONL. Exit 1 on any difference.

Usage: python compare_scored.py <old.json> <new.jsonl>
Compares every key of every record exactly (floats by equality, not tolerance), ignoring only
the new `meta` key and record order.
"""
import json
import sys

old = {r["variant"]: r for r in json.load(open(sys.argv[1]))["scored"]}
new = {}
for line in open(sys.argv[2]):
    r = json.loads(line)
    r.pop("meta", None)
    new[r["variant"]] = r
bad = [v for v in old if v not in new or old[v] != new[v]]
extra = [v for v in new if v not in old]
print(f"old {len(old)}, new {len(new)}, differing {len(bad)}, only-in-new {len(extra)}")
for v in bad[:5]:
    a, b = old[v], new.get(v)
    print(" ", v, [k for k in a if b is None or a[k] != b.get(k)][:6])
sys.exit(1 if bad or extra or len(old) != len(new) else 0)
