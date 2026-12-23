# 004 — Design pipeline: the metrics contract is broken three ways

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** S · **Risk:** low (but it changes published benchmark numbers)
- **Confidence:** HIGH

## Why this matters

Three defects in `pipeline.py` share one root cause: `evaluate()`'s return value has no
enforced shape, so `metrics` is sometimes absent, sometimes carries `Infinity`, and
sometimes carries a value no caller can interpret.

### (a) `POST /api/v1/design` returns HTTP 500 on its own documented default

`main.py:25` defaults the request field to an empty list:

```python
protected_sites: list[int] = Field(default_factory=list)
```

`main.py:57` passes it through as `catalytic_sites=request.protected_sites`. Then
`pipeline.py:93-101`:

```python
min_cat_dist = float("inf")
for cat_num in catalytic_sites:
    ...
if min_cat_dist <= 6.0:
```

With no catalytic sites the loop never runs, nothing replaces the sentinel, and
`pipeline.py:142` emits it:

```python
"active_site_dist_A": round(float(min_cat_dist), 2),
```

FastAPI's `JSONResponse.render` serialises with `allow_nan=False`, which raises. Verified
on the stdlib directly:

```
>>> json.dumps({'v': float('inf')}, allow_nan=False)
ValueError: Out of range float values are not JSON compliant: inf
```

So the endpoint 500s **after** paying for the entire multi-round design run. And
`main.py:44-47`'s `_save` uses plain `json.dump`, whose `allow_nan` defaults to `True`:

```
>>> json.dumps({'active_site_dist_A': round(float('inf'), 2)})
'{"active_site_dist_A": Infinity}'
```

— so every persisted run file on disk is non-standard JSON that `JSON.parse` and Jackson
both reject.

### (b) A missing SASA value is reported as a residue number

`pipeline.py:116` indexes freesasa output unguarded:

```python
sasa_val = self.residue_areas[chain_id][str(res_num)].total
```

freesasa does not report an area for every residue (altlocs, modified residues, numbering
the parser and freesasa disagree on). The resulting `KeyError` is caught by the blanket
handler at `pipeline.py:358-365`:

```python
except Exception as exc:
    result = {"mutation": f"?{res_num}->{mut_res3}", "status": "REJECTED", "reasons": [str(exc)]}
```

so the proposal is rejected with `reasons: ["'37'"]` — a bare residue number presented as
a biophysical reason, which is then fed back to the model as a rejection log to "learn
from". Structurally valid mutations are discarded with no diagnosable cause.

The sibling engine already does this correctly, `benchmarks.py:110-116`:

```python
chain_areas = self.residue_areas.get(chain_id)
if not chain_areas: return None
area = chain_areas.get(str(res_num))
if area is None: return None
```

### (c) The headline safety rate is measured over the wrong denominator

`pipeline.py:244-252`:

```python
def _safety_rate(results):
    scored = [r for r in results if r.get("metrics", {}).get("active_site_dist_A") is not None]
    ...
    safe = [r for r in scored if r["metrics"]["active_site_dist_A"] > 6.0 and r.get("interface_contacts") == 0]
    return round(100.0 * len(safe) / len(scored), 1)
```

`evaluate` returns `REJECTED` **with no `metrics` key** for an invalid amino-acid code
(`:77-82`), a non-existent residue (`:86`), and every exception path (`:358-365`). All of
those drop out of `scored`, so `round_1_raw_llm_pct` — the "raw LLM safety rate" the suite
reports and compares against the Syntheos-gated rate — is computed only over proposals the
model already got structurally right. It systematically overstates raw-model safety.
`_pass_rate` (`:255-259`) uses the full `results` list, so two benchmarks in the same
report use different denominators.

Defect (a) compounds this: while `min_cat_dist` is `inf`, `inf > 6.0` is trivially true,
so every candidate that *does* carry metrics counts as safe on that criterion.

Secondary: `r.get("interface_contacts") == 0` is `None == 0` → `False` whenever
`engine.interface_contacts` threw, counting that candidate as unsafe rather than unknown.

## Scope

**In scope:** `pipeline.py` (`evaluate`, `_safety_rate`), `main.py` (`_save` only).

**Out of scope:**
- `composite_score` — plan 005.
- `main.py`'s CORS block and the Agnes key lookups — plan 003. Land 004 before 003 or
  expect a conflict in `pipeline.py`.
- `pdb_id` validation (`pipeline.py:29`) — MEDIUM confidence, deliberately unplanned.
- `benchmarks.py`'s own engine. It is the reference for the fix, not the target.
- Re-running or republishing any historical benchmark numbers.

## Steps

### 1. Make "no catalytic sites supplied" mean `None`, not `inf`

In `evaluate`, after the catalytic-site loop, convert the sentinel before it reaches
`metrics`:

```python
active_site_dist = None if min_cat_dist == float("inf") else round(float(min_cat_dist), 2)
```

and use `active_site_dist` at `pipeline.py:142`. `None` is already the established
convention for "not measurable" in this codebase — `benchmarks.py:242` does exactly this
for the same quantity (`"active_site_clearance_A": None if active_site_dist_A is None else ...`).

Keep the `if min_cat_dist <= 6.0` breach check as-is; `inf <= 6.0` is correctly `False`.

### 2. Guard the freesasa lookup, matching the sibling engine

Replace `pipeline.py:116` with the `benchmarks.py:110-116` pattern. When the area is
unavailable, do **not** raise and do not silently substitute a number — return a rejection
whose reason a human can act on, e.g.
`f"No solvent-accessible-surface value for residue {res_num} in chain {chain_id}; the structure may use non-standard numbering."`
and include a `metrics` key (see step 3).

### 3. Give every `evaluate` return path a `metrics` key

This is the structural fix the other two depend on. Every early return in `evaluate`
(`:77-82`, `:86`, the new step-2 path) must carry `metrics` with the same keys as the
success path, each set to `None` where unknown. Also give `:86` a `"mutation"` key — it is
currently the one return without one.

Define the empty shape once, near the top of the class, and spread it:

```python
_UNKNOWN_METRICS = {"active_site_dist_A": None, "rsa": None, "neighbor_count": None, "delta_vol_A3": None}
# then, in each early return:  "metrics": dict(_UNKNOWN_METRICS),
```

Match the success path's actual key list rather than copying the four above verbatim —
read `pipeline.py:141-147` and use exactly those keys.

### 4. Fix `_safety_rate`'s denominator and its tri-state

With step 3 done, every result has `metrics`, so `scored` must stop meaning "has metrics"
and start meaning "we could actually measure this one". Make the three states explicit:

```python
def _safety_rate(results):
    """Share of proposals that are active-site safe, over every proposal the model made.
    A proposal we could not measure counts as unsafe, not as absent: excluding it would
    flatter the model by dropping exactly the cases it got wrong."""
    if not results:
        return None
    safe = [
        r for r in results
        if (r.get("metrics") or {}).get("active_site_dist_A") is not None
        and r["metrics"]["active_site_dist_A"] > 6.0
        and r.get("interface_contacts") == 0
    ]
    return round(100.0 * len(safe) / len(results), 1)
```

`_pass_rate` already divides by the full list, so the two benchmarks now agree.

**This changes published numbers.** The reported raw-LLM safety rate will drop. That is
the point of the fix — say so explicitly in the report, with the before/after figures from
step 6.

### 5. Stop writing non-compliant JSON to disk

In `main.py`'s `_save`, pass `allow_nan=False` so a future sentinel leak fails loudly at
the write rather than producing a file nothing can parse:

```python
json.dump(run, handle, indent=2, allow_nan=False)
```

### 6. Record the before/after

Before changing anything, capture the current numbers so the report can state the delta:

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
grep -o '"round_1_raw_llm_pct":[^,]*' data/design-runs/*.json 2>/dev/null | head
```

If `data/design-runs/` is empty (it is gitignored), note that no historical runs were
available to compare and move on.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# No sentinel can reach the response or the file:
grep -n 'float("inf")' pipeline.py        # => only the loop-initialising line
grep -n 'allow_nan=False' main.py         # => 1 line, inside _save

# Every evaluate() return carries metrics. Count returns vs metrics keys by eye:
python3 -c "
import ast,sys
src=open('pipeline.py').read()
tree=ast.parse(src)
fn=[n for n in ast.walk(tree) if isinstance(n,ast.FunctionDef) and n.name=='evaluate'][0]
rets=[n for n in ast.walk(fn) if isinstance(n,ast.Return) and isinstance(n.value,ast.Dict)]
bad=[r.lineno for r in rets if not any(isinstance(k,ast.Constant) and k.value=='metrics' for k in r.value.keys)]
print('returns:',len(rets),'without metrics:',bad)
assert not bad, f'returns without a metrics key at lines {bad}'
print('every evaluate() dict-return carries metrics')
"

# The reachable Infinity path is gone — this must now serialise:
python3 -c "
import json
from pipeline import LocalPhysicsEngine  # import only; no structure needed
print('import ok')
"
```

Then the behavioural check that defines this plan — a design request with no
`protected_sites` must return 200, not 500:

```bash
# In one shell: uvicorn main:app --port 8000
curl -s -o /tmp/syn-design.json -w '%{http_code}\n' -X POST \
  -H 'Content-Type: application/json' \
  -d '{"pdb_id":"1CRN","rounds":1,"use_judge":false}' \
  http://127.0.0.1:8000/api/v1/design
# => 200

python3 -c "
import json; d=json.load(open('/tmp/syn-design.json'))
print('parsed ok; keys:', sorted(d)[:6])
"
# => parses. Before this plan it was 500, or a body json.loads refused.

# And the persisted file is valid JSON:
python3 -c "
import glob,json
for f in glob.glob('data/design-runs/*.json'):
    json.load(open(f))
print('all persisted runs parse')
"
```

## Test plan

There is no Python test suite and this plan should not create one. The `python3 -c`
assertions above are the tests; run them and paste the output.

Three cases the report must state results for, because they are the three defects:
1. `POST /api/v1/design` with `protected_sites` omitted → 200, body parses.
2. A proposal at a residue freesasa has no area for → rejected with a sentence, not a bare
   number. If you cannot construct one, say so rather than claiming it works.
3. `_safety_rate` over a results list containing one metric-less rejection → the rejection
   is counted in the denominator. Check by calling `_safety_rate` directly with a
   hand-built list.

## Maintenance note

- Step 3's "every return has `metrics`" is the invariant the other two fixes rest on. If a
  future contributor adds a new early return to `evaluate` without it, `_safety_rate`
  silently goes back to flattering the model. The AST assertion in the done-criteria is
  cheap to keep as a permanent check — consider moving it into `tools/`.
- `benchmarks.py` and `pipeline.py` contain two engines that disagree on the unknown-RSA
  default (`benchmarks.py:144` returns ddG 0.0; `:159,176,200` treat unknown RSA as fully
  buried). This plan does not reconcile them. Plan 019 should.
- Watch in review: any new `float("inf")`, `float("nan")` or bare sentinel in a dict that
  reaches a response.

## If something unexpected is true, stop

- If `curl` with `protected_sites` omitted already returns 200 at `1a09731`, stop — the
  installed FastAPI serialises `inf` instead of raising, which means the live symptom is
  the corrupt-JSON half, not the 500. Report which, and keep the fix.
- If adding `metrics` to the early returns breaks a consumer that tests `"metrics" in r`
  to detect failures, do not revert — report the consumer. `status` is the correct field
  for that test and the consumer should use it.
- If the published safety rate drops by more than ~30 points, stop and report the figure
  before committing. A drop that large is correct but the owner must see it first.
