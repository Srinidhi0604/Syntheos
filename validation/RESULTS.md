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

---

## Scale programme, first pass (2026-12-25)

The first sections below (folds, power, strata, generalization curve, coverage) run on S669 only.
The new tiers, scored later, are in the sections from "New tiers" onward. The table above is
unchanged. ESM-2 features below are the 35M checkpoint that `esm_scorer.py` uses; the
older rows' +0.330 / +0.312 used 650M features, so the re-run old-fold numbers differ.

### Fold grouping: PDB ID (old) vs sequence cluster (new)

`combine.py` and `nonlinear.py` grouped folds by the 4-letter PDB ID. Chains are now
clustered at 30% identity (local BLOSUM62 alignment, identical residues over the shorter
sequence, single linkage; `folds.py`) and whole clusters go to one fold, balanced by
variant count. The 94 chains form 74 clusters; 13 of them span more than one PDB ID, so
the old folds did put related proteins on both sides of a split. Old fold sizes were
49/171/135/137/177 variants, new 134/134/134/134/133.

| Model (grouped 5-fold CV) | rho, PDB-ID folds | rho, cluster folds |
| --- | --- | --- |
| Linear, Syntheos features | +0.280 | +0.293 |
| Linear, ESM-2 35M alone | +0.230 | +0.256 |
| Linear, Syntheos + ESM-2 35M | +0.320 | +0.346 (95% CI +0.18 to +0.52) |
| GBM, geometry only | +0.257 | +0.334 |
| GBM, ESM-2 only | +0.168 | +0.181 |
| GBM, geometry + ESM-2 | +0.308 | +0.340 |
| Random forest, geometry + ESM-2 | +0.292 | +0.323 |

**The numbers did not fall.** They rose by 0.01 to 0.08, all inside the bootstrap
interval. I expected the opposite and did not test why. Two candidates: S669 was built to
limit redundancy, so little leaked even under PDB-ID folds, and the old folds were so
uneven (49 vs 177 variants) that fold noise may swamp a small leakage effect. Treat the
old and new columns as indistinguishable, not as "grouping made no difference".
The cluster step is my own approximation of MMseqs2 (not installed); my first attempt, with
free mismatches and cheap gaps, merged all 94 chains into one cluster, which is why the
final scoring uses BLOSUM62.

### How precise is rho at n = 669 (`power.py`)

- Simulated 95% bootstrap half-width of Spearman rho at n = 669: 0.07 (rho 0.1), 0.07
  (0.3), 0.06 (0.5). The plan's "about +/-0.07" holds for independent variants.
- Variants within a protein are not independent. Resampling whole clusters widens the S669
  intervals to roughly +/-0.10 to +/-0.15 (MAESTRO +0.463 [+0.32, +0.59]; geometry+ESM linear,
  cluster-grouped CV, +0.352 [+0.18, +0.53]).
- Paired cluster bootstrap, geometry+ESM linear minus MAESTRO: -0.111, SE 0.048, z -2.3.
  So 669 variants *could* tell these two apart; they cannot rank adjacent rows
  (e.g. MAESTRO vs ACDC-NN, 0.01 apart).
- Variants needed to resolve a 0.02 difference at 80% power with that SE: about 30,000
  (scales as 1/SE^2; a rough extrapolation, not a measurement at that size).

### Strata (`strata.py`; n and 95% cluster-bootstrap CI per cell)

Selected cells for the geometry+ESM linear model (cluster-grouped CV). MAESTRO in brackets.
Selecting on the measured direction truncates the outcome range, so direction rows are not
comparable to the others.

| Stratum | n | rho |
| --- | --- | --- |
| all | 669 | +0.35 [+0.19, +0.53] (MAESTRO +0.46) |
| buried (rsa < 0.2) | 325 | +0.37 (MAESTRO +0.55) |
| exposed (rsa >= 0.5) | 123 | +0.11 [-0.14, +0.39] (MAESTRO +0.30) |
| volume shrinks > 30 A^3 | 267 | +0.40 (MAESTRO +0.61) |
| volume grows > 30 A^3 | 83 | -0.24 [-0.47, +0.11] (MAESTRO +0.39) |
| strand | 229 | +0.52 (MAESTRO +0.55) |
| destabilizing (499) | 499 | +0.37 |
| stabilizing (168) | 168 | -0.12 [-0.29, +0.11] |
| length >= 300 | 64 | +0.07 [-0.45, +0.51] |

The model ranks destabilizing variants and buried or shrinking sites and has no skill, or
negative skill, on stabilizing variants and on mutations that add volume. Controls beside it:
a random predictor scores +0.06 [-0.01, +0.13]; the same model refit on shuffled labels scores
-0.13 [-0.30, +0.06]. Both sit near zero, though the shuffled one is not centred on it, so
differences under about 0.15 here mean little. Family and source-organism strata are
unavailable: S669 has no organism field, and family needs the Swiss-Prot frame (below).

### Generalization curve (`generalize.py`, 100 redraws, held-out clusters)

Mean rho on held-out clusters by number of training clusters k:
1: +0.17, 2: +0.19, 4: +0.15, 8: +0.20, 16: +0.26, 32: +0.30, 60: +0.33 (95% bands run about
+/-0.3 at small k). Shuffled labels stay within +/-0.06 of zero. The curve is still rising at
the largest k S669 allows (74 clusters), which on this reading says coverage, not model
capacity, is the binding constraint. Seventy-four clusters cannot show a plateau;
that needs the larger tiers.

### Coverage of the frame (`frame.py`)

Frame: 558,577 Swiss-Prot reviewed entries, 21,420 Pfam families, 5,471 CATH superfamilies
(CATH via UniProt's Gene3D cross-reference). S669's 94 chains map to 93 UniProt entries
through PDBe SIFTS (one chain unmapped, one entry without Pfam).

| | touched | of total | share of Swiss-Prot entries in a touched family |
| --- | --- | --- | --- |
| Pfam families | 167 | 21,420 (0.8%) | 5.1% |
| CATH superfamilies | 131 | 5,471 (2.4%) | 22.3% |

Largest Pfam families with zero representation: PF00009 (4,167 entries), PF00005 (4,108),
PF04055 (3,660), PF01926 (3,100), PF03144 (2,916). Largest CATH: 3.40.50.720 (14,014),
3.20.20.70 (12,854), 2.40.50.140 (12,637). This is the "before"; the "after" needs the new tiers
scored on structures, which has not happened (see below). Entries in a touched family count an
entry once per touched family it carries, so the Pfam share is not a partition.

### Sign convention, new check

`datasets/common.sign_evidence` infers which direction means destabilizing from the data
(cavity mutations, large hydrophobic to Ala/Gly, versus all variants) and records it beside
each tier. S669: 131 cavity variants average -2.04 against -0.96 overall, 74.6% of values
negative, so low = destabilizing, matching the documented convention. The other tiers were checked
the same way after download (below).

### Regression and throughput

`score.py` on S669 reproduces `score_s669.py` exactly: 669 of 669 records identical on every
key (`compare_scored.py`, float equality). Setting torch threads to 1 in workers changed three
`esm_llr` values by 0.001, so that is off by default (`--torch-threads`). No scoring constant
was touched. Measured: 669 variants across 94 structures in 4.0 s on 9 workers (165
variants/s, ESM 35M included). That is one machine on small structures; it is not a
measurement of a 3M-variant run.

### New tiers: downloaded, normalized, sign-checked

Downloaded 2026-12-25 with approval; sizes matched the sources and sha256 sits in each
`sources.json`. Structures were downloaded afterwards (below); the table only counts records.

| Tier | Records normalized | Verified count notes | Sign (empirical) |
| --- | --- | --- | --- |
| Ssym (VariBench bty348) | 684 (342 pairs, each with direct and inverse structure) | matches the 684 claimed | low = destabilizing; 59 cavity variants average -1.76 |
| FireProtDB 2.0, ProTherm-derived slice | 6,742 single substitutions with a UniProt ID, of 8,277 ddG measurements | plan's ~24k is not the v2.0 size | **high = destabilizing** (cavity mean +1.89 vs +1.01 overall; my first guess was the opposite and the check caught it) |
| MegaScale ddG via FireProtDB (superseded by the raw-table row below) | 2,520 of 604,920 ddG measurements | 402,917 had no UniProt mapping and 199,483 were not single substitutions | low = destabilizing (cavity -1.89 vs -0.90) |
| ProteinGym v1.3 substitutions | 696,311 single substitutions | 217 assays, 2,465,767 variants in total, the rest multi-mutants | 164 of 188 assays with enough cavity variants say higher = fitter; 24 say otherwise |

Consequences: (1) the MegaScale route through FireProtDB keeps 0.4% of its measurements, so it
does not deliver the mega-scale tier; that needs the raw Lib tables (name parsing plus the
AlphaFold PDBs, both downloaded) and a quality filter of my own. (2) ProteinGym raw scores are on
assay-specific scales and must be reported per assay, never pooled. (3) FireProtDB's ProTherm slice
can overlap S669, so de-duplicate before training on it and testing on S669. (4) Fitness (ProteinGym)
and ddG tiers stay in separate tables.

### Scored on the new tiers (structures downloaded with approval)

Ssym: 357 PDB files from RCSB. FireProtDB and ProteinGym: 510 AlphaFold models (65 MB, providerId GDM,
current DB version), mean pLDDT kept. Every table below is its own benchmark; none is pooled.

**Ssym antisymmetry** (342 pairs, each scored on the direct and the inverse crystal structure;
`antisymmetry.py`). A sound predictor gives s(A to B) = -s(B to A).

| Score | Signs oppose | Median abs(s_dir + s_inv) / median abs(s_dir) (ideal 0) | rho vs experiment, direct / inverse |
| --- | --- | --- | --- |
| ddG proxy | 0 of 14 nonzero pairs | 0.00 (it returns 0 for at least one direction in 328 of 342 pairs) | +0.225 / +0.011 |
| ESM-2 35M llr | 12% | 1.79 | +0.110 / +0.046 |
| composite minus 60 | 20% | 2.20 | +0.173 / -0.036 |

All three fail. The proxy has no opinion on almost every pair. ESM's wt-marginal scores both
directions as destabilizing (direct/inverse Pearson r is -0.96, which looks like antisymmetry but is a
shared negative offset, hence the sign and residual columns). The inverse-direction rho is near
zero for all three.

**FireProtDB ProTherm-derived slice** (5,757 variants, 163 proteins, AlphaFold models; 985 variants had
no AlphaFold model; 0 scoring failures; values flipped so positive = stabilizing). rho, 95% protein-bootstrap:
ddG proxy +0.218 [+0.10, +0.32]; composite +0.105 [-0.01, +0.21]; ESM-2 llr +0.123 [-0.00, +0.31];
linear geometry+ESM fit on S669 and applied unchanged +0.334 [+0.24, +0.43] (S669 and this slice can
share proteins, so it is not clean out-of-sample); random predictor -0.008. By pLDDT: at least 90 (2,555
variants) the proxy is +0.114 and the S669-fit model +0.289; 70 to 90 (2,997) +0.311 and +0.365; below 70
only 205 variants in 14 proteins. The proxy's +0.22 here against +0.01 on S669 is not explained;
this slice is ProTherm-derived like much of S669's source literature, and the proxy rules fire more often
on AlphaFold models. I did not test either explanation.

**ProteinGym fitness** (131 assays with at least 30 scored variants, 112 proteins, at most 1,000
randomly drawn variants per assay, seed 0; 115,427 scored, 0 failures). This is fitness, not ddG, so these
numbers are a different table from S669's. Median per-assay rho: ddG proxy +0.217, composite +0.202,
ESM-2 llr +0.354, S669-fit linear +0.362, random +0.004; the proxy and composite are positive in 96% and
99% of assays, ESM in 96%. So the hand-written scores carry real signal about fitness (most plausibly
burial and substitution severity, which both stability and function depend on) while carrying none
about S669 ddG. Do not read it as validating stability. Coverage losses before the cap: 40,453 variants
had no UniProt accession from the entry name, 176,491 had no AlphaFold model, 78,160 had a construct
not found inside the AlphaFold sequence.

**Tier 7, S669 re-scored on AlphaFold models** (`af_vs_crystal.py`). 526 of 669 variants pair up (1 no
UniProt entry, 44 no AlphaFold model, 98 residues SIFTS could not map). Spearman on the same variants,
crystal vs AlphaFold:

| Score | all (526) | pLDDT >= 90 (263) | 70 to 90 (185) | < 70 (78) |
| --- | --- | --- | --- | --- |
| ddG proxy | -0.027 / -0.030 | -0.069 / -0.058 | -0.053 / -0.047 | +0.221 / +0.153 |
| composite | -0.075 / -0.088 | -0.066 / -0.084 | -0.120 / -0.078 | +0.003 / -0.123 |
| ESM-2 llr | +0.220 / +0.354 | +0.272 / +0.286 | +0.166 / +0.509 | +0.252 / +0.282 |
| linear geometry+ESM, cluster-CV | +0.373 / +0.425 | +0.456 / +0.417 | +0.235 / +0.428 | +0.384 / +0.430 |

The geometry-only scores do not change on AlphaFold models (differences within 0.07, intervals around
+/-0.2). ESM gains on AlphaFold in the 70 to 90 band, but that is a confound, not a structure effect:
the AlphaFold model carries the full UniProt sequence, so ESM sees more context than the crystal chain's
sequence. The paired subset is 79% of S669, and on it the crystal-side numbers differ from the full-set
ones (linear +0.373 vs +0.346 earlier). Bands below 70 are small. Reading: where the method's scores
carry signal, it survives the move to predicted structures; the proxy and composite had none to lose.

### Tsuboyama mega-scale tier, built from the raw tables

Parsed `Lib1-4_K50dG.csv` directly (1,868,872 rows; 1,036,330 have a single-substitution-looking name).
ddG = dG(mutant) - dG(wild type), positive = stabilizing. The raw tables carry no curation flags, so
the filter is mine: wild type and mutant both within -1 to 5 kcal/mol and a 95% CI width of at most 1,
a wild-type row present (46,247 lost), and a model file in the paper's own AlphaFold PDBs (162,049
lost; 163,490 more lost to the range and CI filter). Variants in several libraries are averaged.
Result: 661,172 unique variants over 764 wild-type names (246 designed miniproteins, 518 natural or
other). The plan's "~776k across ~331 domains" does not match what these files give. Positions index the
paper's model files (191,984 of 192,056 checked in Lib1 name the right wild-type residue). Sign: 21,429
cavity variants average -1.25 against -0.60 overall, so low = destabilizing, as declared.
655,336 variants scored; 5,836 recorded as wild-type mismatches (0.9%). Scoring took 11.4 s on 8
workers because these domains are 40 to 70 residues; throughput on small domains is not a guide to
larger proteins.

Spearman rho against ddG, pooled over all variants (95% interval from resampling proteins; domains in the
same family are not independent, so these intervals are too narrow):

| Predictor | all (655,336) | pLDDT >= 90 (324,016) | 70 to 90 (156,605) | < 70 (2,826, 4 proteins) |
| --- | --- | --- | --- | --- |
| ddG proxy | +0.216 | +0.235 | +0.202 | +0.113 |
| composite | +0.132 | +0.160 | +0.132 | +0.092 |
| ESM-2 35M llr | +0.271 | +0.335 | +0.181 | +0.298 |
| linear geometry+ESM, fit on S669, applied unchanged | +0.444 | +0.483 | +0.365 | +0.280 |
| random predictor | -0.001 | -0.002 | -0.004 | -0.008 |

Within a protein (742 wild types with at least 30 variants), median rho: proxy +0.255 (positive in 96%
of proteins), composite +0.155 (86%), ESM +0.230 (83%), S669-fit linear +0.503 (99%), random -0.002.
Designed miniproteins and natural domains behave alike (S669-fit +0.455 vs +0.441).

What this says: on 655k saturation-mutagenesis variants the hand-written proxy and composite are
positive, and not at chance as on S669 (+0.012 and -0.058). I have not tested why. The likely reason is
that saturation scans of small, tightly packed domains put most variants in the regime where the proxy's
burial and volume rules fire, while S669's variants mostly fall outside it (the proxy returned exactly 0
for 81% of S669). The S669-fit linear model scores +0.444, about the level of the mid-table S669 tools,
on a tier it never saw, though S669 and these domains can share proteins and I did not de-duplicate.
This is stability measured by proteolysis on small domains, not S669's literature ddG, so the two
tiers should not be averaged.

### De-duplication and the learning curve (`dedup.py`, `scale_fit.py`)

Training proteins within 30% identity of any S669 chain (same identity measure as the folds) were removed:
249 of 764 Tsuboyama wild types and 33 of 163 FireProtDB proteins. The measure is conservative for short
sequences, so this over-removes if anything. Then the 10-feature model (9 geometry features plus ESM-2
35M llr) was trained on the remaining variants and tested on all 669 S669 variants, 95% interval from
resampling S669 clusters. Reference: MAESTRO +0.463; the S669-only cluster-CV linear model +0.346.

| Training set | Variants (proteins) | Linear rho | Gradient boosting rho |
| --- | --- | --- | --- |
| Tsuboyama, de-duplicated | 467,759 (515) | +0.391 [+0.22, +0.56], AUC 0.657 | +0.376 [+0.20, +0.55] |
| Tsuboyama, not de-duplicated | 655,336 (764) | +0.391 | +0.409 [+0.22, +0.59] |
| FireProtDB ProTherm slice, de-duplicated | 5,178 (130) | +0.336 [+0.15, +0.51] | +0.322 |
| FireProtDB, not de-duplicated | 5,757 (163) | +0.344 | +0.341 |

Learning curve, Tsuboyama de-duplicated, mean of 3 seeds: linear +0.368 at 300 variants, +0.395 at 1,000,
+0.390 at 10,000, +0.391 at 467,759. Gradient boosting +0.309 at 300, +0.375 at 10,000, +0.394 at 100,000,
+0.385 at 467,759.

**More data does not help this model.** The linear model is flat from about 1,000 variants; boosting
plateaus near 30,000. De-duplication changes the result by under 0.035, so leakage was not what
produced the earlier numbers. Training on 468k variants lifts S669 rho from +0.346 (S669-only
cluster-CV) to +0.391, a gain well inside the intervals, and it stays about 0.07 below MAESTRO. With these
ten features the limit is the features, not the number of measurements: a run at 3M variants would
land on the same plateau. Closing the gap needs new inputs, not more rows.

### New-features experiment: ESM-2 per-site information (`embed_experiment.py`)

The learning curve said the limit is the features, so I gave the model more of ESM-2 35M: the 480-d
hidden state at the mutated site, the full 20-amino-acid predicted substitution profile (esm_llr is one
entry of it) and wild-type/mutant one-hots, all from one forward pass per sequence. Trained on
de-duplicated Tsuboyama (148,042 variants, 515 proteins, at most 300 per protein), tested on all 669
S669 variants; 95% intervals from resampling S669 clusters (about +/-0.17 for every row).

| Features | Linear rho | Gradient boosting rho |
| --- | --- | --- |
| 10 original features | +0.390 | +0.401 (AUC 0.675) |
| + 20-d profile + one-hots (70) | +0.381 | +0.359 |
| + 480-d site embedding + profile + one-hots (550) | +0.326 | +0.405 (AUC 0.671) |

**No gain.** Nothing beats the 10-feature model, and none comes near MAESTRO (+0.463). To separate "features
are useless" from "the Tsuboyama-trained model does not transfer", the same feature sets were run as
S669-only cluster-grouped 5-fold CV: linear +0.352 (10 features), +0.406 (with profile), +0.106 (with
embedding, which overfits 669 rows); boosting +0.267, +0.269, +0.316. The profile may help linear
models a little and the embedding may help boosting a little in-distribution, but each difference is
smaller than the intervals, and neither carries over to training on Tsuboyama. So adding more ESM-2 35M
output is not the missing ingredient. Untried: larger ESM checkpoints, evolutionary alignments (MSA) and
structure-aware embeddings, none of which I downloaded or ran.

### What is not done

Not done: Pfam-reweighted metrics on scored variants beyond S669 (the family frame
exists; labels per scored variant do not), Meltome, ProThermDB and ThermoMutDB (no verified bulk URL),
de-duplication of FireProtDB's ProTherm slice against S669, a clean out-of-sample test of the S669-fit
model, and any run near 3M variants. Measured scoring throughput: 89 to 165 variants/s on this
9-core machine for small crystal structures; 497 variants/s on 163 AlphaFold models with 6 workers.
