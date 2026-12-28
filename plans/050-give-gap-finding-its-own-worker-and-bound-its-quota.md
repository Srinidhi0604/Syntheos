# Plan 050 — Gap finding must not queue behind research runs, and its model-call fan-out must be bounded

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** S. **Risk of the fix:** low. **Depends on:** nothing.
- **Covers two findings:**
  - **Queueing — confirmed by reading, not measured.** Gap finding and full research runs share one single-thread executor. I measured the gap analysis at ~128 s after splitting its outlines (143 s before), but I did not measure queueing, because the runs I timed had no other run in flight. Whether a user hits it depends on a run being active in another session.
  - **Quota — introduced by my own change earlier in this session.** `GapFinder.outlines` now makes up to 5 provider calls in parallel per gap request, on top of the 1 bulk call.

## Why this matters

`ResearchRun` owns one `ExecutorService worker = Executors.newSingleThreadExecutor(...)`. A research run is a multi-minute pipeline (search, screen, extract, report, verdict). `startGaps` submits to the **same** worker, so a gap request from session B sits in `gapStatus="queued"` until session A's run finishes. From the user's side that is "the gap part is slow", independent of how fast the gap code is.

Separately, `AiUsageGuard` caps provider requests per day (`GEMINI_MAX_REQUESTS_PER_DAY`, default 200, `AiProvider.java:28`). The outline split made one gap request cost `1 + min(gaps, 5)` requests instead of 1.

## Current state

`src/main/java/dev/litreview/research/ResearchRun.java:37-41`:

```java
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "research-run");
        t.setDaemon(true);
        return t;
    });
```

`:94` submits a run: `worker.submit(() -> run(stages, session.id, session.question, session.mode));`

`:136-139` submits gaps to the same worker:

```java
        workspace.updateSession(id, s -> { s.gapStatus = "queued"; s.gapNote = ""; });
        Stages stages = stages(session);
        worker.submit(() -> findGaps(stages, id));
```

`startGaps` already refuses to start unless `session.phase` is `complete`, and refuses when `gapStatus` is `queued` or `running`, so a gap run and a research run for the **same** session can never overlap. Two different sessions can; `workspace.updateSession` is the shared write path.

`GapFinder.java:60-73` (my change):

```java
        var pool = java.util.concurrent.Executors.newFixedThreadPool(Math.min(gaps.size(), MAX_GAPS));
        ...
            for (ResearchGap gap : gaps) pending.add(java.util.concurrent.CompletableFuture.supplyAsync(() -> outline(gap, question, schema), pool));
```

`AiUsageGuard`'s methods are all `synchronized` (`AiUsageGuard.java:19,26,27`), so concurrent calls are safe; the cost is only quota.

## Conventions to match

- `ResearchRun` uses explicit `ExecutorService` fields with named daemon threads. Add the second one the same way.
- Tests: `src/test/java/dev/litreview/research/` — find the existing `ResearchRun` or `GapFinder` test with `grep -rln "ResearchRun\|GapFinder" src/test`. The `Model` interface is a `@FunctionalInterface` precisely so a check can pass a fake (`Model.java:6-9`).

## Scope

**In scope:** `ResearchRun.java`, `GapFinder.java` (a comment only, unless step 3), the matching test file.

**Out of scope — do not touch:** the gap prompts, `MAX_GAPS`, the schema, `AiProvider`, `AiUsageGuard`, how runs are queued, the front-end polling.

## Steps

1. **A dedicated gap worker.** Add a second single-thread daemon executor `gapWorker` named `"research-gaps"` next to `worker`, and submit `findGaps` to it at `:139`. One thread, not a pool: each gap run already fans out internally, and one thread keeps total concurrent model calls from gaps at `MAX_GAPS`.
   - *Verify:* `grep -n "worker.submit" src/main/java/dev/litreview/research/ResearchRun.java` shows only the run submission.

2. **Shut both down.** If `ResearchRun` has a `@PreDestroy` or `close()` that shuts `worker` down, shut `gapWorker` down there too. If it has none, daemon threads are the existing contract: do not add one.

3. **Bound and document the fan-out.** Add a comment above `outlines(...)` stating the request cost (`1 + N`, N ≤ `MAX_GAPS`) and that `GEMINI_MAX_REQUESTS_PER_DAY` is the cap. Add one sentence to the README where `GEMINI_MAX_REQUESTS_PER_DAY` is documented (`grep -n GEMINI_MAX_REQUESTS_PER_DAY README.md`): a gap run uses up to six requests. Do not change the fan-out itself — it is what removed the 143 s truncation.

4. **Test.** With a fake `Model` whose `chat` blocks on a latch for the *first* session's run, start a second, already-complete session's gap finding and assert it reaches `gapStatus` `running` or `done` within a few seconds **while the first run is still blocked**. Before the fix it stays `queued`. Release the latch in a `finally`.

## Done criteria

```bash
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test -Dtest='ResearchRun*Test,GapFinder*Test'   # pass, new test included
JAVA_HOME=/opt/homebrew/opt/openjdk@27/libexec/openjdk.jdk/Contents/Home ./mvnw -B -o test                                           # all pass
grep -n "newSingleThreadExecutor" src/main/java/dev/litreview/research/ResearchRun.java                                              # two hits
git diff --stat
```

## Maintenance note

Two workers means two things can write one `AgentSession` from different threads only if they are different sessions, because of the `phase`/`gapStatus` guards in `startGaps`. If a future endpoint lets a gap run start while a run is still in progress for the same session, that invariant breaks: put the guard in `startGaps`, not in the executor.

## Stop and report instead of improvising if

- the test fixture cannot create a second completed session without a real search provider (use the existing seam in the nearest test; if there is none, report and describe what seam is missing);
- `workspace.updateSession` is not safe for two threads touching different sessions (read it; if it uses a single non-thread-safe collection without locking, report before shipping the second worker).
