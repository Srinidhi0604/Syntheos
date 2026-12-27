# Syntheos developer handoff

See [Protein Lab evidence and structure review](docs/protein-lab-analysis.md) for paper passages, Cα superposition, AlphaFold error maps and local fluorescence plots.

This guide covers the workspace changes since `a0139b5`, including the platform migration, Protein Lab dashboards, saved benchmark review and the Workpad Topology Studio. Start here when adding a feature that crosses pages. See the [main README](README.md) for the product overview and [platform notes](docs/platform.md) for the migration history.

## First run on a teammate's machine

Use Docker Desktop with Linux containers or Docker Engine with Compose v2. Use Compose 2.24.4 or later for the local volume override.

```sh
git clone https://github.com/Srinidhi0604/Syntheos.git
cd Syntheos
docker compose up -d --build --wait
docker compose ps
```

For an existing clone, check `git status`, switch to `main` and use `git pull --ff-only origin main` before building. Keep local changes safe if Git reports a conflict.

Open [Workpad](http://localhost:8080/app/workpad) and [service status](http://localhost:8080/healthz). The default port is bound to loopback. Set `SYNTHEOS_PORT` in the shell before starting Compose if 8080 is occupied. The gateway, Spring core and Python worker should all be healthy. The health response has separate `app`, `benchmarks`, `boards` and `ocr` fields. Check each required service even if the HTTP response is successful.

- **Fresh workspace** uses named volumes. Run `docker compose stop` to pause and `docker compose start` to resume. Keep the volumes to retain data.
- **Existing checkout with local data** uses `./tools/start-platform.ps1` on Windows or `docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait` with credentials supplied in the environment. This mounts the checkout's data folders. Use the same launch mode on subsequent starts.
- **Credentials** are optional for local editing, browsing examples and reviewing saved data. Live model calls require a configured provider. Compose defaults to Agnes via `SYNTHEOS_PROVIDER` and `AGNES_API_KEY`. The optional OCR relay uses `SYNTHEOS_OCR_URL`, with model and credentials as needed. Keep credentials on the server. The Windows launcher can use an existing user-specific encrypted key. A clone cannot reuse someone else's Windows credentials.
- **Sign-in** at `/login` is for demos: any email and password is accepted. [auth.mjs](platform/auth.mjs) loads in front of the gateway and uses Better Auth, with accounts and sessions in `auth.sqlite` beside the board database. A session lasts a year and survives restarts. The typed password is never stored. App page visits and the app's own API both require a session: a signed-out `/api/` call is refused with a JSON `401`, never the sign-in page. Signing in, the public `/api/shared/` links, static files, `/healthz` and the public pages stay open without one. Because any password is accepted, the session is real but the credential is not, so this gates the demo rather than protecting it from someone who can reach the port. To run the gateway outside Docker: `npm ci --prefix platform`, then `node --import ./platform/auth.mjs platform/server.mjs`.
- **Privacy** matters even on localhost. Project records, board revisions, run archives, uploads and accounts belong to a workspace. Pulling Git updates the software. It does not synchronize teammates' private data. The Compose setup assumes trusted local users. Keep it off public networks.

## Ten-minute product walkthrough

1. Open [Workpad with 1LYZ chain A](http://localhost:8080/app/workpad?pdb=1LYZ&chain=A) in a fresh browser profile. Public lookup requires network access or an available cache. On an existing diagram, use the import field and confirm replacement. With no network, try a motif instead.
2. Pick a labeled helix. The mapped residues should light up in the 3D pane. Click a different residue in the viewer and inspect the selected block. Move a block and verify that the directed links follow it. Export SVG and PNG. The selection outline and toolbar should be absent in both files.
3. Add a claim and a citation. **Test in Research Agent (Deep)** prepares a question. Inspect the composer before submitting. Return to Workpad and use **Open in Protein Lab** for the public target. **Open project** reopens the saved project separately.
4. Alternatively, open a completed [Research Agent](http://localhost:8080/app/agent) report and choose **Start Protein Lab project**. Save the brief. Confirm the originating report appears in the phase literature pane. Each stage can also link additional sessions.
5. Explore the five stages, add a region annotation, inspect the record drawers and save a review. Reopen the project and compare revisions. **Recheck** indicates a context change detected from identifiers, timestamps or view settings. Read the underlying evidence again before signing off.
6. From stages 03 or 04, open **Review saved benchmarks**. A fresh volume may have no archived runs. If a matching report exists, inspect it and follow **View run in Protein Lab 3D** back to stage 04. Save the view to retain the selection. The dossier can include an explicitly selected saved record. Inspect it for sensitive material before sharing.

## Runtime ownership

| Component | Entry files | Owns |
| --- | --- | --- |
| Node 22 gateway, published on 8080 | [server.mjs](platform/server.mjs), [pages.mjs](platform/pages.mjs), [agent-pages.mjs](platform/agent-pages.mjs), [public-pages.mjs](platform/public-pages.mjs) | Static assets, seven workspace pages, public pages, health, board history, projects, reviewer sessions, OCR relay and reverse proxy |
| Spring Boot 3.3.5, Java 17, internal 8081 | [Java source](src/main/java/dev/litreview), [pom.xml](pom.xml) | Research execution, sessions, library, papers, uploads, reports, structures, provider clients and remaining dynamic pages |
| Python FastAPI, internal 8000 | [main.py](main.py), [worker image](platform/worker.Dockerfile) | Existing benchmark API and run archive. The review UI reads saved results via the gateway |
| Browser | [templates](src/main/resources/templates), [static files](src/main/resources/static) | Vanilla JavaScript, CSS, shared sidebar, SVG diagrams, charts, file previews and vendored iCn3D |

The migration is partial. Maven still builds the core. Use Compose for the integrated experience. The standalone Java app lacks the gateway board API. There is no frontend bundle step. Rebuild images after changing files copied into them.

The gateway owns `/api/boards`, `/api/protein-projects`, `/api/scientific-review` and the Workpad OCR relay. It routes `/api/v1/` to the worker and remaining dynamic requests to Spring. The seven Node workspace routes are agent, reports, reviews, workpad, proteins, protein-research and benchmarks under `/app/`. When editing shared HTML, check the renderer's supported Thymeleaf attributes and the `x-syntheos-renderer` header. Unsupported markup can cause a fallback to Spring.

## Where to make changes

All JS filenames below are relative to [src/main/resources/static](src/main/resources/static).

| Area | Files | Important behavior |
| --- | --- | --- |
| Navigation and reports | `shell.js`, `agent-workspace.js`, `platform/navigation.mjs` at the repository root | Browser-tab project selection, report links, explicit research submission and workspace status |
| Structure viewer | `structure-viewer.js`, `structure-pane.js`, `structure-viewer.html` | Reuse the isolated iCn3D iframe. Wait for the current load before highlighting. Match chain and residue number, including insertion codes |
| Handwritten notes | `notes.js`, `notes.css`, `notes.html`, `NotesController`, `NotesService`, `NoteReader`, `VerdictJudge` | Private per signed-in email. One reading request per document, reused for the same pages. Key parts must match the text. Notes are never evidence. See plan 020 (its Handoff section is in git history: `git show ae2d4f8:plans/020-handwritten-notes.md`) |
| Protein intelligence | `proteins.js`, `intelligence.js`, `residue-review.js`, `evidence-desk.js` | Source passages, range selection, project annotations, uncertain mentions and disagreement review |
| Workpad | `workpad.js`, `workpad-topology.js`, `workpad-studio.js`, `workpad-studio.css`, `workpad-shapes.js` | Drafts and ink, graph validation, record import, SVG rendering, 3D synchronization, claim links and optional stroke recognition |
| Protein Lab | `protein-research.js`, `protein-lab-viz.js`, `protein-lab-math.js`, `lab-picker.js`, `lab-review.js`, `lab-explorer.js`, `protein-lab-controls.js` | Project state, record forms, shared structure selection, calculations, annotations, stage review and dossier |
| Benchmark review | `benchmarks.js`, `benchmark-explorer.js`, `run-review.js` | Archive lookup, coordinate plots, saved notes, comparison and cross-page links |

### Workpad contracts

- **Graph and ink** share undo, redo, export and saved revisions. The board content keeps `items`, `text`, `verified` and optional preview or receipt data. The optional `topology` holds nodes, public source, claim, target and evidence. Old boards open with an empty graph. Browser drafts use `syntheos.workpad.v1` with an optional scope suffix.
- **Graph rules** live in [workpad-topology.js](src/main/resources/static/workpad-topology.js). The browser and gateway share the validator. Each helix, strand or loop has at most one direct successor and predecessor. Cycles and branches are rejected. A bridge has separate anchors. Graphs are limited to 2,000 blocks. Keep saved node IDs stable when moving a block.
- **Imported data** uses the first coordinate model. The parser matches HELIX and SHEET endpoints to observed residues on the selected chain. Unassigned spans, skipped endpoints and SSBOND pairs remain distinguishable. A cross-chain bond retains both labels. Missing records stay unassigned. A schematic change never updates the coordinates. Templates and stroke guesses have no experimental provenance.
- **Rendering** uses one SVG renderer for the interactive view and clean exports. PNG uses a data image allowed by the gateway policy. Keep user text as text nodes. A failed preview should leave the editable graph savable. Reopening a saved public board fetches the coordinates again.
- **Legacy tools** live under Type / Paste Notes & OCR. OCR is optional. The gateway limits OCR requests to six per minute. A streamed evidence receipt may be partial. Changing the draft invalidates its association with earlier checks.

### Protein Lab stages

| Stage | Interactive view | Underlying record |
| --- | --- | --- |
| 01 Cell lysis & extraction | Empty target picker, chain metadata, hydropathy display and lineage | Sample, parent and custody record |
| 02 Protein purification | Sequence-derived charge curve, pH display and batch comparison | Batch, sample link and reported purity |
| 03 Antibodies | Residue ribbon, annotated ranges, document coverage and paper pins | Antibody or RRID, recorded application and validation document |
| 04 Enzymes & reagents | B-factor or model confidence plot, archived analysis and lot timeline | Reagent, lot and expiry |
| 05 Protein labels & detection | Observation trace, residue display, reviews and dossier | Observation, batch link and reported result |

Record entry and CSV import remain in collapsed drawers. `workspaceView` is optional in older project JSON. Public structure changes can affect which annotations and reports apply. Do not silently carry residue assignments across unrelated chains. The private local PDB or ENT preview is limited to 12 MB, reads the first model and stays in the browser tab. Return to the project to save changes. See [Protein Lab walkthrough](docs/protein-lab-workspace.md) and [protein intelligence](docs/protein-intelligence.md).

### URL and evidence rules

- Use [run-review.js](src/main/resources/static/run-review.js) for public IDs, project IDs and archive links. Standard Protein Lab links use zero-based stages. `/app/protein-research?pdb=1LYZ&chain=A&stage=0` opens the first stage. A saved `runId` link uses the visible stage number `4`. Opening a project without a stage can resume its saved view.
- Workpad uses `/app/agent?question=...&mode=deep` and saved-report literature links may use `q`. Encode query fields with URLSearchParams. Keep private coordinates, API keys and file contents out of URLs. A claim or citation placed in a link may appear in browser history.
- Archive review uses GET on `/api/v1/design` and `/api/v1/design/{run_id}`. Accept an exact ID or a unique prefix of at least eight characters. Verify the PDB and chain before attaching a report. The four views are Overview, Coordinates, Report notes and Compare runs. Report review status is browser-local. Preserve missing data and missing rounds.
- Label observed coordinates, theoretical sequence estimates, archived proxies and AI commentary separately. A model confidence column differs from an experimental B-factor. A text match can link the wrong numbering scheme. Inspect the verbatim passage and DOI. Source receipts, review sign-offs and generated illustrations do not establish experimental validity.

## Storage and compatibility

| Data | Location with the local override | Update rule |
| --- | --- | --- |
| Research sessions and library | `data/workspace.json.sqlite` | Spring imports legacy workspace JSON on first database startup. Later reads use SQLite |
| Projects and review records | `data/protein-projects/` | JSON with revision history. The gateway owns writes in Compose |
| Workpad boards | `data/platform/workspace.sqlite` | SQLite board rows keyed by project and revision. Read latest, specific revision or history |
| Saved benchmark records | `data/design-runs/` | Worker archive. Loading a review leaves the saved record unchanged |

For project and board writes, submit the revision you loaded. A stale write returns HTTP 409. Preserve the draft, reload the current revision and let the reviewer reconcile changes. Avoid an automatic overwrite. Reviewer login sessions expire and may require signing in after a restart.

Stop writers before backup. Copy the entire workspace or all corresponding named volumes, including SQLite journals and referenced files. The legacy JSON becomes stale after migration. `python tools/export-workspace.py data/recovery.json` reconstructs research JSON to a new path for a local bind mount. It excludes boards, projects, accounts and attachments. See [recovery instructions](docs/platform.md).

## Verification before merging

Use JDK 17, Python 3.11 and Node 22 for the host-side checks. Windows uses `./mvnw.cmd` and can use `python` in place of `python3`. Run from the repository root. The regression harness reads the packaged JAR.

```sh
./mvnw -B clean package
python3 tools/run_regressions.py
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs tools/check-theme.cjs
node tools/check-lab-explorer.cjs
node tools/check-evidence-desk.cjs
```

Run integration tests on a **fresh disposable Compose project**. The write checks create fixtures, exercise concurrent saves and consume the temporary OCR allowance. Use an unused project name and port. These commands use a POSIX shell and the default Compose file, without the local override.

```sh
export SYNTHEOS_PORT=18086
export SYNTHEOS_BASE=http://127.0.0.1:18086
docker compose -p syntheos-check up -d --build --wait --wait-timeout 180
python3 tools/check-page-parity.py -p syntheos-check
node platform/check.mjs --write --check-limit
docker compose -p syntheos-check exec -T -e SYNTHEOS_BASE=http://core:8081 gateway node platform/project-check.mjs --write
node platform/project-check.mjs --write
docker compose -p syntheos-check down
```

The page comparison covers 15 shared routes. The gateway checks separately assert the seven workspace renderers, board validation, historical reads and revision conflicts. The project suite exercises 100 concurrent writers against each implementation. See [CI](.github/workflows/ci.yml) for the executable sequence. Closing the disposable stack retains its volumes.

## Good next changes

1. Add browser automation for the walkthrough above. Include a stale revision in two tabs, an unavailable structure endpoint, a narrow display and a file with no secondary-structure records.
2. Extend any saved schema with an optional field and a legacy fixture first. Test validation in the gateway and compatibility service where both accept the record.
3. Expand templates alongside renderer coverage. Check direct links after a hard refresh and verify the expected service handled the page.
4. Keep the diagram editable during a viewer outage. For new cross-page features, use stable public IDs, handle empty archives and keep private previews in the current tab.
