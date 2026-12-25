# 037 — `pdb_id` reaches a file path unvalidated, and `rounds` has no ceiling

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 2 · **Effort:** S · **Risk:** low · **Confidence:** HIGH
- **Audit finding:** 21

## Why this matters

`DesignRequest` (`main.py:22-28`) accepts six fields and validates none of them:

```python
class DesignRequest(BaseModel):
    pdb_id: str
    chain_id: str = "A"
    goal: str = ""
    protected_sites: list[int] = Field(default_factory=list)
    rounds: int = 3
    use_judge: bool = True
```

Pydantic checks that `pdb_id` is a string and `rounds` is an integer. Nothing checks what is
*in* them. Both then travel straight into `run_design` (`main.py:52-61`) and on to
`InputProcessor.fetch_and_prepare` (`pipeline.py:49-56`):

```python
pdb_id = pdb_id.upper()
cache_dir = cache_dir or os.path.join(tempfile.gettempdir(), "syntheos-pdb")
pdb_file = os.path.join(cache_dir, f"{pdb_id}.pdb")
resp = requests.get(RCSB_URL.format(pdb_id=pdb_id), timeout=60)
resp.raise_for_status()
with open(pdb_file, "w") as handle:
    handle.write(resp.text)
```

### (a) `pdb_id` is concatenated into a path and a URL

`os.path.join(cache_dir, f"{pdb_id}.pdb")` with `pdb_id` of `../../../../tmp/evil` resolves
outside the cache directory, and the file is opened for **writing**. An absolute value is
worse: `os.path.join` discards everything before an absolute component, so a `pdb_id`
starting with `/` writes wherever it points. The content written is a response body from
`files.rcsb.org`, so this is not arbitrary content — but it is an arbitrary *path*, chosen
by the caller, written to by the server process.

The same value goes into `RCSB_URL.format(pdb_id=pdb_id)`. `RCSB_URL` is
`https://files.rcsb.org/download/{pdb_id}.pdb`, so a value containing `../` or a query
character manipulates the outbound request too.

Contrast `_run_path` (`main.py:31-33`), where the author **did** think about this:

```python
def _run_path(run_id):
    if not run_id or any(sep in run_id for sep in ("..", "/", "\\")):
        raise HTTPException(status_code=400, detail="invalid run_id")
```

So the pattern and the intent exist in the same file, 15 lines above the model that omits it.
A real PDB ID is four characters, `[0-9][A-Za-z0-9]{3}` — one of the most constrainable
inputs imaginable.

### (b) `rounds` has no ceiling, and each round is a model call

`run_design(..., rounds=3, ...)` loops `for round_num in range(1, rounds + 1)` and calls
`agent.poll_proposals(...)` once per round, each an HTTP request to the Agnes gateway, each
followed by physics evaluation of every proposal. `rounds` arrives from the request body.

`rounds: 100000` is a single POST that ties up a worker, spends the API budget, and keeps
spending it — the loop's only early exits are no proposals returned, an exception, or
`len(passing) >= min_candidates`. There is no timeout on the endpoint. A negative or zero
value is also unhandled: `range(1, 1)` is empty, so `rounds: 0` silently produces a run with
no proposals and `rounds_run: 0`, which the page will render as a finished design.

`protected_sites` is unbounded too — a list of integers that feeds the catalytic-site loop in
`LocalPhysicsEngine.evaluate`, which iterates every site against every atom of the target
residue.

### How exposed is this?

Honestly: not very, today. The worker binds `0.0.0.0` inside Compose but is not published to
the host (`compose.yaml` publishes only the gateway, on `127.0.0.1`), and the gateway proxies
`/api/v1/` to it. Run standalone, uvicorn binds `127.0.0.1` by default, as the README says.

So this is not a remote-attacker story. It is an input-validation story: the service accepts
values it cannot handle, from a browser page the user already has open, and the failure modes
are a file written outside its directory and an unbounded spend. Fix it because it is four
lines of Pydantic, not because someone is about to exploit it.

## Scope

**In scope:** `main.py` (`DesignRequest` and, if needed, `create_design`), and
`pipeline.py:49-56` for a defence-in-depth check at the point of use.

**Out of scope:**
- Authentication or rate limiting on the service. Larger, and not this.
- `_run_path`, which already validates. Do not "unify" the two styles in this plan; just do not contradict it.
- The CORS allow-list (`main.py:14-18`), which is a separate control and is already configurable.
- Changing what a run *does* — the number of rounds a legitimate caller may request should not shrink without a reason.
- Retro-validating runs already saved under `data/design-runs`.

## Steps

### 1. Show both problems before fixing them

Against a locally running service, and in a throwaway directory:

```bash
# (a) does a traversal land outside the cache directory?
curl -s -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' \
  --data '{"pdb_id": "../../../../tmp/syntheos-escape", "rounds": 1}'
ls -la /tmp/syntheos-escape.pdb 2>/dev/null && echo "WROTE OUTSIDE THE CACHE"
```

The RCSB fetch will fail for a nonsense ID, so the write may never be reached — **that is an
important result, not a failed test**. If `requests.get` raises before `open(...)`, the
traversal is unreachable through this path and the finding is weaker than stated. Say so
explicitly and adjust the plan's framing rather than fixing a hole that cannot be reached.

Try an ID that both traverses *and* fetches successfully if one exists (for example a valid
ID with a path prefix that normalises back), and report whether one was found.

```bash
# (b) is a large round count accepted?
curl -s -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' --data '{"pdb_id": "1LYZ", "rounds": 100000}'
```

With no Agnes key configured, `LiveAgnesAIAgent()` raises `ValueError` and the loop is
skipped, so this returns quickly — again, report that honestly. The ceiling is still worth
adding, but the demonstration with no key does not show the spend.

**Report what each attempt actually did.** This plan is worth doing on the strength of the
input contract alone; it does not need an exaggerated reproduction.

### 2. Constrain the fields in the model

Pydantic does this declaratively, which is why this is an S:

- `pdb_id` — a pattern. A PDB ID is four characters: a digit then three alphanumerics. The code already upper-cases, so accept either case and normalise. Decide and state whether to also allow the longer extended identifiers; if the service only ever fetches from `files.rcsb.org/download/`, four characters is the honest constraint.
- `chain_id` — one or a few alphanumeric characters. It indexes `model[chain_id]` and is reported back in the response.
- `rounds` — a sensible minimum of 1 and an explicit maximum. Pick the maximum from what a real run needs (the default is 3 and the loop breaks early at `min_candidates`), say why you picked it, and make exceeding it a 422 rather than a silent clamp.
- `protected_sites` — a maximum length, and non-negative entries.
- `goal` — a maximum length. It is interpolated into the model prompt.

Pydantic rejects these with 422 and a field-level message before any work starts, which is
the right place: `create_design` currently wraps everything in `except Exception` and returns
**502** (`main.py:62-63`), so without model-level validation a bad input is reported as an
upstream failure. Fixing that mislabelling is part of the value here.

### 3. Check again where the path is built

Validation at the edge is right, but `fetch_and_prepare` is a public static method and
`run_benchmark_suite.py:84` calls `run_design` directly, bypassing the model entirely. Add a
check at `pipeline.py:50` so the file path cannot be built from an unconstrained value
regardless of caller.

Keep it small — a regex match or an explicit refusal of separators and `..`, in the style of
`_run_path`. Do not build a path-normalisation helper.

### 4. Say what a rejected request looks like

The benchmark page (`static/benchmarks.js:47-49`) surfaces `detail` from the response. A
Pydantic 422 has a structured `detail` (a list of objects), and that code already handles a
non-string detail by `JSON.stringify`-ing it — so a validation error will render as JSON
rather than a sentence. Check what the page actually shows for a rejected `pdb_id` and, if it
is unreadable, say so as a follow-up finding rather than redesigning the error path here.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# The model constrains its inputs. Baseline today is 3 matches, and all three are spurious
# (FastAPI(, Field(default_factory=list), use_judge=request...), so grep for the constraints:
grep -nE 'pattern=|max_length=|min_length=|ge=|le=|gt=|lt=' main.py   # => one line per constrained field

# Bad inputs are refused as validation errors (422), not 502:
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' --data '{"pdb_id": "../../etc/passwd"}'      # => 422
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' --data '{"pdb_id": "1LYZ", "rounds": 100000}' # => 422
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' --data '{"pdb_id": "1LYZ", "rounds": 0}'      # => 422

# A legitimate request is still accepted (not 422):
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8000/api/v1/design \
  -H 'Content-Type: application/json' --data '{"pdb_id": "1lyz", "chain_id": "A", "rounds": 1}'

# Nothing escapes the cache directory:
ls /tmp/syntheos-escape.pdb 2>/dev/null && echo FAIL || echo "no stray file"

# The defence at the point of use exists:
grep -n 'pdb_id' pipeline.py | head -5
```

## Test plan

If plan 034 has landed, these belong in `tests/test_main.py` as `TestClient` cases — FastAPI's
test client exercises validation without a network call, which is exactly the property that
makes these testable offline:

```
aTraversalInThePdbIdIsRefused
aRoundCountOverTheCeilingIsRefused
aRoundCountOfZeroIsRefused
aLowerCasePdbIdIsAccepted
```

If 034 has not landed, the curl checks above are the test, and the report must say that the
constraints are unprotected by any automated check — and that adding them is the natural
first customer for plan 034's `tests/` directory.

Either way, confirm the legitimate case still works. A validation plan that only demonstrates
refusals has not shown it left the service usable.

## Maintenance note

- `_run_path` and `DesignRequest` now both validate, in different styles, in the same file. That is acceptable but worth a comment pointing each at the other, so the next person adding an endpoint copies one of them rather than neither.
- `run_benchmark_suite.py` calls `run_design` directly and will now hit the step-3 check. Confirm its inputs still pass; if it feeds IDs from a file, a stricter pattern could break a batch run that works today.
- The 502-for-everything wrapper at `main.py:62-63` is a broader problem than this plan fixes: a genuine upstream failure and a programming error are reported identically. Worth its own finding.
- Watch in review: a new field on `DesignRequest` with no constraint, or a new path built from a request value.

## If something unexpected is true, stop

- If step 1 shows the traversal is unreachable because the RCSB fetch always fails first, **say so prominently**. The fix is still right, but the finding is "an input contract that is not enforced", not "a path traversal", and the report should not claim the stronger one.
- If a four-character pattern rejects an ID the service is expected to handle — an extended PDB identifier, or an AlphaFold accession routed through the same endpoint — stop and widen the pattern deliberately rather than dropping it.
- If `rounds` turns out to be clamped somewhere downstream already, report where; the ceiling is then a clarification rather than a fix.
