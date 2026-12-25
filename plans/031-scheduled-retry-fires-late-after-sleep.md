# 031 — A scheduled note retry fires hours late after the Mac sleeps

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** M · **Risk of the change:** low · **Confidence in the finding:** MEDIUM, but the clock behaviour was MEASURED on this machine — see Step 1
- **Step 1 is to confirm the behaviour. If you cannot, scope the plan to the robustness fix only and say so.**

## Why this matters

When the handwriting reader is rate-limited it throws `NoteReader.Later` carrying the
instant it will be available again. The note goes to `waiting`, stores `retryAt`, and a
timer is armed to continue then. The page shows the person that the reading will
continue.

The timer is a **relative delay** on a `ScheduledExecutorService`, and that executor
measures the delay against the JVM's monotonic clock, which on macOS does not advance
while the machine is asleep. Nothing re-checks `retryAt` afterwards: `resume()` runs only
at `@PostConstruct`, i.e. once at startup.

So: a researcher uploads pages in the evening, hits the daily limit, the app says it will
continue just after midnight Pacific, they shut the lid, and in the morning the note is
still `waiting` — the continuation fires roughly eight hours late, whenever the sleep
duration has been made up in running time. The page meanwhile reads as though it is about
to happen. That is the user-visible wrongness: a promise the app displays and does not
keep, silently, with no error anywhere.

## Current state

`src/main/java/dev/litreview/service/NotesService.java` at `ae2d4f8`.

**The executor**, line 30:

```java
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "notes-reader"); t.setDaemon(true); return t; });
```

**The scheduling**, line 154 — a relative millisecond delay:

```java
    private void schedule(String id, Instant at) { worker.schedule(() -> read(id), Math.max(0, Duration.between(Instant.now(), at).toMillis()), TimeUnit.MILLISECONDS); }
```

**Where `retryAt` is stored and the timer armed**, lines 185–189 (inside `read`):

```java
                } else if (later != null && (later.limit || n.attempts < MAX_ATTEMPTS)) {
                    n.status = "waiting"; n.message = later.getMessage(); n.retryAt = later.at.toString();
                } else { n.status = "failed"; n.message = failure != null ? failure : later.getMessage() + " Try again later, or type the text yourself."; }
                save(n);
                if (n.status.equals("waiting")) schedule(id, Instant.parse(n.retryAt));
```

**The only other place a waiting note is picked up**, lines 38–41 — startup only:

```java
    /** Picks up what a restart interrupted. */
    @PostConstruct synchronized void resume() {
        for (Note n : all()) if (Set.of("queued", "reading", "waiting").contains(n.status)) schedule(n.id, n.status.equals("waiting") && n.retryAt != null ? Instant.parse(n.retryAt) : Instant.now());
    }
```

**Why a sweep is safe** — `read(id)` already guards against both early and duplicate
timers, lines 160–165:

```java
            synchronized (this) {
                n = load(id);
                if (n == null || !Set.of("queued", "waiting", "reading").contains(n.status)) return;// deleted, or the person chose to type
                if (n.status.equals("waiting") && n.retryAt != null && Instant.parse(n.retryAt).isAfter(Instant.now().plusSeconds(1))) return;// an older timer; a later one is set
                n.status = "reading"; n.message = ""; n.retryAt = null; n.attempts++;
                save(n);
```

Three properties make an extra periodic call to `read(id)` harmless: a deleted or typed
note returns immediately; a note whose `retryAt` is still in the future returns
immediately; and the status flips to `reading` under the monitor before anything else, so
two concurrent calls cannot both proceed. **A sweep that calls `read` on every waiting
note whose `retryAt` has passed is therefore idempotent by construction.** That is the
fix this plan asks for.

### What the plan's author measured

The claim that the clock pauses was checked on the machine this repo sits on, against
`kern.boottime`:

```
wall since boot   1892880 s
monotonic clock    774837 s
difference        1118043 s   (~12.9 days)
```

Python's `time.monotonic()` and the JVM's `System.nanoTime()` both come from
`mach_absolute_time` on macOS, and `ScheduledThreadPoolExecutor` computes its delays from
`System.nanoTime()`. The monotonic clock on this machine is nearly thirteen days behind
wall time since boot, which is accumulated sleep. So the mechanism is real here.

**What was NOT done:** no test actually slept a laptop with a timer armed and watched it
fire late. The step from "the clock pauses" to "this specific timer fires late by the
sleep duration" is an inference, a well-founded one, but an inference.

## Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/service/NotesService.java`
- `src/test/java/dev/litreview/service/NotesServiceTest.java`

**Do not touch:** `NoteReader.java`, `NotePages.java`, `Note.java`, `NoteParts.java`,
`WorkspaceService.java`, any template, or anything else. Do **not** add a Spring
`@Scheduled` method here — `NotesService` already owns its own single-threaded executor
and the sweep belongs on it, so the reader stays serialised with the retries.

**Do not:** reformat `NotesService.java` — it is one of the newer, conventionally
formatted notes files (4-space indent, spaces around `=`); match it, not the dense
`WorkspaceService.java` style. `src/main/java/dev/litreview/service/NotesService.java` is
its own exemplar. Do not refactor `read()` or `resume()` beyond what this plan names, do
not change `MAX_ATTEMPTS` or the retry policy, and do not fix any other finding you
notice.

## Steps

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS`; regressions exit 0.

### Step 1 — CONFIRM THE CLOCK BEHAVIOUR, without sleeping a laptop

Reproduce the author's measurement on the machine you are on:

```bash
python3 -I -c "
import time,subprocess,re
bt=subprocess.run(['sysctl','-n','kern.boottime'],capture_output=True,text=True).stdout
sec=int(re.search(r'sec = (\d+)',bt).group(1))
print('wall since boot %.0f s'%(time.time()-sec)); print('monotonic clock  %.0f s'%time.monotonic())
"
```

If the monotonic figure is materially **smaller** than wall-since-boot, the monotonic
clock has stopped during sleep on this machine and the mechanism is confirmed. Record
both numbers in your report.

Then confirm the JVM uses the same clock, with a single-file program (no project build):

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
cat > /tmp/ClockCheck.java <<'EOF'
public class ClockCheck {
    public static void main(String[] a) {
        System.out.println("nanoTime seconds since some epoch: " + System.nanoTime() / 1_000_000_000L);
        System.out.println("currentTimeMillis seconds: " + System.currentTimeMillis() / 1000L);
    }
}
EOF
$JAVA_HOME/bin/java /tmp/ClockCheck.java
```

Compare `nanoTime`'s value against the Python monotonic figure: on macOS they should be
within a few seconds of each other, since both are `mach_absolute_time`. That is the
link from "the OS clock pauses" to "the JVM scheduler's clock pauses".

**ESCAPE HATCH (mandatory):**

- If the monotonic clock **matches** wall-since-boot (i.e. it did advance through sleep,
  which is the behaviour on Linux's `CLOCK_BOOTTIME` and may be true on a future macOS),
  then the late-firing mechanism as described does not hold on this machine. **Report
  that, and scope the change to the robustness fix only** — the sweep is still worth
  having, because `resume()` only runs at startup and nothing else re-checks `retryAt`
  after a missed or lost timer. Say plainly in your report that the lateness was not
  confirmed and the sweep is defensive.
- If `nanoTime` and Python's monotonic diverge wildly, say so and do not claim the link.
- Do **not** ask the user to sleep their laptop. Do **not** call `pmset sleepnow`,
  `shutdown -s`, or anything that suspends the machine.

Either way you continue to Step 2; what changes is only what your report claims.

### Step 2 — add a periodic sweep

Add a constant beside `MAX_TEXT`/`MAX_ATTEMPTS` (line 24) and a sweep that the existing
worker runs at a fixed rate. Start it from `resume()`, which already has the
`@PostConstruct` and the monitor.

```java
    private static final int MAX_TEXT = 200_000, MAX_ATTEMPTS = 8;
    /** How often a waiting note is re-checked. A relative timer does not advance while the machine sleeps, so retryAt is the truth and the timer only an optimisation. */
    static final long SWEEP_SECONDS = 60;
```

```java
    @PostConstruct synchronized void resume() {
        for (Note n : all()) if (Set.of("queued", "reading", "waiting").contains(n.status)) schedule(n.id, n.status.equals("waiting") && n.retryAt != null ? Instant.parse(n.retryAt) : Instant.now());
        worker.scheduleAtFixedRate(this::sweep, SWEEP_SECONDS, SWEEP_SECONDS, TimeUnit.SECONDS);
    }
    /** Continues every waiting note whose retryAt has passed. read() ignores a note that is deleted, typed or not due yet, so calling it again is harmless. */
    void sweep() {
        try {
            List<String> due;
            synchronized (this) {
                due = all().stream().filter(n -> n.status.equals("waiting") && n.retryAt != null && !Instant.parse(n.retryAt).isAfter(Instant.now())).map(n -> n.id).toList();
            }
            for (String id : due) read(id);
        } catch (RuntimeException e) { LOG.log(System.Logger.Level.WARNING, "Sweeping waiting notes failed", e); }
    }
```

Four things to get right, decided here:

- **`scheduleAtFixedRate` on the existing `worker`, not a new executor.** The worker is a
  single thread, so a sweep can never run concurrently with a reading — which is what
  keeps the reader serialised and the allowance accounting sane. A new executor would
  break that.
- **The `try`/`catch(RuntimeException)` is not optional.** An uncaught throwable from a
  `scheduleAtFixedRate` task cancels all future executions of that task, silently. Lose
  that catch and the sweep dies on the first malformed `retryAt` and never runs again for
  the life of the process. Note `Instant.parse` throws `DateTimeParseException`, a
  `RuntimeException`, so this is a real path.
- **Collect the ids under the monitor, call `read` outside it.** `read` takes the monitor
  itself and does network work in between; holding it across the loop would serialise
  worse than today.
- **Leave `schedule(...)` exactly as it is.** The timer stays as the fast path for the
  common case (no sleep, retry in 90 seconds); the sweep is the backstop. Do not replace
  one with the other — removing the timer would make every short retry wait up to a
  minute.

`stop()` (line 42) already calls `worker.shutdownNow()`, which cancels the periodic task;
no change needed there.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `BUILD SUCCESS`, `Failures: 0`. Watch `aWaitingReadContinuesByItself`
(`NotesServiceTest` line 91) in particular — it asserts the *timer* path still works,
with a 900 ms retry and a 1600 ms wait, well inside one sweep interval.

### Step 3 — the test

The sweep must be drivable without waiting 60 seconds, so make it package-visible (it is
above) and call it directly.

Add to `src/test/java/dev/litreview/service/NotesServiceTest.java`:

```java
    @Test void aWaitingNoteIsContinuedBySweepWhenItsTimerNeverFires()throws Exception{
```

Shape:

1. Set `refusal = new NoteReader.Later("Used up.", Instant.now().plusSeconds(3600), true);`
   and create a note; `done(...)` it to `waiting`. The armed timer is an hour out, so it
   will not fire during the test — that is the point: it stands in for the timer the
   sleeping machine swallowed.
2. Reach into the note on disk and move `retryAt` into the past. The cleanest way with
   the current API is `notes.find(owner, id)`, set `retryAt`, and write it back — if
   `NotesService` exposes no setter path for that, write the JSON directly with the
   test's `dir.resolve("notes").resolve(id).resolve("note.json")` path; `JsonStore`
   writes it and the test can too. If neither is reachable without changing production
   visibility, STOP and report rather than widening an API for a test.
3. `refusal = null;` then call `notes.sweep();`
4. Assert the note reaches `ready` and `readings` incremented.

Also add, in the same test or beside it, that a sweep is a no-op for a note that is not
due: set `retryAt` an hour out, call `sweep()`, assert status is still `waiting` and
`readings` did not change. That is the assertion that proves the sweep cannot stampede
the reader.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

Then prove it catches the bug: comment out the body of `sweep()` (leave the method) and
re-run — `aWaitingNoteIsContinuedBySweepWhenItsTimerNeverFires` must FAIL. Restore and
report that it failed.

### Step 4 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

## Done criteria

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, at least 145 tests run.
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -c "scheduleAtFixedRate" src/main/java/dev/litreview/service/NotesService.java` → `1`.
4. `grep -c "void sweep()" src/main/java/dev/litreview/service/NotesService.java` → `1`.
5. `grep -c "newSingleThreadScheduledExecutor" src/main/java/dev/litreview/service/NotesService.java` → `1` (no second executor was added).
6. `grep -n "catch (RuntimeException" src/main/java/dev/litreview/service/NotesService.java` → includes a line inside `sweep`.
7. With `sweep()`'s body commented out, the new test fails. Reported, not left reverted.
8. `git diff --name-only` lists exactly the two files in **Scope**.
9. Your report states the two clock numbers from Step 1 and says explicitly whether the
   lateness mechanism was confirmed on this machine or whether the change is defensive only.

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aWaitingNoteIsContinuedBySweepWhenItsTimerNeverFires` | `src/test/java/dev/litreview/service/NotesServiceTest.java` | `aWaitingReadContinuesByItself` (line 91) and `aFailedReadCanBeRetriedAndAWaitingOneCanBeTyped` (line 80) — both already drive `NoteReader.Later` through the `refusal` field set in `open()` |

JUnit 5, terse, behaviour-named; this file is the house exemplar for notes tests and
already has the `done(...)` poll helper (line 45) you need.

## Maintenance note

What interacts with this: the retry policy. `read` increments `attempts` and gives up at
`MAX_ATTEMPTS` unless `later.limit` is set; the sweep calls `read`, so it consumes
attempts the same way a timer does. If someone later shortens `SWEEP_SECONDS` or removes
the `isAfter(Instant.now().plusSeconds(1))` early return in `read` (line 163), the sweep
starts burning attempts on notes that are not due — those two pieces are load-bearing
together, and the guard's comment ("an older timer; a later one is set") does not say so.

A reviewer should watch for three things: a second executor appearing in `NotesService`
(it would break the serialisation the allowance accounting depends on); the
`catch (RuntimeException)` being removed or narrowed from the `scheduleAtFixedRate` task,
which kills the sweep silently and permanently; and anyone "simplifying" by deleting
`schedule(...)` now that the sweep exists, which would make every ordinary 90-second
retry wait up to a minute longer.

Lastly: this whole class of bug — a relative timer standing in for an absolute deadline —
exists anywhere else the codebase schedules on a delay. The workspace flusher
(`WorkspaceService` line 38, 300 ms) is too short to care. Anything new measured in hours
should store an instant and sweep, not schedule and hope.
