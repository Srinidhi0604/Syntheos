# 003 — Python service: close the CORS wildcard, unify the Agnes key name

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 1 · **Effort:** S · **Risk:** low · **Confidence:** HIGH

## Why this matters

**(a) Any website the researcher visits can drive the benchmark service.**
`main.py:13-18`:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("SYNTHEOS_BENCHMARK_ORIGINS", "*").split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
```

The default is `*`. This is materially worse than "the port has no authentication".
Because the service has no auth at all, there are no credentials for the browser to
withhold, so a wildcard origin lets **any** third-party page both send cross-origin
GET/POST *and read the responses*. From a visited web page an attacker can:

- `GET /api/v1/design` — enumerate every design run
- `GET /api/v1/design/{run_id}` — read full run contents, including the LLM reasoning
- `POST /api/v1/design` — start arbitrary multi-round runs, burning the Agnes quota

The browser is pointed at this service by `BenchmarkPageController.java:11-13`, which
defaults to `http://localhost:8000`. That single origin is all the service ever needs
to accept.

**(b) Python and Java disagree on the Agnes key's name, so half the pipeline silently
disables.** The project's own launcher, `tools/start-agnes.ps1:12`, sets
**`AGNES_API_KEY`** — and so does the entire Java side (`AgnesApi.java:11`,
`AiProvider.java:32`). But three Python call sites accept only `AGNES_AI_API_KEY`:

```python
agnes_judge.py:93:     api_key = api_key or os.environ.get("AGNES_AI_API_KEY")
agnes_judge.py:95:         raise ValueError("AGNES_AI_API_KEY is not set")
pipeline.py:159:       self.api_key = api_key or os.environ.get("AGNES_AI_API_KEY")
pipeline.py:305:       runner = ComputeBenchmarkPipeline(os.environ.get("AGNES_AI_API_KEY"), ctx["pdb_file"])
```

while `compute_benchmark_pipeline.py:35-36` hedges and accepts either. So a user who
follows the documented start script gets a working Java side and a half-broken Python
side: the judge raises `ValueError`, which `run_design` converts into
`verdicts = {"status":"unavailable", ...}` (`pipeline.py:408-409`) and surfaces as an
empty `ranked_verdicts` — not as a configuration error. The run completes, looking fine,
with its AI stages off.

The launcher and the Java side settle which name is canonical: **`AGNES_API_KEY`**.

## Scope

**In scope:** `main.py` (CORS block only), `agnes_judge.py`, `pipeline.py` (the two key
lookups only), `compute_benchmark_pipeline.py`, `README.md` configuration table.

**Out of scope:**
- `pipeline.py` metrics logic — that is plan 004, which edits nearby lines. If both plans
  run, land 004 first or expect a conflict around `pipeline.py`.
- Adding authentication to the Python service. Out of scope and a larger decision.
- `pdb_id` validation in `pipeline.py:29` — a real path-traversal concern, but it was
  rated MEDIUM confidence and is deliberately not planned here.
- Renaming the Java-side variable. Java already uses the canonical name.

## Steps

### 1. Default the CORS origin to the one caller that exists

In `main.py`, change the default from `"*"` to the app's own origin:

```python
_DEFAULT_ORIGINS = "http://localhost:8080,http://127.0.0.1:8080"
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("SYNTHEOS_BENCHMARK_ORIGINS", _DEFAULT_ORIGINS).split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
```

Keep the env var: an operator who genuinely needs another origin can still set it, and
setting it is then a deliberate act rather than the default.

Do **not** add `allow_credentials=True`. The service has no cookies or auth headers, and
adding it would forbid the wildcard an operator may still legitimately configure.

### 2. Make every Agnes key lookup accept the canonical name

Add one helper and use it at all three Python sites. Put it in
`compute_benchmark_pipeline.py` next to the existing hedged lookup, or in a small shared
module if you prefer — but do not duplicate the logic a fourth time:

```python
def agnes_api_key(explicit=None):
    """The Agnes key. AGNES_API_KEY is canonical (it is what tools/start-agnes.ps1 and
    the Java side use); AGNES_AI_API_KEY is accepted for older local setups."""
    return explicit or os.environ.get("AGNES_API_KEY") or os.environ.get("AGNES_AI_API_KEY")
```

Then:
- `agnes_judge.py:93` → `api_key = agnes_api_key(api_key)`
- `agnes_judge.py:95` → raise `ValueError("Set AGNES_API_KEY (or AGNES_AI_API_KEY) to use the Agnes judge")`
- `pipeline.py:159` → `self.api_key = agnes_api_key(api_key)`
- `pipeline.py:305` → `ComputeBenchmarkPipeline(agnes_api_key(), ctx["pdb_file"])`
- `compute_benchmark_pipeline.py:33-38` → collapse the existing `or` chain into the helper

Put `AGNES_API_KEY` **first** in the chain so the canonical name wins when both are set.

### 3. Make a missing key visible instead of silent

`pipeline.py:408-409` turns the judge's `ValueError` into
`verdicts = {"status":"unavailable", "reason": ...}`. That is reasonable behaviour — the
run should not die because the judge is unconfigured — but the reason must name the
variable. Confirm that the `reason` field carries the exception's message through to the
response, and if it does not, make it do so. A run that completes with AI stages off
should say which env var to set.

Do not change this into a hard failure. Degrading is the documented design.

### 4. Document it once

In `README.md`'s configuration section, record that `AGNES_API_KEY` is the name to set,
that `AGNES_AI_API_KEY` is a deprecated alias, and that
`SYNTHEOS_BENCHMARK_ORIGINS` now defaults to localhost rather than `*`.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# CORS no longer defaults to a wildcard anywhere:
grep -n '"\*"' main.py                  # => no line inside the add_middleware call
grep -c 'localhost:8080' main.py        # => at least 1

# Exactly one place decides the key name, and it prefers the canonical one:
grep -rn 'AGNES_AI_API_KEY' --include=*.py . | grep -v graphify-out | wc -l
# => 1  (only inside agnes_api_key's fallback chain)
grep -rn 'os.environ.get("AGNES' --include=*.py . | grep -v graphify-out | wc -l
# => 2  (the two lookups inside the helper, nowhere else)

# Both names still work, canonical wins:
python3 -c "
import os, importlib
os.environ['AGNES_API_KEY']='canonical'
os.environ['AGNES_AI_API_KEY']='legacy'
m=importlib.import_module('compute_benchmark_pipeline')
assert m.agnes_api_key()=='canonical', m.agnes_api_key()
del os.environ['AGNES_API_KEY']
assert m.agnes_api_key()=='legacy'
del os.environ['AGNES_AI_API_KEY']
assert m.agnes_api_key() is None
print('key resolution OK')
"

# Java side untouched:
git diff --name-only -- src/ | wc -l    # => 0
```

Then confirm the CORS default actually bites, with the service running:

```bash
# In one shell: uvicorn main:app --port 8000
curl -s -o /dev/null -w '%{http_code} ' -H 'Origin: https://evil.example' \
  -X OPTIONS -H 'Access-Control-Request-Method: POST' http://127.0.0.1:8000/api/v1/design
# => the response must NOT carry access-control-allow-origin: https://evil.example
curl -si -H 'Origin: http://localhost:8080' -X OPTIONS \
  -H 'Access-Control-Request-Method: POST' http://127.0.0.1:8000/api/v1/design | grep -i access-control-allow-origin
# => access-control-allow-origin: http://localhost:8080
```

## Test plan

There is no Python test suite in this repo and this plan should not create one — that is
a larger decision. The `python3 -c` assertion in the done-criteria is the test for the key
helper, and the two `curl` calls are the test for CORS. Record both outputs in the report.

If a Python test suite is later added, the first two cases to port are exactly these: the
key-precedence table, and a rejected cross-origin preflight.

## Maintenance note

- `BenchmarkPageController.java:11-13` passes `SYNTHEOS_BENCHMARK_API` to the template.
  If that default ever changes from `http://localhost:8000`, the CORS default here must
  change with it — they are two halves of one configuration.
- Watch in review: any reintroduction of `allow_origins=["*"]`, including "temporarily
  for debugging". With no auth on the service, the wildcard is the whole vulnerability.
- The deprecated `AGNES_AI_API_KEY` alias can be removed once no local setup depends on
  it. Leave a dated note rather than removing it in this change.

## If something unexpected is true, stop

- If `main.py` turns out to have auth middleware this plan did not see, stop — the
  `allow_credentials` advice above is wrong in that case and needs rethinking.
- If any Python caller passes an Agnes key positionally in a way the helper's signature
  breaks, do not change the call's semantics to fit; report it.
- If tightening CORS breaks the benchmarks page in the browser, the page is being served
  from an origin this plan did not predict. Report the actual `Origin` header rather than
  widening the default back to `*`.
