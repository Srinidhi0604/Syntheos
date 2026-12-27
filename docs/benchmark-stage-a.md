# Benchmark Stage A: foundation

Implemented on the current `feature/protein-intelligence` branch. The existing design route and legacy archive fields remain readable. New runs add `analysis_schema_version: 2.0`, `policy_version`, `structure_context`, `functional_sites`, `candidate_analyses`, `aggregate_metrics`, `provider_status`, `provenance`, and `warnings`. New findings are reference-only. The old composite and thermodynamic proxy fields remain legacy heuristics.

## Gap matrix against plan.md

| Requirement | State after Stage A | Code / evidence |
| --- | --- | --- |
| AlphaFold retrieval and viewer | Implemented separately | `AlphaFoldService.java`, `alphafold-view.js` |
| Reference PDB and existing geometry gate | Implemented | `pipeline.py`, `benchmarks.py` |
| Functional site and ligand inventory | Partial: researcher sites and PDB ligands; no curated API mapping | `functional_site_analysis.py` |
| Versioned evidence and missing-value contract | Implemented for new candidate reference fields | `protein_analysis.py`, `tests/test_stage_a.py` |
| Legacy archive compatibility | Implemented | `main.py`, `tests/test_stage_a.py` |
| Atomic design archive write | Implemented for one process | `main.py` |
| mmCIF, SIFTS, assembly mapping | Absent | PDB author numbering only |
| Independent interface assessment | Partial: contacts exist without verified assembly | `benchmarks.py` |
| Mutant modeling, external stability predictor | Unavailable; explicitly `not_configured` | `protein_analysis.py`, `pipeline.py` |
| Reference evidence report and residue focus | Partial Stage B: site inventory and candidate table are linked to coordinate/viewer selection | `benchmarks.js`, `benchmark-workspace.html` |

## Scope and limits

The new candidate record has a stable identity derived from chain, author residue number, insertion code, wild type and mutant. A missing metric is `null` with an unavailable status. Source coordinates are hashed. The assembly is explicitly marked as unverified asymmetric unit; the contract makes no biological interface claim. Existing runs have no new contract and the API returns empty or null additive fields for them.

The archive uses a same-directory temporary file and atomic replace under an in-process lock. This prevents partial JSON from a local crash, but multiple service processes still need an external lock or transactional database. Structure fetch retries already exist; remote curated annotation providers and mmCIF mapping are not yet implemented. No new provider, license or environment variable was introduced.

Stage B progress: HETATM lookup now identifies observed ligands by chain, author number, insertion code, and chemical ID; a synthetic metal fixture checks contact distance. Predicted pockets do not hard-block. The report shows sites, ligands, per-candidate function status, and recorded gate reasons. Residue buttons focus the loaded coordinates when the same chain and author residue are present. Cross-chain contacts are exposed as reference geometry with an explicit unverified-assembly finding. Curated annotation mapping, biological-assembly transforms, atom-level mutant comparisons, and live browser QA remain open.

Policy correction: a functional `BLOCK` now changes the evaluated proposal to `REJECTED` before it enters scoring, behavioral analysis, or the Agnes judge. This applies to new runs only; existing archives retain their recorded decisions. Failed proposals retain their supplied identity, and malformed proposals with missing mutation identity receive a unique round/position ID. Candidate deduplication uses chain, author position, insertion code, wild type, and mutant instead of display text.

Run the offline gate with `python -m pytest -q tests/test_stage_a.py`. The older `tests/test_functional_site_analysis.py` downloads PDBs and remains a separate network check.

Proposal addressing: a proposal names a chain and a residue number, and every lookup reads the residue with no insertion code, the one `chain[number]` returns, so 52A is never mistaken for 52 and a residue that exists only as 52A is rejected as not found. The contact-graph percentile is built once per chain, and for a chain of more than 2000 residues (`MAX_CENTRALITY_RESIDUES`; about four seconds at that size and twenty at 4000) it is `null`, which Stage A cannot read as above 85. A round evaluates at most five proposals (`MAX_PROPOSALS_PER_ROUND`).
