# AlphaFold DB integration audit

Date: 2026-12-25 (P0 implementation)

## Scope and existing inventory

The repository already had a structure feature split between Spring and the browser:

| Area | Existing code | Behaviour before this work |
|---|---|---|
| Core structure lookup | `StructureController`, `StructureService`, `WebProteinSources`, `ProteinSources` | Resolved UniProt names/accessions, listed PDB IDs, read a small AlphaFold summary from the prediction API, and proxied legacy PDB/model files. Also served ESMFold sequence folding. |
| Core errors | `StructureErrors` | Mapped structure failures to `{message}` or `{message, code}` responses. |
| Core mutations | `MutationController`, `MutationService`, `MutationProposer` | AlphaMissense checks and literature evidence. Unchanged. |
| Browser viewer | `structure-viewer.js`, iCn3D iframe | Fetches legacy structure files, draws one model, exposes residues, confidence colouring and highlight/paint helpers. |
| Protein page | `proteins.js` | Used `/api/structures/entry/{accession}` and legacy `/api/structures/file/...`; showed basic AlphaFold summary and a pLDDT strip. |
| Mutation panel | `mutations.js` | Consumed `protein:shown`/`protein:hidden`; did not publish the selected variant back to the structure view. |
| Regressions | `tools/StructureCheck.java`, `tools/MutationCheck.java`, `tools/run_regressions.py` | Checked catalog, legacy resolver, PDB/AlphaFold legacy fetching, folding, viewer reuse and mutation rules. |

## Decisions

1. **Spring core remains the owner of AlphaFold retrieval and normalization.** The Node gateway already forwards all non-`/api/v1/` `/api` requests to the Spring core. No second proxy or browser-direct AlphaFold fetch was added. Static assets stay in `src/main/resources/static`.
2. **New service and controller instead of rewriting legacy classes.** `AlphaFoldService` owns AlphaFold DB discovery, metadata, pLDDT mapping, PAE and the persistent cache. `ProteinStructureController` exposes the new endpoints. Legacy `/api/structures/...` endpoints remain intact for existing consumers (`StructureCheck`, protein research, benchmark views and older links).
3. **Allowlisted HTTPS only.** `SafeProviderFetcher` accepts only `https://alphafold.ebi.ac.uk` paths under `/api/prediction/` and `/files/`, validates redirect hops, applies timeouts and byte ceilings, and never forwards credentials.
4. **Explicit identity, never silent choice.** Accessions are exact canonical UniProt accessions. Isoform accessions are rejected with the canonical accession in the message. Name searches return all matches. AlphaFold entries are filtered to the exact canonical `uniprotAccession`; isoform-only or other-provider rows are reported as a no-prediction/explanation state, not substituted.
5. **Normalized provenance and confidence.** Responses carry provider, model identifier/version, tool, source/API/model URLs, attribution, license terms, retrieval time, coverage, mapping note, metric fractions and cached flags.
6. **Scientific copy is constrained in code and UI.** pLDDT is prediction confidence (not stability, B-factor or proof of function). PAE is predicted aligned error in Å (not measured displacement or dynamics). A mutation marker is a wild-type reference overlay, not a predicted mutant; contacts, clashes and active/catalytic sites are explicitly marked not evaluated.
7. **Persistent content-addressed cache.** Metadata listings use `SYNTHEOS_ALPHAFOLD_METADATA_TTL_HOURS` (default 24 h). Coordinates and PAE are stored by SHA-256 under `SYNTHEOS_STRUCTURE_CACHE` (default `data/structure-cache`). Cache files are atomically replaced, corrupt/oversized/unparseable cached assets are discarded, and a stale listing is shown with a warning when the provider cannot be reached. In Compose the core's `/app/data` volume keeps this cache across restarts.
8. **Legacy viewer reused.** The new flow loads raw AlphaFold PDB text into the existing `StructureViewer` instance. This preserves iCn3D reuse, existing image download and mutation-painting behaviour, while new confidence and PAE panels stay outside iCn3D.

## Risks found and handled

| Risk | Handling |
|---|---|
| SSRF via provider URLs or redirects | Allowlisted host/path validation in `SafeProviderFetcher`; invalid URLs yield explicit unavailable states rather than fetches. |
| Oversized or malformed PDB/PAE/API payloads | Per-endpoint byte ceilings, content-type/HTML checks, JSON shape validation, square numeric PAE validation, residue parsing checks. |
| Wrong residue numbering between UniProt and PDB | Sequence-based offset mapping with votes, explicit mapping method/offset/matched counts, missing residues kept absent, gaps shown in the strip. |
| Silent isoform or wrong-provider model | Exact accession filter, explicit rejection explanation, provider/version retained in UI and cache keys. |
| Retry storms / rate limits | Bounded retries (max 2), capped Retry-After/backoff, clear 503 messages, concurrent request coalescing for downloads. |
| Cache/network race or partial files | Per-structure locks, atomic JSON/blob writes, content-addressed blobs, old version blobs preserved on refresh. |
| Offline or flaky AlphaFold DB | Cached metadata/coordinates/PAE remain usable; stale listing fallback includes a warning; UI offers retry. |
| Overclaiming in UI or mutation flow | Source badges, explicit confidence/PAE caveats, no-confidence and missing-PAE states, mutation validation against modelled residues with a blocking message instead of a wrong marker. |
| Regression of legacy flows | Existing endpoints/classes preserved; legacy checks still run in `tools/run_regressions.py`. |

## P1 Phase D implementation record (2026-12-25)

- **Comparison.** `StructureComparisonService` and `GET /api/structures/compare` compare two existing AlphaFold DB and/or PDB structures. The service performs global sequence alignment, C-alpha superposition with Horn quaternions, iterative 8 A outlier reporting and explicit scope/caps. It never builds a mutant model. `residue-review.js` adds the Compare tab with dual existing-structure viewers and independent metadata/confidence/PAE.
- **Project persistence.** Optional `structure` was added to the Spring project API and Node `platform/projects.mjs` mirror with identical source/kind validation, legacy-write preservation and revision archival. The structure page's **Save reference** dialog writes this exact reference without altering the sequence or implying mutant prediction.
- **Cache lifecycle.** `SYNTHEOS_STRUCTURE_CACHE_MAX_MB` limits coordinate/PAE blobs. Cleanup removes orphan blobs and evicts oldest non-project-referenced structures; project references from `data/protein-projects` are scanned so saved selections retain cached assets. `/api/structures/cache` and `POST /api/structures/cache/cleanup` expose status/cleanup.
- **Mutation/candidate provenance.** Mutation `Landscape` and `Check` carry `StructureEvidence`, warnings, `checksRun`, `checksNotRun` and `rejectionReasons`; `MutationProposer.Candidate` and `Proposal` preserve them. Fixed verdicts and the researcher approval gate are unchanged. The mutation UI displays source/version confidence, warnings, checks and non-pass reasons.
- **Benchmarks and exports.** Benchmark screens show source-aware structure warnings and candidate provenance; missing source/version is stated rather than inferred. Protein Lab Markdown exports include exact structure source/model/version/provider/internal id/selection and the structure URL.
- **Caveats retained.** Experimental PDB B-factors are never presented as pLDDT or stability. Predicted models remain prediction/confidence evidence. RMSD is only meaningful over the reported aligned pairs/chains/exclusions; the dual previews are not transformed into a shared frame. No mutant or new-sequence structure is predicted.

## Remaining limits

- New-mutant folding, AlphaFold 3, experimental stability validation and wet-lab readiness are not implemented.
- VAST+ / proteome-wide context, domain-level colouring, PAE plots in 3D and Phe/Pae contact map overlays are not part of this work.
- Mutation overlay places one validated wild-type marker. It does not model the mutant, re-fold, measure clashes, or evaluate functional sites/contacts.
- Structure comparison previews show each structure in its own orientation; the reported RMSD comes from server-side fitted C-alpha pairs and does not apply the transform to the drawings.
- PAE display can be downsampled to 260 bins using the maximum per display cell; the raw matrix is unchanged and the UI states the downsampling.
- Benchmark runs are produced by the external benchmark service; the UI reports structure source/version only when that saved run contains it and otherwise states provenance is unrecorded. No benchmark service schema migration was made.
- No browser screenshots or recorded interaction capture were produced in this environment; verification is automated/unit/static plus documented commands.
- Chunking for very large proteins is not implemented; the viewer already draws AlphaFold PDB files and the page discloses large-model display limits through normal viewer behaviour.
