# Syntheos

A self-hosted literature review workspace. It searches scholarly sources, keeps a local library, extracts evidence from papers, records screening decisions and writes DOI-cited research answers.

It is a single Spring Boot application that serves both the UI and the API. It is a local, single-user prototype: there is no login.

## Contents

1. [Stack](#stack)
2. [Quick start](#quick-start)
3. [AI providers](#ai-providers)
4. [Stability benchmarks](#stability-benchmarks)
5. [Configuration](#configuration)
6. [Architecture](#architecture)
7. [End-to-end data flows](#end-to-end-data-flows)
8. [Mutation check and search history](#mutation-check-and-search-history)
9. [Storage](#storage)
10. [Routes](#routes)
11. [Build and test](#build-and-test)
12. [Security and privacy](#security-and-privacy)
13. [Known issues and limits](#known-issues-and-limits)
14. [Troubleshooting](#troubleshooting)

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
| Stability benchmarks | Python 3.10+, Biopython, FreeSASA, FastAPI, uvicorn (separate process, port 8000) |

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

## Stability benchmarks

`/app/benchmarks` is the post-screening validation tab. A run fetches a PDB structure, proposes point mutations with an AI agent, rejects the ones that fail the 3D geometry gate (active-site clearance above 6.0 Å, steric clash check, disulfide protection), then scores every survivor and asks Agnes AI to rank them against your engineering goal.

| Benchmarks | What they measure |
|---|---|
| 1–3, system level | Active-site and oligomer interface safety rate (raw round-1 LLM proposals versus the gated Syntheos output), 3D clash-free and biophysical QC pass rate, end-to-end design latency (target under 30 s per protein) |
| 4–8, candidate level | ΔΔG proxy (FreeSASA relative solvent accessibility against Tien et al. maxima, plus side-chain volume change), ΔTm proxy (loop rigidification, cavity filling, crowding penalty), salt-bridge gain or loss, surface aggregation and solubility from Kyte-Doolittle, BLOSUM62 and secondary-structure compatibility |

Benchmarks 1–3 run across five proteins: `1LYZ`, `2LZM`, `1BNI`, `1PGA`, `1UBQ`. Benchmarks 4–8 produce a five-metric scorecard per candidate, which is sent to Agnes AI (`agnes-2.5-pro`, failing over to `agnes-3.0-flash`) through `https://apihub.agnes-ai.com/v1/chat/completions` in JSON mode. The answer contains ranked verdicts with a tier, a composite confidence, a biophysical summary, a trade-off note and an executive recommendation.

The top five scored candidates then run through a post-screening behavioral pipeline: exact micro-environment numbers from the PDB coordinates (10 Å neighbour chemistry, ±15-residue B-factor and strain window, elastic-network hinge centrality), a decision model (`agnes-sys1-1.0`) that approves or rejects the site and assigns a stress scenario, and a reasoning model (`agnes-2.5-pro`) that writes an operating behaviour profile with a final disposition. Both stages fail over to `agnes-3.0-flash`. The result is stored as `behavioral_pipeline` in the run and returned by both API endpoints; without `AGNES_AI_API_KEY` the micro-environment is still extracted and each candidate is marked `SKIPPED_NO_API_KEY`. Details: [Stability benchmarks](BENCHMARKS.md#post-screening-behavioral-pipeline).

The benchmark code is Python and runs as a separate process. The Spring Boot app only serves the page and reads its results over HTTP.

| File | Role |
|---|---|
| `benchmarks.py` | `StabilityBenchmarkEngine`: benchmarks 4–8 as separate methods |
| `agnes_judge.py` | `evaluate_with_agnes_reasoning()`: the Agnes AI judge and its JSON contract |
| `compute_benchmark_pipeline.py` | `ComputeBenchmarkPipeline`: deterministic micro-environment extraction plus the Stage A triage and Stage B behavioral synthesis models |
| `pipeline.py` | Structure fetch, 3D physics gate, AI proposal rounds, run assembly |
| `run_benchmark_suite.py` | The five-protein suite, writes `benchmark_summary_report.json` |
| `main.py` | FastAPI service: `POST` and `GET /api/v1/design` |
| `requirements.txt` | Python dependencies |

Benchmark definitions, formulas and limits: [BENCHMARKS.md](BENCHMARKS.md).

### Run the benchmark service

Install the dependencies, set the key, then start the service from the project root:

```bash
python -m pip install -r requirements.txt
```

```bash
# macOS / Linux
export AGNES_AI_API_KEY=sk-...
python -m uvicorn main:app --port 8000
```

```powershell
# Windows PowerShell
$env:AGNES_AI_API_KEY='sk-...'
python -m uvicorn main:app --port 8000
```

To keep the key across terminals, set it once at user scope instead of per session:

```powershell
[Environment]::SetEnvironmentVariable("AGNES_AI_API_KEY","sk-...","User")
```

Then start `mvn spring-boot:run` as usual and open http://localhost:8080/app/benchmarks. The page calls `http://localhost:8000`; point it elsewhere with `SYNTHEOS_BENCHMARK_API`.

Without `AGNES_AI_API_KEY` the service still starts and the endpoints work, but no proposals are generated, so a run comes back with zero candidates and the page reports the reason. A rejected or expired key shows as `401 Invalid token` from the judge line.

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

Example:

```bash
curl -X POST http://localhost:8000/api/v1/design \
  -H "Content-Type: application/json" \
  -d '{"pdb_id":"1LYZ","chain_id":"A","goal":"Enhance thermostability without losing catalytic activity","protected_sites":[35,52],"use_judge":true}'
```

The browser page on port 8080 calls the service on port 8000, so CORS is enabled with an allow-list of `SYNTHEOS_BENCHMARK_ORIGINS` (default `*`). uvicorn binds to `127.0.0.1` by default, so the service is not reachable from other machines unless you pass `--host`.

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
| `AGNES_AI_API_KEY` | none | Agnes AI key for the Python benchmark service: proposal rounds and the ranking judge |
| `SYNTHEOS_AI_PROVIDER` | `openai_compatible` | Benchmark proposal agent: `openai_compatible` (Agnes gateway) or `gemini` |
| `SYNTHEOS_AI_MODEL` | `agnes-3.0-flash` | Model for the proposal rounds (`gemini-3.1-flash-lite` when the provider is `gemini`) |
| `AGNES_JUDGE_MODEL` | `agnes-2.5-pro` | Judge primary model |
| `AGNES_JUDGE_FALLBACK_MODEL` | `agnes-3.0-flash` | Judge failover model |
| `AGNES_DECISION_MODEL` | `agnes-sys1-1.0` | Behavioral pipeline Stage A (site triage) model |
| `AGNES_BEHAVIORAL_MODEL` | `agnes-2.5-pro` | Behavioral pipeline Stage B (behavioral synthesis) model |
| `AGNES_PIPELINE_FALLBACK_MODEL` | `agnes-3.0-flash` | Failover model for both behavioral pipeline stages |
| `AGNES_ENDPOINT_URL` | `https://apihub.agnes-ai.com/v1/chat/completions` | Agnes gateway URL |
| `SYNTHEOS_BENCHMARK_API` | `http://localhost:8000` | Where the `/app/benchmarks` page looks for the Python service |
| `SYNTHEOS_BENCHMARK_ORIGINS` | `*` | CORS allow-list of the benchmark service |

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
| `web/ReviewController` | `/ingest`, field corrections, CSV and BibTeX export |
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
| `service/FoldService` | Folds a pasted sequence with ESMFold (one at a time, confidence rescaled to 0-100) |
| `service/VariantNotation` | Reads how people write an amino-acid change (`R175H`, `p.R175H`, `Arg175His`), typed or found in paper text |
| `service/MutationService` | The fixed rules: AlphaMissense score, class, how many substitutions at the position are harmful, and AlphaFold's local confidence give a verdict (Passed, Flagged, Rejected) with written reasons |
| `service/MutationEvidence` | Finds changes of one protein in the library and saved sessions, and sets each paper's reading (keyword rules) against the prediction. A pin needs a word-for-word quote, a paper that names the protein, and the right amino acid at that position |
| `service/MutationProposer` | The AI loop: the model proposes five changes, `MutationService` judges each, and the reasons go back for a second round when three or more fail. The model never decides a verdict |
| `web/StructureController`, `web/MutationController`, `web/StructureErrors` | Structure and mutation endpoints, and the one mapping from failures to HTTP statuses |
| `web/ProteinPageController` | The Protein structures page (`/app/proteins`) |
| `web/BenchmarkPageController` | The Stability benchmarks page (`/app/benchmarks`); passes `SYNTHEOS_BENCHMARK_API` to the template |
| `model/` | `Paper`, `Insight`, `WorkspaceState` |

Front-end files are in `src/main/resources/templates/` and `static/`. `search.js` drives the results table and `agent-workspace.js` drives the agent screen. `shell.js` (loaded first on every app page) keeps the remembered sidebar state and the shared `Shell.icon` and `Shell.el` helpers, so page scripts do not carry their own copies. `structure-pane.js` drives the 3D structure pane on research and pharma reports; iCn3D runs in `structure-viewer.html` (an iframe), its vendored files are in `static/vendor/icn3d/`, and the structure catalog with offline PDB files is in `static/data/` (see the [structure pane guide](docs/icn3d-structure-pane.md)). `benchmarks.js` drives the benchmark page (`benchmark-workspace.html`, `benchmarks.css`) and calls the Python service.

### Concurrency

| Executor | Threads | Work |
|---|---|---|
| Agent worker | 1 | Research runs, one at a time |
| Import workers | 4 | Retrieval, publisher pass, PDF reparse |
| Extraction worker | 1 | AI extraction from `/imports` |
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
| DOI | `/library/add`, `/ingest` | BibTeX from doi.org, Crossref as fallback, then enrichment |
| BibTeX | `/ingest`, agent attachments | Parsed with JBibTeX |
| PDF | `/ingest`, agent attachments | Text, DOI, sections, extraction |
| `.xlsx` | `/imports` | Batch retrieval, at most 500 rows |

**Enrichment** looks for an abstract in Crossref, then OpenAlex, then publisher metadata. It looks for full text in Europe PMC, then open-access PDFs listed by OpenAlex, then allowed publisher pages (MDPI, Nature, PMC, Frontiers, PLOS, ScienceDirect) whose DOI metadata matches.

**PDF matching:** in `/ingest`, PDFs are paired with the DOI or BibTeX entries **by upload order**. A DOI found in the PDF that differs from the supplied one is kept and flagged with a citation warning. Scanned PDFs are rejected because there is no OCR.

**Spreadsheet columns:** `Paper Title`, `Publication Year`, `DOI`, `Full-Text / Source Link`. Rows without a DOI are skipped.

### 3. Evidence extraction

Five fields per paper: Abstract Focus, Conclusion, Key Contributions (with metrics), Drawbacks / Gaps, Future Work.

Each model-written value needs an evidence quote that appears verbatim in the supplied text; otherwise it is replaced with a "no verifiable passage" notice. Without a working model, the app stores source excerpts labelled as such. A quote check shows the text exists, not that the interpretation is correct.

### 4. Research agent

| Mode | AI calls in the run | Sources used |
|---|---|---|
| Fast | none | Top 10 search results, as an excerpt brief |
| Balanced | about 4, plus up to 6 for per-paper analysis | Up to 24 screened |
| Deep | about 4, plus up to 6 for per-paper analysis | Up to 40 requested, but screening sees at most 40 candidates |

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

### 5. Reviews, reports and routines

- **Reviews:** record a question and criteria, then mark library papers include or exclude with a reason. Screening is manual.
- **Reports:** assemble abstracts, conclusions and findings from the whole library. No model call, and the question is only used as the title.
- **Routines:** rerun a query daily or weekly while the server is running and save new papers to the library.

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

- Paper searches run on the **Search** page are saved in `data/workspace.json` (`searchHistory`): newest first, one entry per query, at most 100. They appear on `/search`, where each can be removed or the whole list cleared, and on the workspace home. Searches before this date were only counted, never saved.
- The workspace home shows **Continue research** (the five latest sessions) and **Recent searches** under the question box. Suggested questions appear only when there is no history. The launch cards and counters were removed.
- The sidebar keeps the **Recent** list visible on short screens. Routines, Batch import, DOI & PDF ingestion and Team & usage are grouped under a collapsible **Tools**.

## Storage

The sample data already committed under `data/` stays tracked. New runtime files are git-ignored: `data/structure-cache.json`, `data/ai.properties`, `data/openrouter-key.dpapi`, `data/design-runs/`, `benchmark_summary_report.json` and `__pycache__/`.

| Path | Content |
|---|---|
| `data/workspace.json` | Library, reports, reviews, routines, sessions, members, counters, and the paper search history (`searchHistory`) |
| `data/pdfs/<paper-id>.pdf` | Source PDFs |
| `data/agent-runs/<id>/` | `sources.json` and any `rejected-answer.md` |
| `data/extraction-runs/` | Raw model extraction output |
| `data/ai-usage.json` | Gemini request and spend counters |
| `data/ai.properties` | Optional provider settings |
| `data/structure-cache.json` | Structure resolver cache (500 entries; hits kept 30 days, misses 24 hours) |
| `data/design-runs/<id>.json` | Saved benchmark runs (written by the Python service) |
| `benchmark_summary_report.json` | Output of `run_benchmark_suite.py` at the project root |

`workspace.json` is written to a temporary file and then moved into place. If it cannot be parsed at startup, the app stops and leaves the file for you to repair. Back up `data/` to back up the whole workspace.

## Routes

### Pages

| Path | Page |
|---|---|
| `/`, `/welcome` | Landing |
| `/solutions/{slug}` | `research-agent`, `reports`, `systematic-review`, `search`, `library`, `routines` |
| `/industries/{slug}` | `pharma`, `medtech`, `consumer-goods` (`cpg`), `policy`, `academia` (`edu`) |
| `/pricing`, `/resources`, `/customer-stories`, `/ai-for-pharma` | Public pages |
| `/workspace`, `/search?q=`, `/library`, `/reports`, `/reviews`, `/routines`, `/admin` | Workspace |
| `/app/agent` (`/agent` redirects) | Research agent |
| `/app/proteins` | Protein structures: find a protein, see its AlphaFold model or a lab structure in 3D, or fold a pasted sequence. `?id=P04637&source=af` opens one directly; add `&mode=mutations&variant=R175H` to open the mutation check on a human protein |
| `/app/benchmarks` | Stability benchmarks: run the design pipeline for a PDB chain, then see the eight benchmark cards, candidate scorecards, Agnes AI verdicts, the behavioral analysis and structure highlights |
| `/ingest`, `/imports` | Imports |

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
| `POST /api/structures/fold` | Body `{"sequence": "..."}` (10 to 400 standard amino acids, FASTA header allowed). Sends the sequence to the ESM Atlas (ESMFold) and returns `{pdb, length, meanConfidence}` with confidence on a 0-100 scale. One fold at a time (429 when busy), 90 s limit. Nothing is stored here |
| `GET /api/structures/resolve?q=` | Protein name, PDB ID or UniProt accession to a structure: 200, 404 (none available), 400 (bad input) or 503 (lookup timed out) |
| `GET /comparison.csv`, `GET /references.bib` | Library or last ingest batch |
| `GET /reports/{id}/download` | Report as Markdown |

The Python benchmark service on port 8000 has its own endpoints (`POST`, `GET /api/v1/design`); they are listed under [Stability benchmarks](#stability-benchmarks).

Example:

```bash
curl -F "question=Does federated learning preserve accuracy on medical data?" -F "mode=fast" http://localhost:8080/api/agent/ask
```

### Form actions (POST)

`/library/add`, `/library/remove`, `/ingest`, `/save`, `/reports/create`, `/reviews/create`, `/reviews/screen`, `/routines/create`, `/routines/toggle`, `/routines/run`, `/agent/ask`, `/agent/remove`, `/admin/members/add`, `/admin/members/remove`, `/imports`, `/imports/retry`, `/imports/publishers`, `/imports/extract`, `/imports/reparse`, `/imports/resolve`

## Build and test

Package the jar:

```bash
mvn -DskipTests package
```

Run it:

```bash
java -jar target/literature-review-0.1.0.jar
```

There is no `src/test` suite. Checks live in `tools/` and need the packaged jar plus `data/test-corpus/research_papers_combined.xlsx` (in git):

```bash
python3 tools/run_regressions.py
```

On macOS, put Java 17 on the path first:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
```

| Check | Covers |
|---|---|
| `AiUsageGuardCheck` | Daily cap, monthly budget, resets |
| `RegressionCheck` | PDF sections, persistence, imports, reviews, CSV and BibTeX |
| `EvidenceGuardCheck` | Rejects invented quotes from a fake model server |
| `StructureCheck` | Structure catalog and offline files, PDB/UniProt ID patterns, resolver cache, timeout and input checks |

Two further checks need a running app holding the 101-paper corpus: `tools/validate_corpus.py` (overwrites `CORPUS_VALIDATION.md`) and `tools/BibliographyCheck.java`.

## Security and privacy

- **No authentication, authorization or CSRF protection.** The member list at `/admin` is only a roster.
- **The server listens on all network interfaces by default**, so others on your network may reach it and read the library. To restrict it to this machine:

  ```bash
  java -jar target/literature-review-0.1.0.jar --server.address=127.0.0.1
  ```

- With a hosted provider, questions and paper excerpts, including uploaded PDFs, are sent to that provider.
- Search queries and DOIs are sent to the scholarly services listed above.
- The Python benchmark service has no authentication either. uvicorn binds to `127.0.0.1` by default; with a key set, mutation proposals and scorecards are sent to the Agnes AI gateway.
- Keep API keys out of files and commits. Use environment variables or the Keychain.

Do not expose this app to the internet as it stands.

## Known issues and limits

Found by reading the code:

- **Routines save every result**, potentially around a thousand papers per run, without enrichment.
- **Running a routine blocks the app** because the search happens while holding the workspace lock. Adding a DOI also holds it during network calls.
- **Interrupted agent runs are not resumed** after a restart.
- **Whole-state copies:** each read of the workspace deep-copies it, so a large library gets slow.

Scope limits:

- Not exhaustive: unsuitable as the only search for a systematic review.
- Many records have abstracts only.
- No OCR, figure interpretation, dual independent review, clinical trial search, user accounts or slide generation.
- AI output needs human review.
- **Mutation check:** AlphaMissense predicts disease risk, not stability or improved function, and exists for human proteins only. Local AlphaFold confidence below 50 is reported as a limit. Paper readings come from keyword rules, so a sentence can be misread; the quote is always shown. Changes in papers are matched to the protein by name and by the amino acid at the position, so a different numbering (an isoform, a mature protein) can leave a mention unmatched.
- **Paper searches** are remembered from 12 December 2026 onward (100 at most). Earlier ones were never saved, only counted.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "OpenAlex text search unavailable or rate limited" | Set `OPENALEX_API_KEY`, or wait for the daily reset |
| Only about 20 outside results | OpenAlex failed and the Crossref fallback was used |
| "AI synthesis was unavailable: …" | Read the reason: missing key, rejected key, rate limit or usage cap |
| Library appears empty | The app was started outside the project root |
| "Cannot read saved workspace" at startup | Repair `data/workspace.json`, keeping a copy first |
| "This file needs OCR" | Run OCR on the PDF and upload it again |
| Gemini check fails in `start-gemini.sh` | 400/401/403 means a bad key; 404 means set `GEMINI_MODEL` |
| Port 8080 in use | Add `--server.port=8081` to the `java -jar` command |
| Benchmark page says the service could not be reached | Start it: `python -m uvicorn main:app --port 8000`, or point `SYNTHEOS_BENCHMARK_API` at the right host and port |
| `ModuleNotFoundError` when starting uvicorn | Install dependencies from the project root: `python -m pip install -r requirements.txt` |
| Benchmark judge line shows `401 Invalid token` | `AGNES_AI_API_KEY` is missing or rejected by the gateway; set a fresh key in the uvicorn terminal |
| Benchmark run returns zero candidates | No AI key for the proposal rounds, or the structure fetch failed — the page shows the reason |

## Related documents

- [context.md](context.md): project notes and current state
- [CORPUS_VALIDATION.md](CORPUS_VALIDATION.md): per-paper results for the test corpus
- [ELICIT_AUDIT.md](ELICIT_AUDIT.md): comparison notes
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): third-party notices

## Library and pharma additions

The library workspace is at `/app/library` and the pharma use cases are at `/industries/pharma`. Pharma example links prefill the research agent composer; users submit the question to start a run. `/pharma/trials` queries public ClinicalTrials.gov records and links to the original trials. The existing `AiProvider` chooses Gemini when `GEMINI_API_KEY` is set; these routes add no separate secret and require no Gemini key to compile. Configure the key in the receiving environment before exercising the model-backed features: the research agent, the library's AI duplicate scan and the AI summary on `/pharma/trials`. Plain clinical trial search and local library actions do not use that key. The current clinical-trial results are a separate discovery page and are not yet included as sources in agent reports.

## Agent pages

`/app/agent`, `/app/reports`, `/app/reviews` and `/app/pharma` share one shell and each lists only its own runs. Reviews and pharma runs produce a structured report: study characteristics, one table per outcome with counted findings, comparison and summary. Search covers your library, OpenAlex, Semantic Scholar, PubMed, Europe PMC and, as a fallback, Crossref. Pharma runs also search ClinicalTrials.gov. Charts plot only numbers found in a quote from their source.

## Research agent, Agnes and Protein Lab

This session adds an evidence review workflow, scientific report visuals and a protein project workspace. Start the app using the existing [Quick start](#quick-start), or launch Agnes on Windows with `tools/start-agnes.ps1`. Set `AGNES_API_KEY` in the environment or provision the Windows DPAPI credential at `data/agnes-key.dpapi`. Never commit the credential. Agnes API requests are made by the backend. The application keeps saved runs and projects in local JSON files and is a single-user prototype without login or per-project access control.

### Evidence review

Balanced and Deep research runs use Agnes Sys1 for criterion based paper decisions when configured. The review records the decision, confidence and a selected passage from the indexed source. Syntheos validates the response keys and maps the selected sentence back to the paper text. Researchers can inspect screening decisions next to the sources, override them, explore criteria and regenerate a report using saved papers. Runs continue to the report without pausing for review. A held decision without direct support stays visible for researcher review. If Sys1 is unavailable, the existing screening path is used. Some older runs only retain abstract excerpts. A passage match verifies text provenance, not the scientific interpretation. The researcher remains responsible for validating eligibility and conclusions.

### Report exploration and visuals

Reports have tools for tracing citations to findings, exploring publication years, comparing two studies and collecting excerpts in a browser-local Markdown notebook. Select a cited finding or section and choose Illustration, Storyboard or Short video. Saved figures carry the finding and source references. Illustrations are conceptual. Storyboards are three panel images.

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

### Related reports and project data

See [Agent pages](#agent-pages) for literature search and existing report outputs. The existing workspace uses JSON under `data/`; keep local workspace data and generated media out of source commits. Check [Security and privacy](#security-and-privacy) before exposing the application to a network.
