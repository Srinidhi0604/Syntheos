# Syntheos

[![Syntheos demo: click to watch the full video with sound](docs/demo/syntheos-demo.webp)](docs/demo/syntheos-demo.mp4)

**[▶ Watch the demo (1 min 20 s, with sound)](docs/demo/syntheos-demo.mp4)** · <sub>Music: "Inspired" by Kevin MacLeod (incompetech.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)</sub>

A self-hosted literature review workspace. It searches scholarly sources, keeps a local library, extracts evidence from papers, records screening decisions and writes DOI-cited research answers.

Run **docker compose up -d --build --wait** for a new local workspace. For an existing Windows checkout use **./tools/start-platform.ps1** to keep your saved projects and sessions. See [Platform setup and migration](docs/platform.md) and [Protein Lab](docs/protein-intelligence.md).

**[Developer handoff and verification guide](README-HANDOFF.md)** covers the current architecture, page ownership, saved data, cross-page links, and checks to run before the next change.

The Node gateway serves eight workspace pages, public routes, static assets, projects, reviews, OCR and versioned SQLite boards. Spring Boot serves the remaining pages and research APIs. Python runs as a separate service. This is a trusted local workspace. Review accounts restrict decisions only. The standalone instructions below describe the compatibility services.

## Contents

1. [Stack](#stack)
2. [Quick start](#quick-start)
3. [AI providers](#ai-providers)
4. [Workpad](#workpad)
5. [Stability benchmarks](#stability-benchmarks)
6. [Configuration](#configuration)
7. [Architecture](#architecture)
8. [End-to-end data flows](#end-to-end-data-flows)
9. [Mutation check and search history](#mutation-check-and-search-history)
10. [Storage](#storage)
11. [Routes](#routes)
12. [Build and test](#build-and-test)
13. [Security and privacy](#security-and-privacy)
14. [Known issues and limits](#known-issues-and-limits)
15. [Troubleshooting](#troubleshooting)

Design docs: [3D structure pane implementation guide](docs/icn3d-structure-pane.md) · [Stability benchmarks](BENCHMARKS.md) · [Glossary](GLOSSARY.md)

## Stack

| Layer | Technology |
|---|---|
| Runtime | Java 17 |
| Framework | Spring Boot 3.3.5 (Web, Thymeleaf, scheduling) |
| Build | Maven 3.8+ |
| PDF text | Apache PDFBox 3.0.3 |
| BibTeX | JBibTeX 1.0.20 |
| HTML parsing | jsoup 1.18.3 |
| Front end | Thymeleaf templates, plain CSS and JavaScript (no bundler) |
| Storage | JSON files under `data/`, no database |
| Stability benchmarks | Python 3.12, Biopython, FreeSASA, FastAPI, uvicorn, and torch with fair-esm for ESM-2 scoring (separate process, port 8000) |

External services: OpenAlex, Crossref, doi.org, Europe PMC, selected publisher sites and, optionally, an LLM provider.

## Quick start

Requirements: Java 17+ and Maven 3.8+. Python 3 is needed for the regression checks.

```bash
mvn spring-boot:run
```

Open http://localhost:8080 for the landing page or http://localhost:8080/workspace for the app.

No key is required. Without an AI provider, extraction returns labelled source excerpts and no model-written text.

**Run from the project root.** All `data/` paths are relative to the working directory, so starting elsewhere creates a new, empty workspace.

### macOS with Gemini

Install Java 17 and Maven:

```bash
brew install openjdk@17 maven
```

Store a key from https://aistudio.google.com/apikey in the Keychain once (paste it at the prompt):

```bash
security add-generic-password -s evidencelab-gemini -a "$USER" -w
```

Start the app. The script reads the key, checks that the model is reachable and runs Maven:

```bash
tools/start-gemini.sh
```

The script defaults `JAVA_HOME` to `/opt/homebrew/opt/openjdk@17`.

### Windows with OpenRouter

Build the jar first (`mvn -DskipTests package`), then in PowerShell:

```powershell
$env:OPENROUTER_API_KEY='your-key'
```

```powershell
tools/start-openrouter.ps1
```

The script accepts only free models (`-Model 'provider/model:free'`). It can also read a DPAPI-encrypted key from `data/openrouter-key.dpapi`.

### Windows with a local model (Ollama)

Needs Java 17+, Maven and Python 3. Setup downloads Ollama and `qwen3:0.6b`, creates the `evidencelab-local` profile and writes `data/ai.properties`:

```powershell
powershell -ExecutionPolicy Bypass -File tools/setup-local.ps1
```

After building the jar, start the app:

```powershell
powershell -ExecutionPolicy Bypass -File tools/start-local.ps1
```

The 0.6B model is small and meant to validate the pipeline, so review its output closely. For a stronger one, run `tools/ollama/ollama.exe pull qwen3:4b` while the server is up, then start with `-Model qwen3:4b`.

### Running everything locally

`tools/start-stack.sh` starts the gateway, the Spring service and the Python worker together with
`.env` loaded, so `GEMINI_API_KEY`, `AGNES_API_KEY` and `BIOHUB_API_KEY` reach all three. Started
any other way, the AI provider, the Agnes judge and the ESMFold2 fold step report themselves
unavailable with no further explanation. `tools/start-stack.sh --check` prints which keys are set
and starts nothing. Sign-in lives on the gateway (18080 by default), not on the Spring port.

### Stability benchmarks (Python)

The `/app/benchmarks` tab needs a second, Python process next to the Spring Boot app:

```bash
python -m pip install -r requirements.txt
python -m uvicorn main:app --port 8000
```

Full instructions, API endpoints and environment variables are in [Stability benchmarks](#stability-benchmarks).

## AI providers

`AiProvider` picks the first configured provider. All are called through the OpenAI-compatible `/chat/completions` format.

| Priority | Provider | Selected when | Default model | Fallback |
|---|---|---|---|---|
| 1 | Gemini | `GEMINI_API_KEY` set | `gemini-3.1-flash-lite` | `gemini-flash-lite-latest` |
| 2 | OpenRouter | `OPENROUTER_API_KEY` set, or provider set to `openrouter` | `nvidia/nemotron-3.5-super-vl:free` | `openrouter/free` |
| 3 | OpenAI or compatible endpoint | `OPENAI_API_KEY` or `OPENAI_BASE_URL` set | `gpt-4o-mini` | none |

Request behaviour:

- Temperature 0, 10 s connect timeout, 180 s read timeout.
- A 429 or 5xx is retried once after 2 s, then the fallback model is tried.
- A rejected key fails immediately.
- If a provider rejects a JSON schema (HTTP 400), the request is repeated in `json_object` mode.
- An endpoint on port 11434 (Ollama) uses a separate extraction path that summarizes one field excerpt at a time and rejects numbers absent from the excerpt.

To use another OpenAI-compatible service, such as an Agnes endpoint if it offers that format, set `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_MODEL` and leave the Gemini and OpenRouter keys unset. Nothing else changes: the research agent and the AI round of the mutation check both go through `AiProvider`.

### Gemini usage cap

`AiUsageGuard` checks `data/ai-usage.json` before every Gemini request and refuses once the daily request count or the estimated monthly spend is reached. It applies to Gemini only. Spend is estimated from the configured token prices, so keep them matched to your model.

## Handwritten notes

Open **Tools → Handwritten notes** at [localhost:8080/app/notes](http://localhost:8080/app/notes) after signing in. To try it after pulling the repo, rebuild with `docker compose up -d --build --wait`, then choose **Open ubiquitin notebook**. The [three-page example](src/main/resources/shared-notes/ubiquitin-1ubq.zip) opens as a private, editable copy without an OCR key. It includes handwriting-style pages and a reviewed Agnes transcript. We corrected the Cα symbol, cleaned up spacing and checked the labels against the images.

- **Paper and structure.** Compare the [1987 paper](https://doi.org/10.1016/0022-2836(87)90679-6) with [PDB 1UBQ](https://www.rcsb.org/structure/1UBQ). The first drawing projects the deposited Cα coordinates of human ubiquitin, chain A.
- **Workpad.** Check strand order 2, 1, 5, 3, 4 against the SHEET records. Arrows show sequence direction. Their lengths are schematic.
- **Protein Lab, stage 04.** The profile uses the mean ATOM B factor for each residue. Giving residues equal weight yields 12.78 Å² for the helix (23–34) and 35.36 Å² for the tail (73–76). This comparison describes a single crystal structure and cannot establish solution dynamics or stability.

Notes with an explicit PDB ID or DOI offer links for checking the source. Opening a link sends the identifier only. The paper and live structure services can require internet access.

1. **Read new pages.** Add photos together, reorder them with the arrows and select **Read these pages**. The upload limit is 20 pages and 40 MB total. The page identifies the external reader before upload. Gemini is used when a dedicated Notes Gemini key is configured. Otherwise the configured Agnes vision model reads one image at a time. A disabled reader still allows typing and ZIP import.
2. **Check the result.** Choose a page number to move between the image and its text. Diagram descriptions are model interpretations. Verify labels, arrows, units and unclear words. Edits autosave. Review and tick the confirmation box before exporting.
3. **Share a snapshot.** Choose **Export note ZIP** and send it privately. The recipient chooses **Import note ZIP** and checks the copy under their own account. The bundle contains the title, saved text, labels and processed page images. It excludes account identity, credentials, linked research runs and approval. Content itself can identify people. Treat the ZIP as sensitive and unencrypted.
4. **Reopen.** Local notes live in `data/notes/` on the persistent data mount. Keep that folder out of Git and back it up with the rest of the workspace. A teammate pulling main gets the example only. Changes to independent copies do not sync.

## Workpad

Open [Topology Studio](http://localhost:8080/app/workpad) to import a public structure or start an editable schematic. [1LYZ, chain A](http://localhost:8080/app/workpad?pdb=1LYZ&chain=A) is a quick example on an empty board. An existing diagram stays in place until you confirm a replacement.

1. Search for a protein or enter a PDB or UniProt identifier. Choose a structure and chain. The importer uses observed residues in the first model, maps matching `HELIX` and `SHEET` endpoints, and draws yellow links for same-chain `SSBOND` pairs. Inter-chain bonds show both endpoint labels. Unassigned spans remain explicit when header records are absent. Missing range endpoints are skipped.
2. Select a mapped block to highlight its observed residues in iCn3D. Click a residue on the selected chain to find the block. Select a label to edit its text or type. The original range stays linked. Diagram positions, directions, annotations and motifs are schematic. Editing them leaves the coordinates unchanged.
3. Choose **Motifs** or drag a block from the toolbar. Select a free end, choose **Link N to C**, then click the next block. Each path has one predecessor and one successor at most. Moving blocks reroutes the connectors. Use **Bridge to** for an illustrative disulfide link. Drag a domain container to move the enclosed block centers with it.
4. Enter a claim, identifier and supporting citation under **Hypothesis & evidence**. The Research Agent link fills the Deep composer for review. The Protein Lab link opens the first stage with the specified structure. The Project board section opens saved projects and revisions.
5. Export SVG or PNG for a clean figure with the ink and vector layers. Browser drafts and project revisions preserve the graph, sources and written claim. Reopening a linked board fetches the coordinates again. The diagram remains editable if 3D rendering is unavailable.

**Snap / Beautify** is optional. Turn it on to convert new pen strokes into editable blocks or click a label on existing ink to correct its classification. **Type / Paste Notes & OCR** keeps handwriting tools and legacy sketch analysis separate from the diagram. Typed notes, vector editing and file export work without an OCR server.

Run `node --test tools/check-workpad-topology.cjs` for the diagram tests.

### Shared Workpad boards

1. Open [Sign in](http://localhost:8080/login). Create an account with your email and a password of 12–128 characters, then use those credentials to sign in. The workspace menu in the sidebar signs you out.
2. In **Team & usage**, enter a name and password under **Organizations** to create one. The creator is its owner. To invite someone, have them create an account, then enter that email in **Add member**. Alternatively, give them the organization ID and password so they can sign in and select **Join organization**.
3. Under **Shared Workpad boards**, create a board or open one from the selected organization. You can also create and open shared boards from Workpad. Send the board link to teammates who belong to the organization.
4. Open the same board in two signed-in browsers to see live diagram and ink edits, collaborators' cursors, and connection status. Shared boards survive reloads and restarts. Open Workpad without a shared board for your browser-local draft.

For a seeded local demo, put these example settings in a local Compose `.env` file (or set them in the shell that launches Compose), then run `docker compose up -d --build --wait`. The gateway seeds the owner and organization when the organization ID is first configured.

```dotenv
SYNTHEOS_DEMO_OWNER_EMAIL=demo-owner@example.com
SYNTHEOS_DEMO_OWNER_PASSWORD=demo-owner-workpad-2026
SYNTHEOS_DEMO_ORG_PASSWORD=demo-org-workpad-2026
```

Sign in as `demo-owner@example.com` with `demo-owner-workpad-2026`. The seeded organization is **Syntheos Demo Lab**. Its ID is `79a003a5-54d6-4c16-9000-25ddac7a1c8f` and its join password is `demo-org-workpad-2026`. Set your own passwords for ongoing use. You can set `SYNTHEOS_DEMO_ORG_ID` and `SYNTHEOS_DEMO_ORG_NAME` before seeding to choose a different ID and name.

### The goal

**Make the loop unlimited.** A researcher should be able to propose any structure, have Syntheos check whether it already exists in AlphaFold DB or the PDB, and then carry that same structure forward into every test that decides whether the hypothesis is any good: what the proposed changes do, what they buy, how thermal stability moves, whether the active site survives.

That is the target. This table is what the target needs against what the code does today, so no part of this page is mistaken for a finished pipeline.

| Step of the goal | State today | How |
|---|---|---|
| Propose a structure by drawing it | **Built** | Editable blocks with explicit N-to-C links, imported ranges and an optional ink reader |
| Does it already exist in AlphaFold DB or the PDB? | **Built** | Live UniProt entry, AlphaFold mean pLDDT, PDB cross-references and the title, method and resolution of a named PDB entry |
| Compare the proposed fold with the solved one | **Partly built** | Counts the `HELIX` and `SHEET` records in the real structure file and sets them against your drawn counts. There is no alignment and no per-residue correspondence |
| Fold the proposed sequence de novo | **Needs a Biohub key** | Folds with ESMFold2 through the Biohub API when `BIOHUB_API_KEY` is set; see [the fold step](#why-the-fold-step-needs-a-key) |
| Effect of a proposed change | **Built, human proteins only** | AlphaMissense verdict, class and local AlphaFold confidence through `MutationService`. This is disease risk, not benefit and not stability |
| Thermal stability (ΔTm proxy), ΔΔG proxy, salt bridges, aggregation | **Exists, not wired in** | The Python [stability benchmark suite](#stability-benchmarks) computes all of these. The Workpad links to it; it does not call it for you |
| Active-site safety of a change | **Exists, not wired in** | Same suite: the 3D geometry gate (active-site clearance above 6.0 Å, steric clash check, disulfide protection) |
| Wet-lab plan | **Built as links** | The five [Protein Lab](#protein-lab) stages, each opened at the right stage |
| Literature test of the hypothesis | **Built** | Hands your hypothesis sentence to the research agent in Deep mode |
| One score for "how good is this hypothesis" | **Not built, by choice** | Each step reports its own evidence and its own source. Collapsing live predictions, a proxy and a literature search into a single number would hide which one failed |

### Drawing

| Tool | Shortcut | Behaviour |
|---|---|---|
| Select | `V` | Inspect, drag and link diagram blocks |
| Pen | `P` | Freehand stroke, kept as points rather than pixels, so the shape reader can measure it |
| Eraser | `E` | Masks ink with white strokes. Use Delete in the inspector for diagram blocks |
| Text label | `T` | Click, then type. **Typed labels skip OCR entirely**, so the whole page works with no GPU and no OCR server |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` or `Ctrl+Y` | Ink and diagram edits |
| Clear | — | Asks first |
| Download PNG | — | `workpad.png`, white background |

The canvas uses pointer events, so a stylus or a touchscreen works as well as a mouse. It autosaves to `localStorage` under `syntheos.workpad.v1`, so a reload keeps the drawing. Search, structure lookup and linked project history use the server.

### How a sketch is read

`static/workpad-shapes.js` is pure geometry: no DOM, no network, no model. It measures each stroke (bounding box, path length, principal axis by a 2×2 PCA, and how the ink swings around that axis) and names it:

| Element | Test |
|---|---|
| **Domain** | The stroke closes on itself — end-to-start gap under 18% of the path length — and the path is not more than 2.2 box-perimeters long, which rules out a scribble |
| **Helix** | At least 4 sign changes of the perpendicular offset, with an evenness of spacing (standard deviation over mean) under 0.65. A dead zone of 22% of the amplitude keeps hand tremor from reading as a coil |
| **Strand** | Path length over chord at most 1.25, and sideways sag at most 10% of the chord |
| **Loop** | Curved but not coiled: straightness under 4 with at most 2 alternations |
| **Arrow** | A short stroke within 22 px of a strand's end is folded into that strand and marks its direction, rather than counting as an element of its own |
| **Unknown** | Anything fitting worse than 0.45 confidence is reported as unknown, not forced into the nearest class |

The legacy ink reader assigns its own confidence. Its reading order — left to right within a row, rows top to bottom — gives a topology string such as `β-α-β`, plus the plain form `strand-helix-strand`. A text label within 70 px of an element's box is attached to it. Strokes under 14 px are counted as noise and reported as ignored.

### What one pass returns

"Run full analysis" posts the sketch to `POST /api/workpad/structure` and gets back a checklist. Every step is independent and carries `done`, `unavailable` or `manual`, a detail line, the evidence behind it and its links — so one dead service never blanks the page.

| Step | Status it can reach | Where the number comes from |
|---|---|---|
| **Sequence** | done / unavailable | `FoldService.cleanSequence`: 10–400 letters from the 20 standard amino acids. Reports length and composition |
| **Sequence profile** | done / unavailable | Computed from your sequence alone: molecular weight from ExPASy average residue masses plus one water; net charge counting Lys and Arg as +1 and Asp and Glu as −1, His neutral at pH 7, termini excluded; GRAVY as the mean Kyte-Doolittle value |
| **Drawn topology** | done / unavailable | Echoes your own sketch, labelled as read from the canvas and *not* predicted |
| **Sketch against the solved structure** | done / unavailable | Counts `HELIX` and `SHEET` records in the real structure file of the PDB id or accession you named, and says whether your sketch is simpler, richer or the same size. Secondary structure is never inferred from coordinates; for an AlphaFold model, which carries no such records, the step says so and points you at DSSP |
| **Known structure** (one per id, up to 5) | done / unavailable | Live UniProt: name, gene, organism, length, AlphaFold mean pLDDT, PDB cross-references. For a PDB id: title, method, resolution |
| **Variant effect (AlphaMissense)** | done / unavailable | `MutationService.check`: verdict, reasons and caveats. Needs both an accession and a variant such as `L99A`. Up to 5 × 5 |
| **Predicted fold (ESMFold2)** | done with a key, otherwise unavailable | See [below](#why-the-fold-step-needs-a-key). Without a key it says so and reports no confidence number |
| **Benchmark the design** | manual | Link to `/app/benchmarks`. Labelled "next step, not a result" |
| **Plan the wet-lab work** | manual | Links to all five Protein Lab stages. Same label |
| **Test the hypothesis** | manual | Opens the research agent in Deep mode with your hypothesis as the question |

The `manual` steps say "next step, not a result" in the text itself. They are navigation, not findings.

Worked example, checked against primary sources: ubiquitin's 76-residue sequence returns a molecular weight of **8564.8 Da** (accepted value ≈ 8565 Da) and a GRAVY of −0.489; a sketch of strand-coil-strand plus a circle against `1LYZ` reports 4 helices and 5 strands for the solved fold, which is exactly the number of `HELIX` and `SHEET` records in that file.

### What the page detects in your writing

| Written | Recognised as |
|---|---|
| `P04637`, `UniProt P04637`, `AF-P04637-F1` | UniProt accession |
| `1LYZ`, `PDB 1LYZ`, `PDB ID: 1LYZ` | PDB entry |
| `R175H`, `p.R175H`, `p.Arg175His` | Amino-acid change |
| 20 or more IUPAC letters across lines, FASTA header allowed | Sequence |
| A sentence with "hypothesis", `if … then`, "because", "stabilise", "increases", `→` | Hypothesis, offered to the research agent |

### Why the fold step needs a key

`FoldService` folds a pasted sequence with ESMFold2 through the Biohub API (`POST https://biohub.ai/api/v1/fold`, model `esmfold2.1-fast`, `include_pdb: true`). It needs a [Biohub](https://docs.biohub.ai/api/protein/models/fold) API key in `BIOHUB_API_KEY` (put it in a gitignored `.env`; compose passes it to `core`). The older public endpoint (`api.esmatlas.com`) was retired and answers HTTP 410.

With no key the Workpad's fold step says so and reports no number, and `POST /api/structures/fold` answers 503 with the same reason. Nothing is sent anywhere without a key. The confidence is the mean of the B-factor column, which ESMFold2 documents as 0-100. The checklist still runs the fold after the steps that answer.

### OCR

Handwriting on the canvas is read by [DeepSeek-OCR](https://huggingface.co/deepseek-ai/DeepSeek-OCR) (MIT), called over an OpenAI-compatible `/v1/chat/completions` endpoint with the drawing attached as a PNG data URI.

**OCR is off until you set `SYNTHEOS_OCR_URL`.** Until then the page says so plainly and carries on with typed labels, which need no OCR at all.

| Variable | Default | Purpose |
|---|---|---|
| `SYNTHEOS_OCR_URL` | none | OpenAI-compatible base URL, for example `http://localhost:8000/v1`. Setting it is what turns OCR on |
| `SYNTHEOS_OCR_MODEL` | `deepseek-ai/DeepSeek-OCR` | Model name sent in the request |
| `SYNTHEOS_OCR_KEY` | none | Bearer token, if your server wants one |
| `SYNTHEOS_OCR_PROMPT` | `Free OCR.` | Text mode |
| `SYNTHEOS_OCR_FIGURE_PROMPT` | `<\|grounding\|>Convert the document to markdown.` | Figure mode. Taken verbatim from the model card; the card documents no "parse this figure" prompt, so none was invented |
| `SYNTHEOS_OCR_TIMEOUT_SECONDS` | `120` | Read timeout |
| `SYNTHEOS_OCR_EXTRA_BODY` | none | Extra JSON merged into the request body, for vLLM's `vllm_xargs` |

Serve the model with vLLM:

```bash
vllm serve deepseek-ai/DeepSeek-OCR \
  --logits_processors vllm.model_executor.models.deepseek_ocr:NGramPerReqLogitsProcessor \
  --no-enable-prefix-caching --mm-processor-cache-gb 0
```

Or run the bundled transformers sidecar, `tools/ocr/deepseek_ocr_server.py`. Both need an NVIDIA GPU; the sidecar answers 503 without CUDA rather than pretending. Full instructions: [tools/ocr/README.md](tools/ocr/README.md).

### Endpoints

| Method and path | Description |
|---|---|
| `GET /app/workpad` | The page |
| `POST /api/workpad/ocr` | Body `{"image":"data:image/png;base64,…","mode":"text\|figure"}`, at most 8 MB. **200** with `configured:false` and the reason when no OCR server is set; **200** with `engine`, `model`, `mode` and `text` on success; **400** for a bad or oversized image; **502** when the OCR server is unreachable or fails |
| `POST /api/workpad/structure` | Body `{"sequence","topology","elements":{"helix":n,…},"proteins":[…],"variants":[…],"hypothesis"}`. Always **200** with `{"steps":[{id,title,status,detail,evidence,links}]}` — each step catches its own failure |

### Limits

- **OCR accuracy on handwriting is unproven here.** The adapter and its wiring are tested; no real DeepSeek-OCR server has been run against this code, because that needs a GPU. Expect to check what it read.
- **The shape reader works one stroke at a time.** A helix drawn as several separate arcs counts as several elements. A helix drawn as a cylinder or a rectangle reads as a domain. A coil with fewer than 4 alternations is missed.
- **Topology is reading order, not connectivity.** It does not follow which element joins which, nor the N-to-C direction, beyond left-to-right and top-to-bottom. There is no nesting.
- **The sketch-versus-structure comparison counts records, it does not align anything.** Matching counts is not a matching fold.
- **AlphaMissense answers a different question** than the one the goal asks: it predicts disease risk for human proteins only, not stability, and not whether a change improves anything.
- **Stability, ΔTm, active-site and aggregation numbers come from the Python benchmark service**, which the Workpad links to rather than calling. You start that run yourself.
- Everything here is for researcher review. None of it is a measured result.

## Stability benchmarks

`/app/benchmarks` is the post-screening validation tab. A run fetches a PDB structure, proposes point mutations with an AI agent, rejects the ones that fail the 3D geometry gate (active-site clearance above 6.0 Å, steric clash check, disulfide protection), then scores every survivor and asks Agnes AI to rank them against your engineering goal.

| Benchmarks | What they measure |
|---|---|
| 1–3, system level | Active-site and oligomer interface safety rate (raw round-1 LLM proposals), 3D clash-free and biophysical QC pass rate, end-to-end design latency (target under 30 s per protein) |
| 4–8, candidate level | ΔΔG proxy (FreeSASA relative solvent accessibility against Tien et al. maxima, plus side-chain volume change), ΔTm proxy (loop rigidification, cavity filling, crowding penalty), salt-bridge gain or loss, surface aggregation and solubility from Kyte-Doolittle, BLOSUM62 and secondary-structure compatibility |

Benchmarks 1–3 run across five proteins: `1LYZ`, `2LZM`, `1BNI`, `1PGA`, `1UBQ`. Benchmarks 4–8 produce a five-metric scorecard per candidate, which is sent to Agnes AI (`agnes-3.0-pro`, failing over to `agnes-3.0-flash`) through `https://apihub.agnes-ai.com/v1/chat/completions` in JSON mode. The answer contains ranked verdicts with a tier, a composite confidence, a biophysical summary, a trade-off note and an executive recommendation.

The top five scored candidates then run through a post-screening behavioral pipeline: exact micro-environment numbers from the PDB coordinates (10 Å neighbour chemistry, ±15-residue B-factor and strain window, contact-graph betweenness percentile), a decision model (`agnes-sys1-1.0`) that approves or rejects the site and assigns a stress scenario, and a reasoning model (`agnes-3.0-pro`) that writes an operating behaviour profile with a final disposition. Both stages fail over to `agnes-3.0-flash`. The result is stored as `behavioral_pipeline` in the run and returned by both API endpoints; without `AGNES_API_KEY` the micro-environment is still extracted and each candidate is marked `SKIPPED_NO_API_KEY`. Details: [Stability benchmarks](BENCHMARKS.md#post-screening-behavioral-pipeline).

The benchmark code is Python and runs as a separate process. The Spring Boot app only serves the page and reads its results over HTTP.

| File | Role |
|---|---|
| `benchmarks.py` | `StabilityBenchmarkEngine`: benchmarks 4–8 as separate methods |
| `agnes_judge.py` | `evaluate_with_agnes_reasoning()`: the Agnes AI judge and its JSON contract |
| `compute_benchmark_pipeline.py` | `ComputeBenchmarkPipeline`: deterministic micro-environment extraction plus the Stage A triage and Stage B behavioral synthesis models |
| `pipeline.py` | Structure fetch, 3D physics gate, AI proposal rounds, run assembly |
| `run_benchmark_suite.py` | The five-protein suite, writes `benchmark_summary_report.json` |
| `main.py` | FastAPI service: `POST` and `GET /api/v1/design` |
| `esm_scorer.py` | ESM-2 35M zero-shot score (`esm_llr`), one of the ten features of the ranking model; returns `None` if `torch` or `fair-esm` cannot be imported |
| `models/stability-linear.json` | The ranking model: ten weights, its held-out accuracy and its typical error in kcal/mol, all written by `validation/fit_model.py` |
| `validation/` | Agreement with experimental ΔΔG on the S669 benchmark. `measure_all.py` regenerates every measurement into `validation/out/`; see [validation/RESULTS.md](validation/RESULTS.md) |

### How well do the scores work?

Measured on 669 experimentally characterised variants, benchmarks 4–8 rank candidates at chance, as does the composite score. Candidates are therefore ranked by a ten-feature linear model (nine geometry features plus ESM-2) in `models/stability-linear.json`, trained on a different assay with every S669 homolog removed and tested on all 669 variants. Against the 19 published tools shipped with that dataset it is distinguishable from none of them but one.

The predicted ΔΔG is shown as `value ± typical error` in kcal/mol. That error is only a little smaller than the error of always guessing the average, so use the value to order candidates, not to predict a number. The model is trained on proteolysis-based stability and checked against calorimetric data, so this is cross-assay transfer.

No accuracy figure is typed into the app or this file. `python validation/measure_all.py validation/data` rewrites everything in `validation/out/` and [validation/RESULTS.md](validation/RESULTS.md), and the **Accuracy** tab on `/app/benchmarks` draws it: all 19 tools, a paired comparison, calibration, ablation and per-protein results, sortable and linkable (`?view=accuracy&sort=auc&coverage=full`). `python validation/fit_model.py` refits the shipped weights from the same data, and a test fails if the file and the measurements disagree.

The 3D geometry gate is the sound part: distances, clash counts and disulfide detection are measured from coordinates. The composite score on top of it should not be presented as a stability ranking. Method, full table and reproduction steps: [validation/README.md](validation/README.md).
| `requirements.txt` | Python dependencies, as the version ranges they are written against |
| `requirements.lock` | The exact versions those ranges resolved to on Python 3.12. The worker image installs this, so two builds of one commit get the same code |

Benchmark definitions, formulas and limits: [BENCHMARKS.md](BENCHMARKS.md).

### Run the benchmark service

Install the dependencies, set the key, then start the service from the project root:

```bash
python -m pip install -r requirements.txt
```

`requirements.txt` is the readable list of ranges. For the exact versions CI and the worker image use, install `requirements.lock` instead. To regenerate it after changing a range, resolve on Python 3.12 in a clean virtual environment: `python3.12 -m venv v && v/bin/pip install -r requirements.txt && v/bin/pip freeze > requirements.lock`, then put the header back at its top: the comment lines and the `--extra-index-url https://download.pytorch.org/whl/cpu` line. Resolve it inside `python:3.12-slim` with `build-essential` installed (as `platform/worker.Dockerfile` does), not on macOS, or the torch wheels and their dependencies will differ. `google-genai` is installed for `SYNTHEOS_AI_PROVIDER=gemini`. `torch` and `fair-esm` are included, because the ranking model needs the ESM-2 score; the lock takes torch from the CPU wheel index so no CUDA build is pulled. The first score downloads the ESM-2 35M checkpoint (about 150 MB), which the worker image does at build time. Without them a candidate gets no predicted ΔΔG and is ordered after the rest by the composite, and the run says so.

```bash
# macOS / Linux
export AGNES_API_KEY=sk-...
python -m uvicorn main:app --port 8000
```

```powershell
# Windows PowerShell
$env:AGNES_API_KEY='sk-...'
python -m uvicorn main:app --port 8000
```

To keep the key across terminals, set it once at user scope instead of per session:

```powershell
[Environment]::SetEnvironmentVariable("AGNES_API_KEY","sk-...","User")
```

Then start `mvn spring-boot:run` as usual and open http://localhost:8080/app/benchmarks. The page calls `http://localhost:8000`; point it elsewhere with `SYNTHEOS_BENCHMARK_API`.

Without `AGNES_API_KEY` the service still starts and the endpoints work, but no proposals are generated, so a run comes back with zero candidates and the page reports the reason. A rejected or expired key shows as `401 Invalid token` from the judge line.

Run the whole five-protein suite from the project root:

```bash
python run_benchmark_suite.py --output benchmark_summary_report.json
python run_benchmark_suite.py --skip-judge
```

The report is rewritten after each protein, so a stopped run keeps what it finished. It is git-ignored.

### Benchmark service endpoints

| Method and path | Description |
|---|---|
| `POST /api/v1/design` | Body `{"pdb_id", "chain_id", "goal", "protected_sites", "rounds", "use_judge"}`. Runs the pipeline, stores it under `data/design-runs/` and returns `run_id`, verdicts, the eight benchmarks, the behavioral pipeline and viewer highlights |
| `GET /api/v1/design/{run_id}` | One saved run: protein, AI settings, all eight benchmarks, scorecards, ranked verdicts, the behavioral pipeline, structure highlights and latency |
| `GET /api/v1/design` | List of saved `run_id`s |
| `POST /api/v1/gate` | Body `{"pdb_id", "chain_id", "variants", "protected_sites"}`, up to 10 variants like `L99A`. Runs the 3D geometry gate and returns the measured features for each, with no model, no API key and no composite score. A variant that cannot be checked says why and does not stop the others |

Example:

```bash
curl -X POST http://localhost:8000/api/v1/design \
  -H "Content-Type: application/json" \
  -d '{"pdb_id":"1LYZ","chain_id":"A","goal":"Enhance thermostability without losing catalytic activity","protected_sites":[35,52],"use_judge":true}'
```

The browser page on port 8080 calls the service on port 8000, so CORS is enabled with an allow-list of `SYNTHEOS_BENCHMARK_ORIGINS` (default `http://localhost:8080,http://127.0.0.1:8080`). uvicorn binds to `127.0.0.1` by default, so the service is not reachable from other machines unless you pass `--host`.

## Configuration

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | none | Enables Gemini |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Primary model |
| `GEMINI_FALLBACK_MODEL` | `gemini-flash-lite-latest` | Fallback model |
| `GEMINI_MAX_REQUESTS_PER_DAY` | `200` | Daily request cap |
| `GEMINI_MONTHLY_BUDGET_USD` | `5.00` | Monthly estimated spend cap |
| `GEMINI_PRICE_INPUT_PER_M` | `0.25` | USD per million input tokens |
| `GEMINI_PRICE_OUTPUT_PER_M` | `1.50` | USD per million output tokens |
| `OPENROUTER_API_KEY` | none | Enables OpenRouter |
| `OPENROUTER_PROVIDER` | none | `openrouter` forces that provider |
| `OPENROUTER_MODEL` | see above | OpenRouter model |
| `OPENAI_API_KEY` | none | OpenAI or compatible key |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Compatible endpoint |
| `OPENAI_MODEL` | `gpt-4o-mini` | Model name |
| `OPENALEX_API_KEY` | none | Sent with every OpenAlex API request; `tools/start-gemini.sh` loads it from the Keychain item `evidencelab-openalex` |
| `OPENALEX_API_KEY_FALLBACK` | none | Used when the first key gets 429, 401 or 403; Keychain item `evidencelab-openalex-fallback` |
| `S2_API_KEY` | none | Semantic Scholar. Without it, requests are often rate-limited and skipped; Keychain `evidencelab-s2` |
| `NCBI_API_KEY`, `NCBI_EMAIL` | none | PubMed works without them at a lower rate; Keychain `evidencelab-ncbi`, `evidencelab-ncbi-email` |
| `AGNES_API_KEY` | none | Agnes AI key, shared by the Java app and the Python benchmark service (proposal rounds and the ranking judge). `AGNES_AI_API_KEY` is accepted as a deprecated alias |
| `SYNTHEOS_AI_PROVIDER` | `openai_compatible` | Benchmark proposal agent: `openai_compatible` (Agnes gateway) or `gemini` |
| `SYNTHEOS_AI_MODEL` | `agnes-3.0-flash` | Model for the proposal rounds (`gemini-3.1-flash-lite` when the provider is `gemini`) |
| `AGNES_JUDGE_MODEL` | `agnes-3.0-pro` | Judge primary model |
| `AGNES_JUDGE_FALLBACK_MODEL` | `agnes-3.0-flash` | Judge failover model |
| `AGNES_DECISION_MODEL` | `agnes-sys1-1.0` | Behavioral pipeline Stage A (site triage) model |
| `AGNES_BEHAVIORAL_MODEL` | `agnes-3.0-pro` | Behavioral pipeline Stage B (behavioral synthesis) model |
| `AGNES_PIPELINE_FALLBACK_MODEL` | `agnes-3.0-flash` | Failover model for both behavioral pipeline stages |
| `AGNES_ENDPOINT_URL` | `https://apihub.agnes-ai.com/v1/chat/completions` | Agnes gateway URL |
| `SYNTHEOS_BENCHMARK_API` | `http://localhost:8000` | Where the `/app/benchmarks` page looks for the Python service |
| `SYNTHEOS_BENCHMARK_ORIGINS` | `*` | CORS allow-list of the benchmark service |
| `SYNTHEOS_COMPARE_REFRESH` | on | The landing page compares Syntheos with other tools. Once a day the app reads their public pricing pages and the OpenAlex work count and saves them to `data/competitors.json`; no user data is sent. `off` stops it and the reviewed figures in `competitors.json` are shown |
| `SYNTHEOS_ALLOWED_HOSTS` | none | Comma-separated host names, without ports, that browser writes may be addressed to, on top of `localhost`, `127.0.0.1`, `[::1]` and the Compose name `core`. Needed only when the app is reached under another name; a write to any other `Host` is refused with a message naming it |
| `SYNTHEOS_OCR_URL` | none | Turns Workpad OCR on: an OpenAI-compatible base URL serving DeepSeek-OCR. Without it the Workpad still works on typed labels |
| `SYNTHEOS_OCR_MODEL` | `deepseek-ai/DeepSeek-OCR` | OCR model name |
| `SYNTHEOS_OCR_KEY` | none | Bearer token for the OCR server |
| `SYNTHEOS_OCR_PROMPT`, `SYNTHEOS_OCR_FIGURE_PROMPT` | see [Workpad](#ocr) | Text-mode and figure-mode prompts |
| `SYNTHEOS_OCR_TIMEOUT_SECONDS` | `120` | OCR read timeout |
| `SYNTHEOS_OCR_EXTRA_BODY` | none | Extra JSON merged into the OCR request, for vLLM `vllm_xargs` |
| `SYNTHEOS_AGNES_MODEL` | `agnes-3.0-flash` | Java app, cheap Agnes jobs (screening, extraction). Models, prices and probe results: [docs/agnes-models.md](docs/agnes-models.md) |
| `SYNTHEOS_AGNES_HEAVY_MODEL` | `agnes-3.0-pro` | Java app, long reasoning jobs (notes runs, dossier review, report, verdict, gaps) |
| `SYNTHEOS_AGNES_FALLBACK_MODEL` | `agnes-2.5-pro` | Tried when the Agnes model for a job fails |
| `SYNTHEOS_AGNES_MONTHLY_BUDGET_USD` | `20` | Monthly ceiling on Agnes chat, image and video calls from the Java app, at list price. Spend is kept in `data/agnes-usage.json`. The Python benchmark service is not metered |
| `SYNTHEOS_AGNES_SCREEN` | none | Set to `1` to screen abstracts with Agnes Sys1 beside another provider (sends abstracts to Agnes) |
| `SYNTHEOS_NOTES_READER` | none | Set to `agnes` to read note pages with Agnes even when a Gemini notes key is set |
| `SYNTHEOS_NOTES_GEMINI_KEY` | none | Optional Gemini page reader. Takes priority over Agnes for new OCR requests |
| `SYNTHEOS_NOTES_AGNES_KEY` | `AGNES_API_KEY` | Agnes key for notes research and handwriting OCR when no Notes Gemini key is set |

`AGNES_*` and `SYNTHEOS_*` are read by the Python benchmark service and the benchmark page, not by the research agent. Set them in the terminal that runs uvicorn (`SYNTHEOS_BENCHMARK_API` in the one that runs the Java app). See [Stability benchmarks](#stability-benchmarks).

`data/ai.properties` can supply `provider`, `model` and `baseUrl` when the matching `OPENROUTER_*` or `OPENAI_*` variable is unset.

### Application properties

`src/main/resources/application.properties` limits uploads to 40 MB per file and 200 MB per request, and disables template and static caching.

## Architecture

```text
Browser (Thymeleaf pages + vanilla JS)
        │
        ▼
Controllers (web/)
  Marketing · Workspace · Review · Corpus · AgentWorkspace
        │
        ▼
Services (service/)
  ResearchRun (research/) ─ agent runs, analysis, gap finding ──► AiProvider
    └─ WorkspaceService ── state, reports, reviews, routines, sessions
         └─ LiteratureSearchService ──► OpenAlex, Crossref
  CorpusImportService ─ spreadsheet batch import
  DoiService ──────────────────► doi.org, Crossref
  DoiContentService ───────────► Crossref, OpenAlex, Europe PMC, publishers
  PdfExtractionService ─ PDF text and section splitting
  LlmExtractionService ─► AiProvider ──► AiUsageGuard
  BibService ─ BibTeX parse and export
        │
        ▼
data/ (JSON and PDF files)
```

### Code map

All paths are under `src/main/java/dev/litreview/`.

| File | Responsibility |
|---|---|
| `LiteratureReviewApplication` | Entry point, enables scheduling |
| `web/MarketingController` | Landing, solution, industry and public pages |
| `web/WorkspaceController` | Search, library, reports, reviews, routines, members |
| `web/ReviewController` | Add papers uploads, Compare papers, field corrections, CSV and BibTeX export |
| `web/CorpusController` | Spreadsheet import and status API |
| `web/AgentWorkspaceController` | Agent page and JSON API |
| `service/WorkspaceService` | Persistent state, library and session storage |
| `research/ResearchRun` | One research run: plan, search, screen, analysis, cited answer; gap finding on request |
| `research/CrossPaperAnalysis`, `research/GapFinder` | Five-part analysis across sources; gaps with proposal and outline drafts |
| `service/LiteratureSearchService` | Candidate retrieval and local ranking |
| `research/ResearchAgent` | Plan, screen and cited synthesis |
| `service/AiProvider`, `AiUsageGuard` | Model selection, retries, spend cap |
| `service/DoiService`, `DoiContentService` | Metadata, abstracts and open-access full text |
| `service/PdfExtractionService` | PDF text, DOI detection, sections |
| `service/LlmExtractionService` | Five-field extraction with quote checks |
| `service/CorpusImportService` | `.xlsx` parsing and retrieval workers |
| `service/BibService`, `HttpClients` | BibTeX handling, shared HTTP client |
| `service/ProteinSources`, `service/WebProteinSources` | Where protein facts come from: search, entry details, PDB facts and model files. The interface is the seam; the web adapter talks to UniProt, AlphaFold DB and RCSB, and tests use an in-memory adapter |
| `service/StructureService` | Resolves a name, PDB ID or UniProt accession to a structure, with a file cache |
| `service/FoldService` | Folds a pasted sequence with ESMFold2 via Biohub (one at a time, needs `BIOHUB_API_KEY`, confidence 0-100) |
| `service/VariantNotation` | Reads how people write an amino-acid change (`R175H`, `p.R175H`, `Arg175His`), typed or found in paper text |
| `service/MutationService` | The fixed rules: AlphaMissense score, class, how many substitutions at the position are harmful, and AlphaFold's local confidence give a verdict (Passed, Flagged, Rejected) with written reasons |
| `service/MutationEvidence` | Finds changes of one protein in the library and saved sessions, and sets each paper's reading (keyword rules) against the prediction. A pin needs a word-for-word quote, a paper that names the protein, and the right amino acid at that position |
| `service/MutationProposer` | The AI loop: the model proposes five changes, `MutationService` judges each, and the reasons go back for a second round when three or more fail. The model never decides a verdict |
| `web/StructureController`, `web/MutationController`, `web/StructureErrors` | Structure and mutation endpoints, and the one mapping from failures to HTTP statuses |
| `web/ProteinPageController` | The Protein structures page (`/app/proteins`) |
| `web/BenchmarkPageController` | The Stability benchmarks page (`/app/benchmarks`); passes `SYNTHEOS_BENCHMARK_API` to the template |
| `web/WorkpadController` | The [Workpad](#workpad) page (`/app/workpad`), its OCR endpoint and its structure-analysis endpoint. Validates and size-limits the posted image before anything else sees it |
| `service/OcrService` | Calls DeepSeek-OCR over an OpenAI-compatible endpoint, picks the prompt for text or figure mode and strips the model's `<\|ref\|>` and `<\|det\|>` grounding markup. Reports "not configured" rather than guessing when no server is set |
| `service/WorkpadAnalysis` | Turns a drawn structure into the step checklist: sequence validation, the locally computed sequence profile, the fold attempt, the drawn topology, the `HELIX`/`SHEET` comparison against a solved file, known structures, AlphaMissense verdicts, and the links onward to benchmarks, Protein Lab and the agent. Every step catches its own failure |
| `model/` | `Paper`, `Insight`, `WorkspaceState` |

Front-end files are in `src/main/resources/templates/` and `static/`. `search.js` drives the results table and `agent-workspace.js` drives the agent screen. `shell.js` (loaded first on every app page) keeps the remembered sidebar state and the shared `Shell.icon` and `Shell.el` helpers, so page scripts do not carry their own copies. `structure-pane.js` drives the 3D structure pane on research reports; iCn3D runs in `structure-viewer.html` (an iframe), its vendored files are in `static/vendor/icn3d/`, and the structure catalog with offline PDB files is in `static/data/` (see the [structure pane guide](docs/icn3d-structure-pane.md)). `benchmarks.js` drives the benchmark page (`benchmark-workspace.html`, `benchmarks.css`) and calls the Python service. `workpad.js` and `workpad.css` drive the [Workpad](#workpad) canvas (`workpad.html`), and `workpad-shapes.js` is the stroke reader it loads first: pure geometry, no DOM and no network, exposing only `window.WorkpadShapes.classify`.

### Concurrency

| Executor | Threads | Work |
|---|---|---|
| Agent worker | 1 | Research runs, one at a time |
| Import workers | 4 | Retrieval, publisher pass, PDF reparse |
| Extraction worker | 1 | AI extraction from Add papers |
| Scheduler | Spring | Checks routines every hour |

## End-to-end data flows

### 1. Literature search

1. Score library papers against the query terms (title, abstract, full text, conclusion).
2. OpenAlex semantic search, 50 results.
3. OpenAlex text search, up to 10 pages of 100.
4. If fewer than 5 papers came from outside the library, add 20 from Crossref.
5. Merge by DOI, drop OpenAlex records without one, rank locally (semantic matches get a bonus).

`/search` shows the top 100. Provider failures are reported on the page and do not abort the search.

One search can make 11 OpenAlex requests, and an AI agent run makes up to 4 searches. This is the main consumer of your OpenAlex daily allowance.

### 2. Adding papers

| Input | Where | Handling |
|---|---|---|
| DOI | `/library/add`, `/app/add-papers` | BibTeX from doi.org, Crossref as fallback, then enrichment |
| BibTeX | `/app/add-papers`, agent attachments | Parsed with JBibTeX |
| PDF | `/app/add-papers`, agent attachments | Text, DOI, sections, extraction |
| `.xlsx` | `/app/add-papers` | Batch retrieval, at most 500 rows |

**Enrichment** looks for an abstract in Crossref, then OpenAlex, then publisher metadata. It looks for full text in Europe PMC, then open-access PDFs listed by OpenAlex, then allowed publisher pages (MDPI, Nature, PMC, Frontiers, PLOS, ScienceDirect) whose DOI metadata matches.

**PDF matching:** in `/app/add-papers`, a PDF joins the reference that has the DOI printed in it. Tick "These PDFs belong to the DOIs and references above" to pair them **by upload order** instead. A DOI found in the PDF that differs from the supplied one is kept and flagged with a citation warning. Scanned PDFs are rejected because there is no OCR.

**Spreadsheet columns:** `Paper Title`, `Publication Year`, `DOI`, `Full-Text / Source Link`. Rows without a DOI are skipped.

### 3. Evidence extraction

Five fields per paper: Abstract Focus, Conclusion, Key Contributions (with metrics), Drawbacks / Gaps, Future Work.

Each model-written value needs an evidence quote that appears verbatim in the supplied text; otherwise it is replaced with a "no verifiable passage" notice. Without a working model, the app stores source excerpts labelled as such. A quote check shows the text exists, not that the interpretation is correct.

### 4. Research agent

| Mode | AI calls in the run | Candidates ranked | Sources selected |
|---|---|---|---|
| Fast | none | Top 10 search results | 10, as an excerpt brief |
| Balanced | about 4, plus 3 to screen 50 candidates, plus up to 6 for per-paper analysis | 50 | up to 12 |
| Deep | about 4, plus 15 to screen 300 candidates, plus up to 6 for per-paper analysis | 300 | up to 24 |

(`ResearchRun`: candidate pool `limit(deep ? DEEP_POOL : 50)`, selection `max = deep ? 24 : 12`. If you change those, change this table.)

The search fetches up to 1,000 candidates per query and a free keyword rank orders them, so only the screening calls cost anything. The model screens the whole pool in batches of 20. When Agnes is the provider, it then reads the papers that passed (at most 80, one request each) and must find the passage that answers each criterion; both sets of verdicts are kept on each decision, and the run summary reports how often the two screeners disagreed.

Finding research gaps on a finished Balanced or Deep run costs 1 more request.

Balanced and Deep runs:

1. **Plan:** the model writes up to 3 extra search queries.
2. **Search:** each query runs through the search flow, results merged by DOI.
3. **Screen:** keyword ranking picks 40 candidates, one model call keeps the relevant ones.
4. **Draft:** the model answers from those sources only.
5. **Check:** every DOI in the answer must belong to a supplied source, and at least one must be cited. Otherwise the app shows a labelled excerpt brief with the reason.
6. **Analysis per paper:** up to 6 selected sources that have no findings yet get the five fields (abstract focus, conclusion, key contributions, drawbacks / gaps, future work). The findings are also saved to the library copy of the paper, unless it gained findings meanwhile.
7. **Analysis across papers:** one model call writes the same five parts across all sources. Each point must cite source DOIs; points citing anything else are dropped. Without a model answer, the Analysis artifact lists each paper's own findings.

**Research gaps (on request).** "Find research gaps" on a finished Balanced or Deep run makes one model call that lists up to 5 gaps. Each gap has a statement, supporting quotes, a mini research proposal (question, hypothesis, method, data, contribution, risks) and a paper outline (title, abstract, introduction, related work, method, evaluation, expected results, limitations). Every quote must appear word for word in that paper's stored text; a gap with no checked quote is dropped. If the model fails, the stated limitations and future work of the papers are listed with empty templates. All of it is a draft for people to develop, not a finding. Download it from the canvas as `gaps.md`.

The page polls every 2.5 s through the phases `queued → searching → reading → drafting → complete` (or `failed`). Attaching files imports them first, which can call the model even in Fast mode. Each question is a separate session; there are no follow-up turns.

### 5. Reviews, reports and scheduled searches

- **Reviews:** record a question and criteria, then mark library papers include or exclude with a reason. Screening is manual.
- **Reports:** assemble abstracts, conclusions and findings from the whole library. No model call, and the question is only used as the title.
- **Scheduled searches:** rerun a query daily or weekly while the server is running and save new papers to the library.

## Mutation check and search history

Added 12 December 2026. Everything here is an estimate for researcher review, never a measured result.

### Mutation check (human proteins)

Open **Protein structures**, find a human protein with an AlphaFold model (for example p53, `P04637`) and switch from **Structure** to **Mutations**. A link opens it directly: `/app/proteins?id=P04637&source=af&mode=mutations&variant=R175H`.

- **3D landscape.** The model is coloured by the average AlphaMissense score of the 19 possible changes at each position: blue is likely tolerated, red is likely damaging.
- **Map.** A heatmap of every change (rows are amino acids, columns are positions). Hover to read a square, click it to check that change, or use the arrow keys and Enter.
- **Check.** Type a change in any common spelling (`R175H`, `p.R175H`, `Arg175His`). The answer is a verdict, its score and written reasons: **Passed** (likely benign, score below 0.34), **Flagged** (uncertain) or **Rejected** (likely pathogenic, above 0.564). The reasons count how many of the 19 changes at that position are harmful and say how sure AlphaFold is about the local structure. Below pLDDT 50 the check says the structure cannot support reasons for that position. It also lists the three least risky substitutions at that position.
- **Paper pins.** Changes found in your library and saved research sessions appear above the map with the paper's own sentence. A circle means the paper agrees with AlphaMissense, a diamond means it conflicts, a hollow circle means no clear call. A pin appears only when the sentence is copied word for word, the paper names the protein, and the amino acid it writes is the one at that position, so a numbering mismatch or a cell line such as T47D never becomes a pin. **Search the literature for this change** runs a live search and adds those papers (it is slow and not saved). The paper's reading comes from keyword rules, so check the quote.
- **Ask AI for candidate changes.** Give a goal. The model proposes five changes, the same fixed rules check each one, and when three or more do not pass, their reasons go back to the model for a second round. Results are ranked with the lowest risk first. The model writes only the proposals and the rationales (shown as "not checked"); it cannot change a verdict. It uses the provider chosen under [AI providers](#ai-providers). With no model configured the block says so and manual checking still works.

Limits: scores exist only for human proteins, and other proteins show "No AlphaMissense scores for this protein". AlphaMissense predicts disease risk, not stability and not whether a change improves a protein. The data comes live from AlphaFold DB (CC BY 4.0, see `THIRD_PARTY_NOTICES.md`), so the first load of a protein needs the network and can take several seconds.

Code: `VariantNotation`, `MutationService`, `MutationEvidence`, `MutationProposer` and `MutationController` (see the code map), `static/mutations.js` and `mutations.css`, and `tools/MutationCheck.java` (run by `tools/run_regressions.py`). Endpoints are listed under [Routes](#routes).

### Search history and workspace home

- Paper searches run on the **Search** page are saved in the research workspace (`searchHistory`): newest first, one entry per query, at most 100. They appear on `/search`, where each can be removed or the whole list cleared, and on the workspace home. Searches before this date were only counted, never saved.
- The workspace home shows **Continue research** (the five latest sessions) and **Recent searches** under the question box. Suggested questions appear only when there is no history. The launch cards and counters were removed.
- The sidebar keeps the **Recent** list visible on short screens. Read handwritten notes, Add papers, Compare papers and Scheduled searches are grouped under a collapsible **Tools**, each with a one-line description. Team & usage is at the bottom.

## Storage

The sample data already committed under `data/` stays tracked. New runtime files are git-ignored: `data/structure-cache.json`, `data/ai.properties`, `data/openrouter-key.dpapi`, `data/design-runs/`, `benchmark_summary_report.json` and `__pycache__/`.

| Path | Content |
|---|---|
| `data/workspace.json.sqlite` (Compose) or `data/workspace.json` (legacy standalone) | Library, reports, reviews, routines, sessions, members, counters, and the paper search history (`searchHistory`) |
| `data/pdfs/<paper-id>.pdf` | Source PDFs |
| `data/agent-runs/<id>/` | `sources.json` and any `rejected-answer.md` |
| `data/extraction-runs/` | Raw model extraction output |
| `data/ai-usage.json` | Gemini request and spend counters |
| `data/ai.properties` | Optional provider settings |
| `data/structure-cache.json` | Structure resolver cache (500 entries; hits kept 30 days, misses 24 hours) |
| `data/design-runs/<id>.json` | Saved benchmark runs (written by the Python service) |
| `benchmark_summary_report.json` | Output of `run_benchmark_suite.py` at the project root |

Compose imports workspace.json once and saves subsequent changes in workspace.json.sqlite. The original JSON is retained. Stop writers before backing up all data. See [migration and recovery](docs/platform.md#migrating-and-recovering-research-data) for export and rollback.

## Routes

### Pages

| Path | Page |
|---|---|
| `/`, `/welcome` | Landing |
| `/solutions/{slug}` | `research-agent`, `reports`, `systematic-review`, `search`, `library`, `routines` |
| `/industries/{slug}` | `medtech`, `consumer-goods` (`cpg`), `policy`, `academia` (`edu`) |
| `/pricing`, `/resources`, `/customer-stories`, `/ai-for-pharma` | Public pages |
| `/workspace`, `/search?q=`, `/library`, `/reports`, `/reviews`, `/routines`, `/admin` | Workspace |
| `/app/agent` (`/agent` redirects) | Research agent |
| `/app/proteins` | Protein structures: find a protein, see its AlphaFold model or a lab structure in 3D, or fold a pasted sequence. `?id=P04637&source=af` opens one directly; add `&mode=mutations&variant=R175H` to open the mutation check on a human protein |
| `/app/benchmarks` | Stability benchmarks: run the design pipeline for a PDB chain, then see the eight benchmark cards, candidate scorecards, Agnes AI verdicts, the behavioral analysis and structure highlights |
| `/app/workpad` | [Workpad](#workpad): draw a protein structure with the mouse, have the sketch read as helices, strands and domains, look the named proteins up in UniProt and AlphaFold DB, and run the full pre-wet-lab analysis of the proposed structure |
| `/app/add-papers` (also `/ingest`, `/imports`) | Add papers: DOIs, PDFs, reference lists and spreadsheets |
| `/app/compare` | Compare papers: findings and gaps, with CSV and BibTeX export. `?added` shows the last upload only |

### JSON and download endpoints

| Method and path | Description |
|---|---|
| `GET /api/agent/sessions` | Session summaries |
| `GET /api/agent/sessions/{id}` | Full session with sources |
| `POST /api/agent/ask` | Multipart: `question`, `mode` (`fast`, `balanced`, `deep`), `files` (PDF or BibTeX) |
| `POST /api/agent/sessions/{id}/remove` | Delete a session |
| `GET /api/agent/sessions/{id}/report.md` | Answer and cross-paper analysis as Markdown |
| `POST /api/agent/sessions/{id}/gaps` | Start gap finding (409 if not allowed or already running) |
| `GET /api/agent/sessions/{id}/gaps.md` | Gaps with proposals and outlines as Markdown |
| `GET /api/agent/sessions/{id}/table.csv` | Evidence table |
| `GET /api/agent/sessions/{id}/references.bib` | Session citations |
| `GET /api/papers` | Whole library, including full text |
| `GET /api/import-status` | Per-paper retrieval status |
| `GET /api/structures/search?q=` | Up to 8 reviewed UniProt matches (accession, name, gene, organism, length, lab structure count): 200, 400 or 503 |
| `GET /api/structures/entry/{accession}` | One entry with its sequence, PDB cross-references and AlphaFold's confidence summary: 200, 404, 400 or 503 |
| `GET /api/structures/pdb/{id}` | Title, method and resolution of a PDB entry |
| `GET /api/structures/file/{pdb\|af}/{id}.pdb` | PDB text for the 3D viewer. AlphaFold files are fetched by the server, because AlphaFold's file host refuses generic clients. Only `files.rcsb.org` and `alphafold.ebi.ac.uk` are contacted |
| `GET /api/mutations/{accession}` | Every AlphaMissense score of a human protein (`scores[i][j]`: residue i+1 changed to `aminoOrder[j]`, `-1` where none), per-position mean, count of harmful substitutions and AlphaFold's pLDDT: 200, 400, 404 (no scores, for example a non-human protein) or 503 |
| `GET /api/mutations/{accession}/check?variant=R175H` | Verdict, reasons, caveats and the three least risky substitutions at that position. 400 says why a change is refused (wrong amino acid at that position, past the end, not a change) |
| `GET /api/mutations/{accession}/evidence[?search=R175H]` | What papers in the library and saved sessions say about changes of this protein, as pins with quotes. `search` also runs a live literature search for that change first (slow) |
| `POST /api/mutations/{accession}/propose` | Body `{"goal": "..."}`. The AI proposes, fixed rules judge, up to two rounds. 503 with a message when no model is configured |
| `POST /search/history/remove`, `POST /search/history/clear` | Forget one past paper search or all of them |
| `POST /api/structures/fold` | Body `{"sequence": "..."}` (10 to 768 standard amino acids, FASTA header allowed). Sends the sequence to Biohub (ESMFold2) and returns `{pdb, length, meanConfidence}` with confidence on a 0-100 scale. 503 when no `BIOHUB_API_KEY` is set. One fold at a time (429 when busy), 90 s limit. Nothing is stored here |
| `GET /api/structures/resolve?q=` | Protein name, PDB ID or UniProt accession to a structure: 200, 404 (none available), 400 (bad input) or 503 (lookup timed out) |
| `POST /api/workpad/ocr` | Reads handwriting off a Workpad drawing. Body `{"image":"data:image/png;base64,…","mode":"text\|figure"}`, at most 8 MB. 200 with `configured:false` and the reason when no OCR server is set, 200 with the text on success, 400 for a bad image, 502 when the OCR server fails. See [Workpad](#workpad) |
| `POST /api/workpad/structure` | Analyzes a structure drawn on the Workpad. Body `{"sequence","topology","elements","proteins","variants","hypothesis"}`, all optional. Always 200 with a step list; each step reports `done`, `unavailable` or `manual` with its own evidence. See [Workpad](#workpad) |
| `GET /comparison.csv`, `GET /references.bib` | Library or last ingest batch |
| `GET /reports/{id}/download` | Report as Markdown |

The Python benchmark service on port 8000 has its own endpoints (`POST`, `GET /api/v1/design`); they are listed under [Stability benchmarks](#stability-benchmarks).

Example:

```bash
curl -F "question=Does federated learning preserve accuracy on medical data?" -F "mode=fast" http://localhost:8080/api/agent/ask
```

### Form actions (POST)

`/library/add`, `/library/remove`, `/app/add-papers` (also `/ingest`, `/imports`), `/save`, `/reports/create`, `/reviews/create`, `/reviews/screen`, `/routines/create`, `/routines/toggle`, `/routines/run`, `/agent/ask`, `/agent/remove`, `/admin/members/add`, `/admin/members/remove`, `/imports/retry`, `/imports/publishers`, `/imports/extract`, `/imports/reparse`, `/imports/resolve`

### Hosting on Render

Use a Docker Web Service from `main` with the repository root as its build context, the root `Dockerfile`, and the default Docker command. Set the health check path to `/healthz`. The gateway listens on Render's assigned port and handles public sign-in. The Java app listens inside the same container. To enable live benchmark runs, set `WORKER_URL` and `SYNTHEOS_WORKER_URL` to a reachable benchmark worker. Configure server-side provider keys for AI features as needed.

On an instance with an ephemeral filesystem, accounts and saved records can be reset by a redeploy. Use the local Compose workspace for the live demo and for any data you need to retain.

## Build and test

Point `JAVA_HOME` at a JDK 17 first. Without it the Maven wrapper may pick up another JDK, and `tools/run_regressions.py` cannot find `java` at all on macOS, where `/usr/bin/java` is only a stub:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17   # macOS with Homebrew; any JDK 17 works
```

Package the jar:

```bash
./mvnw -DskipTests package
```

Run it:

```bash
java -jar target/literature-review-0.1.0.jar
```

Run the JUnit tests:

```bash
./mvnw -B test
```

| Test class | Covers |
|---|---|
| `service/OcrServiceTest` | 7 tests: config from the environment, request shape, prompt choice per mode, grounding-markup cleanup, and the error paths against a local stub HTTP server |
| `service/WorkpadAnalysisTest` | 14 tests: every step status, the sequence profile arithmetic, `HELIX`/`SHEET` counting, and that a null collaborator degrades to `unavailable` instead of throwing |
| `service/HostedVideoTest` | 2 tests: hosted video fallback |
| `web/ProteinProjectControllerTest` | 3 tests: project save, revision and the 409 on a stale concurrent save |

Run `./mvnw -B test` for the current count; all pass on Spring Boot 3.3.5 under JDK 17.

Most checks, however, live in `tools/` and need the packaged jar plus `data/test-corpus/research_papers_combined.xlsx` (in git):

```bash
python3 tools/run_regressions.py
```

The script uses `JAVA_HOME` and stops with a clear message if it is not set. CI (`.github/workflows/ci.yml`) runs the JUnit tests, packages the jar and runs these checks on every push to `main` and every pull request.

| Check | Covers |
|---|---|
| `AiUsageGuardCheck` | Daily cap, monthly budget, resets |
| `RegressionCheck` | PDF sections, persistence, imports, reviews, CSV and BibTeX |
| `EvidenceGuardCheck` | Rejects invented quotes from a fake model server |
| `StructureCheck` | Structure catalog and offline files, PDB/UniProt ID patterns, resolver cache, timeout and input checks |

Two further checks need a running app holding the 101-paper corpus: `tools/validate_corpus.py` (overwrites `CORPUS_VALIDATION.md`) and `tools/BibliographyCheck.java`.

## Security and privacy

- **Local gateway sign-in and organization permissions.** The gateway verifies email and password, uses an HTTP-only SameSite session cookie, checks origins for writes and WebSocket connections, and restricts shared boards to their organization's members. Email registration is local and does not verify control of the mailbox. The standalone Spring compatibility service relies on the trusted local network.
- **The server listens on this machine only** (`server.address=127.0.0.1` in `application.properties`). Keep it that way: the port trusts the `X-Syntheos-User` header that the gateway sets, so anyone who can reach it directly can read and edit anyone's notes and runs. Compose overrides the address for the container network, where only the gateway can reach it.

- With a hosted provider, questions and paper excerpts, including uploaded PDFs, are sent to that provider.
- Search queries and DOIs are sent to the scholarly services listed above.
- The Python benchmark service has no authentication either. uvicorn binds to `127.0.0.1` by default; with a key set, mutation proposals and scorecards are sent to the Agnes AI gateway.
- Keep API keys out of files and commits. Use environment variables or the Keychain.

Do not expose this app to the internet as it stands.

No supported deployment path exposes the app. The `Dockerfile` binds `127.0.0.1` and is for running the app in a container on your own machine; a public host would need authentication and a persistent volume for `data/` first.

## Known issues and limits

Found by reading the code:

- **Scheduled searches save every result**, potentially around a thousand papers per run, without enrichment.
- **Running a scheduled search blocks the app** because the search happens while holding the workspace lock. Adding a DOI also holds it during network calls.
- **Interrupted agent runs are not resumed** after a restart.
- **Whole-state copies:** each read of the workspace deep-copies it, so a large library gets slow.

Scope limits:

- Not exhaustive: unsuitable as the only search for a systematic review.
- Many records have abstracts only.
- No OCR, figure interpretation, dual independent review, clinical trial search, user accounts or slide generation.
- AI output needs human review.
- **Mutation check:** AlphaMissense predicts disease risk, not stability or improved function, and exists for human proteins only. Local AlphaFold confidence below 50 is reported as a limit. Paper readings come from keyword rules, so a sentence can be misread; the quote is always shown. Changes in papers are matched to the protein by name and by the amino acid at the position, so a different numbering (an isoform, a mature protein) can leave a mention unmatched.
- **Paper searches** are remembered from 12 December 2026 onward (100 at most). Earlier ones were never saved, only counted.
- **Sequence folding needs a key.** `FoldService` calls ESMFold2 on Biohub and needs `BIOHUB_API_KEY`; without one both the Workpad's fold step and folding a pasted sequence on `/app/proteins` report that and fold nothing. See [why the fold step needs a key](#why-the-fold-step-needs-a-key).
- **Workpad:** OCR needs a separate GPU server and its handwriting accuracy is unproven here; the stroke reader works one stroke at a time, so a multi-stroke helix counts several times and a cylinder reads as a domain; the topology string is reading order, not connectivity; and the sketch-versus-structure step compares counts of `HELIX` and `SHEET` records, which is not a fold comparison. Thermal stability, active-site and aggregation numbers come from the Python benchmark service, which the Workpad links to rather than calling. Full list under [Workpad limits](#limits).

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "OpenAlex text search unavailable or rate limited" | Set `OPENALEX_API_KEY`, or wait for the daily reset |
| Only about 20 outside results | OpenAlex failed and the Crossref fallback was used |
| "AI synthesis was unavailable: …" | Read the reason: missing key, rejected key, rate limit or usage cap |
| Library appears empty | The app was started outside the project root |
| "Cannot read saved workspace" at startup | Preserve both the JSON and SQLite files and check [recovery instructions](docs/platform.md#migrating-and-recovering-research-data) |
| "This file needs OCR" | Run OCR on the PDF and upload it again |
| Gemini check fails in `start-gemini.sh` | 400/401/403 means a bad key; 404 means set `GEMINI_MODEL` |
| Port 8080 in use | Add `--server.port=8081` to the `java -jar` command |
| Benchmark page says the service could not be reached | Start it: `python -m uvicorn main:app --port 8000`, or point `SYNTHEOS_BENCHMARK_API` at the right host and port |
| `ModuleNotFoundError` when starting uvicorn | Install dependencies from the project root: `python -m pip install -r requirements.txt` |
| Benchmark judge line shows `401 Invalid token` | `AGNES_API_KEY` is missing or rejected by the gateway; set a fresh key in the uvicorn terminal |
| Benchmark run returns zero candidates | No AI key for the proposal rounds, or the structure fetch failed — the page shows the reason |
| Workpad says "OCR is not configured" | Expected until `SYNTHEOS_OCR_URL` points at a DeepSeek-OCR server. Typed labels (`T`) work without it |
| Workpad OCR returns 502 | The OCR server is unreachable or errored; the message is passed through. Check it with the curl in [tools/ocr/README.md](tools/ocr/README.md) |
| Workpad OCR returns 400 | The drawing was not a `data:image/png` or `data:image/jpeg` base64 URI, was empty, or was over 8 MB |
| The OCR sidecar answers 503 | No CUDA device. DeepSeek-OCR needs an NVIDIA GPU |
| Workpad reads your helix as a domain | It was drawn as a closed cylinder or rectangle. Draw it as a coil, or label it with the text tool |
| Workpad fold step says no Biohub key is set | Put `BIOHUB_API_KEY=...` in `.env` and restart: see [why the fold step needs a key](#why-the-fold-step-needs-a-key) |
| "Sketch against the solved structure" is unavailable | Either you named no PDB id or accession, or the file is an AlphaFold model, which carries no `HELIX`/`SHEET` records |

## Related documents

- [context.md](context.md): project notes and current state
- [CORPUS_VALIDATION.md](CORPUS_VALIDATION.md): per-paper results for the test corpus
- [ELICIT_AUDIT.md](ELICIT_AUDIT.md): comparison notes
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): third-party notices

## Library additions

The library workspace is at `/app/library`. The existing `AiProvider` chooses Gemini when `GEMINI_API_KEY` is set; these routes add no separate secret and require no Gemini key to compile. Configure the key in the receiving environment before exercising the model-backed features: the research agent, and the library's AI duplicate scan. Local library actions do not use that key.

## Agent pages

`/app/agent`, `/app/reports` and `/app/reviews` share one shell and each lists only its own runs. Review runs produce a structured report: study characteristics, one table per outcome with counted findings, comparison and summary. Search covers your library, OpenAlex, Semantic Scholar, PubMed, Europe PMC and, as a fallback, Crossref. Charts plot only numbers found in a quote from their source.

## Research agent, Agnes and Protein Lab

This session adds an evidence review workflow, scientific report visuals and a protein project workspace. Start the app using the existing [Quick start](#quick-start), or launch Agnes on Windows with `tools/start-agnes.ps1`. Set `AGNES_API_KEY` in the environment or provision the Windows DPAPI credential at `data/agnes-key.dpapi`. Never commit the credential. Agnes API requests are made by the backend. The application keeps saved runs and projects in local JSON files and is a single-user prototype without login or per-project access control.

### Evidence review

Balanced and Deep research runs use Agnes Sys1 for criterion based paper decisions when configured. The review records the decision, confidence and a selected passage from the indexed source. Syntheos validates the response keys and maps the selected sentence back to the paper text. Researchers can inspect screening decisions next to the sources, override them, explore criteria and regenerate a report using saved papers. Runs continue to the report without pausing for review. A held decision without direct support stays visible for researcher review. If Sys1 is unavailable, the existing screening path is used. Some older runs only retain abstract excerpts. A passage match verifies text provenance, not the scientific interpretation. The researcher remains responsible for validating eligibility and conclusions.

### Report exploration and visuals

Reports have tools for tracing citations to findings, exploring publication years, comparing two studies and collecting excerpts in a browser-local Markdown notebook. Select a cited finding or section and choose Illustration, Storyboard or Video. Videos are 10 seconds long. Saved figures carry the finding and source references. Illustrations are conceptual. Storyboards are three panel images.

Video service choices are Automatic, Free LTX only and Local only. Automatic submits the video job to Agnes Video Flash. On submission error, a failed job, three consecutive polling errors or a job still pending after ten minutes, it sends the editable video prompt to the public Lightricks [LTX Video Fast Space](https://huggingface.co/spaces/Lightricks/ltx-video-distilled). The result is saved as an MP4 in `data/visuals`. **The prompt goes to a public hosted service on fallback.** Review and edit it before use. Free service capacity and queue availability can change. Provider jobs are polled and saved with the report so they can resume when it is reopened. The user interface names the created output Video. `File details` records its generator.

The optional local Wan 2.1 1.3B route runs on a Windows x64 Vulkan GPU. Run `tools/install-wan.ps1` once from PowerShell. The script checks downloads and installs the pinned Vulkan runtime, quantized model weights and FFmpeg under ignored `data/wan`. This requires network access and several gigabytes of disk space. On this laptop the first generation took several minutes. If the local model cannot render, FFmpeg creates a moving citation card with the finding and references. FFmpeg can also encode a storyboard as a six second MP4. Generated visuals illustrate selected text. They do not validate a structure, experiment, scientific finding, safety, efficacy or readiness for clinical trials.

### Protein Lab

Open `/app/protein-research`, then create a named project brief. A project can link a protein accession or PDB ID, a research question and a saved literature review. Use Protein Lab in the navigation, from a structure, or from a report. Each of its five stages offers a distinct research question and links to the Research agent.

| Stage | Workspace tools | Researcher records |
|---|---|---|
| Cell lysis & extraction | Sample lineage and custody record prompts | Coded sample ID, parent specimen and custody source |
| Protein purification | Batch to sample links and a reported purity preview | Batch, sample and recorded purity |
| Antibodies | Antibody evidence matrix | Antibody or RRID, recorded application and validation document |
| Enzymes & reagents | Lot register with recorded dates | Material, lot and expiry date |
| Protein labels & detection | Link observations to sample, batch, antibody and lot | Observation, batch and reported result with units |

Each stage can open the agent with an editable stage specific question, link or unlink existing runs, view run results and select which review supplies the paper shelf. Citing a paper copies its DOI or title into the record. Agent runs link back to the relevant project and stage. The observation trace shows linked records and missing connections. The review panel flags unrecorded links and past recorded lot dates. These checks reflect documentation only. They do not judge experimental quality, protein stability, binding or clinical readiness.

Project revisions are saved under `data/protein-projects`, with earlier snapshots available in Revision history. The compare view shows changed brief fields, records and record links. A stale concurrent save returns HTTP 409 rather than silently replacing a newer revision. **Evidence note:** this local prototype has no user accounts, per project authorization, encrypted storage or shared team controls. Use coded identifiers. File selection is processed in the browser to record a filename and SHA 256 digest. The file itself is not uploaded or saved, and can be reselected later for a hash comparison. Export dossier downloads the current saved project as Markdown, with source fields, record links, missing fields and warnings for past dates. Keep original source documents separately.

### Workpad

The sketch canvas at `/app/workpad` sits alongside these pages: draw a structure, have it read as helices, strands and domains, look the named proteins up in AlphaFold DB and the PDB, then carry the proposal into Protein Lab, the stability benchmarks or the research agent. It has its own section: [Workpad](#workpad).

### Related reports and project data

See [Agent pages](#agent-pages) for literature search and existing report outputs. The existing workspace uses JSON under `data/`; keep local workspace data and generated media out of source commits. Check [Security and privacy](#security-and-privacy) before exposing the application to a network.
