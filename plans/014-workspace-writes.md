# 014 — Workspace write amplification and unbounded session growth

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 4 · **Effort:** M · **Risk:** medium · **Confidence:** HIGH

## Why this matters

`README.md` already notes that reads deep-copy the whole state. This plan is about the
**write** path, which is not documented, and about the growth that makes both worse.

### (a) ~27 full rewrites of a 1.9 MB file per research run

`WorkspaceService.java:27` — every mutation rewrites everything:

```java
private synchronized void save(){try{Files.createDirectories(file.getParent());Path temp=file.resolveSibling("workspace.json.tmp");mapper.writerWithDefaultPrettyPrinter().writeValue(temp.toFile(),state);try{Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}catch(AtomicMoveNotSupportedException unsupported){Files.move(temp,file,StandardCopyOption.REPLACE_EXISTING);}}catch(Exception e){throw new IllegalStateException("Cannot save workspace",e);}try{libraryEvents.changed();}catch(Exception ignored){}}
```

(The atomicity and the throw-on-failure here are *correct* and are the model plan 006
copies. Do not weaken them.)

`updateSession` calls `save()` on every change (`:88`). Counting one balanced run in
`ResearchRun`: 8 `step()` + 4 `phase()` + 4 direct `updateSession` (lines 133, 191, 239,
268) + up to 12 `setInsightsIfMissing` calls in the loop at `:235-238`, each of which also
saves (`WorkspaceService.java:92`). That is ~27 full pretty-printed serialisations plus 27
atomic renames of a 1.9 MB file — roughly 51 MB written per question, today, with an
**empty** library. Each also fans out an SSE broadcast and holds the monitor that all 30
`state()` call sites need.

### (b) The SSE broadcast runs while holding the lock

`libraryEvents.changed()` is invoked from inside `synchronized save()`, and
`LibraryEvents.java:21-26` writes to each emitter:

```java
public void changed() {
  for (SseEmitter emitter : listeners) {
    try { emitter.send(SseEmitter.event().name("changed").data("updated")); }
    catch (Exception ex) { listeners.remove(emitter); }
```

`SseEmitter.send` writes through the container's blocking output. A client that has stopped
reading — sleeping laptop, stalled proxy — blocks that write until the socket buffer fills,
and for that whole time every read and write of the workspace blocks behind it, because
`state()`, `add`, `importPapers` and every mutator are `synchronized` on the same object.
With 4 import workers plus the extraction worker plus request threads, one stalled browser
tab can stall the app.

Secondary: the catch removes the emitter but never calls `complete()` or
`completeWithError()`, so the container holds that async request open until the 30-minute
timeout at `LibraryEvents.java:12`.

### (c) Sessions embed full `Paper` copies three times and are never pruned

`WorkspaceState.java:54,60,66` — `AgentSession` holds `List<Paper> screenedPapers`,
`List<Paper> sources`, and `List<RunReport.Candidate> candidates`. `ResearchRun` fills them
at `:136-137`, then writes `sources` twice more at `:198` and `:242`. `copy()` (`:328-330`)
is `mapper.convertValue(p, Paper.class)` per paper — a full round trip including `fullText`.

Measured from the live file: ~130–195 KB per session (131916, 148354, 175796, 164106,
193583 bytes) with 50–60 candidates and 12 sources and **no `fullText` present**. With PDF
full text attached each session would be megabytes.

`addSession` (`:86`) only ever prepends; nothing trims. Contrast the search history, which
*is* capped — `HISTORY_LIMIT=100` applied at `:32-34`. Sessions have no cap, no archive, no
eviction.

## Scope

**In scope:** `service/WorkspaceService.java` (`save`, `updateSession`, `addSession`),
`service/LibraryEvents.java`, `model/WorkspaceState.java` (a retention constant).

**Out of scope:**
- `state()`'s deep-copy-on-read. Documented as known; plan 013 removes the worst call site.
- Moving sessions into separate files, or introducing a database. That is plan 019's
  persistence abstraction and a much larger change.
- `ResearchRun`'s step/phase granularity. The run should keep reporting progress at the
  same resolution; only the *persistence* of each report changes.
- `copy()`'s Jackson round-trip mechanism.

## Steps

### 1. Get the SSE broadcast off the lock — do this first, it is the cheapest and safest

Move `libraryEvents.changed()` outside `save()`'s `synchronized` scope. `save()` is private
and called from many `synchronized` public methods, so the clean fix is to have `save()`
record that a notification is due and have the public entry points fire it after releasing
the monitor — or simply dispatch the broadcast to a single-thread executor so the caller
never blocks on a socket write.

Prefer the executor: it is a small, local change and it also fixes the stalled-client case,
not just the lock scoping.

While in `LibraryEvents`, call `completeWithError(ex)` (or `complete()`) on an emitter
before removing it, so the container releases the async request instead of holding it to
the 30-minute timeout.

### 2. Coalesce writes behind a dirty flag

Give `WorkspaceService` a debounced writer: mutators mark the state dirty and a
single-thread scheduled flusher persists at most every N milliseconds (250–500 ms is
ample for a progress-reporting UI), plus an immediate flush on a few explicit points.

Non-negotiables, because this is where a debounce goes wrong:
- **Flush synchronously before any method returns a value the caller will treat as
  durable** — `add`, `importPapers`, `mergePapers`, `removeSession`, `recordDuplicateDecision`.
  A user action that reports success must have hit the disk.
- **Flush on shutdown.** Register a `@PreDestroy` (or Spring lifecycle) flush. Without it,
  a clean stop loses up to N ms of progress — and `ResearchRun`'s worker is a daemon
  thread, so this is reachable.
- **Keep `save()`'s atomic temp-and-rename and its throw-on-failure exactly as they are.**
  The debounce changes *when* a write happens, never *how*.
- The flusher must take the same monitor as the mutators. Do not introduce a second lock.

High-frequency progress reporting — `step()` and `phase()` — is what the debounce is for,
and those are precisely the calls where losing the last few hundred milliseconds costs
nothing.

### 3. Cap session retention

Apply the pattern the search history already uses. In `addSession`, trim the oldest
sessions beyond a limit:

```java
public static final int SESSION_LIMIT=100;   // mirrors HISTORY_LIMIT
```

Two cautions:
- **`regenerate` depends on index alignment** between `screenedPapers` and `decisions`
  (`ResearchRun.java:209-211`). Trimming whole sessions is safe; never trim *within* a
  session's lists.
- Deleting a researcher's saved runs silently is unkind. Prefer a high limit (100, as with
  history) and say in the report that eviction is now possible. If the owner would rather
  archive than evict, that is a bigger change — note it and stop at the limit.

**ESCAPE HATCH.** If the owner does not want sessions evicted at all, skip step 3 entirely.
Steps 1 and 2 deliver most of the benefit and carry none of that risk.

### 4. Leave the triple-embedding alone, but measure it

Do **not** restructure `AgentSession` to hold paper ids plus a side store in this plan —
that touches `regenerate`, the agent API's response shape, and `agent-workspace.js`. Record
the measurement instead, so plan 019 has a number to work from:

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
python3 -c "
import json
d=json.load(open('data/workspace.json'))
s=d.get('sessions',[])
print('sessions:',len(s),'library:',len(d.get('library',[])))
for x in s[:5]:
    print(' ', len(json.dumps(x)), 'bytes  sources:',len(x.get('sources',[])),
          'screened:',len(x.get('screenedPapers',[])),'candidates:',len(x.get('candidates',[])))
print('total file:', len(json.dumps(d)), 'bytes')
"
```

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# The broadcast is no longer inside the synchronized save():
grep -n 'libraryEvents.changed()' src/main/java/dev/litreview/service/WorkspaceService.java
# => must NOT be on the same line as, or lexically inside, synchronized void save()

# Emitters are completed, not just dropped:
grep -c 'complete' src/main/java/dev/litreview/service/LibraryEvents.java   # => at least 1

# Atomicity preserved:
grep -c 'ATOMIC_MOVE' src/main/java/dev/litreview/service/WorkspaceService.java   # => 1
grep -c 'Cannot save workspace' src/main/java/dev/litreview/service/WorkspaceService.java  # => 1

./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
```

`run_regressions.py` matters more than usual here: `RegressionCheck` constructs a
`WorkspaceService` and asserts a **reload** from disk, which is exactly what a debounce can
break. If it passes, durability survived.

Then the measurement that justifies the plan — count writes during one run:

```bash
# Before and after, with a research run in flight:
#   macOS:  sudo fs_usage -w -f filesys | grep workspace.json
#   or simply:  watch -n1 'stat -f "%m %z" data/workspace.json'
# Record the number of distinct modification times during one balanced run.
# Expected: ~27 before, a small single-digit number after.
```

And durability by hand, because no automated test covers it:

```
# Start a run, let it reach "reading", kill the app with Ctrl-C (a clean shutdown),
# restart, and confirm the session is still listed with its phase.
# Then repeat with kill -9 and record what was lost — that loss is the debounce window
# and must be stated in the report.
```

## Test plan

Add `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` if `WorkspaceService`
can be constructed without a Spring context — it takes collaborators, so check first; if it
cannot, say so rather than adding `spring-boot-starter-test` here (that is plan 017).

Follow the house pattern: read
`src/test/java/dev/litreview/web/ProteinProjectControllerTest.java` first — it is the
closest model, using `@TempDir Path dir` and re-instantiating the object under test to prove
a round-trip survived. Plain JUnit 5, static `Assertions.*`, package-private,
sentence-style names, compressed formatting, no mock library.

Cases:
1. `flushesBeforeReturningFromADurableMutation` — call `add`/`importPapers`, immediately
   re-read the file from disk, assert the change is there **without** waiting for the
   debounce. This is the regression test for step 2's most dangerous failure mode.
2. `coalescesRapidProgressUpdates` — call `updateSession` many times in a tight loop, assert
   the file's modification count is far below the call count. Assert on *writes*, not on
   elapsed time, or it will flake.
3. `flushesOnShutdown` — mark dirty, invoke the lifecycle hook, assert the file is current.
4. `keepsTheNewestSessionsWhenTrimming` — add `SESSION_LIMIT + 5`, assert the oldest five
   are gone and the newest are intact, in order.
5. `stillWritesAtomically` — assert no `workspace.json.tmp` remains after a flush and the
   file parses.

Do not write a test that sleeps for the debounce interval and asserts a timing. Expose the
flusher so a test can trigger it deterministically.

## Maintenance note

- Step 2 trades durability for throughput. The size of that trade is the debounce interval,
  and it must stay written down next to the constant — a future "let's make it 5 seconds"
  silently widens the data-loss window.
- `RegressionCheck`'s reload assertion is now load-bearing for durability. If anyone
  weakens it, this plan's main risk goes unguarded.
- The triple-embedding from step 4 is still there and still grows unboundedly in *size*
  even with a session count cap, because one session with full-text PDFs can be megabytes.
  A count limit is not a size limit. Plan 019.
- Watch in review: a new mutator that marks dirty but is semantically durable, and any
  second lock.

## If something unexpected is true, stop

- If `RegressionCheck` fails after step 2, stop and report. It means a durable mutation is
  not flushing, which is worse than the write amplification this plan set out to fix.
- If moving the broadcast off the lock changes the order clients observe events in — e.g.
  a client sees "changed" before the write lands — report it. Firing after the flush is the
  correct order; firing before is a new bug.
- If `kill -9` mid-run loses a whole session rather than a few hundred milliseconds of
  progress, the debounce is not flushing on `addSession`. That must be immediate.
