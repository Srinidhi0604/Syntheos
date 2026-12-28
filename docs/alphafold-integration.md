# AlphaFold DB integration

This page documents the P0 AlphaFold DB flow added for the Protein structures page. It uses precomputed AlphaFold DB models only: no novel-sequence folding beyond the existing ESMFold flow, no AlphaFold 3, and no predicted mutant structures.

## Architecture

- **Spring core owns provider access.** `src/main/java/dev/litreview/service/AlphaFoldService.java` resolves UniProt entries, discovers AlphaFold predictions, normalizes metadata, downloads and caches coordinates/PAE and computes residue mappings.
- **Safe HTTP.** `SafeProviderFetcher.java` permits only HTTPS requests to `alphafold.ebi.ac.uk` under `/api/prediction/...` and `/files/...`, validates every redirect, applies connect/read timeouts, caps response sizes and sends a browser-like non-secret User-Agent (AlphaFold file URLs reject requests without one).
- **Endpoints.** `ProteinStructureController.java` exposes the routes below. `StructureErrors.java` maps failures to `{message}` / `{message, code}` envelopes. The Node gateway forwards these routes to Spring; no gateway changes were needed.
- **Persistence.** Default cache: `data/structure-cache`. Override with `SYNTHEOS_STRUCTURE_CACHE`. Size limit: `SYNTHEOS_STRUCTURE_CACHE_MAX_MB` (default 512 MB). Compose core mounts `/app/data`, so the cache persists in the workspace volume; for standalone/local Compose it is under `data/`. Listing TTL: `SYNTHEOS_ALPHAFOLD_METADATA_TTL_HOURS` (default 24 hours).
- **Browser.** `static/alphafold-view.js` holds DOM-free helpers (confidence bands/summary, PAE colour/domain/downsampling, residue mapping and mutation validation). `static/proteins.js` uses the new endpoints and the existing `StructureViewer`; `mutations.js` publishes selected variants to the overlay.

## Cache layout

```
data/structure-cache/
  structures.json        normalized structure metadata by internal id
  predictions.json       accession listing cache (with TTL)
  coordinates/<sha>.pdb  content-addressed raw PDB text
  pae/<sha>.json         content-addressed raw PAE JSON
```

- Internal ids have the form `af-<accession>-<12-hex>` derived from provider, accession, model entry/identifier and version. Refreshing a provider version creates a new id and keeps the old structure/blob available.
- JSON writes use temp files and atomic move where supported. Blob writes are content-addressed and idempotent.
- On restart, records and blobs are read from disk. Missing/corrupt blobs are re-fetched when possible; invalid cached JSON is ignored.
- Orphan blobs (not referenced by any legacy structure record) are removed by cleanup. Coordinate/PAE blobs are shared by content hash and are kept when any structure, or any saved Protein Lab project `structure` reference, still points to them. If the cache exceeds `SYNTHEOS_STRUCTURE_CACHE_MAX_MB`, the oldest non-project-referenced blobs are evicted after a write and cleanup can be requested explicitly. Project references are read from `data/protein-projects/*.json`; a failed project scan evicts no referenced structure.
- Cache status reports total blob bytes, configured limit, coordinate/PAE file counts, structure/listing counts and whether the limit is exceeded.

## API

All routes are GET and are forwarded by the gateway. Errors use `{"message": "...", "code": "..."}` where a code is available.

| Route | Purpose | Notes |
|---|---|---|
| `/api/proteins/resolve?q=` | UniProt accession lookup or name/gene search | Rejects isoform accessions with the canonical accession in the message. Name searches return all matches; never chooses silently. Returns `ResolveResult` with `state` (`resolved`, `matches`, `no-entry`, `no-match`). 400 for invalid input. |
| `/api/proteins/{accession}/predictions?refresh=false` | AlphaFold DB prediction listing and protein facts | Canonical accession only. Returns `Listing { accession, protein, fetchedAt, models, state, message, cached }`. `state` is `models` or `no-prediction`; zero models is a clean 200 response. `refresh=true` forces provider revalidation. Stale cache is served with a `message` if the provider is unavailable. |
| `/api/structures/{id}/metadata` | Normalized structure metadata, residue mapping and confidence | `id` is the internal id from a listing. First use downloads/caches coordinates. Returns `Structure` with fields including `providerId`, `modelIdentifier`, `modelVersion`, `toolUsed`, `sequence`, `coverage`, `residues[]`, `mapping`, `confidence`, `coordinates`, `pae`, `metric`, `provenance` and `cached`. |
| `/api/structures/{id}/coordinates` | Raw PDB coordinates text | `chemical/x-pdb`, from the cache or provider; unavailable structures return 404 with `code`. |
| `/api/structures/{id}/pae` | Normalized PAE matrix | Returns `PaeMatrix` with `pae` (double[][]), `residueNumbers`, `size`, `min`, `max`, `units` (Å), `description`, `retrievedAt`, `cached`. Missing/unverifiable/unreadable PAE returns an explicit 404 envelope rather than zeroes. |
| `/api/structures/compare?leftSource=&leftId=&rightSource=&rightId=` | Side-by-side comparison of two existing structures | `source` is `af` or `pdb`; `af` ids may be an internal structure id or a canonical UniProt accession. Always `no-store`. Returns `Comparison` with `left`, `right`, `alignment`, `comparable`, `state`, `message`, `warnings`, `interpretationNote`. Never creates or predicts a mutant model. |
| `/api/structures/cache` | Cache usage and limit | `CacheStatus {bytes,maxBytes,coordinateFiles,paeFiles,structures,listings,overLimit}`; `no-store`. |
| `POST /api/structures/cache/cleanup` | Remove orphan blobs and evict oldest non-project-referenced blobs until within the limit | Returns `{deleted, cache}`; `no-store`. Project-referenced structures are preserved. |

`Structure` metadata includes:

- source/provider and model identity/version/tool, gene/organism/description, created date, sequence and coverage;
- residue entries (`chain`, `resi`, `insertionCode`, `aa`, `plddt`, `sequenceIndex`);
- mapping details (`method`, `offset`, `observed`, `matched`, `sequenceLength`, `unmapped`, `note`);
- confidence summary (`available` is false when pLDDT is unavailable or all zero; otherwise mean and band fractions);
- coordinate and PAE availability/provenance/URLs/hash/retrieval time;
- provenance: provider name, source record URL, API URL, model URL, attribution, license and terms URL.

## Residue mapping and confidence

- PDB residues are aligned to the AlphaFold/UniProt sequence to determine numbering offsets (preferring direct numbering on ties). Missing/unmodelled residues are not invented.
- The sequence strip shows `sequenceIndex`/original residue numbers, confidence colours, chain separators and gaps such as `… N missing` where sequence positions are absent from the model.
- pLDDT bands use AlphaFold's thresholds: ≥90 very high, ≥70 confident, ≥50 low, <50 very low.
- If no confidence data is present (`available: false`), confidence colouring is disabled and the confidence panel says `No confidence data in this model`.

## Browser flow and states

1. Find/search uses `/api/proteins/resolve`; accession or PDB links open directly.
2. A UniProt page loads `/api/proteins/{accession}/predictions`.
   - No predictions and no PDB: explicit `No structure available` state with UniProt link.
   - Predictions: selector for multiple models (`Model v… · provider · identifier`), metadata, then raw coordinates text, then draw.
   - PDB remains available through the legacy source switch and selector.
3. Loading/error states: lookup failure, metadata unavailable, coordinates unavailable, viewer failure (WebGL/file/draw) and PAE load failure each show a specific message with retry where useful.
4. Source badges state prediction/experimental origin (`AlphaFold DB — predicted`, `RCSB PDB — experimental`, or `Predicted by ESMFold2 (not AlphaFold DB)`).
5. Facts show provider, model/version, modelled range, mean pLDDT (labelled as prediction confidence, not stability), PAE state, coordinate/cache state, retrieval time and AlphaFold provenance link.
6. Confidence panel: line/scatter plot of per-residue pLDDT with band background, mean/residue count and a live readout (sequence position, PDB residue, chain, residue, pLDDT and band). Hover/click/keyboard selection stays synchronised with the sequence strip and 3D highlight. The legend shows band shares when confidence colouring is active.
7. PAE panel:
   - `PAE not provided for this model` or availability-unknown/unreadable states are shown explicitly.
   - Available matrices render a heatmap with residue axes, Å scale/legend, hover readout and keyboard navigation.
   - Display downsampling above 260 bins uses the maximum per cell; the UI discloses it and keeps the raw matrix unchanged.
   - Selecting a PAE cell maps the row residue through metadata and selects/highlights the corresponding residue.
   - Wording states PAE is predicted aligned error / uncertainty, not measured displacement.
8. Mutation overlay: `mutations.js` emits `protein:mutation` with the accession/position/wild/mutant. `proteins.js` validates the position against the loaded metadata sequence and modelled residues. It places one marker only when valid; missing/out-of-range/mismatched positions produce a blocking explanation instead of a wrong marker. The label is `Wild-type reference with mutation overlay`; contacts, clashes and annotated active/catalytic sites are marked `not evaluated`, and no mutant model is produced.
9. Loading/empty metadata and failed coordinate/PAE fetches preserve useful page state and show retry actions. Cached copies are indicated.

## Environment and deployment

| Variable | Default | Effect |
|---|---|---|
| `SYNTHEOS_STRUCTURE_CACHE` | `data/structure-cache` | Directory for structure metadata/listing JSON and content-addressed coordinate/PAE blobs. |
| `SYNTHEOS_STRUCTURE_CACHE_MAX_MB` | `512` | Soft size limit for coordinate/PAE blobs. Exceeding it triggers oldest-first eviction of non-project-referenced structures. |
| `SYNTHEOS_ALPHAFOLD_METADATA_TTL_HOURS` | `24` | Listing metadata freshness threshold; explicit `refresh=true` bypasses it. |

In `compose.yaml`, core mounts the workspace volume at `/app/data`, so `data/structure-cache` is persistent without extra compose configuration. In `compose.local.yaml`, host `./data` is mounted at `/app/data` for the core.

## Comparison, project references and workflow provenance (P1)

- **Comparison.** The Protein structures Residue review tab's **Compare** view compares two existing structures: AlphaFold DB predicted models and/or RCSB PDB experimental entries. Both sides are parsed to first-model C-alpha atoms, aligned with global Needleman-Wunsch sequence alignment (match +2, mismatch -1, gap -2; capped at 6000 residues), then superposed with Horn quaternion fitting. An 8 A iterative outlier exclusion is applied and reported, with all-pair RMSD, used/aligned/excluded pair counts, per-chain pairs, exclusions, RMSD scope and cap disclosures. Missing/unmodelled residues are never invented. Different sources, two predicted wild-type models, two experimental structures, multi-chain files, missing model versions and low confidence each produce explicit warnings; no raw confidence is treated as stability.
- **Comparison limits.** RMSD is valid only over the reported residue pairs and chains. Comparison of two predicted models is not mutant-vs-wild-type analysis. Previews show each structure in its own orientation; the server-side fitted transform is not applied to the 3D drawings. Mutant structures are never generated. Temporary ESMFold folds cannot be compared because they have no durable id.
- **Project/candidate persistence.** A structure selection can be saved on a Protein Lab project from the structure page (`Save reference`). The optional `structure` object records `source` (`af` or `pdb`), `kind` (`predicted` or `experimental`), `model`, optional `internalId`, `accession`, `modelIdentifier`, `modelVersion`, `provider`, `name`, chain/residue selection and `selectedAt`. Both the Spring project API and the Node gateway mirror validate it, preserve it on legacy writes that omit the field, and archive it in revisions. Older projects without `structure` remain readable. The legacy project `protein`/`source` fields are also populated for compatibility.
- **Mutation review/candidates.** Mutation service results and AI proposal candidates carry optional `structure` evidence (source, label, kind, accession, model id/version, retrieval time, warnings), plus `checksRun`, `checksNotRun` and `rejectionReasons`. Candidate objects preserve these fields separately from the fixed-rule verdict. The mutation UI shows the wild-type reference model scope, whether the model version was confirmed, source-aware warnings and why a candidate did not pass. Structure evidence never changes the fixed verdict or the researcher approval gate.
- **Benchmarks.** Benchmark screens show source-aware structure notes on the summary and candidate cards. Experimental PDB B-factors are not presented as pLDDT or stability; unrecorded source/version is stated explicitly. Benchmark computations remain responsible for their own structure reference and validation.
- **Exports.** Protein Lab project Markdown export includes the exact recorded structure source, model, version, provider, internal id and selection, plus the structure URL, and states that no mutant structure was predicted. Missing provenance is marked as not recorded rather than guessed.

## Tests and checks

- `src/test/java/dev/litreview/service/AlphaFoldServiceTest.java` — resolve, discovery/no-prediction, metadata/confidence/mapping, PAE, missing/invalid/unavailable states, retries, restart persistence, refresh version retention, concurrency, URL/allowlist and parser failures using deterministic fixtures in `src/test/resources/alphafold/`.
- `src/test/java/dev/litreview/service/SafeProviderFetcherTest.java` — URL and redirect allowlist validation.
- `src/test/java/dev/litreview/service/StructureComparisonServiceTest.java` - sequence alignment/gaps, known rigid transform RMSD recovery, invalid input and comparison validation.
- `src/test/java/dev/litreview/web/ProteinProjectControllerTest.java` - project revision rules plus structure-reference validation and preservation across legacy writes.
- `tools/check-alphafold-view.cjs` — pure helper checks (bands/summary, PAE downsampling/colour/domain, residue mapping and mutation validation).
- `tools/AlphaFoldCheck.java` — static wiring/copy/template/styles/documentation checks.
- Existing `tools/StructureCheck.java`, `MutationCheck.java` and the rest of `tools/run_regressions.py` continue to run.

Commands (Windows PowerShell quoting matters):

```powershell
mvn -q test "-Dtest=AlphaFoldServiceTest,SafeProviderFetcherTest"
mvn -B clean package
node tools/check-alphafold-view.cjs
python tools/run_regressions.py
```

## Deferred / out of scope

- New-mutant folding, AlphaFold 3, experimental validation and any stability assay are not implemented.
- VAST+ or proteome/context views, domain-centric summaries and advanced PAE/3D overlays.
- Re-folding mutated sequences, mutant structural prediction, clash/contact/active-site annotation sources.
- Provider-side search beyond UniProt/AlphaFold DB metadata; batch accession ingestion; large-scale background prefetch.
- Screenshots/browser recordings could not be produced in this environment; see the audit for the current verification record.
