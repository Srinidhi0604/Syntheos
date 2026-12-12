# iCn3D Structure Pane: Implementation Guide (refined)

*EvidenceLab → Syntheos · Team Parallax · CODERED'26 Phase 2 · 11 December 2026*

This replaces the first draft guide. The draft was written from the README only. This version is checked against the real code (`agent-workspace.html`, `agent-workspace.css`, `agent-workspace.js`, `HttpClients`, `WorkspaceService`, `tools/`). Every design decision below was agreed with the team in a review session; the decision log is in section 2. Terms are defined in [`GLOSSARY.md`](../GLOSSARY.md).

## Contents

1. [Goal and scope](#1-goal-and-scope)
2. [Decision log](#2-decision-log)
3. [Speed budget (non-negotiable)](#3-speed-budget-non-negotiable)
4. [How the current page works](#4-how-the-current-page-works)
5. [Target layout and UX](#5-target-layout-and-ux)
6. [How the pieces fit](#6-how-the-pieces-fit)
7. [Files touched](#7-files-touched)
8. [Phase 0: smoke test and API checks](#8-phase-0-smoke-test-and-api-checks)
9. [Phase 1: the structure pane](#9-phase-1-the-structure-pane)
10. [Phase 2: connect the pane to the report](#10-phase-2-connect-the-pane-to-the-report)
11. [Checks and acceptance tests](#11-checks-and-acceptance-tests)
12. [Phase 3: later, not part of this build](#12-phase-3-later-not-part-of-this-build)
13. [Troubleshooting](#13-troubleshooting)
14. [Demo checklist and definition of done](#14-demo-checklist-and-definition-of-done)
15. [References](#15-references)

## 1. Goal and scope

Add a **structure pane** to the research-run screen. It renders protein 3D structures with iCn3D (NCBI's viewer, built on Three.js and WebGL), beside the existing **report canvas** and **run rail**.

Why: the final product, Syntheos, is a protein variant screening workbench (Evidence → Agnes AI proposes mutations → computed checks → ranked candidates → researcher review). Protein work will be roughly 10-20% of the product. This pane is the visual foundation for it: Phase 3 later draws mutations, AlphaFold confidence and active-site shells on it.

**Built now (CODERED Phase 2 deliverable): Phases 1 and 2 of this guide, both required**

| Phase | Delivers |
| --- | --- |
| 1 | Structure pane: collapsible strip, self-hosted iCn3D loaded on demand, structure catalog with picker and search, offline PDB files, loading/empty/error states, experimental vs predicted labels, deep link, narrow-screen drawer, print exclusion |
| 2 | "View 3D" chips in the report, a public `StructurePane.open()` API, a server resolver (`/api/structures/resolve`) with a file cache, attribution line, "no structure available" state, `tools/StructureCheck.java` |

**Not now (Phase 3):** gene/protein symbol chips (DNMT3A, TET2…), mutation highlights, AlphaFold confidence colouring, active-site shell, wild-type vs mutant view, rejected-candidate reasons, interface highlighting, snapshot export, AlphaFold-driven Syntheos pipeline. See section 12.

## 2. Decision log

| # | Question | Decision |
| --- | --- | --- |
| D1 | Scope | Phases 1 and 2 both required for CODERED Phase 2. |
| D2 | Placement | A 4th grid column between report canvas and run rail. **Collapsed by default** to a 44 px strip; opens on click, on a chip, or on a deep link. |
| D3 | Where it appears | Only in **report mode** (runs that have status steps), only on `/app/agent` and `/app/pharma`. Reports and Systematic reviews pages and chat-thread mode are unchanged and load no iCn3D bytes. |
| D4 | First view | Empty state with the picker ("No structure selected"). Never auto-load an unrelated catalog protein. |
| D5 | Library loading | `structure-pane.js` injects jQuery → jQuery UI → Three.js → iCn3D **on first open**, in order, once (cached promise). No blocking `<script>` in `<head>`. |
| D6 | Build and hosting | Self-hosted iCn3D **full** build with menus off. Offline `.pdb` files are **required** for every catalog entry. The NCBI iframe is a documented emergency fallback only. |
| D7 | Print / Save PDF | Structure pane and chips are hidden in print. Snapshot export is Phase 3. |
| D8 | Names | Report canvas, run rail, structure pane, experimental structure, predicted model, structure catalog (see `GLOSSARY.md`). |
| D9 | Chips | Catalog protein names plus explicit IDs written as "PDB 1ABC" or "UniProt P02754". Gene-symbol chips are Phase 3. |
| D10 | Resolver | `GET /api/structures/resolve?q=` built now. Called **only** on user action (search in the picker, or a chip not in the catalog). Never during report generation. 4 s budget, file cache. |
| D11 | Viewer instance | **Decided 12 December 2026: one instance, reused, loaded in place.** `static/structure-viewer.js` calls `init()`, `resetConfig()` and `pdbParserCls.loadPdbData(text)` on the live instance, then sets the camera distance to 3 x `maxD` (`cam.position.setLength`; not `setCamera()`, which builds new mouse controls each time). `structure-viewer.html` frees iCn3D's two throwaway probe canvases on creation. Measured: 42 switches, no new WebGL contexts, no context warnings. Older plan, kept for the record: One iCn3D instance, reused. If in-place reload does not work in the vendored build, free the old WebGL context before creating a new one. |
| D12 | Warm-up | On idle, in report mode only, add `<link rel="prefetch">` for the iCn3D files so first open is instant. |
| D13 | Memory | Pane open/closed and last structure are remembered in `localStorage` (browser only). Nothing is saved to the server or the run. |
| D14 | Narrow screens | Below 1150 px the pane opens as a drawer over the right of the report canvas; below 760 px full screen. Premium feel is a goal (section 5.3). |
| D15 | Checks | New `tools/StructureCheck.java`, run by `tools/run_regressions.py`. UI covered by the manual acceptance list. |
| D16 | Docs | This file in `docs/`, terms in `GLOSSARY.md`, linked from the README. |

## 3. Speed budget (non-negotiable)

The pane must never slow the app or any existing operation. These rules are part of "done":

1. **Zero cost when unused.** Pages other than research/pharma, and chat-thread mode, download nothing new except `structure-pane.js` (target under 8 KB unminified) and a few CSS rules. Off report mode the script returns after one class check.
2. **The report renders first.** The chip pass runs in `requestIdleCallback` (fallback `setTimeout(…, 200)`) after `renderWritten()` finishes. It never blocks the report or the citation pills.
3. **No new work on the server path of a run.** Research runs, screening, extraction and report writing are untouched. The resolver runs only when a user asks for a structure.
4. **Heavy files only on demand.** iCn3D, Three.js and jQuery (several MB together) load on first open. Prefetch hints are low priority and only on idle (D12). Prefetch never executes code.
5. **One WebGL context.** One viewer instance (D11). Auto-rotate stops when the pane is collapsed, the tab is hidden (`visibilitychange`) or `prefers-reduced-motion` is set, so the GPU is idle when nobody is looking.
6. **Cheap layout.** Opening and closing animates one CSS custom property on the grid; the canvas resizes once at the end of the transition (`transitionend`), not on every frame.
7. **Bounded memory.** The resolver cache is capped (500 entries, oldest evicted). Chips: one per distinct ID per report.
8. **Measured.** Section 11 lists the speed checks: report render time and first paint must be the same with and without the pane (±5%).

## 4. How the current page works

Verified in the code (not placeholders):

- **One template, four pages.** `AgentWorkspaceController.page()` serves `/app/agent`, `/app/reports`, `/app/reviews` and `/app/pharma` from `templates/agent-workspace.html`. The page's feature is in `#agentApp[data-feature]`: `research`, `report`, `review` or `pharma`.
- **The grid.** `#agentApp.agent-app` is a CSS grid: `.agent-sidebar`, `.thread-pane`, `.canvas-pane`. Height is `100dvh`.
- **Report mode is the screenshot.** `renderThread()` in `agent-workspace.js` adds `.report-mode` when the session has `steps`. Then `.canvas-pane` (the **report canvas**) is moved to grid column 2 and `.thread-pane` (the **run rail**: status steps, artifact links, follow-up box) to column 3 at 340 px. `renderEmpty()` removes `.report-mode`.
- **Other layout states** on the same element: `.sidebar-collapsed` (sidebar 64 px), `.canvas-closed` (report canvas hidden), `.canvas-expanded`. Breakpoints at 1150 px (sidebar becomes icons) and 760 px (canvas becomes a fixed overlay). A `@media print` block hides everything except the report (used by Ctrl+P). The rail's **Save PDF** button opens a separate print page, `/app/agent/{id}/report` (`templates/agent-report.html`).
- **The report.** `renderWritten(body, session)` builds `article.report-view` from `session.report` (headline, abstract blocks, sections, tables, references). Citation pills come from `appendMarks`/`appendCited`.
- **Scripts.** All page scripts are `defer`. Vendored libraries already live in `static/vendor/` (Vega, Vega-Lite), listed in `THIRD_PARTY_NOTICES.md`.
- **Server helpers to reuse.** `HttpClients.bounded()` (timeouts, User-Agent). `WorkspaceService.save()` shows the house pattern for crash-safe JSON writes (write `.tmp`, then atomic move). Checks are plain Java programs in `tools/` with a `require()` helper, run by `tools/run_regressions.py`.

## 5. Target layout and UX

### 5.1 Wide screens (≥ 1150 px)

Collapsed (default):

```
+-------+--------------------------------------+--+------------+
| Nav   | Report canvas                        |3D| Run rail   |
| 220px |  question, abstract, citations       |  | 340px      |
|       |  ... "Ubiquitin (PDB 1UBQ) [◈ 3D]"   |  | status     |
|       |                                      |44| follow-up  |
+-------+--------------------------------------+--+------------+
```

Open:

```
+-------+-------------------------+----------------------+------------+
| Nav   | Report canvas           | Structure pane       | Run rail   |
|       |                         | [◈ search/picker ▾][×]|            |
|       |                         | +------------------+ |            |
|       |                         | |  iCn3D canvas    | |            |
|       |                         | +------------------+ |            |
|       |                         | Ubiquitin · Experimental structure |
|       |                         | PDB 1UBQ · shown with iCn3D (NCBI) |
+-------+-------------------------+----------------------+------------+
```

Open width: `clamp(360px, 32vw, 520px)`. The report canvas keeps `minmax(0, 1fr)`.

### 5.2 Narrow screens

- **760-1150 px:** the 44 px strip stays in the grid. Opening slides a drawer (`position: fixed`, `width: min(480px, 70vw)`) over the right side of the report canvas, next to the run rail, with a soft shadow. A click outside or `Esc` closes it.
- **Below 760 px:** the existing layout already overlays the canvas. The structure pane opens full screen over it (`inset: 0 0 0 64px`), with a clear "← Back to report" button at the top.

### 5.3 Premium feel: UX details

- **The strip** is a vertical button: the ◈ glyph and a rotated "3D" label, with the house accent colour (`--accent`) on hover. A small dot appears on it when the report has chips, so users discover the feature. The tooltip reads "Open 3D structure viewer".
- **Open and close** animate the grid column width over 220 ms with `cubic-bezier(.2,.8,.2,1)`. The viewer fades in (opacity 0 → 1, 160 ms) once the first frame is drawn, never as a blank flash. With `prefers-reduced-motion`, there's no animation and no auto-rotate.
- **Loading state.** A skeleton with a soft shimmer (CSS only) and a status line ("Loading viewer…", then "Loading 1UBQ…"). Never an empty white box.
- **Empty state.** The ◈ glyph, "No structure selected", one line of guidance ("Pick a reference protein, search by name or UniProt ID, or click ◈ 3D in the report"), and three one-click suggestions from the catalog.
- **Picker.** One combobox: type to filter the catalog (grouped Plant, Milk, Common). If nothing in the catalog matches, a "Search UniProt / PDB for '<text>'" row calls the resolver. Keyboard: ↑/↓, Enter, Esc. `aria-expanded` and `aria-activedescendant` are set correctly.
- **The label line** under the canvas shows the name, a badge and the source. The badge is **Experimental structure** (neutral) or **Predicted model** (amber, plus the line "Estimate for researcher review"). The source reads "PDB 1UBQ · shown with iCn3D (NCBI)" and links to rcsb.org or alphafold.ebi.ac.uk.
- **Viewer controls.** Three icon buttons over the canvas, top right: reset view, pause/resume rotation, and full width (temporarily hides the report canvas for a closer look). Mouse rotate, zoom and pan work as iCn3D provides them.
- **Chips** in the report: a small pill reading "◈ 3D" in the accent colour, styled like the existing `citation-pill` family, with the tooltip "Show <name> in 3D". When clicked, the pane opens if collapsed, the structure loads, and the chip briefly highlights.
- **Errors** are always a sentence plus an action. For example: "Could not load 1ABC. [Try again] [Open on RCSB ↗]". "WebGL is turned off in this browser. [How to fix ↗]". "No structure is available for 'XYZ'. This protein may not have a solved or predicted structure."
- **Focus.** Opening the pane moves focus to the picker; closing returns focus to the strip or the chip that opened it. The pane is a `<section aria-label="3D structure viewer">`.

## 6. How the pieces fit

| Piece | Role here |
| --- | --- |
| WebGL | Browser API for drawing 3D on the GPU. If it is missing, the pane shows a clear message. |
| Three.js | 3D library on top of WebGL. iCn3D uses it. Use **exactly** the version shipped with your iCn3D files. |
| iCn3D | NCBI's viewer. Loads PDB entries (`pdbid`), AlphaFold models (`afid`) and local files, and has a command language for Phase 3. |
| jQuery, jQuery UI | iCn3D's UI dependencies. Loaded before iCn3D, and only on first open. |
| PDB (RCSB) | Experimental structures, by four-character PDB ID. |
| AlphaFold DB | Predicted models, by UniProt accession. |
| UniProt REST | Maps a protein name or accession to UniProt accession and PDB cross-references (resolver only). |

## 7. Files touched

| File | Change |
| --- | --- |
| `src/main/resources/static/vendor/icn3d/**` | New. Vendored iCn3D full build and its matched libraries (separate commit). |
| `src/main/resources/static/data/structures.json` | New. Structure catalog. |
| `src/main/resources/static/data/pdb/*.pdb` | New. Offline coordinate files for each catalog entry. |
| `src/main/resources/static/structure-pane.js` | New. All viewer, picker, chip and loading code. The only file that talks to iCn3D. |
| `src/main/resources/static/structure-viewer.html` | New. Same-origin iframe page that loads jQuery, jQuery UI and iCn3D (see 8.2). |
| `src/main/resources/static/structure-pane.css` | New. Pane, strip, drawer, chips, states. |
| `src/main/resources/templates/agent-workspace.html` | Pane markup (research/pharma only), one CSS link, one `defer` script. |
| `src/main/resources/static/agent-workspace.js` | **One line** after `renderWritten()` builds the report (see 10.2). |
| `src/main/resources/static/agent-workspace.css` | Print rule only (D7). |
| `src/main/java/dev/litreview/service/StructureService.java` | New. Resolver + cache (Phase 2). Since 12 December 2026 it sits on `ProteinSources` (UniProt, AlphaFold DB and RCSB behind one interface), and folding is in `FoldService`. |
| `src/main/java/dev/litreview/web/StructureController.java` | New. `GET /api/structures/resolve`. |
| `tools/StructureCheck.java`, `tools/run_regressions.py` | New check and its registration. |
| `THIRD_PARTY_NOTICES.md` | iCn3D, Three.js, jQuery, jQuery UI, PDB/AlphaFold/UniProt data attribution. |
| `README.md` | Route, file map and a link to this guide. |

Keep all viewer access inside `structure-pane.js`, so Phase 3 plugs in without touching the rest of the app.

## 8. Phase 0: smoke test and API checks

Do this first (about 1 hour). It settles the facts the rest of the guide depends on.

1. **WebGL.** On the demo laptop, open `https://get.webgl.org/` (or `chrome://gpu` in Chrome/Edge).
2. **Network and the viewer.** Open `https://www.ncbi.nlm.nih.gov/Structure/icn3d/full.html?pdbid=1CRN`. If crambin rotates, WebGL and network access work.
3. **The app runs.** From the project root run `mvn spring-boot:run` and open `http://localhost:8080/app/agent`. Run it from the root, because `data/` paths are relative to the working directory.
4. **Pick the build.** `view-source:https://www.ncbi.nlm.nih.gov/Structure/icn3d/full.html`. Write down every `<link>`/`<script>` and its version (iCn3D, Three.js, jQuery, jQuery UI). Skip `pinger.js` (analytics).
5. **Verify these iCn3D behaviours in a scratch HTML page with the vendored files.** Record the answers in section 8.1 of this file:
   - (a) `new icn3d.iCn3DUI({divid, showmenu:false, showtitle:false, showcommand:false})` hides the menus.
   - (b) Local file loading: `url: 'pdb|/data/pdb/1CRN.pdb'` (the simple build's documented form) also works in the full build.
   - (c) **In-place reload (D11):** after the first `show3DStructure()`, can a second structure load into the same instance? Try, in this order: setting `ui.cfg.pdbid` (or `cfg.url`) then calling `show3DStructure()` again; or iCn3D's command interface (`load pdb 1UBQ`, see the help page). If neither works, use the fallback in section 9, step 7.
   - (d) Rotation control: the `rotate` option and a command to stop rotation.
   - (e) `afid: 'P02754'` loads an AlphaFold model.
6. **Emergency fallback check.** Put an iframe of `https://www.ncbi.nlm.nih.gov/Structure/icn3d/?pdbid=1CRN&showcommand=0&showtitle=0` in any test page. Keep it only for demo day if self-hosting breaks.
7. **Resolver APIs.** From a terminal, confirm these return JSON, and note the exact field names:
   - `https://rest.uniprot.org/uniprotkb/search?query=<name>+AND+reviewed:true&fields=accession,protein_name,organism_name,xref_pdb&format=json&size=1`
   - `https://rest.uniprot.org/uniprotkb/<accession>?fields=accession,protein_name,xref_pdb&format=json`
   - `https://alphafold.ebi.ac.uk/api/prediction/<accession>` (returns a list when a model exists, 404 when not)

### 8.1 Phase 0 results

Measured on 12 December 2026 with the vendored files and Playwright's Chromium.

| Check | Result |
| --- | --- |
| iCn3D version / Three.js / jQuery / jQuery UI | iCn3D 3.55.0 (`icn3d_3.55.0.min.js`, `icn3d_3.55.0.css`). Three.js is **bundled inside** this build; `full.html` has the separate `three_0.151.0.min.js` commented out, so there is no separate file. jQuery 3.5.0, jQuery UI 1.13.2. |
| Menus off with (a) | Yes: `showmenu:false, showtitle:false, showcommand:false` (plus `showlogo:false`) leaves only the canvas. |
| Local `pdb|` URL in full build (b) | Yes: `url: 'pdb|/data/pdb/1CRN.pdb'` loads every catalog file offline. |
| In-place reload method (c) | Not tried. The build goes straight to the D11 fallback: `WEBGL_lose_context` on the old canvas, clear the div, new `iCn3DUI`. 30 sequential loads gave no "Too many active WebGL contexts" warning, and each switch takes about 0.4-0.5 s (about 2 s for the AlphaFold file). Trying `load pdb` in place is an open option. |
| Rotation stop (d) | Start with `cfg.rotate='right'`. Stop with `icn3d.bStopRotate=true`. Resume with `bStopRotate=false`, `transformCls.rotateCount=0`, then `resizeCanvasCls.rotStruc('right')`. Reset view: `transformCls.resetOrientation()` then `drawCls.draw()`. Resize: `resizeCanvasCls.resizeCanvas(w, h, true, true)`, because iCn3D's own resize hook never fires on element resizes. |
| `afid` works (e) | Not needed for the catalog: the AlphaFold entry ships an offline file (`AF-P02754.pdb`, model v6) loaded with `pdb|`, so it works offline (D6). `afid` is used only for UniProt chips outside the catalog. Without the network, iCn3D's secondary-structure call for AlphaFold files (`mmcifparser.cgi`) fails (it is also CORS-blocked from localhost), and the model still renders. |
| UniProt field names for PDB cross-refs | `primaryAccession`; `proteinDescription.recommendedName.fullName.value` (fallback `submissionNames[0]`); `uniProtKBCrossReferences[]` where `database == "PDB"`, then `id`. Search results are under `results[]`. AlphaFold `/api/prediction/<acc>` returns **200 with a model even for unusual accessions** (for example P00000), so a model counts only when an item's `uniprotAccession` equals the query. PDB IDs are checked with `https://data.rcsb.org/rest/v1/core/entry/<id>` (`struct.title`). |

### 8.2 Build decisions made during implementation

- **iCn3D runs in a same-origin iframe** (`static/structure-viewer.html`), not in the workspace page. `agent-workspace.js` declares a top-level `const $ = id => document.getElementById(id)`. That global lexical binding shadows `window.$`, so iCn3D's 1,300+ `$("#…")` jQuery calls would get `getElementById`. `charts.js` shares these globals, so `agent-workspace.js` cannot simply be wrapped. The iframe is self-hosted and created only on first open, and `structure-pane.js` still drives the library directly (`frame.contentWindow.icn3d`), so Phase 3's command language stays available. It also keeps iCn3D's global CSS and document handlers out of the report. This is **not** the NCBI-hosted iframe fallback of D6.
- The resolver returns **503** `{"message": …}` when the lookup times out (4 s) or the services cannot be reached. Such failures are not cached, because they say nothing about the protein. The pane shows "Could not reach UniProt or the PDB in time" with Try again.
- Explicit PDB chips and names go through the resolver. UniProt chips load the AlphaFold model directly (`afid`), so they stay labelled as predicted models (10.3).
- `structure-pane.js` is about 16 KB unminified, above the 8 KB target. Off report mode it still returns after one class check.
- `agent-workspace.js` gets the one-line hook from 10.2. `agent-workspace.css` gets the print rule. Both have their `?v=` bumped so browsers fetch the new copies.
- `.gitignore` now ignores only the root `/data/`. Before, `data/` also matched `static/data/`, which would have kept the catalog and PDB files out of git.

## 9. Phase 1: the structure pane

### Step 1. Branch

```
git checkout -b feature/structure-pane
```

### Step 2. Vendor iCn3D (self-hosted, matched set)

1. Create `src/main/resources/static/vendor/icn3d/` with a `lib/` folder. Download each file from step 0.4 into the same relative layout, including any CSS-referenced images and fonts.
2. If the hosted site returns 404 for a file, take the same file from the `ncbi/icn3d` GitHub repository at the matching release.
3. **Version pairing rule:** iCn3D, Three.js, jQuery and jQuery UI are one matched set. Never upgrade one alone. One iCn3D release is known not to work with a different Three.js.
4. Commit the vendor files alone: `git commit -m "Vendor iCn3D <version> and its libraries"`.
5. Add to `THIRD_PARTY_NOTICES.md`: iCn3D (NCBI, public domain as a US government work; confirm on the repo's license file), Three.js (MIT), jQuery and jQuery UI (MIT), with versions and the `static/vendor/icn3d/` path. Add data attribution: structures from the RCSB PDB, predicted models from AlphaFold DB (CC BY 4.0), protein data from UniProt (CC BY 4.0).

### Step 3. Structure catalog and offline files

`src/main/resources/static/data/structures.json`:

```json
[
  { "id": "1CRN", "source": "pdb", "kind": "experimental", "category": "Plant",  "name": "Crambin",                   "file": "/data/pdb/1CRN.pdb", "note": "Small plant seed protein, quick to load." },
  { "id": "1BEB", "source": "pdb", "kind": "experimental", "category": "Milk",   "name": "Beta-lactoglobulin",        "file": "/data/pdb/1BEB.pdb", "note": "Major whey protein of cow's milk." },
  { "id": "1UBQ", "source": "pdb", "kind": "experimental", "category": "Common", "name": "Ubiquitin",                 "file": "/data/pdb/1UBQ.pdb", "note": "Small, well-studied regulatory protein." },
  { "id": "1LYZ", "source": "pdb", "kind": "experimental", "category": "Common", "name": "Hen egg-white lysozyme",    "file": "/data/pdb/1LYZ.pdb", "note": "Classic enzyme structure." },
  { "id": "1EMA", "source": "pdb", "kind": "experimental", "category": "Common", "name": "Green fluorescent protein", "file": "/data/pdb/1EMA.pdb", "note": "Beta-barrel fluorescent protein." },
  { "id": "4INS", "source": "pdb", "kind": "experimental", "category": "Common", "name": "Insulin",                   "file": "/data/pdb/4INS.pdb", "note": "Hormone; multi-chain structure." },
  { "id": "1MBN", "source": "pdb", "kind": "experimental", "category": "Common", "name": "Myoglobin",                 "file": "/data/pdb/1MBN.pdb", "note": "Oxygen-binding protein with a heme group." }
]
```

- Download each file from `https://files.rcsb.org/download/<ID>.pdb` into `static/data/pdb/`. Together they are well under 2 MB.
- Optional names for chip matching: an `"aliases": ["BLG", "β-lactoglobulin"]` array per entry. Only add aliases that are unambiguous.
- Casein (the main milk protein) is largely disordered and has no good experimental structure, so use beta-lactoglobulin. Add alpha-lactalbumin or a soy storage protein later if wanted.
- AlphaFold example, added only after Phase 0 (e) passes. Verify the accession on uniprot.org first:

```json
{ "id": "P02754", "source": "af", "kind": "predicted", "category": "Milk", "name": "Beta-lactoglobulin (AlphaFold model)", "note": "Predicted model. Estimate for researcher review." }
```

- `static/data/` is served by Spring Boot as plain files. It is a different folder from the project-root `data/` (the git-ignored workspace store), despite the same name.

### Step 4. Template

In `templates/agent-workspace.html`:

1. In `<head>`, after the existing stylesheet: `<link rel="stylesheet" href="/structure-pane.css?v=1">`. Add the script with the others: `<script src="/structure-pane.js?v=1" defer></script>`.
2. Between `</section>` of `.thread-pane` and `<section class="canvas-pane">`, add the pane, only for research and pharma:

```html
<section class="structure-pane collapsed" id="structurePane" aria-label="3D structure viewer"
         th:if="${feature=='research' or feature=='pharma'}" hidden>
  <button type="button" id="structureStrip" class="structure-strip" aria-controls="structureBody"
          aria-expanded="false" title="Open 3D structure viewer"><span>◈</span><span class="strip-label">3D</span><i class="strip-dot" hidden></i></button>
  <div class="structure-body" id="structureBody">
    <header class="pane-header structure-header">
      <button type="button" id="structureBack" class="structure-back">← Back to report</button>
      <div class="structure-combo" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-owns="structureList">
        <input id="structureSearch" type="search" placeholder="Protein, PDB or UniProt ID" aria-label="Find a structure" aria-controls="structureList" autocomplete="off">
        <ul id="structureList" role="listbox" hidden></ul>
      </div>
      <button type="button" id="structureClose" class="icon-button" aria-label="Close 3D viewer" title="Close">×</button>
    </header>
    <div class="structure-stage">
      <div id="icn3dViewer" class="structure-canvas"></div>
      <div class="structure-tools"><!-- reset, pause, full width buttons --></div>
      <div id="structureState" class="structure-state" role="status" aria-live="polite"></div>
    </div>
    <footer class="structure-meta" id="structureMeta"></footer>
  </div>
</section>
```

The pane is `hidden` in markup; the script reveals it only in report mode. The grid uses explicit `grid-column`s (Step 5), so DOM order does not move the panes.

### Step 5. CSS (`static/structure-pane.css`)

Build on the existing grid with CSS custom properties instead of adding a rule for every state combination. Three things about the existing CSS shape this block:

- `structure-pane.css` loads after `agent-workspace.css`, and these selectors have the same specificity as the existing report-mode media rules. So the four-column grid is wrapped in `@media (min-width: 761px)`. Below 761 px the existing `64px 1fr` layout (and its `.report-mode .thread-pane { grid-column: 2 }`) stays in charge, untouched.
- The run rail is 340 px, but the existing 1150 px rule narrows it to 290 px. `--rail` mirrors that, so the grid and the drawer agree.
- `agent-workspace.css` already has `[hidden]{display:none!important}`, so the `hidden` attribute on the pane wins over `display: flex` below.

```css
.structure-pane { min-width: 0; min-height: 0; display: flex; border-left: 1px solid var(--line); background: #fff; }
.structure-pane.collapsed .structure-body { display: none; }
.structure-pane:not(.collapsed) .structure-strip { display: none; }
.structure-body { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.structure-stage { position: relative; flex: 1 1 auto; min-height: 320px; }
.structure-canvas { position: absolute; inset: 0; opacity: 0; transition: opacity .16s; }
.structure-canvas.ready { opacity: 1; }
.structure-back { display: none; }

/* Four columns: nav | report canvas | structure pane | run rail */
@media (min-width: 761px) {
  .agent-app.report-mode.has-structure {
    --nav: 220px; --rail: 340px; --structure: 44px;
    grid-template-columns: var(--nav) minmax(0, 1fr) var(--structure) var(--rail);
    transition: grid-template-columns .22s cubic-bezier(.2,.8,.2,1);
  }
  .agent-app.report-mode.has-structure.sidebar-collapsed { --nav: 64px; }
  .agent-app.report-mode.has-structure.structure-open { --structure: clamp(360px, 32vw, 520px); }
  .agent-app.report-mode.has-structure.canvas-closed { grid-template-columns: var(--nav) 0 0 minmax(0, 1fr); }
  .report-mode.has-structure .canvas-pane    { grid-column: 2; grid-row: 1; }
  .report-mode.has-structure .structure-pane { grid-column: 3; grid-row: 1; }
  .report-mode.has-structure .thread-pane    { grid-column: 4; grid-row: 1; }
}

/* 761-1150 px: strip stays in the grid, the open pane is a drawer next to the run rail */
@media (min-width: 761px) and (max-width: 1150px) {
  .agent-app.report-mode.has-structure,
  .agent-app.report-mode.has-structure.sidebar-collapsed,
  .agent-app.report-mode.has-structure.structure-open { --nav: 64px; --rail: 290px; --structure: 44px; }
  .agent-app.has-structure.structure-open .structure-body {
    position: fixed; top: 0; bottom: 0; right: var(--rail); width: min(480px, 70vw);
    z-index: 14; box-shadow: -8px 0 30px #19343e25; background: #fff; display: flex;
  }
  .agent-app.has-structure.structure-open .structure-strip { display: flex; } /* strip stays as the anchor */
}

/* ≤ 760 px: existing 64px | 1fr layout; strip floats, open pane is full screen */
@media (max-width: 760px) {
  .agent-app.report-mode.has-structure .structure-pane.collapsed {
    position: fixed; right: 12px; bottom: 96px; z-index: 13; border: 0; background: none;
  }
  .agent-app.report-mode.has-structure.structure-open .structure-pane {
    position: fixed; inset: 0 0 0 64px; z-index: 15; display: flex;
  }
  .agent-app.report-mode.has-structure.structure-open .structure-back { display: inline-flex; }
}

@media (prefers-reduced-motion: reduce) {
  .agent-app.report-mode.has-structure, .structure-canvas { transition: none; }
}
```

Treat this block as the starting point, and verify it with the layout-state matrix below. The rule that matters: never let a structure rule override the existing layout below 761 px except for the pane's own positioning.

Plus styles for the strip, skeleton shimmer, empty state, combobox list, badges (`.badge-experimental`, `.badge-predicted` in amber), chips (`.structure-chip`, from the `citation-pill` look) and error lines. Use the page's existing tokens (`--line`, `--accent`, `--muted`, `--risk`).

**Check every layout state** after styling: default, sidebar collapsed, canvas closed, canvas expanded (`.canvas-expanded`; collapse the structure pane while it is set), each at 1440, 1280, 1100 and 700 px. The exact 760-1150 px rules may need tuning against the existing `@media(max-width:760px)` canvas overlay. Keep the run rail usable at every width.

In `agent-workspace.css`, add to the existing `@media print` block: `.structure-pane, .structure-chip { display: none !important; }`. This covers Ctrl+P on the workspace page and the `window.print()` fallback. The **Save PDF** button opens the separate print page `/app/agent/{id}/report` (`agent-report.html`), which has no pane or chips to begin with, so it needs no change.

### Step 6. `static/structure-pane.js`, the shape

One IIFE, no globals except `window.StructurePane`. Outline of its parts (the code is to be written in the build, not pasted from here):

```js
(function () {
  'use strict';
  const app = document.getElementById('agentApp');
  const pane = document.getElementById('structurePane');
  if (!app || !pane) return;                       // reports/reviews pages: nothing to do

  const LIBS = [/* exact vendored paths from Phase 0, in load order */];
  const KEY = 'evidencelab.structure';            // localStorage: { open, last }
  let catalog = null, ui = null, libs = null, current = null, rotating = true;

  // 1. Activation: show the pane only in report mode.
  //    A MutationObserver on app's class attribute toggles pane.hidden and app.has-structure
  //    when .report-mode appears or disappears. Restore { open, last } from localStorage on first activation.

  // 2. Warm-up (D12): on first activation, requestIdleCallback ->
  //    append <link rel="prefetch" href=...> for each LIBS entry, once.

  // 3. loadLibs(): sequential <script> injection; returns one cached promise.
  //    CSS files are injected as <link rel="stylesheet"> at the same time.

  // 4. loadCatalog(): fetch('/data/structures.json') once, cached promise.

  // 5. hasWebGL(): try webgl2, then webgl.

  // 6. show(entry): set state 'loading' (skeleton) ->
  //    await loadLibs() -> if !hasWebGL() show the error ->
  //    first time: ui = new icn3d.iCn3DUI(cfg); await ui.show3DStructure();
  //    afterwards: the in-place reload method from Phase 0 (c), or the fallback in section 9, step 7 ->
  //    add the .ready class, update the meta line and badge, save { last } to localStorage.
  //    Guard against races: a load token, so a slow earlier load never overwrites a newer one.

  // 7. open()/close(): toggle app.structure-open and pane.collapsed, aria-expanded,
  //    focus handling, rotation pause; on transitionend, trigger one viewer resize.

  // 8. Picker/combobox: filter the catalog as the user types; fallback row "Search UniProt / PDB" -> resolve().

  // 9. Deep link: ?structure=1CRN or ?structure=P02754 opens the pane and loads that entry.

  // 10. visibilitychange + prefers-reduced-motion -> pause rotation.

  window.StructurePane = { open: openStructure, attach: attachChips }; // Phase 2
})();
```

Entry config, first load:

```js
const cfg = { divid: 'icn3dViewer', width: '100%', height: '100%', resize: true,
              rotate: rotating ? 'right' : undefined,
              showmenu: false, showtitle: false, showcommand: false };
if (entry.file) cfg.url = 'pdb|' + entry.file;              // offline file (D6)
else cfg[entry.source === 'af' ? 'afid' : 'pdbid'] = entry.id;
```

### Step 7. Fallback when in-place reload is not possible (D11)

Before creating a new `iCn3DUI`:

1. Find the canvas inside `#icn3dViewer` and call `canvas.getContext('webgl2') || canvas.getContext('webgl')`, then `gl.getExtension('WEBGL_lose_context')?.loseContext()`.
2. Clear `#icn3dViewer` and drop the old `ui` reference.
3. Create the new instance.

Then run the 20-switch acceptance test (section 11) and watch `chrome://gpu` or the console for "Too many active WebGL contexts".

### Step 8. Run and check

1. `mvn spring-boot:run` from the project root.
2. Open `/app/agent`, then open a session that has a report (report mode). Keep the DevTools Network and Console tabs open.
3. Confirm the Network tab shows **no iCn3D file** until idle prefetch, and no execution until the pane opens.
4. Open the pane. Expect no 404s for JS, CSS, images or fonts, and no "constructor" errors.
5. Load every catalog entry with Wi-Fi off.

## 10. Phase 2: connect the pane to the report

### 10.1 Public API

`window.StructurePane.open({ source: 'pdb' | 'af', id })` or `open({ name })`:

1. Look up the catalog by ID, name or alias (case-insensitive).
2. If not found, call the resolver (10.4).
3. Open the pane if collapsed, load, highlight the chip that called it.
4. If nothing is found: the "No structure available" state (D10).

### 10.2 Hook into the report: one line

In `agent-workspace.js`, at the end of `renderWritten(body, session)`, after `body.append(view)`:

```js
window.StructurePane?.attach(view);
```

`attach()` schedules the chip pass with `requestIdleCallback` and returns at once. It does nothing outside research and pharma pages, because `StructurePane` is not defined there.

### 10.3 The chip pass

- Walk the text nodes of `view` with a `TreeWalker`. Skip text inside `a`, `button`, `.citation-pill`, `.structure-chip`, the References list and table header cells.
- Match, in this order:
  1. **Explicit PDB IDs:** `/\bPDB(?:\s+(?:ID|entry|code))?[:\s]+([1-9][A-Za-z0-9]{3})\b/gi`. The ID must follow the word "PDB", so years and numbers never match.
  2. **Explicit UniProt accessions:** `/\bUniProt(?:KB)?(?:\s+(?:ID|accession))?[:\s]+([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/g`. The accession part is UniProt's documented pattern. These open as `source: 'af'` and are labelled as predicted models.
  3. **Catalog names and aliases:** whole-word, case-insensitive, longest name first.
- Add a chip **after** the matched text. Add only one chip per distinct ID per report, at its first mention, so the report stays clean.
- If any chip was added, show the dot on the strip.
- The same regexes are used server-side in `StructureService` to validate input. Keep the two copies identical; a comment on each points to the other. `StructureCheck` tests the Java copy against the cases in section 11.

### 10.4 Server resolver

**`StructureService`** (`service/`, a Spring `@Service`):

- `Optional<Resolved> resolve(String q)`, where `Resolved(String name, String uniprot, List<String> pdbIds, boolean alphaFold)`.
- **Input validation (trust boundary).** Trim the input. 1-64 characters, `[A-Za-z0-9 .,'()\-]` only, otherwise 400. Explicit IDs are detected with the regexes above.
- **Lookup:** a UniProt accession goes straight to the UniProt entry. A name goes to a UniProt search for reviewed entries (Swiss-Prot), taking the top hit. The PDB IDs come from its cross-references. AlphaFold availability comes from the AlphaFold API. Use the field names recorded in Phase 0.
- **HTTP.** Reuse `HttpClients.bounded()`. The whole resolve runs under a **4-second total budget** (`CompletableFuture` with `orTimeout`). A timeout returns an empty result, never an exception page.
- **Cache.** `data/structure-cache.json`, an in-memory `LinkedHashMap` with access order, capped at 500 entries (eldest evicted). Hits are kept for 30 days and misses for 24 hours. Writes are `synchronized` and use the same tmp-then-atomic-move pattern as `WorkspaceService.save()`. A corrupt cache file is treated as empty and logged, never fatal.
- No AI calls, and no `AiUsageGuard` impact.

**`StructureController`** (`web/`):

- `GET /api/structures/resolve?q=…` returns `200 {name, uniprot, pdbIds, alphaFold, best: {source, id, kind}}`, or `404 {"message": "No structure available"}`, or `400` on bad input.
- `best` is the first PDB ID, if there is one (experimental). Otherwise the AlphaFold model (predicted).
- Response header `Cache-Control: max-age=3600`, so repeat clicks don't even reach the server.

**Front end.** The resolver is called only from the picker's "Search UniProt / PDB" row or from `open()` for a name or ID that is not in the catalog. It shows the loading state while waiting, and the 404 becomes the "No structure available" state.

### 10.5 Attribution line

Under the viewer, always show the source and that it is shown with iCn3D. For example: "PDB 1UBQ · shown with iCn3D (NCBI)", or "AlphaFold model of P02754 · Estimate for researcher review · shown with iCn3D (NCBI)".

## 11. Checks and acceptance tests

### 11.1 `tools/StructureCheck.java` (automated)

Same style as `ResearchRunCheck` (`require(condition, message)`, `main`). Register it in `tools/run_regressions.py` in the `javac` list and as a `java … StructureCheck` step. It checks:

1. **Catalog.** `static/data/structures.json` parses. Every entry has `id`, `source` (`pdb` or `af`), `kind` matching the source, `category` and `name`. IDs are unique. Every `file` exists under `static/`, and its first record starts with `HEADER`, `CRYST1`, `ATOM` or `REMARK`.
2. **ID patterns.** They match "PDB 1CRN", "PDB ID: 4INS" and "UniProt P02754". They match nothing in "2024", "1999 cohort", "NCT01234567", "10.1038/nature" or "IL6".
3. **Resolver with a fake HTTP layer** (like `FakeModel`): a cache hit makes no HTTP call; a miss is cached as a miss; a timeout returns empty within the budget; bad input is rejected; the cache stays at 500 entries or fewer after 600 distinct queries.

### 11.2 Manual acceptance (Chrome and Edge; Firefox if anyone presents on it)

- [ ] `/app/reports` and `/app/reviews`: no structure pane, and no new network requests other than `structure-pane.js`/`.css`.
- [ ] A chat-thread session (no steps): no pane.
- [ ] Report mode on `/app/agent` and `/app/pharma`: the 44 px strip appears and the report reads as before.
- [ ] The strip opens the pane with a smooth animation. The empty state shows suggestions, and focus moves to the picker.
- [ ] Every catalog entry loads **with Wi-Fi off**, labelled Experimental structure.
- [ ] The AlphaFold entry (if added) is labelled Predicted model, with "Estimate for researcher review".
- [ ] Switching structures 20 times in a row stays responsive, with no WebGL context warnings.
- [ ] A fast double switch (click A, then B at once) ends on B.
- [ ] Close, then reopen: the viewer is not blank and shows the last structure.
- [ ] A page reload restores the open/closed state and the last structure.
- [ ] Window resize at 1440, 1280, 1100 and 700 px: the canvas fills the pane. The drawer and full-screen modes work, and Esc and "← Back to report" close them.
- [ ] Sidebar collapsed, canvas closed and canvas expanded all still lay out correctly.
- [ ] Chips: "PDB 1UBQ" and catalog names in a report get a ◈ 3D chip. Years and trial IDs don't. Clicking a chip opens and loads the structure.
- [ ] A resolver search for a real protein name loads a structure. A nonsense name shows "No structure available". With the network cut, the timeout message appears in about 4 s or less.
- [ ] A bad ID in the catalog JSON shows the error line with Try again, not a blank pane.
- [ ] With WebGL disabled (`chrome://flags` or the browser setting), a clear message appears.
- [ ] Save PDF and print show no pane and no chips.
- [ ] Keyboard only: the strip, the picker (↑/↓/Enter/Esc), close and the chips are all reachable, with visible focus.
- [ ] `prefers-reduced-motion` gives no animation and no auto-rotate.

### 11.3 Speed checks

- [ ] DevTools Performance on a report-mode page, pane collapsed: report render time and first contentful paint are within ±5% of `main` (3 runs each).
- [ ] Network on a report-mode page before opening the pane: iCn3D files only as `prefetch` (lowest priority), after the page load event.
- [ ] Opening the pane after warm-up: the first structure is visible in under 1.5 s on the demo laptop.
- [ ] With the pane collapsed or the tab hidden, GPU and CPU are idle (no rotation loop).
- [ ] A research run end-to-end takes the same time as on `main`, because the server path is unchanged.

## 12. Phase 3: later, not part of this build

These depend on the Syntheos pipeline in the deck (L2 3D Physics & Wet-Lab Gate, L4 Diagnostics) and stay out of scope:

- **Gene and protein symbol chips** (D9 option b): chips for symbols like DNMT3A and TET2 through the resolver. They need a false-positive filter, because CHIP, CAD and IL6 are ordinary words too, for example a symbol list from UniProt or HGNC plus context rules.
- Highlight proposed mutation positions.
- Colour by AlphaFold confidence (pLDDT).
- Active-site shell: residues within 6.0 Å of the catalytic site.
- Wild-type vs mutant comparison view, and the comparison video (deck L4).
- Rejected candidates with their reason (clash, interface, active-site proximity).
- Oligomer interface highlighting.
- Viewer snapshot into the QC report and Save PDF.
- Saving the shown structure per run on the server (instead of D13's browser-only memory).

How this build prepares for it: the pane drives the iCn3D library directly, not through an iframe, so Phase 3 can use iCn3D's command language. All viewer access is inside `structure-pane.js`. The resolver already returns UniProt accessions, which AlphaFold and the Phase 3 checks need.

## 13. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Pane blank or tiny | The stage has no height. `.structure-stage` needs `flex: 1` and `min-height`, and grid children need `min-width: 0`. |
| Blank after reopening | The viewer was resized while hidden. Trigger the resize on `transitionend` after opening. |
| `icn3d` undefined / not a constructor | A 404 or wrong order in `LIBS`. Check the Network tab and the injection order. |
| 404 for CSS images or fonts | Copy the referenced assets and keep the relative folder layout. |
| Works online, fails offline | An entry has no `file`, or its path is wrong. Every catalog entry needs one (D6). |
| Odd errors after a version change | The iCn3D and Three.js versions don't match. Restore the matched set. |
| Slow after many switches | WebGL contexts are leaking. Use the in-place reload, or the explicit `loseContext()` fallback (9, step 7). |
| Pane appears on Reports or Reviews | The template `th:if` is missing, or the script doesn't check `data-feature`. |
| Layout jumps when sidebar or canvas toggles | A missing combination. Use the `--nav` and `--structure` variables; don't add per-state column lists. |
| AlphaFold ID loads nothing | No model exists for that accession. Show "No structure available". |
| Resolver always times out | Behind a proxy, or UniProt is slow. Check `HttpClients` reachability. Cached misses expire after 24 h. |
| WebGL not available | Hardware acceleration is off. Enable it, or use the recorded capture. |

## 14. Demo checklist and definition of done

**Before the demo**

- [ ] WebGL confirmed on the presentation laptop and browser.
- [ ] Every catalog structure loaded once with Wi-Fi off.
- [ ] A report that mentions a catalog protein or "PDB …" is prepared, so chips show live.
- [ ] Resolver tried once on the venue network (or rely on the catalog plus offline files).
- [ ] A 30-second screen capture and a screenshot of the open pane are ready as a fallback.
- [ ] Predicted models are labelled as estimates for researcher review.

**Done when**

- [ ] Section 11.2 and 11.3 checklists pass, and `tools/run_regressions.py` passes with `StructureCheck`.
- [ ] Nothing changes on Reports, Reviews or chat-thread pages.
- [ ] The pane is collapsible and responsive, with loading, empty and error states (never a blank box).
- [ ] Catalog entries load offline from self-hosted libraries.
- [ ] Deep links, chips and the resolver open the right structure.
- [ ] `THIRD_PARTY_NOTICES.md`, `README.md` and section 8.1 of this file are updated.
- [ ] Vendor files are committed separately from app code.

**Rough effort:** Phase 0 about 1 hour, Phase 1 about 2 days, Phase 2 about 1.5 days.

## 15. References

- iCn3D help, Web API and command reference: https://www.ncbi.nlm.nih.gov/Structure/icn3d/icn3d.html
- iCn3D source and examples (`simple.html`, `full.html`): https://github.com/ncbi/icn3d
- Wang J, Youkharibache P, et al. iCn3D, a web-based 3D viewer for sharing 1D/2D/3D representations of biomolecular structures. *Bioinformatics* 2020;36(1):131-135. doi:10.1093/bioinformatics/btz502
- RCSB PDB file download: https://files.rcsb.org/download/<ID>.pdb
- UniProt REST API: https://rest.uniprot.org/ (accession format: https://www.uniprot.org/help/accession_numbers)
- AlphaFold DB API: https://alphafold.ebi.ac.uk/api-docs
- Syntheos product plan: CODERED'26 deck, Team Parallax (workflow L0-L5, verification workbench)
- Repo: https://github.com/Srinidhi0604/ResearchAI
