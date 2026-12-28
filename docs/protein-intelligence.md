# Protein intelligence and scientific review

## Open a protein

Open **Protein structures** and search for a UniProt accession. The sidebar shows identity, available models, matching projects, annotations and publications from the library and saved research sessions. Refresh after adding papers. A PDB entry opened on its own has no verified UniProt mapping. Source links remain available.

Select a residue in 3D or in the sequence. Shift-click a second residue on the same chain to extend the range. The selection covers displayed residues between the endpoints, including only coordinates present in the file. The predicted-model score shown for a range averages displayed residues with scores. Experimental resolution and prediction confidence are different measures. Comparison switches structures and clears the selection.

## Inspect the sources

- Sequence matches require a protein name or identifier in the document and a matching amino acid at the reported sequence position. Alternative numbering and papers about several proteins can still cause errors.
- A paper shown as related may mention the protein without documenting the selected region. Manual associations remain researcher links. Inspect the quoted passage and original source before using it.
- The screen shows up to 200 variant passages and 30 uncertain mentions. The disagreement explorer compares directional words for the same explicit variant and outcome across different DOIs. It can miss contradictions and cannot resolve differences in methods or populations.
- **Disagreements** reads the server's claim graph (`/api/claims/{accession}`), which indexes every corroborated change passage by protein and residue and records a conflicting pair when two papers report an opposite direction, a magnitude at least twice the other, or an opposite harmful/tolerated reading. Filter by change, stance or conflict kind. Each pair shows both source sentences side by side. Pointing at a sentence shows its residue in the 3D model. When the project has no UniProt accession, or the graph is unavailable, the local language screen is shown instead.
- **Review diffs** (`/api/claims/{accession}/diffs`) records how the answer for one change and one outcome moved between builds: new, reinforced, weakened or superseded, with the papers that moved it. A build happens on the next read after the saved papers change, on **Rebuild now**, and every ten minutes in the background. Both views refresh in place when a paper is ingested.
- Clicking a residue lists every indexed sentence that names it (`/api/claims/{accession}/residue/{position}`), together with where that canonical sequence position sits in the open structure. A position the coordinate file does not hold, or whose amino acid disagrees with the canonical sequence, is reported as a stated gap and never guessed.
- The gaps view checks missing records, source fields, record links and missing or unverified passages. It cannot verify scientific truth. New library data may change these checks without changing the project revision.

## Record and review

1. Choose **Annotate**, choose a project or create one, and optionally assign one of the five stages.
2. Open Workpad from the note to draw and pin structure or DOI links. Review or type the transcript and choose **Confirm transcript**. Use **Attach** and return to the still-open viewer to save. A board is local to that browser. The saved snapshot and attached text travel with the project. Automated handwriting recognition requires the existing OCR service.
3. In **Protein Lab**, open a saved project. The project dashboard summarizes coverage and requests. Each stage lists assigned notes and related papers suggested by keywords. Link research runs in the stage panel.
4. In **Review room**, each researcher creates a local account. Request review from another account. The assigned reviewer signs in and records an assessment with a rationale. A decision applies to that revision only. A change creates a new revision and requires a new request. Prior decisions remain visible. Accounts enforce decision assignment, not organization membership, separation of real-world identities or global access control. Treat this as a trusted shared workspace.
5. Open **Dossier** and download a printable HTML file or structured JSON. Use browser print to save a PDF. Retain the exported files to preserve the precise literature and history captured at that time. Project data, notes and review events are stored under the ignored data/protein-projects directory. Back up the whole directory together. Evidence files referenced by digest are not embedded.

The dossier is a research record for qualified assessment. It does not establish clinical readiness.

## Regression checks

Run Maven tests, `node tools/check-evidence-desk.cjs` and `node tools/check-claim-graph.cjs` (the last checks the browser code against payloads captured from the claim endpoints in `tools/fixtures`). For the browser workflow verify that a saved range, its sketch, assigned stage and review decisions survive reopening. Check that another user cannot answer an assigned request and that the downloadable record contains the same revision.

## Protein Lab phase analysis

Use **Analyze a saved report** to explore a report without saving a project. Select any phase to filter matching passages. Each paper is counted once per phase by DOI or title. The scan takes the first matching sentence in the abstract, conclusion or title. It does not scan PDFs or verify study conclusions. A paper can match more than one phase. **Back to records** exits the scan.

**Explore example** uses temporary illustrative records with no write access. Switch between the five phases to follow the same example. **Return to project** restores your data. Project review and dossier exports use saved records only.

| Phase | Available checks |
| --- | --- |
| Cell lysis and extraction | Filter by parent specimen, missing custody or source fields and downstream batch links. Inspect batches without matching samples. |
| Purification | Compare any two reported values in percentage points and inspect whether their parent samples match. No ranking is performed. |
| Antibodies | Inspect the application matrix, distinct validation document IDs and observations linked to each record. |
| Enzymes and reagents | Change the reference date to inspect recorded expiry windows and follow associated observations. Dates do not establish actual use. |
| Labels and detection | Filter observations by missing links, unlinked materials or exact unit label. No unit conversion is inferred. |

### Import existing records

Save the project brief first. Use **Import CSV** on the relevant phase to download its template or load a comma- or tab-separated UTF-8 file. Include a header row. Check the suggested column mappings, skip unused columns and inspect the preview. The browser parses the file locally. Only the mapped records are sent on explicit save. Each successful import creates one revision.

Use unique coded sample, batch and observation IDs. Dates use YYYY-MM-DD. Purity values may include a percent sign. For observations, semicolon-separated antibody IDs and lot IDs must resolve uniquely. If one identifier represents several records, skip that column and link individual records in the editor. Imports are append-only and limited to 2 MB, 100 columns and 2,000 total records per project. Review warnings about unresolved parent links or missing sources before saving.

Run `node tools/check-lab-explorer.cjs` to check file parsing, duplicate detection, link resolution, date boundaries and passage matching.
