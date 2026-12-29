# Validation against experimental data

The eight stability benchmarks in [`../BENCHMARKS.md`](../BENCHMARKS.md) are
proxies built from hand-chosen constants. This directory measures how well they
agree with experiment, using [S669](https://doi.org/10.1093/bib/bbab555): 669
single-point variants across 94 proteins with measured ddG, the structures they
were measured on, and predictions from 20 published tools, so the comparison is
against real baselines on identical data.

Results, and what they mean for the product, are in [RESULTS.md](RESULTS.md).

## Running it

The dataset is 44 MB compressed and about 200 MB expanded, so it is fetched, not
committed. `validation/data/` is git-ignored.

```bash
pip install -r ../requirements.txt
python validation/fetch_s669.py validation/data
python validation/score_s669.py validation/data/S669/S669.csv validation/data/S669/pdbs . validation/scored.json
python validation/features.py validation/scored.json
```

`score_s669.py` runs every variant through `StabilityBenchmarkEngine.score()`
and records all metrics plus the 20 baseline predictions. `features.py` reports
the per-feature correlation and the ceiling if the composite weights were refit.

For the ESM-2 comparison, which needs `torch` and `fair-esm` (not in
requirements.txt):

```bash
pip install torch fair-esm scikit-learn
python validation/extract_seqs.py validation/data/S669/S669.csv validation/data/S669/pdbs . validation/seqs.json
python validation/esm_score.py validation/seqs.json validation/esm.json esm2_t12_35M_UR50D
python validation/combine.py validation/scored.json validation/esm.json
python validation/nonlinear.py validation/scored.json validation/esm.json
```

## Conservation features and the Agnes measurement

Evolutionary conservation at the mutated site is the input every published tool above Syntheos uses and the model had
not tried. It comes from a local [MMseqs2](https://github.com/soedinglab/MMseqs2) search against UniRef50.

```bash
brew install mmseqs2                     # or conda install -c conda-forge -c bioconda mmseqs2
mkdir -p validation/data/uniref50 && cd validation/data/uniref50
mmseqs databases UniRef50 db tmp         # about 9 GB download, 60-80 GB on disk while it builds; git-ignored
cd ../../.. && python validation/conservation.py build validation/data --threads 8
```

`conservation.py` writes one cache file per protein under `validation/data/conservation/` (S669 chains from
`baseline/seqs.json`, Tsuboyama chains from the models' CA sequences), so a re-run only searches proteins it has not seen.
Hits that are 95% identical or more to the query are dropped (UniProt holds the query itself, and it would only say
"wild type"); a protein with no homologs gets the background and an effective sequence count of 0 rather than zeros that
look like a measurement. `models.feature_row` appends the five columns after `esm_llr`; pass `conservation=False` for the
ten features of the shipped model, which is what the other-tier scripts (`scale_fit.py`, `tier_report.py`,
`embed_experiment.py`, `af_vs_crystal.py`) do because those tiers were not searched.

`agnes_rank.py` asks Agnes (`/v1/systemone`, the endpoint `AgnesScreen.java` uses) to rank real variants from their
features, in six runs (old scorecard inputs, measured inputs, measured + conservation, a feature-shuffled control, residue
pair only, protein id + variant name only), on S669 and on a 600-variant Tsuboyama sample. Every response is cached in
`validation/data/agnes_cache/`. It needs `AGNES_API_KEY` in the environment and stops, writing nothing, if the key is missing
or quota runs out. S669 rows are marked possibly contaminated; the Tsuboyama sample is the test a claim rests on.
`measure_all.py` never calls Agnes: `baselines.py` and `scoreboard.py` read the stored `out/agnes.json`.

```bash
set -a; source .env; set +a
python validation/agnes_rank.py validation/data validation/data/baseline/seqs.json validation/out
```

## Conventions that will bite you

**Sign.** S669 reports ddG with **negative meaning destabilizing**. The engine's
`ddG_kcal_mol` is the opposite: positive means destabilizing (`+2.8` for a buried
polar residue). `score_s669.py` stores both the raw value and a flipped one;
compare on the flipped column. The convention was confirmed from the data rather
than assumed: 499 of 669 values are negative, and bulky-to-Ala/Gly cavity
mutations average -2.09.

**Residue numbering.** Map variants through PDB author numbering from the
`PDB_Mut` column, which is what the engine indexes by. The `Seq_Mut` column
indexes a gapless reference sequence and disagrees with the deposited structures
on 52 of the 669 variants, silently scoring the wrong residue.

**Cross-validation folds.** Any refit must split folds by sequence cluster (`folds.py`, ~30% identity), not by PDB ID and not by
variant. Several proteins contribute dozens of variants each, so a variant-level
split puts the same structure in train and test and inflates the result.

## Scale programme tools

| Script | What it does |
| --- | --- |
| `datasets/run.py <tier> fetch\|inspect\|normalize` | one fetcher per tier into a normalized schema (`datasets/__init__.py`); `sign_evidence.json` and `sources.json` (sha256, date) per tier |
| `score.py <normalized.jsonl> . <out.jsonl>` | parallel, resumable scoring over structures, JSONL out; replaces `score_s669.py` |
| `compare_scored.py old.json new.jsonl` | exact regression diff against the legacy scorer |
| `folds.py` | 30% identity clusters, variant-balanced folds (used by `combine.py`, `nonlinear.py` with `seqs.json` as a third argument) |
| `frame.py` | Pfam / CATH (Gene3D) coverage of the benchmark against Swiss-Prot |
| `prepare_structures.py`, `antisymmetry.py`, `tier_report.py`, `af_vs_crystal.py` | attach PDB/AlphaFold structures to a tier, Ssym antisymmetry, per-tier table with pLDDT bands, S669 crystal vs AlphaFold |
| `sample.py`, `generalize.py`, `power.py`, `strata.py` | stratified draw, rho vs training families, CI/power, strata with controls |

S669 end to end: `python datasets/run.py s669 normalize --dest data`, then
`python score.py data/s669/normalized.jsonl .. data/s669/scored.jsonl`. These scripts need
`scikit-learn`, `scipy` and (for ESM) `torch fair-esm` on top of requirements.txt.
Assays are never pooled: ddG, fitness and Tm each get their own table.
