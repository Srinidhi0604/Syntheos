# Plan 046 — A value that could not be measured must not be reported as a reassuring number

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk of the fix:** low to medium (it changes what the gate endpoint returns for a case that currently reads PASSED). **Depends on:** nothing.
- **Covers three findings, graded honestly:**
  - **Centrality `0.0` for "not computed" — reachable, HIGH.** `compute_benchmark_pipeline.py` returns `0.0` for a chain with fewer than 3 C-alpha residues and for a residue that has no entry with a blank insertion code, directly under a comment that says that must be `None`.
  - **Gate endpoint passes an unmeasured interface — reachable, HIGH.** The design loop was fixed; the `/api/v1/gate` endpoint (the one the dossier calls) was not.
  - **Missing ddG becomes `0.0` — LATENT, MEDIUM.** I could not construct an input that reaches it (see step 3). It is a defensive default that contradicts the stated policy, so the fix is to make it fail loudly, not to rework a live path.

## Why this matters

The repo states a rule in three places: an unmeasured quantity is not zero. `benchmarks.py:299-303` explains it, `compute_benchmark_pipeline.py:33-34` says "never as 0.0: Stage A reads a number as a claim about the site", and `pipeline.py:405-413` documents that an unmeasured interface "is not zero". Stage A is an LLM judge that is handed `json.dumps(micro_env)` and told to reject when `allosteric_centrality_percentile > 85`; a `0.0` is read as "not a hinge", the safest possible answer.

## Current state

**(a) Centrality** — `compute_benchmark_pipeline.py:165-183`:

```python
    def _hinge_centrality_percentile(self, chain, res_num):
        residues = [r for r in chain if r.id[0] == " " and "CA" in r]
        n = len(residues)
        if n < 3:
            return 0.0
        numbers = [r.id[1] for r in residues]
        keys = [(r.id[1], r.id[2].strip()) for r in residues]
        if (res_num, "") not in keys:
            return 0.0
        if n > MAX_CENTRALITY_RESIDUES:
            return None
        ...
        return round(100.0 * below / n, 1)
```

A **computed** `0.0` is legitimate (the residue is the least central of the chain; `tests/test_insertion_codes.py:62` asserts `[0.0, 25.0, 50.0]` for residues 1..3). Only the two early returns are "no value". The existing `None` path is tested at `tests/test_insertion_codes.py:66-71`. `None` already flows through: the value reaches the LLM prompt as JSON `null`, and `compute_benchmark_pipeline.py:244-245` already treats a `None` benchmark centrality as "fall back to `micro_env`".

**(b) Gate endpoint** — `pipeline.py:696-709`:

```python
        try:
            contacts = engine.interface_contacts(ctx["chain_id"], number)
        except Exception:
            contacts = None
        try:
            gate = physics.evaluate(ctx["chain_id"], number, mut3, ctx["catalytic_sites"], contacts)
            card = engine.score(ctx["chain_id"], number, mut3, gate["metrics"].get("active_site_dist_A"))
        ...
        entry["status"] = gate["status"]
        entry["reasons"] = gate["reasons"]
```

`physics.evaluate` tests `if interface_contacts:` (`pipeline.py:204`), so `None` adds no reason and a variant PASSES. The helper that closes this exists and is documented, `pipeline.py:405-413`:

```python
def _reject_unmeasured_interface(result, contacts):
    """An interface contact count that could not be measured is not zero. The safety rate already counts it unsafe,
    so the gate must too, or PASSED and the rate disagree about the same proposal."""
    if contacts is None:
        if result.get("status") == "PASSED":
            result["status"] = "REJECTED"
        result.setdefault("reasons", []).append(
            "Oligomer interface contacts could not be measured, so the interface check did not run")
```

It is called only from `run_design` (`pipeline.py:837`).

**(c) ddG default** — `pipeline.py:604-614`:

```python
    ddg = card.get("estimated_ddG_kcal_mol")
    if ddg is None:
        ddg = phys.get("estimated_ddG_kcal_mol")
    return {
        ...
        "estimated_ddG_kcal_mol": 0.0 if ddg is None else ddg,
```

consumed at `compute_benchmark_pipeline.py:115-126`:

```python
        ddg = candidate["estimated_ddG_kcal_mol"]
        strain_amp = (delta_v / 10.0) - (ddg * 4.0)
        ...
            "predicted_strain_delta_A2": round(float(strain_amp), 2),
```

`predicted_strain_delta_A2` has no other consumer in the repo (`grep -rn predicted_strain_delta_A2` finds only that line). Reachability: `_behavioral_candidate` receives a scorecard whose `estimated_ddG_kcal_mol` was copied at `pipeline.py:882` from a candidate in `passing`, and every `PASSED` result comes from `physics.evaluate`, which always sets it (`pipeline.py:256`). **So I could not make `ddg` None through the normal flow.** The default only matters if a future change breaks that chain, and then it would silently publish a strain figure computed from a made-up zero.

## Conventions to match

- Tests: `pytest`, offline, one behaviour per test, long descriptive names (`test_a_chain_past_the_residue_ceiling_has_no_percentile_rather_than_a_zero`). Exemplars: `tests/test_insertion_codes.py` (centrality, with a `_structure(tmp_path, RESIDUES)` + `_pipeline(model)` helper and `monkeypatch`), `tests/test_pipeline.py` (gate/pipeline). Read both before writing.
- Comments state the *why* in one line. Do not add docstring essays.

## Scope

**In scope:** `compute_benchmark_pipeline.py`, `pipeline.py`, `tests/test_insertion_codes.py`, `tests/test_pipeline.py` (or a new `tests/test_unmeasured_values.py` if `test_pipeline.py` has no gate-endpoint tests).

**Out of scope — do not touch:** `benchmarks.py` (the RSA `0.0` there is deliberate and documented, see plan 047), any weight or threshold (`> 85`, `blosum62_score <= -3`), the Stage A prompt text, `functional_site_analysis.py`, the front-end.

## Steps

1. **Centrality returns `None` for "not computed".** Change the two early `return 0.0` to `return None`. Leave the computed return alone. Update the comment at `:33-34` only if it still describes the behaviour accurately after the change (it should).
   - *Verify:* `python -m pytest -q tests/test_insertion_codes.py` — all existing tests still pass (the `[0.0, 25.0, 50.0]` assertion must still hold: that is a computed zero).

2. **The gate endpoint rejects an unmeasured interface.** In the `run_gate` loop, after `gate = physics.evaluate(...)` succeeds and before `entry["status"] = gate["status"]`, call `_reject_unmeasured_interface(gate, contacts)`. `gate` has `status` and `reasons`; the helper mutates it in place. Keep `entry["gate"]["interface_contacts"]` as `None`, not `0`.
   - *Verify:* the test in step 4.

3. **A missing ddG fails loudly instead of becoming zero.** First try to reach it: add a temporary `assert ddg is not None` at `pipeline.py:605`, run `python -m pytest -q` and `python tools/run_regressions.py`; if either trips, **STOP and report** — the default is live and this plan's severity for (c) is wrong. If neither trips, replace `0.0 if ddg is None else ddg` with a `ValueError(f"{card['mutation']} has no ddG estimate")`, and confirm the caller at `pipeline.py:645` turns that into a recorded scoring failure rather than a crash: read the call site; if it is not inside the `try/except` that fills `scoring_failures` (`pipeline.py:869-878`), wrap it the same way. Remove the temporary assert.
   - *Verify:* `python -m pytest -q` passes; `grep -n "0.0 if ddg is None" pipeline.py` returns nothing.

4. **Tests.**
   - `tests/test_insertion_codes.py`: a chain of two C-alpha residues returns `None`, not `0.0`; a `res_num` with no blank-insertion-code residue returns `None`; the existing computed-zero test still passes.
   - gate endpoint (in `tests/test_pipeline.py`, matching its fixtures): monkeypatch `engine.interface_contacts` to raise; run `run_gate` for one valid variant; assert `result["status"] == "REJECTED"`, the reasons list contains `"Oligomer interface contacts could not be measured"`, and `result["gate"]["interface_contacts"] is None`. Add the converse: contacts measured as `0` still `PASSED` (so the fix does not reject everything).
   - ddG: `_behavioral_candidate` with a card and an empty physics map raises `ValueError`.

## Done criteria

```bash
.venv/bin/python -m pytest -q tests/test_insertion_codes.py tests/test_pipeline.py   # pass, new tests included
.venv/bin/python -m pytest -q                                                         # 129 + new, all pass
.venv/bin/ruff check .                                                                # clean
.venv/bin/python tools/run_regressions.py                                             # still PASS
grep -n "return 0.0" compute_benchmark_pipeline.py                                    # no hit inside _hinge_centrality_percentile
grep -n "_reject_unmeasured_interface" pipeline.py                                    # two call sites: run_design and the gate loop
git diff --stat                                                                       # only in-scope files
```

## Maintenance note

Any new "unknown becomes 0" default will recur. The pattern to review for is `x or 0.0`, `0.0 if x is None`, and `return 0.0` after a guard in a function whose docstring promises a measured quantity. Consider a one-line shared comment in `pipeline.py` pointing at `benchmarks.py:299-303`, which is where the policy is written down.

## Stop and report instead of improvising if

- the temporary assert in step 3 trips (the ddG default is live);
- step 1 makes any existing test fail other than one asserting the old `0.0` for an uncomputable case;
- the gate-endpoint tests need a real RCSB download — mock it (`tests/test_gate_endpoint.py` shows the monkeypatch pattern) rather than reaching the network.
