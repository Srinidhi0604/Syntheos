# Plan 047 — Label the two ddG sign conventions and the imputed RSA (no value changes)

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk of the fix:** very low (additive fields and comments only). **Depends on:** plan 046 is independent, but land 046 first so the two edits to `pipeline.py`/`benchmarks.py` do not collide.
- **Severity, re-graded after checking consumers:** LOW to MEDIUM. Both fields exist in the scorecard JSON with opposite signs and only one is labelled. The main benchmarks page reads a single ddG column (`benchmarks.js:477`, `m.ddG_kcal_mol<=0?'good':'bad'`), so a reader of that page is not misled today. The risk is the API consumer or a future screen that shows both side by side.

## Why this matters

One scorecard carries two quantities each described as "ddG in kcal/mol":

- `benchmark_ddg` — a hand-set rule table, **positive = destabilizing**: `+2.8` for a buried polar change, `+1.6` for an exposed hydrophobic one, `-1.1` and `-0.7` for favourable changes (`benchmarks.py:306-313`, `pipeline.py:234-246`).
- `fitted_prediction` — a linear model on S669's scale, **negative = destabilizing**, "higher = more stabilizing" (`benchmarks.py:136`, and `validation/score.py:60` flips one of them to compare).

Only the second carries a `convention` string (`benchmarks.py:176`). **Do not flip either sign.** Both are internally consistent, the composite weight and the fitted model's coefficients were produced against the current signs, and a flip would silently invert published numbers.

Separately, `fitted_prediction` feeds the model `"rsa": diagnostics["rsa"] or 0.0` (`benchmarks.py:152`). `or 0.0` replaces `None` with "fully buried". That is a deliberate, documented choice (`benchmarks.py:299-303` says the Tm and aggregation scores "treat unknown RSA as 0.0 (fully buried), the cautious assumption"), but a reader of the output cannot tell a prediction made on a measured RSA from one made on an assumed one.

## Current state

`benchmarks.py:299-303` (the policy, verbatim intent): ddG returns 0.0 on unknown RSA; Tm/aggregation treat unknown RSA as fully buried; "If you change one, change the others and re-run the benchmarks before publishing numbers."

`benchmarks.py:167-178` — `prediction_model_info()` already returns `"convention": "negative = destabilizing; higher = more stabilizing"` for the fitted model.

`benchmarks.py:306-313` — `benchmark_ddg` returns `-1.1`, `2.8`, `-0.7`, `0.0` with no sign note anywhere on the returned value.

## Conventions to match

- Pure Python, double-quoted strings, 4-space indent, no type annotations in this module. Tests: `tests/test_benchmarks.py` (read how it builds an engine and asserts on a scorecard).

## Scope

**In scope:** `benchmarks.py`, `pipeline.py` (only if the scorecard is assembled there), `tests/test_benchmarks.py`.

**Out of scope — do not touch:** any numeric value, weight, threshold, the fitted-model JSON, `validation/score.py`, the front-end. Do **not** add a sign flip or a "normalised" third field.

## Steps

1. **Find where the scorecard exposes each ddG.** `grep -n "ddG_kcal_mol\|fitted_prediction" benchmarks.py pipeline.py`. Read the function that builds the scorecard dict (the `score()` method on `StabilityBenchmarkEngine`). Write down the exact key names. **If you cannot find one scorecard that contains both a rule-table ddG and `fitted_prediction`, STOP and report** — the premise is wrong.

2. **Add a convention string beside each.** Additive keys only, same style as `prediction_model_info`:
   - next to the rule-table ddG: `"ddG_convention": "positive = destabilizing (rule table, not on S669's scale)"`;
   - next to `fitted_prediction`: reuse the string already in `prediction_model_info()` by hoisting it into one module constant used by both.
   Do not rename or reorder existing keys.

3. **Record when RSA was assumed.** In the dict that produces `fitted_prediction`'s inputs, record whether `diagnostics["rsa"]` was `None`, and expose it as `"fitted_prediction_assumed_inputs": ["rsa"]` (empty list when measured). Leave `or 0.0` itself unchanged. Note: `rsa == 0.0` (genuinely fully buried) is falsy too; the flag must test `is None`, not truthiness.

4. **Say it once in the comment.** Extend the existing comment block at `benchmarks.py:299-303` with one line naming the sign difference and pointing at the new constant, so the policy lives in one place.

5. **Tests (`tests/test_benchmarks.py`).**
   - a scorecard contains both convention strings and they differ;
   - the rule-table ddG for a buried polar change is still `+2.8` and a favourable change still negative (a guard against anyone "fixing" a sign);
   - `fitted_prediction_assumed_inputs == ["rsa"]` when RSA is `None`, `[]` when it is `0.0`.

## Done criteria

```bash
.venv/bin/python -m pytest -q tests/test_benchmarks.py     # pass, new tests included
.venv/bin/python -m pytest -q                              # all pass
.venv/bin/ruff check .                                     # clean
git diff -U0 benchmarks.py pipeline.py | grep -E '^[-+].*(2\.8|1\.6|-1\.1|-0\.7)'   # empty: no numeric value changed
```

## Maintenance note

If anyone later adds a third "ddG" (a new model), it needs a convention string in the same place. The test in step 5 is the guard: make it iterate every key containing `ddG` and require a sibling convention.

## Stop and report instead of improvising if

- the two fields are not in the same scorecard (step 1);
- adding keys breaks a JSON-schema or snapshot test elsewhere (`tests/test_scoreboard.py`, `tools/run_regressions.py`) — report which, do not edit those.
