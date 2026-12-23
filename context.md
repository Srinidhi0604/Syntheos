# Syntheos: project context

Reference notes as of **7 December 2026**. For setup details see [README.md](README.md).

## What it is
A literature-review web app styled after elicit.com, with its own "Syntheos" name and wording. You search for papers, save them, extract evidence, screen reviews and ask a research agent.

- **Stack** — Node 22 gateway and SQLite boards, Python worker, Java 17 Spring Boot compatibility APIs and Thymeleaf. See [platform setup](docs/platform.md).
- **Storage:** JSON files under `data/`. No database.

## Run it (macOS)
Store a Gemini API key from aistudio.google.com once (paste it at the prompt):

```bash
security add-generic-password -s evidencelab-gemini -a "$USER" -w
```

Start the app on http://localhost:8080:

```bash
PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH tools/start-gemini.sh
```

Build and run the regression checks (they need `data/test-corpus/research_papers_combined.xlsx`):

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
mvn -q -DskipTests package && python3 tools/run_regressions.py
```

Never put an API key in a file, commit or chat.

## Design (December 2026)
The shared interface uses a light mint theme (large quiet type, pill controls, sticky pill nav, horizontal timeline) and our own colours, fonts, copy and live-rendered proteins. Cmd+K opens a jump palette in every app page. The product name shown everywhere is Syntheos; internal ids such as the `evidencelab-*` Keychain entries and `evidencelab.*` browser storage keys keep their old names so saved keys and settings still work. The mutation loop from the pitch deck is not built and no page claims it.

## Main pages
| URL | What it shows |
|---|---|
| `/` | Landing page |
| `/solutions/search` | "AI search" marketing page (`solution-search.html`) |
| `/solutions/{slug}` | Other feature pages (`solution.html`) |
| `/workspace` | App home |
| `/search` | Results table: sort, filters, columns, save selected, details panel (`search.js`) |
| `/app/agent` | Research agent |
| `/app/proteins` | Protein structures: AlphaFold models and lab structures in 3D, and folding of a pasted sequence |
| `/library`, `/reports`, `/reviews`, `/routines` | Workspace tools |
| `/ingest`, `/imports` | PDF, DOI, BibTeX and spreadsheet import |

## Code map (`src/main/java/dev/litreview`)
| File | Role |
|---|---|
| `service/AiProvider` | Picks the model provider; retries and fallback |
| `service/AiUsageGuard` | Daily request cap and monthly budget |
| `research/ResearchRun` | A whole agent run; also gap finding on request |
| `research/ResearchAgent` | Plan searches, screen papers, write cited answer |
| `research/CrossPaperAnalysis`, `GapFinder` | Five-part analysis across papers; gaps with proposal and paper outline |
| `service/LiteratureSearchService` | Library, OpenAlex and Crossref search, ranking |
| `service/LlmExtractionService` | Evidence extraction with quote checks |
| `service/WorkspaceService` | Library, reports, reviews, routines, session storage |
| `web/*Controller` | Routes |
| `model/Paper` | Includes `venue`, `citedBy`, `openAccessUrl` |

Front end: `templates/` and `static/`. The design is one dark system: `tokens.css` holds every colour, size and font role (values checked for WCAG AA in `replica/design/tokens.json`), `app.css` is the app shell and shared components, `marketing.css` the public pages, page stylesheets add layout only, and `/design.html` shows every component. `ribbon.js` (with three.js in `vendor/three/`) draws the display proteins on the landing page and workspace home; iCn3D stays the scientific viewer. Fonts are self-hosted in `static/fonts/`. `replica/` holds the recon notes and tokens from the redesign; its `screens/` folder is git-ignored.

## AI settings
Provider order: Gemini, then OpenRouter, then an OpenAI-compatible or local (Ollama) endpoint.

| Variable | Default |
|---|---|
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | `gemini-flash-lite-latest` |
| `GEMINI_MAX_REQUESTS_PER_DAY` | 200 |
| `GEMINI_MONTHLY_BUDGET_USD` | 5.00 |
| `GEMINI_PRICE_INPUT_PER_M` / `OUTPUT_PER_M` | 0.25 / 1.50 |
| `OPENALEX_API_KEY` | none |

Usage is counted in `data/ai-usage.json`. One agent question takes about 4 requests plus up to 6 for per-paper analysis; finding gaps takes 1 more.

## How a research agent question works
1. Gemini adds up to 3 search queries.
2. Each query searches the library, OpenAlex (semantic and text) and, if little comes back, Crossref.
3. Gemini screens the top 40 papers by keyword relevance.
4. Gemini writes an answer. Every cited DOI must be one of the chosen papers.
5. Up to 6 chosen papers get the five-field analysis, then one call writes the analysis across papers.
6. On request, "Find research gaps" drafts up to 5 gaps, each with a mini proposal and paper outline, backed by quotes checked against the papers.

If a call fails, the answer says why. Fast mode makes no AI calls.

## Decisions made
- **Feynman removed:** it was a Windows-only subprocess. The agent loop is now plain Java.
- **Cheapest model:** Gemini 3.1 Flash-Lite, on a free-tier key.
- **Elicit look, own content:** layout is copied, but no Elicit text or logos, and pages only claim what the code does.
- **Merge conflict:** `main`'s `workspace.html` was kept when merging into `shoaib`.

## Research reports (added 8 December 2026)
A Balanced or Deep run has four steps shown in a status sidebar: gather (top 50, Deep 80), screen against 4-6 written criteria (keeps 12, Deep 24), extract a quote-checked data table, and write a long report. `Save PDF` opens `/app/agent/{id}/report` and the browser print dialog.
- Code: `research/Screening`, `Extraction`, `ReportWriter`; `model/RunReport`; `templates/agent-report.html`.
- About 13 model requests per Balanced run; Gemini "503 high demand" retries pushed real runs to about 40.
- Citation numbers are checked against the source DOIs. Numbers and claims inside report sentences are not machine-checked.
- Old sessions have no steps and keep the previous layout.

- A grid chart groups the items found in the sources by kind and effect direction (`research/GridBuilder`); one extra request. Directions can be wrong.

## Known limits and open items
- **OpenAlex quota:** the free daily allowance can run out; searches then return only about 20 Crossref papers. `OPENALEX_API_KEY` is sent for text search only, not semantic search.
- **Search page:** shows the top 100 results; "In library" appears without confirming the DOI lookup succeeded.
- **Not seen yet:** the sample table on `/solutions/search` filled with real library papers, and open-access badges from live OpenAlex results.
- **Not built:** Elicit's AI "Add a column", study-type and journal-quality filters, clinical trials search.
- `CORPUS_VALIDATION.md` and `tools/validate_corpus.py` still mention Feynman as a record of an old test.
