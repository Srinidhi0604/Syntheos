# Syntheos

Syntheos is a self-hosted research workbench for teams studying proteins. Search and screen papers, trace report claims to their sources, inspect structures in 3D, and keep lab records and benchmark results together for review.

[![Syntheos demo: click to watch the full video with sound](docs/demo/syntheos-demo.webp)](docs/demo/syntheos-demo.mp4)

**[▶ Watch the demo (1 min 20 s, with sound)](docs/demo/syntheos-demo.mp4)** · <sub>Music: "Inspired" by Kevin MacLeod (incompetech.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)</sub>

[Quick start](#quick-start) · [Workspace guide](#workspace-guide) · [Architecture](#architecture) · [Stability benchmarks](#stability-benchmarks) · [Deployment](#deployment) · [Development and tests](#development-and-tests)

## Quick start

Install Docker with **Compose 2.24.4 or later** and Linux containers. From the repository root:

~~~bash
git clone https://github.com/Srinidhi0604/Syntheos.git
cd Syntheos
docker compose up -d --build --wait
~~~

Open [the workspace](http://localhost:8080/workspace) and create a local account. The first image build can take several minutes. [Health status](http://localhost:8080/healthz) reports gateway and service availability. Set the **SYNTHEOS_PORT** environment variable before startup if port 8080 is in use.

**Start without a model key.** Open the bundled ubiquitin notebook in [Handwritten Notes](http://localhost:8080/app/notes), inspect the 1LYZ structure in [Workpad](http://localhost:8080/app/workpad?pdb=1LYZ), or open the [benchmark accuracy view](http://localhost:8080/app/benchmarks?view=accuracy). The notebook includes saved OCR. Lookups beyond bundled or cached data may require internet access.

**Keep an existing workspace.** The default Compose command uses named volumes. Use the same startup mode each time to reopen the same data. For an existing checkout whose records live under **data/**, back up the directory and stop any standalone instance that writes to it. Then use the bind-mounted startup command for your platform.

| Platform | Command from the repository root |
| --- | --- |
| Windows PowerShell | `pwsh -File ./tools/start-platform.ps1` or `powershell -File ./tools/start-platform.ps1` |
| macOS or Linux | `docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait` |

The Windows script uses process environment variables first and can load existing DPAPI-protected Agnes and Notes credentials for the current Windows user. See [storage and migration instructions](docs/platform.md) before moving between modes.

## Workspace guide

| Open in the app | What you can do |
| --- | --- |
| [Research Agent](http://localhost:8080/app/agent) | Search scholarly sources, choose a screening depth, inspect evidence and export a report, data table or references. Deep mode screens up to 300 ranked records. A second screener can read up to 80 survivors, and both decisions and disagreements are retained. A configured local response comparison can display saved responses side by side. |
| [Library](http://localhost:8080/app/library) and [Add Papers](http://localhost:8080/app/add-papers) | Build a library from PDFs, identifiers and bibliography files. Browse a paginated library and reuse records in reviews, reports and scheduled searches. |
| [Hypothesis Dossier](http://localhost:8080/app/dossier) | Keep the hypothesis, geometry checks, measured descriptors, library findings and Reviewer 2 objections in separate, source-linked steps. Reviewer 2 is opt-in. It looks for contrary evidence and verifies quoted passages against retrieved text. An empty result can reflect missing coverage. |
| [Protein Structures](http://localhost:8080/app/proteins) | Find PDB, UniProt and AlphaFold entries, inspect deposited structures and ligands in PDBe Mol*, and export a viewer snapshot. AlphaFold pLDDT and PAE describe model confidence. |
| [Workpad](http://localhost:8080/app/workpad) | Edit a 2D topology linked to a 3D structure, switch between 3D Hero, Split and 2D Studio, or export SVG and PNG. PDB imports can use spatial or sequence-order layouts. |
| [Protein Lab](http://localhost:8080/app/protein-research) | Carry a reviewed finding into a five-stage project. Link records to samples, batches, lots and observations, compare revisions, and export a Markdown dossier. Structure and sequence views, PAE, superposition and experimental trace tools support interpretation of available records. |
| [Stability Benchmarks](http://localhost:8080/app/benchmarks) | Inspect measured validation, 3D gate decisions and saved runs. The Accuracy tab includes coverage, calibration and ablation results. |
| [Handwritten Notes](http://localhost:8080/app/notes) | Review OCR and diagram descriptions next to original pages. Link an explicit DOI or PDB ID to the relevant paper or structure, send reviewed text to the Research Agent, or export a portable ZIP. |
| [Architecture](http://localhost:8080/architecture), [Compare](http://localhost:8080/compare) and [Pricing](http://localhost:8080/pricing) | Explore service diagrams and a saved-demo playback, inspect sourced comparisons including Standings and Full chart, and review the proposed plans. |

### Hands-free mode

![Syntheos Workpad interface](src/main/resources/static/guide-screenshots/workpad.png)

The Workpad command dock accepts typed instructions and speech on supported browsers. On 1LYZ, try **Zoom into the first helix**, **Highlight residues 35 and 52**, or **Bring the second helix closer and display it as a surface**. The camera waits for each move before starting the next. Use **Undo** to restore the previous command batch or **Esc** to interrupt.

Common viewer actions run directly in the browser. The optional planner handles more open-ended requests using supported workspace actions and current structure metadata. Navigation can carry the selected protein to linked pages. Speech recognition depends on browser support, permission and the browser's speech service.

### Shared Workpad boards

Sign in and open **Shared boards** from Workpad. An organization member can open a shared board and see other members' accepted edits over WebSocket. Saved board versions use a separate revision history. To provision a demo organization, use [the seeded demo launcher](#seeded-demo) or the gateway's **SYNTHEOS_DEMO_OWNER_*** and **SYNTHEOS_DEMO_ORG_*** settings in [Compose](compose.yaml). Use separately managed credentials for real teams.

### Notes and report media

- Try **Open ubiquitin notebook** to import a private editable copy of the [three-page example](src/main/resources/shared-notes/ubiquitin-1ubq.zip). New uploads support JPG, PNG, PDF and DOCX, up to 20 pages and 40 MB total. Verify OCR, diagram labels and units before using or exporting the text.
- Exported notebook ZIPs contain the saved text and processed page images. They are unencrypted and independent of the original note after import.
- Create an illustration, storyboard or conceptual video from a saved report finding. Images default to 2K. Report videos join two five-second scenes. Auto mode uses Agnes Flash at 720p with a local renderer fallback. HQ uses the hosted 1080p route and requires an explicit choice to fall back. Generated media is illustrative and provides no experimental evidence.

## Architecture

~~~mermaid
flowchart LR
    Browser[Browser] --> Gateway[Node.js gateway]
    Gateway --> Board[Accounts and shared boards]
    Gateway --> Core[Java research core]
    Gateway --> Worker[Python science worker]
    Core --> Sources[Scholarly and structure sources]
    Core --> Providers[Configured AI providers]
    Worker --> Coordinates[Public structure data]
    Worker --> Providers
~~~

| Layer | Responsibilities |
| --- | --- |
| [Gateway](platform/server.mjs) | Node 22, Better Auth and WebSocket. Public entry point for sign-in, workspace routing, shared boards, project operations and service proxies. |
| [Research core](src/main/java/dev/litreview) | Java 17, Spring Boot 4.2.1, Thymeleaf and Maven Wrapper. Runs research, evidence verification, notes, reports and model adapters. |
| [Science worker](main.py) | Python 3.12 and FastAPI. Uses Biopython, FreeSASA and ESM-2 for structure checks and benchmark analysis. Exact dependencies are in [requirements.lock](requirements.lock). |
| [Browser UI](src/main/resources/static) | Plain JavaScript and CSS with PDBe Mol* for structure rendering. The app does not need a frontend bundler. |
| Data | Compose persists workspace records in SQLite, accounts and boards in a separate SQLite store, and project revisions, notes, uploads and saved science runs in the configured volumes or bind mounts. |

The browser enters through the gateway. Keep the Spring and Python ports internal. The [Architecture page](http://localhost:8080/architecture) shows each workflow separately and includes replay of saved examples. See the [maintainer handoff](README-HANDOFF.md) for repository ownership and integration checks.

## Providers and configuration

Use the server's environment or a private, ignored **.env** file for Compose settings. Recreate the affected containers after changing the environment. The variables below cover the common setup. See [compose.yaml](compose.yaml), [Agnes model notes](docs/agnes-models.md) and the [Agnes workflow map](docs/agnes-handout.md) for additional settings.

| Variable | Purpose |
| --- | --- |
| **AGNES_API_KEY** | Enables Agnes calls from the core and science worker. The application routes lighter chat jobs to Agnes 3.0 Flash, deeper reasoning to 3.0 Pro, and uses Sys1 for designated decisions. |
| **SYNTHEOS_AGNES_MONTHLY_BUDGET_USD** | Java-side Agnes budget, default USD 20. The Python worker uses a separate execution path. When overriding the default in Compose, forward the variable to the core service environment explicitly. |
| **SYNTHEOS_NOTES_GEMINI_KEY** / **SYNTHEOS_NOTES_AGNES_KEY** | Optional dedicated Notes credentials. With a configured Notes Gemini key it takes priority. Otherwise Notes can use Agnes. |
| **OPENALEX_API_KEY** / **OPENALEX_API_KEY_FALLBACK** | Optional credentials for OpenAlex retrieval. Remote sources can still throttle requests. |
| **BIOHUB_API_KEY** | Optional credential for the configured folding integration. |
| **SYNTHEOS_PORT** | Host port for the Compose gateway. Defaults to 8080. |
| **WORKER_URL** / **SYNTHEOS_WORKER_URL** | Worker URLs for the gateway and core when deployed with a separate worker. The default Compose stack wires the internal addresses. |

When a model or source is unavailable, check the per-feature error. A working health check establishes that the service starts. It does not check upstream credentials, quota or model availability.

## Stability benchmarks

Keep three kinds of results separate:

- **Coordinate measurements and checks** describe the loaded structure, such as distances and contacts. A geometry gate pass means the configured checks passed for those coordinates.
- **Model estimates** include the geometry-plus-ESM-2 ranking and predicted ΔΔG with a typical error. The legacy composite ranks near chance on S669 and should be read as a diagnostic scorecard.
- **Experimental results** come from the cited dataset or the user's lab records. The S669 evaluation covers 669 experimentally characterized variants. The off-S669-trained geometry-plus-ESM-2 model reports Spearman 0.391 and AUC 0.657 on that set. Other methods lead some rows, and coverage differs across datasets.

Open [Accuracy](http://localhost:8080/app/benchmarks?view=accuracy) for full results, ablation and uncertainty. Standings on [Compare](http://localhost:8080/compare) gives a smaller cross-tool view, including the Tsuboyama and AlphaFold-based evaluations. A missing measurement is blank or marked with a dash. Read the [generated results](validation/RESULTS.md), [validation method](validation/README.md) and [benchmark definitions](BENCHMARKS.md) before interpreting a ranking.

For worker-only development, use a Python 3.12 environment and run from the repository root:

~~~bash
python -m pip install -r requirements.lock -r requirements-dev.txt
python -m uvicorn main:app --port 8000
~~~

The service's saved-run and metric contracts live in [main.py](main.py). Keep its standalone listener local.

## Deployment

### Seeded demo

~~~bash
COMPOSE_PROJECT_NAME=syntheos-demo SYNTHEOS_PORT=18087 bash tools/demo-up.sh
~~~

The launcher provisions separate demo data from [deploy/demo-seed](deploy/demo-seed), including saved research, dossiers, benchmark runs and projects. Open the demo at [localhost:18087](http://localhost:18087/workspace). The checked-in `deploy/demo.env` is for the seeded demo only. Keep it on a trusted machine and set any private provider credentials in the shell or your deployment secret store. For a shared deployment, supply your own demo credentials and restrict access.

### Shared team instance and Render

- **Private team access.** Follow [the Tailscale setup](docs/team-access.md) and [the presenter walkthrough](docs/team-demo-script.md). Team access uses the host's workspace and provider limits. The host must stay online.
- **Render.** Select a Docker Web Service and use the repository-root [Dockerfile](Dockerfile) with **/healthz** as the health check. The gateway binds the assigned port. The Java core runs inside that container, while live Python features require a separately reachable worker and the two worker URL settings above. Provision persistent storage before retaining data beyond a demo deployment.

## Storage, privacy and backup

- Keep private papers, notes, workspace databases, provider keys and demo credentials out of Git. Commit only the intentionally bundled fixtures.
- Send material to hosted AI only when the provider and content are approved for that use. Hosted calls can transmit questions, excerpts or note images, depending on the feature.
- Local sign-in protects the gateway. Workspace sharing and record ownership vary by feature. Shared Workpad boards check organization membership, while teammates on the shared host can work in the same research library. Treat a shared instance as a team workspace.
- Use `docker compose stop` before hand-copying stores. Include SQLite journals and the data directories for the gateway, core and worker. Keep a separate backup when migrating from legacy JSON. See [recovery and migration](docs/platform.md#migrating-and-recovering-research-data).
- Protein Lab saves revisions and returns a conflict when a client attempts to overwrite a newer version. Reload the current revision before reapplying an edit.

## Development and tests

Most browser work can be tested against Compose. Standalone core development needs JDK 17 and uses the checked-in Maven Wrapper. Use `.\mvnw.cmd` on Windows.

~~~bash
./mvnw -B test
./mvnw -B -DskipTests package
node --test tools/check-workpad.cjs tools/check-workpad-topology.cjs tools/check-web-contracts.cjs
python -m pytest -q
python3 tools/run_regressions.py
~~~

The Python commands assume the Python 3.12 dependencies from the worker setup above. The regression script uses the packaged JAR. The [CI workflow](.github/workflows/ci.yml) also runs dependency audits, gateway integration tests, route parity, project and board concurrency checks, and worker geometry contract checks.

For the 1LYZ voice smoke test, use [the browser test script](tools/workpad-voice-smoke.cjs) with Chrome and Playwright Core on a disposable gateway. It creates a temporary test account and injects transcripts at the browser speech boundary. Camera and selection assertions use the actual Mol* renderer.

For service failures, start with:

~~~bash
docker compose ps
docker compose logs --tail=100 gateway core worker
~~~

If saved records appear missing, confirm that you are opening the same checkout, port, account and storage mode. If a model-backed action fails, confirm that the key reached the correct server process and check the feature's status and budget. If the browser's microphone is unavailable, retry the command as text to distinguish speech recognition from an application error.

### More documentation

[Platform and migration](docs/platform.md) · [Protein Lab](docs/protein-intelligence.md) · [Lab analysis](docs/protein-lab-analysis.md) · [Benchmarks](BENCHMARKS.md) · [Glossary](GLOSSARY.md) · [Maintainer handoff](README-HANDOFF.md)

The [Compare](http://localhost:8080/compare) and [Pricing](http://localhost:8080/pricing) pages describe product positioning. The local app is free to run. Proposed monthly plans are Explorer (free), Academic (₹499 / $8), Research Pro (₹1,499 / $29), Organization (₹4,999 / $99 for five seats), and custom Enterprise. INR and USD are separate proposed amounts. There is no checkout, and connected providers can charge separately.
