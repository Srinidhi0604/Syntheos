# Stability benchmarks

Reference for the eight benchmarks behind the **Stability benchmarks** tab (`/app/benchmarks`). The page runs a mutation design pipeline and scores every candidate that survives the 3D geometry gate. This file describes what each benchmark measures and how it is computed. Run instructions, endpoints and environment variables are in the [README](README.md#stability-benchmarks).

Code: `benchmarks.py` (benchmarks 4–8), `esm_scorer.py` (optional ESM-2 score), `pipeline.py` (3D gate, rounds, benchmark 1–3 aggregation), `agnes_judge.py` (ranking), `compute_benchmark_pipeline.py` (post-screening micro-environment and behavioral analysis), `run_benchmark_suite.py` (five-protein suite), `main.py` (FastAPI service), `validation/` (agreement with experimental ΔΔG).

## Pipeline in brief

1. **Structure.** The PDB file is downloaded from `files.rcsb.org` into a temp cache (`<tmp>/syntheos-pdb/<PDB>.pdb`). If the requested chain is absent, the first chain with standard residues is used.
2. **3D geometry gate** (`LocalPhysicsEngine`). Every proposal is rejected if it comes within 6.0 Å of a protected catalytic residue, breaks a `CYS`–`CYS` disulfide, or crowds the site (at least 15 neighbouring atoms within 4.5 Å while gaining more than 40 Å³ of side-chain volume). It also rejects unknown amino-acid codes and missing residues.
3. **Proposal rounds** (`LiveAgnesAIAgent`). The model proposes 5 point mutations per round, up to 3 rounds. Rejections are fed back so later rounds avoid them. The loop stops early once 4 candidates pass.
4. **Scorecards** (`StabilityBenchmarkEngine`). Each survivor gets benchmarks 4–8, a seven-metric scorecard and a composite score.
5. **Judge** (`evaluate_with_agnes_reasoning`). The scorecards are ranked by Agnes AI against the engineering goal.
6. **Behavioral analysis** (`ComputeBenchmarkPipeline`). The top ≤ 5 scored candidates get a deterministic micro-environment extraction and two Agnes AI stages (see below).
7. **Output.** The run is stored in `data/design-runs/<run_id>.json` with the eight benchmarks, ranked verdicts, the behavioral analysis, viewer highlights and latency.

## Benchmark proteins

The suite (`python run_benchmark_suite.py`) runs the pipeline on five standard structures:

| PDB | Protein | Chain | Protected sites | Goal |
|---|---|---|---|---|
| `1LYZ` | Hen egg-white lysozyme | A | 35, 52 | Increase thermostability without losing catalytic activity |
| `2LZM` | Bacteriophage T4 lysozyme | A | 11, 20 | Improve thermal melting temperature (Tm) |
| `1BNI` | Barnase ribonuclease | A | 73, 102 | Stabilize hydrophobic core packing |
| `1PGA` | Streptococcal protein G B1 domain | B (falls back to A) | 27, 31, 43 | Enhance structural rigidity |
| `1UBQ` | Human ubiquitin | A | 8, 44, 70 | Increase thermal stability while preserving surface recognition patch |

## Part A — Benchmarks 1–3 (system level)

These compare the raw Round 1 proposals with the gated, closed-loop output of a whole run.

| # | Benchmark | What it answers | How it is computed |
|---|---|---|---|
| 1 | Active-site and oligomer interface safety rate | Do proposals stay away from the catalytic site and the other chains? | Percentage of scored candidates with `active_site_dist_A > 6.0` **and** `interface_contacts == 0` (contacts counted with `NeighborSearch` at 4.5 Å across chains). Reported as `round_1_raw_llm_pct`, the model's round 1 proposals before any gate. No rate is reported for proposals that passed the gate, because passing requires both conditions and the figure could not fall below 100 |
| 2 | 3D clash-free and biophysical QC pass rate | How many proposals clear every structural and accessibility check? | Percentage with `status == "PASSED"`, split into `round_1_pct` and `round_2_plus_pct` so the effect of rejection feedback is visible |
| 3 | End-to-end design latency | Does a whole run finish quickly enough? | `time.perf_counter()` around fetch → rounds → scoring → judge, stored as `seconds` with `target_seconds: 30` and `rounds_run` |

## Part B — Benchmarks 4–8 (candidate level)

Every passing candidate is scored by `StabilityBenchmarkEngine.score()`.

### Benchmark 4 — Thermodynamic folding free energy proxy (`ddG_kcal_mol`)

Estimates whether the mutation stabilizes the fold (≤ 0) or destabilizes it (> 0). Relative solvent accessibility comes from FreeSASA, normalized against Tien et al. theoretical maximum SASA values; the side-chain volume change is `V_mut − V_wt`.

- **Core (`RSA < 0.25`):** a hydrophobic swap that fills a cavity (`0 < ΔV ≤ 35 Å³`) scores **−1.1** kcal/mol; a polar or charged residue in the core scores **+2.8**.
- **Surface (`RSA ≥ 0.35`):** a polar or charged substitution that improves solvation scores **−0.7**.
- Anything else scores **0.0**.

### Benchmark 5 — Melting temperature proxy (`predicted_dTm_C`)

A heuristic ΔTm in °C from backbone rigidification and packing:

- `GLY` in an exposed loop (`RSA > 0.35`) mutated to `ALA` or `PRO`: **+1.8** (loss of unfolded-state entropy).
- Hydrophobic core fill (`RSA < 0.35`, `0 < ΔV ≤ 35 Å³`): **+0.5 to +1.5**, scaled by how crowded the site already is (neighbour count within 4.5 Å).
- Crowded bulky mutation (12–14 neighbours and `ΔV > 35 Å³`): **−1.5**.

### Benchmark 6 — Salt-bridge network (`salt_bridge_delta`)

Looks for oppositely charged residues (`LYS`/`ARG`/`HIS` versus `ASP`/`GLU`) near the side-chain centroid:

- **+1** — a neutral residue becomes charged on the surface (`RSA > 0.25`) and finds a partner within 4.5 Å.
- **−1** — a charged residue changes charge or becomes neutral while its partner is still within 4.0 Å.
- **0** — no change to the ionic network.

### Benchmark 7 — Surface aggregation and solubility (`solubility_score`)

Uses the Kyte-Doolittle hydrophobicity index weighted by exposure:

`risk = max(0, RSA × (H_mut − H_wt))`, then `score = 100 − risk × 50`, clamped to 0–100. **100** means an aggregation-resistant surface; **below 60** flags a hydrophobic patch that could aggregate on heating.

### Benchmark 8 — Evolutionary and structural compatibility (`blosum62_score`, `secondary_structure_compatible`)

- **BLOSUM62** substitution score for the wild-type → mutant pair. `≥ 0` is a conservative, evolutionarily tolerated swap; `≤ −2` raises a caution flag.
- **Secondary structure** is classified from backbone φ/ψ angles into helix (`H`), sheet (`E`) or coil (`C`). Placing a helix breaker (`PRO`, `GLY`) inside a helix marks the mutation incompatible; a β-branched residue (`VAL`, `ILE`, `THR`) inside a sheet is rewarded in `diagnostics`.

## Composite score

`composite_score_100 = clamp(60 − ddG_kcal_mol × 15 + blosum62_score × 4 + predicted_dTm_C × 2 + salt_bridge_delta × 1.5 + solubility_score × 0.1 − 5 [if secondary structure is incompatible], 0, 100)`.

The base is 60 so that a neutral candidate (no ddG change, BLOSUM62 0, no ΔTm or salt-bridge change, solubility 100, compatible secondary structure) scores 70. Active-site clearance is not part of the score: it is a pass/fail gate before scoring. The weights live in `COMPOSITE_WEIGHTS` and `COMPOSITE_PENALTIES` in `benchmarks.py`; a metric added to the engine must be added there too, even at weight 0.

Measured against 669 experimental ΔΔG values, this score ranks candidates at Spearman −0.058, slightly worse than chance. Do not present it as a stability ranking; see [validation/RESULTS.md](validation/RESULTS.md).

It orders the candidates before the judge sees them; the judge is free to rank differently and explains why.

## Agnes AI judge

The seven-metric scorecards of all passing candidates are sent to `https://apihub.agnes-ai.com/v1/chat/completions` in JSON mode: primary model `agnes-2.5-pro`, failing over to `agnes-3.0-flash` (`AGNES_JUDGE_MODEL`, `AGNES_JUDGE_FALLBACK_MODEL`).

The answer contains:

- `ranked_verdicts[]` — `rank`, `mutation`, `tier` (`GOLD_CANDIDATE` or `SILVER_CANDIDATE`), `composite_confidence` (0–100), `biophysical_summary`, `tradeoff_note`.
- `executive_recommendation` — which mutation to prioritise first and why.

A missing `rank` falls back to list order and missing text fields become empty, rather than failing the run. A missing `tier` or `composite_confidence` stays missing, and the page shows no chip for it, so a stand-in value is never read as the model's answer. Without `AGNES_AI_API_KEY`, or if both models fail, the run keeps its scorecards and the judge block records the reason instead of verdicts.

## Post-screening behavioral pipeline

`compute_benchmark_pipeline.py` runs on the **top ≤ 5** scored candidates after the scorecards exist (after the judge, outside the benchmark 3 latency timer, so benchmarks 1–3 keep their meaning). Each candidate is merged with its physics-gate result into one input contract, then three steps run:

1. **Deterministic micro-environment extraction** (no model). Computed from the `.pdb` coordinates, with no model. The neighbour chemistry and B-factors are read from the file; the strain perturbation and the betweenness percentile are estimates, and the page lists them apart:
   - all `Cα` neighbours within 10.0 Å, classified as negative, positive, hydrophobic or polar-neutral with exact residue IDs, distances and counts;
   - the ±15-residue crystallographic B-factor window with the estimated strain perturbation `ΔB(i) = (ΔV/10 − ΔΔG × 4) · exp(−(i − res_num)² / 2·2.5²)`: window mean, site B-factor, peak strain and whether strain propagates to residue `res_num ± 3`;
   - contact-graph betweenness percentile (stored as `allosteric_centrality_percentile`): a `Cα` contact graph (8.0 Å, sequence separation > 2), Brandes betweenness centrality, reported as the site's 0–100 percentile. This is a graph rank, not an elastic-network or normal-mode analysis, and the 85 cut-off Stage A rejects on is hand-picked and not validated.
   - Terminal boundaries are safe: residue numbers outside the chain are skipped, so `res_num − 15 < 1` never raises.
2. **Stage A — decision triage** (`agnes-sys1-1.0`, temperature 0.1, JSON mode). Evaluates the 8 benchmarks, the micro-environment and the input contract, then either rejects the candidate (`proceed_to_behavioral_analysis: false`; severe BLOSUM62 ≤ −3, hinge percentile > 85 or high aggregation risk) or assigns a `stress_scenario` (`THERMAL_LOAD_65C`, `ACIDIC_PH_SHIFT_4_5` or `OXIDATIVE_SOLVENT_STRESS`), a `target_stress_temp_C` and a `mechanistic_focus`.
3. **Stage B — behavioral synthesis** (`agnes-2.5-pro`, temperature 0.2, JSON mode). Only for approved candidates. Writes the `operating_behavior_profile` (thermal unfolding behaviour, pH/ionic sensitivity, allosteric and catalytic impact), a `final_disposition` (`DEPLOYABLE_GOLD`, `CONDITIONAL_ACCEPT` or `HOLD_FOR_REFINEMENT`), a `behavioral_confidence_100`, a `key_risk_caveat` and a `synthesized_summary`.

Both stages fall back to `agnes-3.0-flash` on any failure, including a reply that is not valid JSON. Each stage's result carries `answered_by`, the model that actually replied, and the page shows it; the prompts say "You are Agnes 2.5 Pro" whichever model answers, so the text alone does not tell you.

Both stages fail over to `agnes-3.0-flash` (`AGNES_PIPELINE_FALLBACK_MODEL`) when their own tier is unavailable, through the same gateway as the judge (`AGNES_ENDPOINT_URL`).

The run stores everything under `behavioral_pipeline` (`error`, `elapsed_s`, `candidates[]`), both `/api/v1/design` responses include it, and the `/app/benchmarks` page renders it under **Behavioral analysis** (disposition, confidence, stress scenario, the three behaviour-profile fields and the micro-environment numbers per candidate). Per candidate `status` values:

| Status | Meaning |
|---|---|
| `ANALYZED` | Both stages ran; `stage_a_triage` and `stage_b_behavioral_profile` are present |
| `SKIPPED_AT_DECISION_GATE` | Stage A rejected it; only `stage_a_triage` is present |
| `SKIPPED_NO_API_KEY` | Micro-environment extracted, no `AGNES_AI_API_KEY`, stages skipped |
| `STAGE_A_FAILED` / `STAGE_B_FAILED` / `ANALYSIS_FAILED` | The stage or the extraction threw; `reason` says why |

Without a key the deterministic extraction still runs, so every candidate keeps its `micro_environment` block. Stage outputs are model output: the schemas are requested strictly, but the numbers inside the profile are not machine-checked against the metrics.

## Suite and report

```bash
python run_benchmark_suite.py --output benchmark_summary_report.json
python run_benchmark_suite.py --skip-judge
```

The report is rewritten after each protein, so an interrupted run keeps what finished. Alongside the per-protein benchmarks it carries a `summary` block: mean round-1 safety rate, mean round-1 versus round-2+ QC pass rate, mean latency, mean ΔTm, total candidates and how many proteins got ranked verdicts.

## Scorecard metric dictionary

| Key | Unit | Meaning |
|---|---|---|
| `ddG_kcal_mol` | kcal/mol | Stability proxy; ≤ 0 favourable |
| `predicted_dTm_C` | °C | Melting-temperature proxy |
| `salt_bridge_delta` | count | +1 gained, −1 lost, 0 unchanged |
| `solubility_score` | 0–100 | Surface aggregation resistance; < 60 risky |
| `blosum62_score` | score | Substitution tolerance; ≤ −2 caution |
| `secondary_structure_compatible` | bool | No helix breaker inside a helix |
| `active_site_clearance_A` | Å | Distance to the nearest protected residue |
| `esm_llr` | log-ratio | ESM-2 zero-shot `log p(mut) − log p(wt)`; `None` unless `torch` and `fair-esm` are installed |

`diagnostics` adds `rsa`, `neighbor_count`, `delta_vol_A3`, `secondary_structure`, `phi_deg`, `psi_deg`, `conservative_swap`, `caution_flag` and `beta_sheet_reward`.

## Benchmark 9 — ESM-2 zero-shot score (`esm_llr`)

Optional and reported only. `esm_scorer.py` runs one forward pass of ESM-2 over the chain's sequence and reports `log p(mut) − log p(wt)` at the mutated site: positive means the language model finds the mutant residue at least as plausible as the wild type. The sequence comes from ATOM records, so the residue is located through PDB author numbering, not its index.

`torch` and `fair-esm` are **not** in `requirements.txt`. Without them `esm_llr` is `None` and nothing else changes. The default checkpoint is `esm2_t12_35M_UR50D` (~150 MB), overridable with `SYNTHEOS_ESM_MODEL`; the 650M checkpoint scored +0.251 against the 35M's +0.237 on the validation set, which does not justify 17× the compute.

This is the only metric here with measured predictive power, and it is still weighted `0.0`. The reason is in [validation/RESULTS.md](validation/RESULTS.md): the other weights were never fit to data, so a fitted term beside unfitted ones would not make the composite meaningful.

## Validation

[`validation/`](validation/README.md) scores all 669 variants of the S669 experimental ΔΔG benchmark through `StabilityBenchmarkEngine.score()` and compares the result against the 19 published tools shipped with that dataset. Benchmarks 4–8 and the composite rank at chance; the fitted geometry + ESM-2 model, trained without S669, does not. The figures, with intervals and a paired comparison against each tool, are generated by `validation/measure_all.py` into [validation/RESULTS.md](validation/RESULTS.md) and the Accuracy tab, so they are not restated here.

## Limits

- Benchmarks 4–8 are **proxies**, not free-energy or melting-temperature calculations: no molecular dynamics, no empirical ΔΔG predictor, single static structure.
- The rules are hand-written heuristics calibrated on general protein behaviour; they can be wrong for a specific protein. Measured, they are wrong often enough to rank at chance: see [validation/RESULTS.md](validation/RESULTS.md).
- RSA comes from FreeSASA on the downloaded structure; missing residues or chains change the numbers.
- Judge verdicts are model output. Citation numbers in research reports are checked, but the judge's scores and claims are not machine-verified against the metrics.
- Benchmark 1's raw baseline is one Round 1 sample per protein, not a statistical study. A rate over the gated output would be circular, since it measures agreement with the geometry gate that defines safety, so none is reported.
