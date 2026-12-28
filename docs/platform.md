# Running Syntheos

The public entry point is the Node gateway on 127.0.0.1:8080. Use Docker Compose 2.24.4 or newer with Linux containers for the local volume override. No host JDK, Maven, Python or Node install is required for this path.

## New isolated workspace

Run `docker compose up -d --build --wait`. The workspace, project boards and benchmark history use three named volumes. Open http://localhost:8080/app/workpad and choose Open example, or use Explore example in Protein Lab. An API key is optional for these views. A provider key is needed for live model calls. Keep secrets outside source control. Do not expose this stack to a public network.

## Existing Windows workspace

Stop any standalone app writing to this checkout first. Back up data. Run `./tools/start-platform.ps1` from PowerShell. It resolves the existing Windows credential if present and uses compose.local.yaml to mount the existing data directory. Linux and macOS users can use `docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait` with credentials from their environment.

The two storage modes are separate. Switching modes recreates containers. Continue using the same command for the same data. Use `docker compose stop` before copying files or returning to standalone Java. Do not run two writers against the same workspace. Back up data/platform with the other project files while the app is stopped.

## Migrating and recovering research data

Compose enables SYNTHEOS_WORKSPACE_DB. On first start Spring reads data/workspace.json if present, validates a serialization round trip and commits an ordered index and individual records to data/workspace.json.sqlite. Later starts read the database. The JSON input remains unchanged and becomes stale. A current standalone build detects an existing database automatically. A fresh standalone installation without the environment setting still uses JSON.

Stop all writers before backup or rollback. Back up the full data directory or corresponding volumes, including SQLite journals. For a local bind mount, run `python tools/export-workspace.py data/recovery.json` to reconstruct JSON from the database. The output must be a new path. To use an old JAR, prepare a separate copy of the data directory with that export as workspace.json. Do not switch between independent JSON and database writers. Board history has its own database under data/platform. The research export excludes board, project, asset and account files.

## Boundaries

- Node serves seven workspace shells, the landing page, industry pages, public information pages, static assets, health, board history, projects, review rooms and the OCR relay. Changes to the original shared templates need corresponding renderer tests. Project and review records retain the existing JSON format. The gateway is the single writer for these records. Reviewers sign in again after the gateway restarts. Inactive reviewer sessions expire after 30 minutes.
- Open Project shortcuts in the shared sidebar to choose a saved project. The choice stays in that browser tab. Start linked research explicitly selects a stage. A benchmark attachment is selected separately at export time and may include private inputs. Review the run before sharing an export.
- The Spring compatibility service still builds with Maven. It still owns research execution and sessions, reports, library, search, uploads, admin, remaining dynamic pages, structure lookups and model adapters. Compose uses SQLite for research records. One Spring process owns the in-memory state and writes changed records in transactions. Writes remain serialized and the change detector still scans the workspace. Older standalone builds require an explicit JSON export for rollback. It does not serve the SQLite board API.
- The Python service retains its existing API under /api/v1. It is reachable through the gateway. Its health check verifies startup, not remote model availability.
- /healthz shows app and benchmarks separately. /api/usage/gemini reports only the Gemini counter. The OCR relay accepts six POSTs per minute per gateway. Handwriting needs a configured OCR server. Typed labels work offline.
- Board drafts remain local until Save board. A saved revision contains vectors, transcript and an optional small PNG. Load a saved revision to continue from another browser. PUT /api/boards/{project} requires the latest revision and returns 409 on stale writes. Board history has its own revision counter. Dossiers include the latest saved board at export time, not a historically pinned board.
- The sample library copies titles, years and DOIs from the first ten Healthcare Technology rows with DOI identifiers in data/test-corpus/research_papers_combined.xlsx. The display groups records by year or by literal title matches for “predict” or “risk”. No paper contents are assessed.
- The review room checks assignments. It does not protect all workspace routes. This is a trusted, local deployment.

## Verification

Run `python tools/check-page-parity.py` with Compose running to compare public and research page markup. Run `node --test platform/ocr.test.mjs` for the local OCR fixture. On disposable volumes only, set SYNTHEOS_BASE to the test gateway and run `node platform/project-check.mjs --write` to test reviewer permissions, annotations and concurrent saves. The test creates accounts and records. CI runs it against both implementations.

Run `node platform/check.mjs` against the stack with Node 22 or later. Add `--write` only on a disposable stack to create a test project and check revision conflicts. Also run the Java tests, tools/run_regressions.py, tools/check-evidence-desk.cjs and tools/check-lab-explorer.cjs. The standalone regression runner needs its own free port.

## Review coverage at a0139b5

| Review item | State |
| --- | --- |
| G1 | Workpad can create or load a project and save a board. Protein Lab opens project boards. Shared sidebar shortcuts open the selected project in Protein Lab, Workpad, structures, benchmark history and a stage-linked agent. Benchmark history remains workspace-wide. |
| G2, G4 | Compose runs the Node, Spring and Python services with health checks. Live external providers remain optional. |
| G3 | Agent and Library empty states open a read-only example with ten healthcare catalog records, two metadata checks and CSV export. Workpad and Protein Lab have separate examples. No completed research sessions are inserted. |
| G5 | Local topology is shown before the optional fold. No replacement folding provider has been verified. |
| G6 | Workpad retains timestamped response lines from the application stream. Save the unchanged board to include a complete or partial receipt in both dossier formats. The stream records eligible public UniProt and RCSB entry responses since the previous step with URLs, fetch times, cache markers and SHA-256 digests of decoded UTF-8 text. The response text budget is 256,000 bytes per stream. Other providers and searches are excluded. These editable receipts do not establish which source supports each individual claim. |
| G7 | The existing benchmark service is reachable through the gateway. No new scoring model or cross-tool efficacy inference was added. |
| G8, G9 | Versioned boards persist to SQLite and export with the project. Both dossier formats can include one explicitly selected benchmark record with its API path. The selection is per export. |
| G10 | Local workspace opens service availability, OCR capacity and Gemini daily request and monthly spending meters. Monthly Spring chat and Agnes API counters show attempts, parsed responses and reported token totals. They exclude Python worker traffic. Only Gemini has a local cost estimate. |
| G11 | Eight workspace pages and 13 public routes now use Node. Protein Lab has one sidebar entry. Saved reports, reviews, admin and routines retain Spring forms with shared navigation, record filters, reading disclosures and form progress. |
| G12 | The browser reads NDJSON progressively, shows a waiting notice after 15 seconds of inactivity and can save partial results after stopping. Processing remains sequential. Cancellation does not guarantee remote work stops. |
| G13, G14 | A bounded 15-minute cache covers small service responses. The gateway limits OCR relay calls. The standalone JAR lacks this gateway control. |
| G15 | CI covers Java tests, offline regressions, page parity, mock OCR, 100 concurrent saves against each implementation, and valid and malformed receipt persistence. |
| G16 | Compose stores research records and boards in separate SQLite databases. The single-user process still computes changes in memory. |
| G17 | The project context now points to the new runtime. Treat older design notes as historical. |
## Shared project sign-in

Configure the gateway for one existing Protein Lab project. Open the saved project and copy its UUID from the `project` parameter in the URL. Set these variables in the environment that launches Compose, then run the normal startup command again.

| Variable | Value |
| --- | --- |
| `SYNTHEOS_PROJECT_ID` | Existing project UUID from the same data volume the gateway uses |
| `SYNTHEOS_PROJECT_CODE` | Shared code such as `SYN-LAB-001` |
| `SYNTHEOS_PROJECT_PASSWORD` | Shared password supplied through the deployment's secret environment |
| `SYNTHEOS_PROJECT_NAME` | Optional display name, defaults to Syntheos Research Lab |

Keep the password out of tracked files and pass it only to the gateway. The project, history, boards, and review routes for the configured UUID require a project grant. Other project UUIDs retain their existing behavior. Serve protected projects through the gateway and keep the Spring core internal.

Each collaborator signs in with their email, then opens Protein Lab and selects **Join Project**. Each new session needs to join again.

For future collaboration code, `GET /api/projects/{uuid}/access` returns `userId`, `displayName`, `projectId`, and `hasAccess` for the current verified session. Gateway code can use the same `projectAccess.context(req, id)` check. The gateway's `workspace.sqlite` under `PLATFORM_DATA` stores durable associations in `project_membership` with columns `user_id`, `project_id`, and `authenticated_at`. Membership records show who joined. Current access also requires a grant tied to the active personal session.

## Local email sign-in

Create an account with an email and a password of 12–128 characters. The gateway uses Better Auth's scrypt password hashing and checks its SQLite session store on authenticated requests. Accounts created through this form get a new workspace identity. Data from the former passwordless demo form remains under its original identity.

The sidebar's **Local workspace** menu displays the active account and provides sign-out. Shared Workpad boards use organization membership tied to the account ID. See [Shared Workpad boards](../README.md#shared-workpad-boards) for local demo credentials and setup.

Previously created username/password accounts keep their stored credentials and identity. Sign in with `USERNAME@accounts.syntheos.local` and the established password, or use the existing endpoints under `/api/auth/personal/`.
