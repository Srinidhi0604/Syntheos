# 024 — An interrupted research run must be reported as failed, not left running forever

Written against commit `ae2d4f8` (branch `main`). Check with:

```bash
git rev-parse --short HEAD   # expect ae2d4f8
```

If HEAD is not `ae2d4f8`, re-read every excerpt below against the working tree before
changing anything. If an excerpt no longer matches, **STOP and report back** rather than
guessing which way the code moved.

This plan is self-contained. It does not depend on any other plan, and no other plan
depends on it. It may run in any order, or in parallel with plans 021–023 and 025.

---

## Why it matters

A research run executes on an in-memory single-thread executor. Its progress is written to
`data/workspace.json` as it goes — but the work itself lives only in that thread. Restart
the app mid-run and the thread is gone while the saved session keeps the phase it had
reached. Nothing ever notices.

The session is then permanently wedged:

* Its `phase` stays `queued`, `searching`, `reading` or `drafting` forever. No code path
  will ever set it to `complete` or `failed`.
* The browser polls it **every 2.5 seconds, indefinitely**, because the poll's stop
  condition is `['complete','failed'].includes(phaseOf(session))`.
* Gap finding is permanently refused for that session: `startGaps` throws *"Gap finding is
  already running for this session."* whenever `gapStatus` is stuck at `queued` or
  `running`, and nothing resets it.

Concretely, the wrong behaviour a user would see:

* A researcher asks a deep-mode question. The run reaches the extraction stage. The
  computer sleeps, or the app is restarted to pick up a new API key.
* They reopen the page. The run shows a spinner and the step list frozen at *"Extract
  data"* — "running" — with no error and no end.
* It never finishes, never fails and never clears. Their browser tab fires a request every
  2.5 s at a run that no longer exists, for as long as the tab is open.
* They cannot even ask for gaps on it, nor is there any button that resets it. The only way
  out is to ask the question again, and the dead run stays in the sidebar.

The pattern for fixing this already exists in this codebase, one package over, for
handwritten notes — see `NotesService.resume()` below. Research runs simply never got one.

---

## Current state

### There is no recovery hook at all

```bash
grep -n "PostConstruct" src/main/java/dev/litreview/research/ResearchRun.java
```

returns nothing (exit status 1). Confirm that before you start.

### `src/main/java/dev/litreview/research/ResearchRun.java` lines 39–45 — the executor

```java
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "research-run");
        t.setDaemon(true);
        return t;
    });
```

A daemon thread on an in-memory executor. Nothing about it survives a restart.

### `src/main/java/dev/litreview/research/ResearchRun.java` lines 106–109 — how work is queued

```java
    /** Only runs from notes have an owner, and those use Agnes for every model call. */
    private void submit(AgentSession session, Runnable work) {
        worker.submit(session.owner.isBlank() ? work : () -> AiProvider.with(AiProvider.notesAgnes(), work));
    }
```

### The phases a run passes through

```bash
grep -n 'phase(id, "' src/main/java/dev/litreview/research/ResearchRun.java
```

```
148:            phase(id, "reading");
173:        phase(id, "searching");
218:        phase(id, "complete");
296:            phase(id, "drafting");
334:            phase(id, "complete");
```

plus `session.phase` starting at `"queued"`
(`src/main/java/dev/litreview/model/WorkspaceState.java:55`), `s.phase="reading"` set by
`regenerate()` (`ResearchRun.java:264`), and `s.phase = "failed"` set only by `fail()`.

So the **terminal** phases are `complete` and `failed`. Everything else —
`queued`, `searching`, `reading`, `drafting` — means "a thread is working on it", which
after a restart is false.

### `src/main/java/dev/litreview/research/ResearchRun.java` lines 339–345 — how a live failure is reported

```java
    private void fail(String id,Exception e) {
            workspace.updateSession(id, s -> {
                s.steps.stream().filter(x -> x.status.equals("running")).forEach(x -> x.status = "failed");
                s.response = "Research failed: " + e.getMessage();
                s.phase = "failed";
            });
    }
```

Note the `"Research failed: "` prefix — the front end keys off it (see below).

### `src/main/java/dev/litreview/research/ResearchRun.java` lines 119–126 — gap finding refuses forever

```java
    /** Queues gap finding for a finished balanced or deep session. Throws IllegalStateException with a user-facing reason otherwise. */
    public void startGaps(String id) {
        AgentSession session = workspace.session(id).orElseThrow(() -> new NoSuchElementException("Session not found"));
        if (!"complete".equals(session.phase)) throw new IllegalStateException("Wait for the research run to finish before finding gaps.");
        if ("fast".equals(session.mode)) throw new IllegalStateException("Fast runs make no model calls. Ask in Balanced or Deep mode to find gaps.");
        if (session.sources.isEmpty()) throw new IllegalStateException("This run has no sources to look for gaps in.");
        if (Set.of("queued", "running").contains(session.gapStatus)) throw new IllegalStateException("Gap finding is already running for this session.");
        workspace.updateSession(id, s -> { s.gapStatus = "queued"; s.gapNote = ""; });
        submit(session, () -> findGaps(id));
    }
```

`gapStatus` is documented at `src/main/java/dev/litreview/model/WorkspaceState.java:64–65`:

```java
        /** none, queued, running, done or failed; gapNote says why it failed or how the gaps were made. */
        public String gapStatus="none", gapNote="";
```

### The browser polls forever — `src/main/resources/static/agent-workspace.js` line 153 (tail)

```js
setInterval(()=>{if(state.session&&(!['complete','failed'].includes(phaseOf(state.session))||gapsPending(state.session)))loadSession(state.session.id).catch(()=>{})},2500);
```

and line 41:

```js
function phaseOf(session){if(!session)return 'queued';if(clean(session.response).startsWith('Research failed:'))return 'failed';if(session.phase==='queued'&&session.response&&!session.response.startsWith('Queued'))return 'complete';return session.phase||'queued'}
```

Two things follow from `phaseOf`:

1. The front end treats a response beginning `Research failed:` as failed **regardless of
   `phase`**. So the recovery must set that prefix, not just the phase, for the error to
   render (`agent-workspace.js:69` appends `session.response` into a `run-error` box).
2. A session stuck at `searching`/`reading`/`drafting` falls through to
   `return session.phase`, which is in neither stop list — hence the endless poll.

### `WorkspaceService` does no recovery either — lines 29–33

```java
    WorkspaceService(DoiService dois,DoiContentService content,LibraryEvents libraryEvents,Path file){this.file=file;this.dois=dois;this.content=content;this.libraryEvents=libraryEvents;try{
        var db=file.resolveSibling(file.getFileName()+".sqlite");
        database=Files.exists(db)||Boolean.parseBoolean(System.getenv("SYNTHEOS_WORKSPACE_DB"))?new WorkspaceDatabase(db,mapper):null;
        state=database!=null?database.load(file):Files.exists(file)?mapper.readValue(file.toFile(),WorkspaceState.class):new WorkspaceState();
    }catch(Exception e){throw new IllegalStateException("Cannot read saved workspace. Preserve workspace.json and its SQLite database before restarting.",e);}}
```

It loads the state verbatim and hands it on.

### The pattern to copy — `src/main/java/dev/litreview/service/NotesService.java` lines 38–41

```java
    /** Picks up what a restart interrupted. */
    @PostConstruct synchronized void resume() {
        for (Note n : all()) if (Set.of("queued", "reading", "waiting").contains(n.status)) schedule(n.id, n.status.equals("waiting") && n.retryAt != null ? Instant.parse(n.retryAt) : Instant.now());
    }
```

Same shape — a `@PostConstruct` that walks the persisted records and settles the ones a
restart interrupted. Note that for notes it *resumes*; this plan deliberately does the
opposite for runs, for the reason below.

---

## The approach to take — one approach, not a menu

**Add a `@PostConstruct` hook on `ResearchRun` that marks every non-terminal run as failed
at startup, with a user-facing reason naming the restart, and resets any pending gap
status.**

**Fail, do not resume. This is the decision; do not revisit it.** A note's reading is
idempotent — the pages are on disk, the reader can simply be asked again, which is why
`NotesService.resume()` re-queues. A research run is not. Half its state lives in the
`AgentSession` on disk and half lived in the dead thread's local variables: the gathered
pool, the screening decisions in flight, the partially built report. There is no
resumption point to restart from, and re-running from the start would silently spend a
second round of model calls on a question the researcher may no longer want answered.
Telling them plainly that the run stopped and letting them ask again is both honest and
cheap.

The reason string **must** begin `Research failed: ` so the front end's `phaseOf` renders
it as a failure and stops polling.

---

## Steps

### Step 1 — confirm there is no existing hook

```bash
grep -n "PostConstruct" src/main/java/dev/litreview/research/ResearchRun.java
```

Expected: no output, exit status 1. If it prints a line, a hook already exists — **STOP and
report back**.

### Step 2 — add the recovery hook

Edit `src/main/java/dev/litreview/research/ResearchRun.java`.

Add the import beside the existing ones (the file imports `org.springframework...`
annotations already):

```java
import jakarta.annotation.PostConstruct;
```

Add the method directly after `submit(...)` (currently ending at line 109), so it sits
beside the thing it is compensating for:

```java
    /** A restart kills the worker, and a run's half-built state lived only in that thread: there is nothing to resume, so an unfinished run is reported as stopped rather than left polling forever. Notes do the opposite in NotesService.resume(), because a note's pages are still on disk. */
    @PostConstruct public void recover() {
        for (AgentSession stale : workspace.state().sessions) {
            if (!Set.of("complete", "failed").contains(stale.phase)) workspace.updateSession(stale.id, s -> {
                s.steps.stream().filter(x -> Set.of("running", "queued").contains(x.status)).forEach(x -> x.status = "failed");
                s.response = "Research failed: the app restarted while this run was still working, so it stopped. Ask the question again to run it.";
                s.phase = "failed";
            });
            if (Set.of("queued", "running").contains(stale.gapStatus)) workspace.updateSession(stale.id, s -> {
                s.gapStatus = "failed";
                s.gapNote = "Gap finding stopped because the app restarted. Find gaps again.";
            });
        }
    }
```

Points to get right:

* **Iterate the snapshot, mutate through `updateSession`.** `workspace.state()` returns a
  Jackson deep copy (`WorkspaceService.java:34`), so writing to `stale` directly would
  change nothing. `updateSession` (`WorkspaceService.java:188`) is the only way in, and it
  takes the service's monitor.
* **Both checks run for the same session.** A run interrupted during gap finding is
  `complete` with `gapStatus = "running"` — the first `if` skips it, the second fixes it.
  Do not make them `else if`.
* **Do not call `workspace.flush()`.** It is package-private in `dev.litreview.service` and
  unreachable from `dev.litreview.research`. `updateSession` calls `saveSoon()`, which
  writes within `FLUSH_DELAY_MS` (300 ms) and is also flushed on shutdown by
  `WorkspaceService.shutdown()`. That is sufficient.
* **`Set` is already imported** via `import java.util.*;` at line 13. Do not add another
  import for it.
* `RunReport.Step.status` defaults to `"pending"`
  (`src/main/java/dev/litreview/model/RunReport.java:12`); only `running` and `queued` steps
  are marked failed, so steps that never started stay `pending`.

Style: `ResearchRun.java` is the newer, more conventionally formatted code in this repo —
four-space indent, spaces around `=`, javadoc on non-obvious methods explaining **why**.
Match `submit(...)` and `fail(...)` immediately around it. The javadoc line is long by
design; this file already has long explanatory javadoc (see lines 19–24 and 65–66). Do not
rewrap the rest of the file.

Verify it compiles:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 3 — add the test

Create `src/test/java/dev/litreview/service/ResearchRunRecoveryTest.java`, in package
`dev.litreview.service`.

**Why that package and not `dev.litreview.research`.** The test needs the four-argument
`WorkspaceService(DoiService, DoiContentService, LibraryEvents, Path)` constructor so it can
write its state into a `@TempDir` instead of the repository's real `data/workspace.json`.
That constructor is package-private in `dev.litreview.service`
(`WorkspaceService.java:30`), and `WorkspaceServiceTest.java:17` and
`NotesServiceTest.java:26` both use it. `ResearchRun` and its four-argument test
constructor are public, so a test in the service package can reach them — which is why
`recover()` is declared `public` in Step 2. Do **not** widen `WorkspaceService`'s
constructor visibility, and do not write test state into `data/`.

Imitate `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` for the `@TempDir`
setup and for asserting through a fresh read of the session, and
`src/test/java/dev/litreview/research/VerdictJudgeTest.java` for style (JUnit 5, dense,
behaviour-named methods written as sentences).

```java
package dev.litreview.service;

import dev.litreview.model.RunReport;
import dev.litreview.model.WorkspaceState;
import dev.litreview.research.ResearchRun;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import static org.junit.jupiter.api.Assertions.*;

/** A restart leaves no worker thread behind, so a run that was still working must be settled at startup. */
class ResearchRunRecoveryTest {
    @TempDir Path dir;
    private static WorkspaceState.AgentSession session(String phase,String gapStatus){var s=new WorkspaceState.AgentSession();s.phase=phase;s.gapStatus=gapStatus;s.response="Queued — collecting evidence";var step=new RunReport.Step("extract","Extract data");step.status="running";s.steps.add(step);return s;}
    private static WorkspaceState.AgentSession finished(String gapStatus){var s=session("complete",gapStatus);s.response="Here is the answer.";s.steps.get(0).status="done";return s;}

    @Test void aRestartMarksAnUnfinishedRunAsFailedInsteadOfLeavingItPolling(){
        var workspace=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));
        var stopped=session("reading","none");var done=finished("done");var gapping=finished("running");
        workspace.addSession(stopped);workspace.addSession(done);workspace.addSession(gapping);
        new ResearchRun(workspace,q->null,(s,u,n,schema,max)->"",null).recover();
        var after=workspace.session(stopped.id).orElseThrow();
        assertEquals("failed",after.phase);
        assertTrue(after.response.startsWith("Research failed:"),"the front end reads this prefix: "+after.response);
        assertTrue(after.response.contains("restarted"));
        assertEquals("failed",after.steps.get(0).status);
        var untouched=workspace.session(done.id).orElseThrow();
        assertEquals("complete",untouched.phase);assertEquals("Here is the answer.",untouched.response);assertEquals("done",untouched.steps.get(0).status);
        var gaps=workspace.session(gapping.id).orElseThrow();
        assertEquals("complete",gaps.phase,"a finished run stays finished");assertEquals("failed",gaps.gapStatus);assertTrue(gaps.gapNote.contains("restarted"));
    }
}
```

Why each piece is there, so you can repair it if a detail is off rather than guessing:

* `new ResearchRun(workspace, q -> null, (s,u,n,schema,max) -> "", null)` uses the public
  four-argument test constructor at `ResearchRun.java:52`. `recover()` never searches and
  never calls the model, so a `PaperSearch` returning `null` and a `Model` returning `""`
  are fine. The `LlmExtractionService` may be `null` — `PaperAnalysis`'s constructor only
  assigns it (`PaperAnalysis.java:14`).
* `recover()` is called directly. `@PostConstruct` is a Spring concern; the test exercises
  the method, not the container.
* `new WorkspaceService(null, null, new LibraryEvents(), dir.resolve("workspace.json"))`
  matches `WorkspaceServiceTest.java:17` exactly, including the two `null`s — nothing in
  this test resolves a DOI or fetches content.
* The three sessions cover all three cases in one test: a stopped run, a finished run that
  must be left alone, and a finished run whose gap finding was interrupted.
* Assertions read the sessions back through `workspace.session(id)` rather than inspecting
  the objects that were added, because `state()` and `session()` both hand out Jackson deep
  copies — reading the originals would prove nothing about what was persisted.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=ResearchRunRecoveryTest
```

Expected: `Tests run: 1, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Sanity-check that the test catches the bug: temporarily comment out the body of `recover()`,
re-run, and confirm it **fails** on `assertEquals("failed", after.phase)`. Then restore it.
Do not commit the commented-out state.

### Step 4 — prove nothing else moved

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B clean package
python3 tools/run_regressions.py
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```

`./mvnw -B clean package` must come first: `tools/run_regressions.py` reads
`target/literature-review-0.1.0.jar` to build its classpath and fails without it.

`tools/ResearchRunCheck.java` (run inside `run_regressions.py`) constructs `ResearchRun`
with `new ResearchRun(workspace, search, fake, llm)` at line 80 and drives real runs. It
runs **outside Spring**, so `@PostConstruct` is never invoked there and the check should be
unaffected. If it fails, **STOP and report back** — something about `recover()` is running
when it should not.

Also start the app once by hand if you can, and confirm the log shows no error at startup
and that a previously-stuck session now reads as failed. If you cannot start the app, say so
in your report rather than claiming it was checked.

---

## Scope boundaries

**You may touch only these files:**

* `src/main/java/dev/litreview/research/ResearchRun.java`
* `src/test/java/dev/litreview/service/ResearchRunRecoveryTest.java` (new)

**Do not touch:**

* `src/main/java/dev/litreview/service/WorkspaceService.java` — do not add a recovery pass
  to its constructor, do not widen `flush()`, do not add a new mutator.
* `src/main/java/dev/litreview/model/WorkspaceState.java` — no new field is needed; `phase`
  and `gapStatus` already carry everything.
* `src/main/resources/static/agent-workspace.js` — the poll's stop condition and `phaseOf`
  are already correct once the phase is terminal. If you think the front end needs a change,
  **STOP and report back**.
* `src/main/java/dev/litreview/service/NotesService.java` — it is the exemplar to copy from,
  not a file to edit.
* `tools/ResearchRunCheck.java`.

**Do not:**

* Resume interrupted runs, re-queue them, or add a "retry this run" endpoint. The decision
  is to fail them. A retry button is a reasonable follow-up and is **out of scope here**.
* Add a heartbeat, a lease, a process id, or a last-seen timestamp to detect staleness more
  precisely. At startup, by construction, no run is in flight — a non-terminal phase is
  proof enough.
* Persist the executor's queue.
* Refactor `ResearchRun.java`'s run pipeline, the `submit`/`phase`/`step`/`fail` helpers, or
  the constructor chain.
* Reformat the file or rewrap its lines.
* Fix any of the other four findings in this round (the verdict printing "none contradict
  it" while a counter-claim went unverified, private note runs leaking through the protein
  evidence routes, a Word upload losing its typed text on a second read, or both strong page
  readers hitting their cap). Each has its own plan.

---

## Done criteria

All of these must hold, checked by running the command:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B clean package
```
→ `BUILD SUCCESS`.

```bash
./mvnw -B test
```
→ `Tests run: 145, Failures: 0, Errors: 0` across 28 test classes (144 tests in 27 classes
before this plan, plus the 1 test in the 1 new class added here), and `BUILD SUCCESS`.

```bash
./mvnw -B test -Dtest=ResearchRunRecoveryTest
```
→ `Tests run: 1, Failures: 0, Errors: 0`.

```bash
python3 tools/run_regressions.py
```
→ exit status 0.

```bash
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```
→ exit status 0, no `fail` lines.

```bash
grep -c "PostConstruct" src/main/java/dev/litreview/research/ResearchRun.java
```
→ `2` (the import and the annotation).

```bash
grep -n 'Research failed: the app restarted' src/main/java/dev/litreview/research/ResearchRun.java
```
→ exactly one match. The `Research failed: ` prefix is what `agent-workspace.js:41` keys on.

```bash
git diff --stat && git status --porcelain
```
→ exactly one modified file and one new test file, both listed under "You may touch only
these files".

---

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aRestartMarksAnUnfinishedRunAsFailedInsteadOfLeavingItPolling` | `src/test/java/dev/litreview/service/ResearchRunRecoveryTest.java` (new) | `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` for the `@TempDir` + four-argument `WorkspaceService` setup and for asserting through a re-read of the session; `src/test/java/dev/litreview/research/VerdictJudgeTest.java` for style |

Existing checks that must keep passing unchanged:

* `tools/ResearchRunCheck.java`, run by `python3 tools/run_regressions.py` — it drives real
  fast and deep runs end to end and asserts `"complete".equals(...phase)` and that all four
  steps finish. `recover()` must not run there (no Spring container), and must never touch a
  `complete` session even if it did.
* `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` — pins `updateSession`'s
  coalescing behaviour and the 300 ms flush. `recover()` relies on that flush rather than
  calling `save()` itself.
* `src/test/java/dev/litreview/web/NotesPrivacyTest.java` and
  `src/test/java/dev/litreview/service/NotesServiceTest.java` — unaffected, but they pin the
  notes `resume()` pattern this plan is deliberately diverging from.

---

## Maintenance note

What interacts with this later:

* **Any new phase name.** `recover()` decides by exclusion — anything that is not
  `complete` or `failed` is treated as interrupted. Add a new *terminal* phase (a
  "cancelled", say) and it must be added to that `Set.of(...)` or every cancelled run will
  be rewritten as failed on the next startup. Conversely, a new *working* phase needs no
  change. The `grep -n 'phase(id, "'` command in "Current state" is how to re-enumerate them.
* **Any new `gapStatus` value.** Same reasoning: the pending set is `queued`/`running`.
* **Running more than one app instance against the same `data/` directory.** This hook
  assumes "startup implies nothing is in flight". Two instances sharing a workspace would
  break that assumption, and one starting up would kill the other's live runs. The project
  is documented as a local single-user prototype, so this is sound today — but it is the
  assumption to re-examine first if that ever changes.
* **A "run it again" button.** The reason string tells the researcher to ask the question
  again by hand. A button that re-submits the same question is the natural follow-up and is
  deliberately not in this plan.

What a reviewer should watch for:

* That `complete` and `failed` sessions are untouched — including their `response`, which
  holds the actual answer. Overwriting a finished run's `response` with a failure string
  would destroy the result.
* That the reason string still starts with `Research failed: `. Without that exact prefix
  `agent-workspace.js:41` will not classify it as failed and the endless poll comes back,
  even though `phase` is right.
* That the gap reset is a separate `if`, not an `else if`.
* That `recover()` mutates through `workspace.updateSession` and never writes to the
  snapshot returned by `workspace.state()`.

---

## Escape hatches

**STOP and report back, rather than improvising, if:**

* `git rev-parse --short HEAD` is not `ae2d4f8` and any excerpt above no longer matches the
  file.
* `grep -n "PostConstruct" src/main/java/dev/litreview/research/ResearchRun.java` already
  prints something.
* `tools/ResearchRunCheck.java` fails after your change — `recover()` would then be running
  outside Spring, or touching sessions it should not.
* The four-argument `WorkspaceService` constructor is not reachable from the test, or
  `ResearchRun`'s four-argument constructor is not public. Do not widen either one's
  visibility to make the test compile — report instead.
* Spring reports a circular dependency or a `@PostConstruct` ordering problem at startup —
  `ResearchRun` depends on `WorkspaceService`, so the workspace should be fully constructed
  first, but if the container disagrees, say so rather than reaching for `@DependsOn` or
  `ApplicationRunner` on your own.
* You conclude interrupted runs should be *resumed* rather than failed. That reverses this
  plan's central decision; say so rather than implementing it.
