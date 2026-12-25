# 034 — The Python benchmark service has no tests, and CI never even imports it

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 3 · **Effort:** M · **Risk:** low · **Confidence:** HIGH
- **Audit finding:** 16

## Why this matters

About 1,500 lines of Python decide what the benchmark page shows — the scorecards, the five
benchmark figures, the ranked verdicts — and not one line is tested.

**Correct a claim in the audit before starting.** The finding said "CI only proves the module
imports". It does not do even that. `.github/workflows/ci.yml` has two jobs. The `build` job
installs Python 3.11 and runs `tools/run_regressions.py`, which is the *Java* regression
runner — it compiles and runs Java checks and never touches `main.py`, `pipeline.py` or
`benchmarks.py`. The `platform` job runs `tools/check-page-parity.py`, which compares HTML.
Nothing in CI installs `requirements.txt`, and nothing imports the service. A syntax error
in `benchmarks.py` would pass CI.

That is worth saying plainly because it changes the first step: the cheapest useful thing
here is not a test, it is an import.

### What is actually at risk

The parts worth pinning are the ones that are pure, deterministic, and silently wrong if
nudged:

- `benchmarks.py:80` `composite_score(metrics)` — a weighted sum with `COMPOSITE_BASE = 60`, six weights, and a flat penalty, clamped to 0..100.
- `benchmarks.py:43,47` `delta_volume` and `charge_of` — table lookups with defaults (`AA_VOLUME.get(mut_res3, 140.0)`), so an unknown residue silently scores as average rather than failing.
- `pipeline.py:310` `_safety_rate` — its docstring records a real decision: a proposal that could not be measured counts as **unsafe**, not absent, "because excluding it would flatter the model by dropping exactly the cases it got wrong". That reasoning is one `if` away from being undone.
- `pipeline.py:326` `_pass_rate`, `main.py:78` `recorded_rounds` — both deliberately refuse to infer absent data; `recorded_rounds`' docstring says "without inferring later rounds".
- `agnes_judge.py:69` `_parse_verdicts` — strips ``` fences, parses JSON, and fills six defaults. It is the only thing between a model's free text and the page.

### Pin behaviour, not correctness

This matters more here than in most code. The scorecard's constants were chosen by hand and
have been **measured to have no predictive power**: scored against the 669 experimental ddG
values in S669, the ddG proxy reaches Spearman +0.01 and the composite score −0.06, which is
chance, while published tools on the same set reach +0.25 to +0.46. `benchmarks.py:69-73`
already says so in a comment and points at `validation/RESULTS.md`.

So a test asserting `composite_score(...) == 73` is **not** a claim that 73 is right. It is a
claim that the number has not moved without someone deciding to move it. Write the tests, and
the commit message, so that distinction survives — otherwise the next reader takes a green
suite as evidence the scores are meaningful, which is the opposite of what the validation
found.

## Scope

**In scope:** a new `tests/` directory with `pytest` tests for the pure functions named
above; `requirements.txt` or a new `requirements-dev.txt` for the test dependency; a CI step
that installs the dependencies and runs them.

**Out of scope:**
- `LiveAgnesAIAgent.poll_proposals`, `ComputeBenchmarkPipeline._call_agnes`, and anything else that makes a network call. Do not add tests that need a key or a live gateway.
- `esm_scorer.py` — loading a transformer model in CI is not worth it. An import-only check is enough.
- `LocalPhysicsEngine` and `StabilityBenchmarkEngine.__init__`, which need a real PDB file and freesasa. Possible later with a small committed fixture; not here.
- **Changing any constant, weight or threshold.** If a test disagrees with the code, the test is wrong until someone decides otherwise. See `validation/RESULTS.md`.
- Pinning dependency versions — plan 035.

## Steps

### 1. Make CI import the service at all

Before any test, add the two steps that would have caught a syntax error:

```yaml
- run: pip install -r requirements.txt
- run: python -c "import main, pipeline, benchmarks, agnes_judge, compute_benchmark_pipeline, esm_scorer"
```

Put them in the `build` job, which already has Python. Confirm they pass on a clean checkout
**before** writing a single test — if `requirements.txt` does not currently install cleanly
on CI's Python 3.11, that is plan 035's finding arriving early, and it blocks this one.

### 2. Choose and declare the test dependency

`pytest` is the obvious choice. Put it in a `requirements-dev.txt`, not `requirements.txt` —
the worker image (`platform/worker.Dockerfile`) installs `requirements.txt` and should not
ship a test runner. State the decision either way.

### 3. Write characterization tests for the pure functions

One file per source module (`tests/test_benchmarks.py`, `tests/test_pipeline.py`,
`tests/test_main.py`, `tests/test_agnes_judge.py`). Derive every expected value **by reading
the code**, not by running it and pasting the output — a test written from the output cannot
fail for the right reason, because it was defined to agree.

Cover at minimum:

| function | the behaviour worth pinning |
|---|---|
| `composite_score` | a neutral candidate scores 70 (the comment at `benchmarks.py:58-59` says so — check it is true); clamping at 0 and 100; a `None` metric is skipped, not treated as 0; a `False` boolean costs 5 |
| `delta_volume`, `charge_of` | known residues; an unknown residue falling back to 140.0 rather than raising |
| `_safety_rate` | `None` when there are no catalytic sites; `None` on an empty list; **an unmeasurable proposal counting as unsafe** |
| `_pass_rate` | `None` on empty, not 0.0 |
| `recorded_rounds` | a non-dict entry skipped; `round` of `True` rejected (`type(number) is not int` is deliberate — `True` is an `int` in Python and `isinstance` would let it through); rounds returned in sorted order |
| `_parse_verdicts` | a ```` ```json ```` fence stripped; the six defaults filled; a missing or empty `ranked_verdicts` raising `ValueError` |

The `recorded_rounds` boolean case is the one most likely to be "simplified" into
`isinstance(number, int)` by someone tidying up. A test is the only thing that will object.

### 4. Make `composite_score`'s test say what it is

Put the caveat in the test file itself, near the top, in a comment or module docstring:
these values are pinned so they cannot drift unnoticed; they are **not** validated against
experiment; see `validation/RESULTS.md`. A reader who finds these tests should not conclude
the scores are trustworthy.

### 5. Run them in CI

Add `pip install -r requirements-dev.txt` and `python -m pytest` to the `build` job. Confirm
a deliberately broken expectation fails the job — change one expected number locally, watch
it fail, change it back, and report that you did.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# Tests exist and run offline, with no key set:
env -u AGNES_API_KEY -u AGNES_AI_API_KEY -u GEMINI_API_KEY python -m pytest -q   # => all pass

# CI imports the service and runs them:
grep -c 'pip install -r requirements.txt' .github/workflows/ci.yml   # => at least 1
grep -c 'pytest' .github/workflows/ci.yml                            # => at least 1

# No constant was changed to make a test pass:
git diff --name-only -- benchmarks.py pipeline.py main.py agnes_judge.py | wc -l   # => 0

# Nothing in the tests reaches the network:
grep -rn 'requests\.\|urlopen\|http://\|https://' tests/ | grep -v '#' | wc -l    # => 0

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
python3 tools/run_regressions.py; echo $?   # => 0  (unaffected)
```

That fourth check is the important one. If a source file changed, the plan was not followed.

## Test plan

Each test must fail for the right reason. For the six rows in the table, break the behaviour
in a scratch copy of the file and confirm the matching test fails — in particular:

- change `COMPOSITE_BASE` from 60 to 61 → the neutral-candidate test fails
- change `_safety_rate` to skip unmeasurable proposals instead of counting them → its test fails
- change `type(number) is not int` to `not isinstance(number, int)` → the `recorded_rounds` boolean test fails

Report those three explicitly; they are the ones whose absence would be invisible.

## Maintenance note

- These are characterization tests. When someone deliberately changes a weight, the right
  response is to change the test in the same commit and say why in the message — not to
  treat the failure as a bug.
- If `validation/RESULTS.md` is ever acted on and the weights are fit to data rather than
  chosen, every number in `test_benchmarks.py` becomes stale at once. That is fine and
  expected; the tests are a drift alarm, not a specification.
- The import check in step 1 is worth more per line than everything else in this plan. If
  the rest is dropped for time, keep that.
- Watch in review: a test added under `tests/` that needs a network call or an API key.

## If something unexpected is true, stop

- If `requirements.txt` does not install cleanly on Python 3.11 in CI, stop and do plan 035
  first. Writing tests against an environment that cannot be built is wasted work.
- If a neutral candidate does **not** score 70, the comment at `benchmarks.py:58-59` is
  wrong. Report it as a documentation finding and pin the real number — do not change the
  code to match the comment.
- If `_parse_verdicts` turns out to accept something it should not (a `ranked_verdicts`
  holding non-objects, say), report it as a new finding rather than hardening it here. This
  plan adds tests; it does not change behaviour.
