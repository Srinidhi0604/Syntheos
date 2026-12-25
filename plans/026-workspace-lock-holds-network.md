# 026 — Network calls must not run while the global workspace lock is held

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** L · **Risk of the change:** medium-high · **Confidence in the finding:** HIGH
- **Fix first.** This is the highest-impact finding of this wave.

## Why this matters

`WorkspaceService` guards its whole state with the object monitor — every mutator and
`state()` itself are `synchronized`. Three methods make live HTTP calls *while holding
that monitor*. While any of those calls is in flight, nothing else in the application can
touch the workspace: every page load (each controller calls `workspace.state()`), every
notes poll, and every research-run progress write blocks on the same monitor.

What a user sees: they add a DOI, Crossref is slow, and for the next 20 seconds the
Library page, the Notes page and the agent's progress bar all hang. Worse, the hourly
scheduler runs *every due routine in turn* inside one synchronized method — with several
routines due after the machine has been off, the whole UI is frozen for minutes with no
indication why.

## Current state

All excerpts below are from `src/main/java/dev/litreview/service/WorkspaceService.java`
at `ae2d4f8`. Line numbers are as of that commit; re-check them before editing.

**1. `add` — lines 55–62.** Two HTTP calls (`dois.fetch`, `content.enrich`) inside the lock:

```java
    public synchronized boolean add(String doi) {
        if(doi==null||doi.isBlank())return false;
        String wanted=DoiService.normalise(doi);
        if(wanted.isEmpty()||!DoiService.isDoi(doi))return false;
        for(Paper p:state.library)if(DoiService.normalise(p.getDoi()).equals(wanted))return false;
        List<Paper> found=dois.fetch(DoiService.stripResolver(doi));if(found.isEmpty())return false;
        Paper p=found.get(0);content.enrich(p);state.library.add(p);save();return true;
    }
```

**2. `runRoutine` — line 184.** `search(r.query)` reaches a live literature search:

```java
    public synchronized void runRoutine(String id){state.routines.stream().filter(r->r.id.equals(id)).findFirst().ifPresent(r->{List<Paper> results=search(r.query);int added=0;for(Paper p:results){if(state.library.stream().noneMatch(old->old.getDoi().equalsIgnoreCase(p.getDoi()))){state.library.add(p);added++;}}r.lastRun=LocalDateTime.now().toString();r.lastResult=results.size()+" papers found; "+added+" new papers saved";save();});}
```

Note carefully: `searchDetailed` (line 54) is **already written correctly** — it calls
`state()`, releases, does the HTTP, then re-takes the lock:

```java
    public LiteratureSearchService.Result searchDetailed(String query){var result=searches.search(query,state().library);synchronized(this){searchMessages=result.messages();state.searches++;save();}return result;}
```

The defect is that `runRoutine` is itself `synchronized`, so when it calls
`search(...)` → `searchDetailed(...)` the calling thread *already holds* the monitor and
the inner `synchronized(this)` is a no-op re-entry. The careful structure of
`searchDetailed` is defeated by its caller. **Do not "fix" `searchDetailed`.**

**3. `scheduledRoutines` — line 201.** `synchronized`, hourly, loops over every routine:

```java
    @Scheduled(fixedDelay=3600000) public synchronized void scheduledRoutines(){for(var r:state.routines){if(!r.enabled)continue;try{LocalDateTime last=r.lastRun.isBlank()?LocalDateTime.MIN:LocalDateTime.parse(r.lastRun);long hours=r.frequency.equals("daily")?24:168;if(Duration.between(last,LocalDateTime.now()).toHours()>=hours)runRoutine(r.id);}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"scheduled routine failed: "+e);}}}
```

**The write path you must not break — lines 36–44:**

```java
    static final long FLUSH_DELAY_MS=300;
    private boolean dirty,flushScheduled;
    private final java.util.concurrent.ScheduledExecutorService flusher=java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r->{Thread t=new Thread(r,"workspace-flush");t.setDaemon(true);return t;});
    private synchronized void saveSoon(){dirty=true;if(!flushScheduled){flushScheduled=true;flusher.schedule(this::flush,FLUSH_DELAY_MS,java.util.concurrent.TimeUnit.MILLISECONDS);}}
    synchronized void flush(){flushScheduled=false;if(dirty)save();}
    @jakarta.annotation.PreDestroy synchronized void shutdown(){flush();flusher.shutdown();}
    private synchronized void save(){try{if(database!=null)database.save(state);else store.write(file,state);}catch(Exception e){throw new IllegalStateException("Cannot save workspace",e);}dirty=false;try{libraryEvents.changed();}catch(Exception ignored){/* a page that cannot be told about the change is not worth failing a save */}}
```

> `save()` serialises the live `state` object. It is declared `synchronized` but every
> real caller is already inside the monitor, so in practice it relies on the caller
> holding it: nothing else may be mutating `state` while Jackson walks it. If you ever
> call `save()` from a thread that is *not* holding the monitor while another thread
> mutates the library, you get a torn or `ConcurrentModificationException`-ing write.
> **Every new code path you introduce must take the monitor before touching `state` or
> calling `save()`/`saveSoon()`.** The comment at line 35 ("a kill -9 can lose this
> much progress") explains why `saveSoon` exists and why durable mutations call `save()`
> directly — keep that distinction.

The helpers that already exist for exactly this pattern (lines 188–195) are what you
should be reaching for; read their comments, they state the rule:

```java
    public synchronized boolean updateSession(String id,java.util.function.Consumer<WorkspaceState.AgentSession> change){for(var s:state.sessions)if(s.id.equals(id)){change.accept(s);saveSoon();return true;}return false;}
    /** Applies a change to the live library copy of a paper, under the lock. Returns false when the paper is no longer in the library: a deleted paper must not come back.
     *  Background workers use this (or updateSession) instead of writing a stale deep copy back through importPapers. */
    public synchronized boolean updatePaper(String id,java.util.function.Consumer<Paper> change){...}
    /** A detached copy of one library paper, for slow work done outside the lock. */
    public synchronized Optional<Paper> paper(String id){...}
```

## Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/service/WorkspaceService.java`
- a new file `src/main/java/dev/litreview/service/RoutineService.java`
- `src/main/java/dev/litreview/web/WorkspaceController.java` (only the two routine
  endpoints, to point them at the new service)
- `src/test/java/dev/litreview/service/WorkspaceServiceTest.java`
- a new test file `src/test/java/dev/litreview/service/RoutineServiceTest.java`

**Do not touch:** any other file. In particular do not change `searchDetailed`,
`LiteratureSearchService`, `DoiService`, `DoiContentService`, `importPapers`,
`mergeFromStored`, `ImportPapersTest`, `CorpusImportService`, `LibraryController`, or
anything under `src/main/resources/`.

**Do not:** reformat `WorkspaceService.java` (it is deliberately dense — several
statements per line, no spaces around `=`; match it), refactor neighbouring methods,
rename anything, or fix any other finding you notice while you are in these files.

## Steps

Run every verification command from the repo root with:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
```

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `Tests run: 144, Failures: 0, Errors: 0` across 27 classes, `BUILD SUCCESS`.
If the baseline is not green, STOP and report — do not build on a red tree.

```bash
python3 tools/run_regressions.py
```

Expected: exits 0.

### Step 1 — audit the lock discipline yourself before changing anything

Read `WorkspaceService.java` end to end and list, in your report, every method that is
`synchronized` and every call it makes out to another class. Then check the three call
sites above still match the excerpts in this plan.

**ESCAPE HATCH (mandatory):** if you find a *fourth* path that makes a network, disk or
other blocking call under the monitor, or if you find that `save()` / `saveSoon()` /
`flush()` are reached from a thread that does not hold the monitor, or that `state` is
read without the monitor anywhere, **STOP and report what you found instead of
improvising a fix.** This plan's shape assumes exactly the three call sites named.

Verification: no code change yet.

```bash
grep -o "synchronized" src/main/java/dev/litreview/service/WorkspaceService.java | wc -l
```

Expected at `ae2d4f8`: `50`. A different number means the file has drifted from this
plan — re-read before continuing.

### Step 2 — `add`: fetch outside the lock, merge under it

Split `add` into a non-synchronized public method that does the duplicate pre-check
under the lock, releases, fetches, then re-takes the lock to re-check and insert.

The re-check matters: between the release and the re-take another thread may have added
the same DOI, so the duplicate test must run **again** inside the second critical
section. Keep the method's contract exactly as it is today — `boolean`, `false` for a
blank/invalid DOI, `false` for an already-present DOI, `false` when the fetch finds
nothing.

Shape (match the file's dense style; add a `WHY` comment, not a `what` comment):

```java
    /** Fetches outside the lock: a slow Crossref call must never block page loads. */
    public boolean add(String doi) {
        if(doi==null||doi.isBlank())return false;
        String wanted=DoiService.normalise(doi);
        if(wanted.isEmpty()||!DoiService.isDoi(doi))return false;
        if(hasDoi(wanted))return false;
        List<Paper> found=dois.fetch(DoiService.stripResolver(doi));if(found.isEmpty())return false;
        Paper p=found.get(0);content.enrich(p);
        synchronized(this){if(hasDoi(wanted))return false;/* added while we were fetching */state.library.add(p);save();return true;}
    }
    private synchronized boolean hasDoi(String normalised){for(Paper p:state.library)if(DoiService.normalise(p.getDoi()).equals(normalised))return true;return false;}
```

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=AddPapersTest,WorkspaceServiceTest,ImportPapersTest
```

Expected: `BUILD SUCCESS`, no failures. (`AddPapersTest` exercises the Add-papers upload
box rather than `WorkspaceService.add` directly, but it constructs a `WorkspaceService`
with a stubbed `DoiService` — if it now fails, your change altered a contract it relies
on. Fix your change, not the test.)

### Step 3 — move routines into their own service

Create `src/main/java/dev/litreview/service/RoutineService.java`, a `@Service` that takes
`WorkspaceService` in its constructor and owns:

- `runRoutine(String id)` — **not** `synchronized`. It must:
  1. read a *copy* of the routine's query under the lock (via `workspace.state()`),
  2. do the search outside the lock with `workspace.searchDetailed(query).papers()`,
  3. re-take the lock once to merge the results and stamp `lastRun`/`lastResult`.
- `scheduledRoutines()` — carries the `@Scheduled(fixedDelay=3600000)` annotation,
  **not** `synchronized`. It reads the due list from a `workspace.state()` copy and then
  calls `runRoutine` per due id, so the lock is released between routines.

For step 3's merge you need a lock-held mutator on `WorkspaceService`. Add one next to
`updatePaper` (line 191), in the same dense style and with a WHY comment:

```java
    /** Applies a change to a stored routine under the lock, so a slow search can run outside it. Returns false when the routine is gone. */
    public synchronized boolean updateRoutine(String id,java.util.function.Consumer<WorkspaceState.ResearchRoutine> change){for(var r:state.routines)if(r.id.equals(id)){change.accept(r);save();return true;}return false;}
    /** Adds papers whose DOI is not in the library yet, under the lock. Returns how many were added. */
    public synchronized int addNewByDoi(List<Paper> papers){int added=0;for(Paper p:papers)if(state.library.stream().noneMatch(old->old.getDoi().equalsIgnoreCase(p.getDoi()))){state.library.add(p);added++;}if(added>0)save();return added;}
```

Then delete `runRoutine` and `scheduledRoutines` from `WorkspaceService`, and remove the
now-unused `import org.springframework.scheduling.annotation.Scheduled;` (line 14) and
`import java.time.Duration;` (line 12) **only if** nothing else in the file still uses
them — check with grep before deleting an import.

Leave `routine(...)` and `toggleRoutine(...)` (lines 182–183) in `WorkspaceService`:
they are plain state mutations with no network call and moving them widens the blast
radius for no gain.

Point the controller at the new service. In
`src/main/java/dev/litreview/web/WorkspaceController.java`, line 44 today reads:

```java
    @PostMapping("/routines/run") public String run(@RequestParam String id){workspace.runRoutine(id);return "redirect:/routines";}
```

The constructor today is, at line 15:

```java
    public WorkspaceController(WorkspaceService workspace,ResearchRun research){this.workspace=workspace;this.research=research;}
```

Add a third parameter `RoutineService routines`, a matching `private final` field beside
the two at lines 13–14, and call `routines.runRoutine(id)` at line 44. Nothing else in
that controller changes — in particular leave line 42 (`/routines/create`) alone; a
separate plan covers the frequency bug there.

For reference, `WorkspaceState.ResearchRoutine` (`src/main/java/dev/litreview/model/WorkspaceState.java`, lines 49–52) is:

```java
    public static class ResearchRoutine {
        public String id=UUID.randomUUID().toString(), name="", query="", frequency="weekly", lastRun="", lastResult="";
        public boolean enabled=true;
    }
```

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `Tests run: 144` (plus any you added), `Failures: 0, Errors: 0`, `BUILD SUCCESS`.

```bash
grep -c "Scheduled" src/main/java/dev/litreview/service/WorkspaceService.java
```

Expected: `0`.

```bash
grep -n "synchronized" src/main/java/dev/litreview/service/RoutineService.java
```

Expected: no output — the new service holds no lock of its own; every critical section
lives in `WorkspaceService`.

### Step 4 — a test that proves the lock is free during a network call

Add to `src/test/java/dev/litreview/service/WorkspaceServiceTest.java`, in its existing
terse style (see `flushesBeforeReturningFromADurableMutation`, line 19, and
`coalescesRapidProgressUpdates`, line 22):

`@Test void aSlowDoiFetchDoesNotBlockPageLoads()` — construct a `WorkspaceService` with a
`DoiService` subclass whose `fetch` blocks on a `CountDownLatch` for up to two seconds,
call `add("10.1/slow")` on another thread, wait until the fetch has started, then assert
from the test thread that `state()` returns **within 500 ms**. Release the latch and
assert the paper landed. Use `java.util.concurrent.CountDownLatch` and
`assertTimeoutPreemptively(Duration.ofMillis(500), () -> w.state())`.

`DoiService.fetch` is already overridden in a test this way — see `AddPapersTest`
line 25, which does `new DoiService(){@Override public List<Paper> fetch(String input){...}}`.
Copy that shape. If it turns out not to be overridable any more, STOP and report rather
than changing `DoiService`'s visibility.

And add `src/test/java/dev/litreview/service/RoutineServiceTest.java`:

`@Test void aDueRoutineReleasesTheLockBetweenRoutines()` — two enabled routines, both
due, and assert `state()` stays responsive while `scheduledRoutines()` runs.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=WorkspaceServiceTest,RoutineServiceTest
```

Expected: `BUILD SUCCESS`. Then confirm the new test actually catches the bug: with the
new tests in place, `git stash` only the `WorkspaceService.add` change and re-run —
`aSlowDoiFetchDoesNotBlockPageLoads` must FAIL. Restore the change afterwards. Report
whether it failed; a test that passes against the old code proves nothing.

### Step 5 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

## Done criteria

All machine-checked:

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, and at least 146 tests run (144 plus the two new ones).
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -c "Scheduled" src/main/java/dev/litreview/service/WorkspaceService.java` → `0`.
4. `grep -c "runRoutine\|scheduledRoutines" src/main/java/dev/litreview/service/WorkspaceService.java` → `0`.
5. `grep -c "synchronized" src/main/java/dev/litreview/service/RoutineService.java` → `0`.
6. `grep -n "public synchronized boolean add" src/main/java/dev/litreview/service/WorkspaceService.java` → no output (`add` is no longer `synchronized`).
7. With the `add` fix reverted, `aSlowDoiFetchDoesNotBlockPageLoads` fails. Reported, not left reverted.
8. `git diff --stat` touches only the files named in **Scope**.

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aSlowDoiFetchDoesNotBlockPageLoads` | `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` | `coalescesRapidProgressUpdates` in the same file — terse, behaviour-named, `@TempDir`, a private `open()` helper |
| `aDueRoutineReleasesTheLockBetweenRoutines` | `src/test/java/dev/litreview/service/RoutineServiceTest.java` (new) | the same file's style |

Both are JUnit 5, method names read as sentences, assertions carry a short message where
the assertion alone is not self-explaining.

## Maintenance note

What interacts with this: anything that adds a new `synchronized` method to
`WorkspaceService` which calls out to a collaborator. The invariant to keep is one line
long — **no blocking I/O inside the monitor** — and it is not enforced by anything but
review. A reviewer should check, for every new `synchronized` method, that it calls only
pure helpers, `save()`, `saveSoon()` and collections, never a `RestClient`, a
`Files.*`, or another service.

The second thing to watch: the fetch-then-merge shape introduces a genuine race window.
Any new "fetch outside, merge inside" method must re-check its precondition inside the
second critical section, as `add` now does. A reviewer should look for the re-check and
reject the change if it is missing — without it, two concurrent adds of the same DOI
both succeed and the library gets a duplicate.

Third: `RoutineService` now carries the `@Scheduled` annotation. If someone later adds a
second `@Scheduled` method to the same bean, Spring's default single-threaded scheduler
serialises them; that is fine here but will not be obvious.
