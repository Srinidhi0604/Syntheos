# Syntheos: product review and gap analysis

Review as of **23 December 2026**, against commit `1a09731`. Read with [README.md](../README.md) and
[context.md](../context.md). It is a list of what is missing and what it would cost. Most of it is still open;
see the status note below for the exceptions, which were closed after this review was written.

Scope: every feature, the Workpad in detail, and what would change the result at a hackathon.

---

## 0. Status since this review (26 December 2026)

Closed since 23 December, so do not report these as gaps without re-reading the code:

- The benchmark page accepts a Workpad target and pre-fills its run form (part of G1).
- The active-site gate states on screen what it actually protected, and names supplied sites the chain does
  not contain, instead of letting a missing distance read as a clear one.
- The retired ESMFold step says it is retired and sits after the steps that can answer (G13's fold half).
- The scorecard panel says the composite is not a validated stability ranking.
- `/api/*` requires a session. Passwords are still accepted unverified: that is the demo stance, not an oversight.
- The project dossier export now carries the Workpad checks with their source receipts and the linked
  benchmark run, one evidence line per step (G9's export half).

**Still open, and the largest remaining item: there is no orchestration.** Every step above is reached by a
person clicking the next page. Nothing in Java or Python calls the Python benchmark service; only the browser
does. The intended one-click Hypothesis Dossier — Workpad → geometry gate → benchmarks → literature check, run
as one action and ending on a single page — would need a server-side runner that owns the sequence, and it
would chain two slow LLM-backed services. Two things block it today:

1. `AGNES_API_KEY` is empty in the running stack, so the benchmark judge and the literature leg have no key.
   Only the handwritten-notes keys are loaded.
2. `torch` and `fair-esm` are absent from `requirements.txt` and from the worker image, so `esm_scorer`
   returns `None` on every real run. The validated geometry + ESM-2 scorer (Spearman +0.330) is therefore not
   available at runtime, and the composite (−0.058) is still what ranks the rows. Swapping it in means
   +1–2.5 GB of image and a persisted fitted model using the sequence-cluster folds in `validation/folds.py`.

An audit that finds the dossier export, or the pre-filled benchmark form, should still report the missing
orchestration: a dossier a person assembles by hand is not the pipeline the README promises.

---

## 1. What the product actually is

Two products share one shell.

| Half | Pages | State |
|---|---|---|
| **Literature review** (an Elicit-alike) | `/search`, `/app/library`, `/app/agent`, `/app/reports`, `/app/reviews`, `/routines`, `/imports`, `/ingest` | Mature. Live OpenAlex + Crossref, screening against written criteria, quote-checked extraction, cited report writing, gap finding, Zotero import |
| **Protein design** | `/app/proteins`, `/app/workpad`, `/app/benchmarks`, `/app/protein-research` | Younger. Live UniProt / AlphaFold DB / PDB, AlphaMissense verdicts, iCn3D viewer, a sketch reader, and a Python benchmark service |

The README states the intended through-line: *propose a structure, check whether it already exists, then carry it
into every test that decides whether the hypothesis is any good.*

**The through-line does not exist in code.** It exists as hyperlinks.

### The one finding that matters

Every protein feature is built, works, and is honest about its limits — and **none of them share an object.**
The Workpad's analysis ends in a list of `<a href>`s to the benchmark page, the Protein Lab stages and the research
agent. Each destination opens with an empty form. The researcher re-types the accession, the sequence, the variant
and the hypothesis at every hop.

So the demo reads as six good tools, not one product. A judge clicking through experiences the seams, not the loop.

The README's own table says so plainly (`Exists, not wired in` appears twice), which is to the project's credit,
but it describes the single largest gap in the product.

### It is cheaper to fix than it looks

`ProteinProjectController` (`/api/protein-projects`) **already is the missing object**:

```
Project { id, revision, updated, title, protein, source, report, question, entries[] }
Entry   { id, stage, fields[], source, note, report, filename, digest, recorded, links[] }
```

It already has revision history, 409 conflict handling on stale concurrent saves, per-field source attribution,
SHA-256 file digests, record-to-record links and Markdown dossier export. It is used by `protein-research.js`
and `studio.js`. **The Workpad, the benchmark page and the agent do not touch it.**

The highest-value work in this repository is not new code. It is making five existing features read and write one
record that already exists.

---

## 2. Gaps by feature

### 2.1 Blocking for a demo

| # | Gap | Why it hurts | Smallest fix |
|---|---|---|---|
| G1 | **The loop is links, not a pipeline** | Six tools, no product | Workpad analysis POSTs a `Project` with its entries; every page accepts `?project=<id>` and pre-fills |
| G2 | **The Docker image ships only the Java half** | `/app/benchmarks` is dead in any deployed instance. `Dockerfile` has no Python, and `main.py` is expected on `localhost:8000` | `docker compose` with both services and a health check; the tab shows "starting…", never a `uvicorn` command |
| G3 | **First run is empty** | Landing on an empty library, empty Recent, empty artifacts pane. Judges see a blank app | Ship `data/` seeded with 2–3 finished agent runs, a 10-paper library and one saved Workpad design. Add **Open example** to every empty state |
| G4 | **Setup needs 4 things** | Java 17 + Maven + Python service + (optional) a GPU OCR box + an API key | One `docker compose up`. Everything optional must degrade visibly, which it mostly already does |
| G5 | **ESMFold is retired upstream** | The Workpad's third step always reads `unavailable`, and it is the most impressive-sounding one | Either port to ESMFold2/Biohub, or re-order the checklist so three green steps land before the dead one. **Done (re-order):** the fold step now runs after the steps that answer, beside the next-step cards (`WorkpadAnalysis.java`), and states HTTP 410 as the reason. The fold itself is still unavailable until ESMFold2 is wired up |

G2–G4 are not polish. A demo that will not start, or starts empty, loses to a worse product that runs.

### 2.2 Product-level

| # | Gap | Notes |
|---|---|---|
| G6 | **Provenance is the differentiator and it is invisible** | The code refuses to invent: quotes checked against source text, cited DOIs checked against chosen papers, fixed rules (never an LLM) decide mutation verdicts, dead services report no number at all. All of this lives in docs. **Nothing in the UI announces it.** One `<Evidence>` affordance — click any number, see the service, URL, timestamp and raw response — would turn a README paragraph into the thing judges remember |
| G7 | **Nothing answers "will this change help?"** | `MutationService` gives AlphaMissense disease risk for human proteins only. The README says so. For a protein *engineering* product that is the central question, and the only answer (ΔΔG/ΔTm proxies) is in the Python suite, unwired (see G1) |
| G8 | **Workpad sketches are browser-local** | `localStorage` under `syntheos.workpad.v1`. No server copy, no sharing, no example to open, nothing survives a different machine |
| G9 | **No whole-design export** | *Export half closed 26 Dec 2026:* the `Project` dossier now appends the saved board's Workpad checks with their source receipts (URL, fetched or cached, SHA-256) and the newest benchmark run matching the project's PDB id, with the active-site gate note and the composite caveat. **Still open:** it reads what a person already ran. Nothing runs the sequence for them — see §0 |
| G10 | **Cost and quota are tracked but hidden** | `AiUsageGuard` enforces a daily cap and monthly budget. The user learns about it when something fails |
| G11 | **Two design generations ship side by side** | See [ux-review.md](ux-review.md) §2 |

### 2.3 Engineering

| # | Gap | Notes |
|---|---|---|
| G12 | **`POST /api/workpad/structure` is serial and synchronous** | Up to 5 UniProt entries + 25 mutation checks + 1 structure file + 1 fold attempt, one after another, in one request, with no per-step timeout budget. A cold cache on conference wifi is easily 30–60 s with a frozen button |
| G13 | **No cache on upstream lookups** | UniProt entries, PDB headers and AlphaFold models barely change. Every analysis re-fetches. Rate limits during judging are a real risk |
| G14 | **No rate limit on `/api/workpad/ocr`** | Deployed with OCR on, it proxies any caller's 8 MB image to your GPU. Today `SYNTHEOS_OCR_URL` is env-only so there is no SSRF, but the relay is open |
| G15 | **Four tests for ~12 k lines of Java** | `WorkpadAnalysisTest`, `OcrServiceTest`, `HostedVideoTest`, `ProteinProjectControllerTest`. The `tools/*Check.java` harnesses carry the rest and are run by hand |
| G16 | **Whole-file rewrite per mutation** | `WorkspaceService.save()` serialises all of `data/workspace.json` on every change, under a global `synchronized`. Correct and atomic; it will not take a second user. Fine for a local-first prototype — but say that, it is a stance, not a bug |
| G17 | **`context.md` is stale** | It describes the UI as "a dark, calm system". The app has been light clinical mint since `e6c5a2c`. It also lists `/app/agent` routes that have since moved |

---

## 3. The Workpad

`/app/workpad` is the most original thing in the product and the least finished. This section is the detailed
plan the review was asked for.

### 3.1 How it works today

```
pointer events → vector strokes (localStorage)
      ↓
workpad-shapes.js   pure geometry, no model, no network
      ↓  classify(items)
{ elements[], counts{helix,strand,loop,domain,arrow,unknown}, topology "β-α-β", notes[] }
      ↓
POST /api/workpad/structure  →  WorkpadAnalysis.analyze()  →  Step[] checklist
```

`measure()` computes, per stroke: bounding box, path length, principal axis by a 2×2 PCA, perpendicular swing
around that axis, sign alternations with a 22 % dead zone, evenness of spacing, straightness and closure.
`kindOf()` then applies a fixed if-ladder: closed → domain, ≥4 even alternations → helix, straight → strand,
curved → loop, else unknown. It is honest, readable, dependency-free work.

### 3.2 What it cannot do, and why

| Limit | Cause |
|---|---|
| A helix drawn as several arcs counts as several elements | One stroke = one element. There is no grouping pass |
| A helix drawn as a **cylinder or rectangle** reads as a domain | The standard biochemistry cartoon for a helix is not in the vocabulary |
| A coil with <4 alternations is missed | `MIN_ALT=4` is a constant |
| "Topology" is reading order, not connectivity | `readingOrder()` sorts by row then x. It never asks which element joins which |
| The vocabulary is fixed at six classes | They are `if` branches in source. A user cannot add one |
| Labels attach by distance | Nearest box within 70 px, first-come-first-served |

### 3.3 Making it dynamic — three tiers

#### Tier 0 — correctness, no new concepts (hours)

These are the cheapest accuracy wins in the product and none of them needs a model.

1. **Group strokes before classifying.** Cluster by temporal gap (< ~800 ms) *and* spatial proximity
   (bboxes within ~1 stroke width), then measure the group as one path. This alone fixes "helix as several arcs"
   and "cylinder with end caps". Insert one pass between step 1 and step 2 of `classify()`.
2. **Add the cylinder/rectangle test to `kindOf()`.** A closed stroke whose ink hugs its own bbox with ~4 corner
   turns: aspect ratio > 2.5 → helix cartoon, otherwise domain. Protein diagrams use the cylinder more often
   than the coil.
3. **Replace reading order with endpoint adjacency.** Two elements whose endpoints fall within ~25 px are
   connected. Walk the adjacency chain to build the topology; fall back to reading order only when the chain
   is ambiguous or broken. ~40 lines, and it makes the word "topology" true.
4. **Use the arrowheads you already detect** to orient the chain N→C, instead of assuming left-to-right.

#### Tier 1 — an open vocabulary (about a day)

Keep `measure()`; it already produces a good feature vector. Replace the `if`-ladder verdict with a
**nearest-prototype classifier over labelled examples**, and ensemble it with today's rules:

- Ship `prototypes.json` with a handful of examples per class.
- Classify by cosine/k-NN on the normalised feature vector. When the nearest prototype is far, fall back to the
  geometric rules — today's behaviour becomes the floor, never the ceiling.
- **Then "dynamic" means teachable.** An unrecognised stroke prompts *"I don't know this one — what is it?"*.
  The user types `β-barrel`, `membrane`, `disulfide`, `ligand`. It is a class from the next stroke onward,
  stored per workspace.

For rotation- and scale-invariant matching from a single example, port **`$P` / `$Q`** (Wobbrock et al.,
point-cloud recognisers) rather than inventing one — they are ~200 lines, documented and well tested in the
gesture-recognition literature.

This is also the best live demo in the product: a judge draws something the app has never seen, names it, and
watches it be recognised ten seconds later.

#### Tier 2 — use the grounding you already pay for

When OCR is on there is a GPU sidecar running DeepSeek-OCR. Its `<|grounding|>` mode returns **labelled boxes**.

`OcrService.clean()` currently **throws the boxes away**:

```java
private static final Pattern DET = Pattern.compile("<\\|det\\|>.*?<\\|/det\\|>", Pattern.DOTALL);
...
String s = DET.matcher(raw).replaceAll("");   // the coordinates are discarded here
```

That is the single largest wasted capability in the codebase. Parse the `det` coordinates and return
`List<Span>{text, box}` instead of a flat string, and you get for free:

- **Real label-to-shape binding** by box overlap, replacing the 70 px nearest-box heuristic.
- A region per piece of writing, so a sequence, an accession and a hypothesis can be told apart by *where*
  they sit, not only by regex.

~30 lines in `OcrService`, plus the call site.

#### The honest ceiling — keep saying it

No reader here learns your handwriting; no shape reader infers 3D from 2D; a drawn topology is a *claim*, not a
structure. The product's voice is its refusal to overstate, and that voice is worth more than an extra feature.

### 3.4 OCR robustness

| # | Problem | Fix |
|---|---|---|
| O1 | **The whole canvas is sent**, blank space included, so handwriting is tiny in frame | Crop to the ink bbox and upscale the long edge to ~1024 px. `workpad.js` already has `bbox()` and `exportPng(crop)` — reuse them. Biggest accuracy gain per line changed |
| O2 | One image for the whole board | Send **text regions only**: strokes the shape reader rejected, clustered, one tile each. Smaller images, higher effective resolution, and results arrive already bound to a region |
| O3 | **No retry, no backoff, no breaker** | One 502 from the GPU box kills the pass. One retry with jitter, plus a short-lived "OCR down" flag so the page stops hammering |
| O4 | **No caching** | Hash the cropped PNG → cache the text. Adding one stroke currently re-OCRs the whole board |
| O5 | **No progress** | A 120 s timeout with a frozen button. Even a plain-words status line ("Reading your handwriting…") is better |
| O6 | **Accuracy is unmeasured** — the README says so | Build the cheapest harness that exists: ~20 PNGs of handwritten accessions, variants and sequences + expected strings; report exact-match and character error rate. Without it, no prompt change can be shown to help |

### 3.5 Backend robustness

| # | Problem | Fix |
|---|---|---|
| B1 | `analyze()` runs every step **serially** | Run the independent steps in parallel on an executor. The steps are already isolated — each catches its own failure — so this is a scheduling change, not a redesign |
| B2 | No per-step timeout budget | One hanging upstream blocks the whole response. Give each step a deadline and let it report `unavailable` on its own |
| B3 | The response arrives all at once | **Stream the steps as they finish.** `shared-library.js` already uses `EventSource` against `/api/shared/{token}/events` with a polling fallback — copy that pattern. It is both the robustness fix and the best visual moment in the demo: cards landing one by one |
| B4 | Every analysis re-fetches UniProt/PDB/AlphaFold | A `ConcurrentHashMap` with a TTL is enough. No new dependency |
| B5 | Nothing is persisted | Write the proposal and its steps as a `Project` + `Entry` (§1). Sketches become shareable, resumable and exportable, and G8 closes with the API that already exists |

---

## 4. What I would add, ranked

Ordered by judge impact ÷ effort. The first three are insurance; the rest are the pitch.

| # | Addition | Why |
|---|---|---|
| 1 | **One `docker compose up`, both services, seeded data, no key required** | Removes every way the demo can fail before it starts (G2–G4) |
| 2 | **Wire the loop to `Project`** | Six tools become one product, using an API that already has revisions and export (G1) |
| 3 | **Stream the analysis (SSE)** | Perceived speed, and it looks like the machine is working (B3) |
| 4 | **Click any number → provenance popover** | Makes the product's real differentiator visible in one gesture (G6) |
| 5 | **Teach-a-shape** | The memorable interaction. Nobody else at the table will have one (Tier 1) |
| 6 | **Draw-on overlay of what was recognised** | Shows the machine *seeing* the sketch. Pure SVG, no library (see [ux-review.md](ux-review.md) §5) |
| 7 | **One-page design dossier** including Workpad and benchmark results | The artifact a lab actually keeps (G9) |
| 8 | **Keep the OCR grounding boxes** | Correct label binding for ~30 lines (Tier 2) |

### What not to build

Saying no is most of the value here.

- **Accounts, multi-tenancy, a database.** Local-first is a defensible stance for unpublished research. Pitch
  it: *nothing leaves the machine*. Do not apologise for it.
- **A single "design quality" score.** The README already explains why collapsing a live prediction, a proxy and
  a literature search into one number hides which one failed. That reasoning is a strength. Keep it.
- **Another AI provider.** Three is already two more than the demo needs.
- **More marketing pages.** There are six. No judge will read them.
- **A rewrite of the literature half.** It works, it is the mature half, and it is not what the pitch is about.

---

## 5. The pitch this product can honestly make

> Every other tool in this space will generate you a protein. Syntheos is the one that tells you which of its
> own numbers you can trust — because it refuses to print the ones it cannot source.

That claim is already true in the code: quotes are verified against source text, citations against chosen papers,
mutation verdicts come from fixed rules and never from a language model, and a dead service reports no number at
all rather than a plausible one.

It is true, it is rare, and right now **nothing in the interface says it.** Fix that before building anything new.
