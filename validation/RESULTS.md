# Validation results

Run on 2026-12-22 against all 669 S669 variants. Every variant scored; no
structure failures and no wild-type mismatches.

`rho` is Spearman against measured ddG. `AUC` is the probability that a
stabilizing variant outranks a destabilizing one, so 0.5 is a coin flip. Rows
marked CV are cross-validated in five folds split by protein.

| Predictor | rho | AUC |
| --- | --- | --- |
| MAESTRO | +0.463 | 0.685 |
| ACDC-NN | +0.454 | 0.711 |
| INPS-Seq | +0.440 | 0.716 |
| ACDC-NN-Seq | +0.431 | 0.707 |
| DUET | +0.416 | 0.665 |
| SDM | +0.392 | 0.669 |
| Dynamut | +0.374 | 0.672 |
| ThermoNet | +0.373 | 0.678 |
| mCSM | +0.363 | 0.641 |
| I-Mutant3.0-Seq | +0.346 | 0.657 |
| **Syntheos geometry + ESM-2, gradient boosted (CV)** | **+0.330** | **0.638** |
| **Syntheos geometry + ESM-2, linear (CV)** | **+0.312** | **0.628** |
| **Syntheos geometry features refit, linear (CV)** | **+0.280** | **0.613** |
| MuPro | +0.255 | 0.606 |
| **ESM-2 650M zero-shot** | **+0.251** | **0.592** |
| **ESM-2 35M zero-shot** | **+0.237** | **0.631** |
| **Syntheos ddG proxy (benchmark 4)** | **+0.012** | **0.485** |
| **Syntheos composite score** | **-0.058** | **0.439** |

## What this says

**The scorecard does not predict stability.** Benchmark 4 lands at chance and
the composite is marginally below it, so ranking candidates by composite score
is no better than shuffling them. The mechanism is visible in the output: the
ddG proxy returns exactly `0.0` for 539 of 669 variants, because its three rules
fire only on narrow conjunctions of burial, hydrophobicity and volume change. In
81% of cases it has no opinion and the composite falls back to its base of 60.

**The individual benchmarks contribute almost nothing.** Per-feature
correlations: `rsa` +0.234, `delta_vol_A3` +0.257, `solubility_score` -0.207
(itself a transform of RSA), and then `blosum62_score` +0.030,
`ss_compatible` +0.032, `predicted_dTm_C` +0.025, `salt_bridge_delta` -0.023,
`ddG_kcal_mol` -0.012. The signal is in the raw geometry, not in the derived
scores layered on top. A gradient-boosted model agrees: 77% of its importance
sits in `delta_vol_A3`, the ESM score and `rsa`, with the five named benchmarks
supplying about 4% between them.

**Refitting the weights is not enough.** A linear refit of all nine features
reaches +0.280 held out, which is above MuPro but below the other ten tools.
The information needed for competitive accuracy is not in these features.

**ESM-2 helps, and model size does not.** Zero-shot ESM-2 beats every
hand-written score without seeing a structure or any stability data. The 35M
checkpoint scores +0.237 against the 650M's +0.251, and scoring the whole set
takes 9 seconds against 96. Masked-marginal scoring (+0.248) came in level with
the cheaper wt-marginal (+0.251), so one forward pass per protein is enough.
`esm_scorer.py` uses the 35M checkpoint and wt-marginals for those reasons.

**Benchmark 1 is circular.** The "100% active-site safety rate" measures
agreement with the geometry gate that defines safety, so it cannot fail. The
gate itself is sound - distances, clash counts and disulfide detection are
measured from coordinates - but its pass rate is not evidence about stability.

## What to do with it

Present the geometry gate and its rejection reasons, which are real
measurements. Do not present the composite score as a stability ranking.
`esm_llr` is reported in every scorecard but deliberately carries weight `0.0`
in `COMPOSITE_WEIGHTS`: the composite's other weights were never fit to data, so
adding a fitted term beside unfitted ones would not make the total meaningful.
Replacing the composite with a model fit on this dataset is the next step, and
`nonlinear.py` is where that work starts.
