# 019 — Architecture debt, staged

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 6 — last; needs 017's characterization tests first · **Effort:** L · **Risk:** medium
- **Confidence:** HIGH on the findings; the sequencing is a judgement call

## Read this before starting

This is the only plan here that is **not** a single reviewable change. It is four related
pieces of debt with a recommended order, and each stage should be its own branch and its own
review. An executor given this plan and told "do it" will produce an unreviewable diff.

**Do not start any stage until plan 017 has landed.** Every stage is a refactor of code with
no tests, and `WorkspaceService.importPapers` in particular "encodes subtle merge precedence
that tests may not pin down". Refactoring untested code that handles a researcher's library
is how data gets quietly lost.

If you are an executor and plan 017 has not landed: **stop and say so.**

Credit where due, and worth knowing before reading a debt list: this codebase has **zero**
TODO/FIXME/HACK markers, correctly disables XXE, carries an explicit "paper text is data,
not instructions" clause on 13 of 14 LLM prompts, and writes its main state file atomically
with a throw on failure. The debt below is real, but it is not a neglected codebase.

## The four pieces

### (a) God methods and god lines

Measured directly — the longest physical lines in `src/main/java`:

| Chars | Location |
|---|---|
| 1603 | `service/WorkspaceService.java:46` (`importPapers`) |
| 1079 | `web/LibraryController.java:63` |
| 874 | `web/ReviewController.java:41` |
| 846 | `web/MarketingController.java:44` |
| 845 | `service/LlmExtractionService.java:25` |
| 767 | `service/LiteratureSearchService.java:62` |

`WorkspaceService.java:46` is **one physical line of 1,603 characters** containing evidence
re-verification, duplicate matching across three keys, eight field-level merges, a tag
union, a remove-and-re-add, and a recount of `state.extractions`. It is reachable from
import, Zotero sync, PDF attach and corpus retry, and has no unit-testable seam.

`research/ResearchRun.java:105-205` — `run()` spans 101 lines mixing planning, search merge,
ranking, trials injection, candidate snapshotting, screening with a hand-rebuilt `decisions`
fallback (`:177-185`), and progress reporting. `web/VisualController.java:33-92` — `create()`
is 59 dense lines doing validation, prompt assembly, two external AI calls, a base64 decode,
a file write and scheduling.

### (b) Controllers are the persistence and network layer

- `VisualController.java:84` — `Files.createDirectories(DIR);Files.write(DIR.resolve(uid),bytes,StandardOpenOption.CREATE_NEW);`
  with `DIR=Path.of("data","visuals")` declared at `:21`
- `VisualController.java:71,79` — `AgnesApi.post("/videos",...)` and
  `AgnesApi.post("/images/generations",...)`, blocking third-party AI calls on the request thread
- `ProteinProjectController.java:15-19,30-47,92-107` — the controller **is** the repository:
  `Path root`, `mapper.readValue`, revision folders, its own temp-file-and-atomic-move. Its
  handlers are `synchronized` (`:30,43,65`), so one slow project save blocks every protein
  request process-wide. `list()` (`:30-41`) parses *every* project JSON (each validated up to
  4 MB at `:67`) just to return `(id, title, updated)`.
- `LibraryController.java:20-21,62` — the controller owns
  `ExecutorService workers=Executors.newFixedThreadPool(3)` and `zoteroPdfWorker`

### (c) Five hand-rolled JSON stores, no abstraction

`WorkspaceService` (`:18,27`), `ProteinProjectController` (`:98-107`), `AiUsageGuard`
(load/save, **4 file operations per model call**), `StructureService` (`:49-55`, its own
`data/structure-cache.json` with its own LinkedHashMap LRU), plus write-only sinks with no
retention: `ResearchAgent.java:92-105` (`data/agent-runs/<id>/sources.json`) and
`LlmExtractionService.java:35` (`data/extraction-runs/<uuid>.json`, one file per call,
`catch(Exception ignored){}`).

Five independent correctness surfaces for crash-safety and concurrency. A bug fixed in one
is not fixed in the others — plan 006 fixes exactly this class of bug in `AiUsageGuard`
alone, and `WorkspaceService` already had it right.

### (d) Four incompatible error strategies, 29 swallowed exceptions

- `StructureErrors.java:13-23` — a proper `@RestControllerAdvice`, for two controllers
- `VisualController.java:27-31` — a catch-all `@ExceptionHandler(Exception.class)` turning
  everything into HTTP 502 with a fixed message
- `LibraryController.java:21` — one handler, for `IllegalArgumentException`
- `CorpusController.java:15,18` — catch-and-render-into-the-model

No `error.html` exists, so anything uncaught renders the Spring whitelabel page. Logging is
split too: five classes use SLF4J, `DoiService.java:31,33` uses `System.err.println`, and
**29** `ignored` catches swallow silently — worst offenders `DoiContentService` (6) and
`WorkspaceService` (4). `ResearchRun` also throws two bare `IllegalStateException`s with **no
message** (`:209,212`) straight at the user, while `startGaps` (`:96-100`) carefully throws
the same type *with* actionable reasons — the inconsistency is within one class.

## Recommended order

Each stage is a branch. Do not combine them.

**Stage 1 — unify error handling and logging (lowest risk, highest immediate legibility).**
One `@RestControllerAdvice` covering the API surface, an `error.html` for pages, SLF4J
everywhere, and give `ResearchRun:209,212` the messages `startGaps` already models. Then
triage the 29 `ignored` catches: each either gets a logged warning or a comment saying why
silence is correct. Several *are* correct — `WorkspaceService:27`'s SSE catch, for instance.
Do not convert a deliberate silence into a user-visible error.

**Stage 2 — extract a persistence seam.** One small interface — "read this record, write it
atomically, list ids" — implemented once, then adopt it in `ProteinProjectController` first
(it is self-contained and *already has tests*, `ProteinProjectControllerTest`, which is why
it is the safe first mover). Leave `WorkspaceService` until last; it is the one with 30
callers.

**Stage 3 — move I/O and network out of controllers.** `VisualController` first: extract a
`VisualService` owning `data/visuals` and the Agnes calls. Then `LibraryController`'s two
executors. `ProteinProjectController` follows from stage 2. Mechanical, low risk, but a large
diff — do one controller per commit.

**Stage 4 — split the god methods.** `importPapers` **last**, and only with characterization
tests pinning its merge precedence first: which field wins when both old and new are
non-blank, what happens on each of the three dedup keys, and the tag union. Write those
tests, confirm they pass against the *current* behaviour, then refactor and confirm they
still pass. `ResearchRun.run()` and `VisualController.create()` can go earlier; they are
long but their steps are already sequential and separable.

Also in scope for stage 4, from plan 004's note: `benchmarks.py` and `pipeline.py` carry two
physics engines that disagree on the unknown-RSA default (`benchmarks.py:144` returns ddG
0.0, while `:159,176,200` treat unknown RSA as fully buried). Reconcile them or document why
they differ.

## Scope

**In scope:** the files named above, one stage at a time.

**Out of scope:**
- Introducing a database. The JSON-file choice is deliberate (`README.md`) and a store
  abstraction (stage 2) is the prerequisite for ever revisiting it, not a substitute.
- Changing any HTTP contract, response shape or route. `agent-workspace.js`, `library.js`
  and the templates consume these directly and there are no front-end tests.
- The compressed code style. Splitting a 1,603-character line into methods is not licence to
  reformat the file; keep the house style.
- Anything plans 001–018 own. Several touch these same files — **land them all first** or
  expect conflicts in `WorkspaceService`, `LibraryController` and `AgentWorkspaceController`.

## Done criteria

Per stage, not for the plan as a whole. For every stage:

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures, count not lower than before
python3 tools/run_regressions.py; echo $?   # => 0
```

Stage-specific:

```bash
# Stage 1:
grep -rn 'System.err.println' --include='*.java' src/main/java | wc -l    # => 0
grep -rn 'ignored' --include='*.java' src/main/java | wc -l
# => lower than 29, and every survivor has a comment on the same or preceding line
test -f src/main/resources/templates/error.html && echo error-page-present

# Stage 3:
grep -c 'Files.write\|Files.createDirectories' src/main/java/dev/litreview/web/VisualController.java  # => 0
grep -c 'Executors.new' src/main/java/dev/litreview/web/LibraryController.java                        # => 0

# Stage 4:
awk '{if(length($0)>700)print FILENAME":"NR" = "length($0)" chars"}' \
  src/main/java/dev/litreview/service/WorkspaceService.java    # => no output
```

And for every stage, the invariant that makes a refactor a refactor:

```bash
# Capture before and after, with a populated library:
curl -s http://127.0.0.1:8080/api/library -o /tmp/before.json
# ... refactor, restart ...
curl -s http://127.0.0.1:8080/api/library -o /tmp/after.json
python3 -c "
import json
assert json.load(open('/tmp/before.json'))==json.load(open('/tmp/after.json')), 'response changed'
print('library response identical')
"
```

Repeat for `/api/agent/sessions/{id}` and any endpoint the stage touches.

## Test plan

Stage 4's characterization tests for `importPapers` are the only genuinely new testing work,
and they must be written **before** the refactor and pass against current behaviour. Cases:

1. `prefersTheIncomingValueWhenBothAreNonBlank` — for each of the eight merged fields.
2. `backfillsFromTheStoredPaperWhenTheIncomingFieldIsBlank` — the same eight.
3. `matchesAnExistingPaperByIdThenZoteroKeyThenDoi` — all three keys, and the precedence
   between them.
4. `unionsTagsWithoutDuplicating`.
5. `recountsExtractionsAfterTheMerge`.
6. `blanksEvidenceThatIsNotInTheStoredSourceText` — note plan 011 changes which corpus this
   uses; write it against whatever is true when you start, and say which.
7. `movesThePaperToTheEndOfTheLibrary` — pin the current reordering side effect so the
   refactor cannot change it silently. If the owner would rather fix it, that is a separate
   change with a separate decision.

Follow the house pattern: read `ProteinProjectControllerTest` and `WorkpadAnalysisTest`
first. Plain JUnit 5, static `Assertions.*`, `@TempDir`, constructor injection, hand-written
fakes, **no Mockito or AssertJ**, package-private, sentence-style names, compressed style.

For stages 1–3, the before/after response comparison is the test. Say in each stage's report
which endpoints you compared.

## Maintenance note

- Stage 2's persistence seam is the one piece with compounding value: `AiUsageGuard`,
  `StructureService` and the two write-only sinks each have their own crash-safety story
  today, and plan 006 had to fix one of them in isolation. After stage 2 there is one place
  to fix.
- `ProteinProjectController` is the best first mover in stage 2 precisely because it already
  has tests. That is worth remembering as a general rule here: the tested corner is where a
  refactor should start, not where it should finish.
- Watch in review: a stage that changes a response shape "while in there". The front end has
  no tests and will break silently.
- `data/` retention is still unbounded after all four stages — 20 `extraction-runs`, 9
  `agent-runs`, 6 `design-runs`, 2.9 MB of `visuals` and growing. Stage 2 makes a retention
  policy implementable; it does not implement one.

## If something unexpected is true, stop

- **If plan 017 has not landed, stop.** Refactoring untested library-merge code is the one
  thing in this whole audit most likely to lose a researcher's data.
- If a characterization test for `importPapers` fails against *current* behaviour, you have
  found a bug. Report it as a new finding and do not refactor around it.
- If any before/after response comparison differs, revert that stage and find the
  difference. A refactor that changes a response is not a refactor.
- If a stage's diff grows past roughly one reviewable sitting, split it further and say so.
  The whole premise of this plan is that four separate reviews beat one unreviewable one.
