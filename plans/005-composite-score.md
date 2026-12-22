# 005 — `composite_score` must rank on the metrics it claims to

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** M · **Risk:** medium (the weights are a product decision)
- **Confidence:** HIGH

## Why this matters

`benchmarks.py:53-55` is the entire scoring function:

```python
def composite_score(metrics):
    value = 70 - metrics["ddG_kcal_mol"] * 15 + metrics["blosum62_score"] * 4
    return int(min(100, max(0, value)))
```

It reads **two** of the seven keys the engine computes. `benchmarks.py:235-243` builds:

```python
metrics = {
    "ddG_kcal_mol": round(ddg, 2),
    "predicted_dTm_C": delta_tm,
    "salt_bridge_delta": int(salt_bridge),
    "solubility_score": solubility,
    "blosum62_score": evolution["blosum62_score"],
    "secondary_structure_compatible": evolution["secondary_structure_compatible"],
    "active_site_clearance_A": None if active_site_dist_A is None else round(float(active_site_dist_A), 1),
}
```

So `predicted_dTm_C`, `salt_bridge_delta`, `solubility_score`,
`secondary_structure_compatible` and `active_site_clearance_A` are all computed, stored,
and described to the judge as the ranking basis (`agnes_judge.py:18-20,41`) — and
contribute nothing.

This is not cosmetic. `composite_score_100` is the **sole sort key**:

```python
pipeline.py:402:  scorecards.sort(key=lambda c: c["composite_score_100"], reverse=True)
```

and that ordering produces `ranked_candidates` (`pipeline.py:472-480`) and decides which
five candidates reach the behavioral pipeline (`scorecards[:limit]`, `limit=5`). So a
**thermostability** tool ranks and truncates its candidate list without ever consulting
predicted ΔTm — the quantity the user came for.

## Scope

**In scope:** `benchmarks.py` — `composite_score` and a new weights constant beside it.
Possibly `agnes_judge.py`'s prompt wording if it misdescribes the formula.

**Out of scope:**
- `pipeline.py`. The sort call is correct; only the function it sorts by is wrong.
- The individual metric computations. Each is assumed right; this plan only combines them.
- Changing `limit=5`, or the behavioral pipeline's selection logic.
- `pipeline.py`'s own `LocalPhysicsEngine` — plan 004.

## This plan needs a product decision before step 2

The weights are not a bug with one right answer. Step 1 is mechanical and safe; step 2
needs the owner. Do step 1, then **stop and ask** if you do not have an answer.

## Steps

### 1. Make the current behaviour explicit and tested, before changing it

Add a module-level constant documenting what is and is not weighted, so the gap is
visible in the source rather than inferable only by cross-referencing:

```python
# Weights for composite_score. A metric at 0.0 is computed and reported but does NOT
# affect ranking. See plans/005 — the zeros are the open product question, not an oversight.
COMPOSITE_WEIGHTS = {
    "ddG_kcal_mol": -15.0,
    "blosum62_score": 4.0,
    "predicted_dTm_C": 0.0,
    "salt_bridge_delta": 0.0,
    "solubility_score": 0.0,
    "secondary_structure_compatible": 0.0,
    "active_site_clearance_A": 0.0,
}
COMPOSITE_BASE = 70
```

Rewrite `composite_score` to read the table, preserving today's arithmetic exactly:

```python
def composite_score(metrics):
    value = COMPOSITE_BASE
    for name, weight in COMPOSITE_WEIGHTS.items():
        if weight == 0.0:
            continue
        measured = metrics.get(name)
        if measured is None:
            continue
        value += float(measured) * weight
    return int(min(100, max(0, value)))
```

Note two behaviour changes this introduces deliberately, both fixes:
- `metrics.get(name)` instead of `metrics[name]` — a missing key no longer raises.
- `measured is None` is skipped — `active_site_clearance_A` is legitimately `None`
  (`benchmarks.py:242`) and would currently raise if it were ever weighted.

Prove the refactor is behaviour-preserving before going further:

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
python3 -c "
from benchmarks import composite_score
cases=[{'ddG_kcal_mol':0.0,'blosum62_score':0},{'ddG_kcal_mol':1.5,'blosum62_score':2},
       {'ddG_kcal_mol':-2.0,'blosum62_score':-3},{'ddG_kcal_mol':10.0,'blosum62_score':11}]
for c in cases:
    expected=int(min(100,max(0,70-c['ddG_kcal_mol']*15+c['blosum62_score']*4)))
    got=composite_score(dict(c, predicted_dTm_C=5.0, solubility_score=3, salt_bridge_delta=1,
                             secondary_structure_compatible=True, active_site_clearance_A=None))
    assert got==expected, (c, got, expected)
print('refactor is behaviour-preserving over', len(cases), 'cases')
"
```

**Commit this separately.** A reviewable "no behaviour change" commit before a weights
change is worth the extra step: it makes step 2's diff purely about the product decision.

### 2. Set the weights — needs the owner's answer

Put this question to the owner, with the evidence above:

> `composite_score` currently ranks candidates on ddG and BLOSUM62 only. ΔTm, salt
> bridges, solubility, secondary-structure compatibility and active-site clearance are
> computed and shown but do not affect which candidates are ranked top or which five go
> to the behavioral pipeline. For a stability tool, should ΔTm carry weight — and how
> much relative to ddG?

Two defensible answers, both fine to implement:

- **(i) ΔTm leads.** It is the quantity the product is named for. A starting point worth
  proposing: `predicted_dTm_C: +2.0`, keep `ddG_kcal_mol: -15.0` as the stability-penalty
  term, add `solubility_score: +1.0` and `salt_bridge_delta: +1.5`, and treat
  `secondary_structure_compatible: False` as a flat penalty rather than a weight.
  `active_site_clearance_A` should stay at 0.0 — it is a *gate*, not a score, and
  `pipeline.py`'s `PASSED`/`REJECTED` already enforces it.
- **(ii) Keep it as-is and rename.** If ddG+BLOSUM is genuinely the intended ranking, then
  `composite_score_100` is misnamed and the judge prompt misdescribes it. Rename the field
  to something honest (`stability_conservation_score_100`) and fix
  `agnes_judge.py:18-20,41` to stop claiming the others are the basis.

Whichever is chosen, recalibrate `COMPOSITE_BASE` so typical scores still span a useful
part of 0–100 rather than saturating at the clamp — check against real candidates in step 3.

**ESCAPE HATCH.** If you cannot get an answer, complete step 1, leave the zeros, and
report that step 2 is blocked. Do **not** invent weights. Silently reweighting a
scientific ranking is worse than leaving a documented gap.

### 3. Check the score still discriminates

Whatever weights land, confirm the output is not saturated at 0 or 100 for realistic
inputs — a clamped score is as useless as an unweighted one:

```bash
python3 -c "
from benchmarks import composite_score
import itertools
rows=[]
for ddg in (-1.0, 0.0, 1.0, 2.5, 4.0):
    for tm in (-5.0, 0.0, 3.0, 8.0):
        rows.append(composite_score({'ddG_kcal_mol':ddg,'blosum62_score':1,'predicted_dTm_C':tm,
            'salt_bridge_delta':0,'solubility_score':0,'secondary_structure_compatible':True,
            'active_site_clearance_A':None}))
print('distinct scores:',len(set(rows)),'min',min(rows),'max',max(rows))
assert len(set(rows))>=6, 'score does not discriminate across a realistic input grid'
assert not all(r in (0,100) for r in rows), 'score is saturated at the clamp'
print('score discriminates')
"
```

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# Every computed metric appears in the weights table, weighted or explicitly zero:
python3 -c "
from benchmarks import COMPOSITE_WEIGHTS
engine_keys={'ddG_kcal_mol','predicted_dTm_C','salt_bridge_delta','solubility_score',
             'blosum62_score','secondary_structure_compatible','active_site_clearance_A'}
missing=engine_keys-set(COMPOSITE_WEIGHTS)
assert not missing, f'metrics absent from the weights table: {missing}'
print('all 7 engine metrics are accounted for')
print('weighted:', sorted(k for k,v in COMPOSITE_WEIGHTS.items() if v))
print('deliberately unweighted:', sorted(k for k,v in COMPOSITE_WEIGHTS.items() if not v))
"

# A missing or None metric no longer raises:
python3 -c "
from benchmarks import composite_score
composite_score({'ddG_kcal_mol':1.0,'blosum62_score':1})            # missing keys
composite_score({'ddG_kcal_mol':1.0,'blosum62_score':1,'active_site_clearance_A':None})
print('tolerates missing and None metrics')
"

# Java side and pipeline sort untouched:
git diff --name-only | grep -E '^(src/|pipeline\.py)' | wc -l   # => 0
```

Plus: the step-1 behaviour-preservation assertion passes **before** step 2 is applied, and
the step-3 discrimination assertion passes after. Report both outputs, and state in the
report which of (i) / (ii) the owner chose — or that step 2 was left blocked.

## Test plan

No Python test suite exists; the inline assertions above are the tests. If one is added
later, port exactly these three: behaviour-preservation over the old formula, tolerance of
missing/`None` metrics, and discrimination across an input grid.

Do **not** write a test that pins specific score values for specific mutations. The
weights are a product decision and will change again; pinning them makes a future
recalibration look like a regression.

## Maintenance note

- `COMPOSITE_WEIGHTS` is now the single place the ranking is decided. Any new metric added
  to `benchmarks.py:235-243` must be added here too, even at 0.0 — the done-criteria
  assertion enforces that, so keep it.
- `agnes_judge.py:18-20,41` describes the ranking basis to the model in prose. If the
  weights change, that prose is now wrong. They are two halves of one statement.
- Watch in review: a PR that adds a metric to the engine and not to the table. It will
  trip the assertion, which is the intended outcome.

## If something unexpected is true, stop

- If the step-1 behaviour-preservation check fails, the refactor changed arithmetic. Fix
  the refactor, do not adjust the expectation.
- If `composite_score` turns out to be called anywhere with a metrics dict this plan did
  not anticipate (grep for it), read that call site before changing the signature's
  tolerance.
- If the owner's answer implies the *gate* semantics should change (e.g. active-site
  clearance should score rather than gate), stop — that touches `pipeline.py`'s
  PASSED/REJECTED logic and belongs in its own plan.
