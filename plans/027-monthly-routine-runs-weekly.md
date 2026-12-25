# 027 — A routine saved as "monthly" silently runs weekly

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** S · **Risk of the change:** low · **Confidence in the finding:** HIGH

## Why this matters

The routines form offers three frequencies — daily, weekly, monthly — and validates
against exactly those three. The scheduler recognises only `daily`; everything else falls
through to 168 hours. A researcher who picks **monthly** gets a search every week:
roughly four times the literature searches they asked for, four times the API calls, and
four times the "N papers found; M new papers saved" entries. Nothing in the UI tells them
their choice was ignored — the routines page shows "monthly" because that is what was
saved.

## Current state

**The form accepts three values.** `src/main/java/dev/litreview/web/WorkspaceController.java`,
lines 41–42 at `ae2d4f8`:

```java
    /** A blank name or query, or an unknown frequency, saved a routine that could never run as the reviewer expected. */
    @PostMapping("/routines/create") public String routine(@RequestParam String name,@RequestParam String query,@RequestParam(defaultValue="weekly") String frequency){if(name.isBlank()||query.isBlank()||!List.of("daily","weekly","monthly").contains(frequency))return "redirect:/routines";workspace.routine(name,query,frequency);return "redirect:/routines";}
```

**The scheduler knows two.** `src/main/java/dev/litreview/service/WorkspaceService.java`,
line 201 at `ae2d4f8` — the relevant fragment is `long hours=r.frequency.equals("daily")?24:168;`:

```java
    @Scheduled(fixedDelay=3600000) public synchronized void scheduledRoutines(){for(var r:state.routines){if(!r.enabled)continue;try{LocalDateTime last=r.lastRun.isBlank()?LocalDateTime.MIN:LocalDateTime.parse(r.lastRun);long hours=r.frequency.equals("daily")?24:168;if(Duration.between(last,LocalDateTime.now()).toHours()>=hours)runRoutine(r.id);}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"scheduled routine failed: "+e);}}}
```

The stored field, `src/main/java/dev/litreview/model/WorkspaceState.java` lines 49–52:

```java
    public static class ResearchRoutine {
        public String id=UUID.randomUUID().toString(), name="", query="", frequency="weekly", lastRun="", lastResult="";
        public boolean enabled=true;
    }
```

`lastRun` is a `LocalDateTime` serialised with `toString()` (see `runRoutine`, line 184:
`r.lastRun=LocalDateTime.now().toString();`), and the due test works in whole hours via
`Duration.between(...).toHours()`.

## The decision this plan makes for you

**"monthly" means 30 days — 720 hours. Not a calendar month.**

Reasons, so you do not relitigate them: the surrounding code computes in hours from a
`LocalDateTime`; a calendar month would need `Period`/`plusMonths` and a decision about
what the 31st of January means for a routine first run on the 31st; and the scheduler
fires hourly, so a 30-day grid has no user-visible drift problem. Write 720 and add a
comment saying it is 30 days rather than a calendar month, because the next reader will
ask.

Do not introduce a `java.time.Period`. Do not change `lastRun`'s type or format — notes
on disk in `data/workspace.json` use the current format and must keep loading.

## Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/service/WorkspaceService.java` — the one expression in
  `scheduledRoutines`, plus a private helper if you add one
- `src/test/java/dev/litreview/service/WorkspaceServiceTest.java`

**Do not touch:** `WorkspaceController.java` (the validation list is already right),
`WorkspaceState.java`, the templates, or anything else. Do not reformat
`WorkspaceService.java` — match its dense style (several statements per line, no spaces
around `=`). Do not refactor `scheduledRoutines` beyond this one expression, do not move
it to another class, and do not fix any other finding you notice in that method.

> If another change has already moved `scheduledRoutines` out of `WorkspaceService` into
> a separate service by the time you run this, apply the same one-expression fix wherever
> the method now lives, and say so in your report. Do not move it back.

## Steps

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS`.

```bash
python3 tools/run_regressions.py
```

Expected: exit 0.

### Step 1 — make the due-time calculation testable

`scheduledRoutines` is `synchronized` and calls out to a live literature search, so a
test cannot drive it directly without network. Extract the hours lookup into a
package-private static helper on `WorkspaceService`, right above `scheduledRoutines`:

```java
    /** Hours between runs. "monthly" is 30 days, not a calendar month: the scheduler and lastRun both work in hours. */
    static long routineHours(String frequency){return switch(frequency==null?"":frequency){case "daily"->24L;case "monthly"->720L;default->168L;};}
```

and use it in `scheduledRoutines`:

```java
long hours=routineHours(r.frequency);
```

Note the `default->168L`: an unknown or null frequency keeps today's weekly behaviour
rather than throwing inside the hourly scheduler. That is deliberate — the controller
already rejects unknown values, and a routine saved by an older version must not break
the loop for every other routine.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS` — behaviour for
`daily` and `weekly` is unchanged, so nothing existing should move.

```bash
grep -n 'equals("daily")?24:168' src/main/java/dev/litreview/service/WorkspaceService.java
```

Expected: no output.

### Step 2 — the test

Add to `src/test/java/dev/litreview/service/WorkspaceServiceTest.java`:

```java
    @Test void aMonthlyRoutineIsDueAfterThirtyDaysNotSeven(){
        assertEquals(24,WorkspaceService.routineHours("daily"));
        assertEquals(168,WorkspaceService.routineHours("weekly"));
        assertEquals(720,WorkspaceService.routineHours("monthly"),"monthly must not fall through to weekly");
        assertEquals(168,WorkspaceService.routineHours("fortnightly"),"an unknown frequency keeps the weekly default");
        assertEquals(168,WorkspaceService.routineHours(null));
    }
```

Match the file's style: no spaces around `=`, terse, behaviour-named method. The test
class lives in the same package, so the package-private static is reachable with no
visibility change.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=WorkspaceServiceTest
```

Expected: `BUILD SUCCESS`.

Now prove the test catches the bug: temporarily change `case "monthly"->720L;` back to
nothing (so monthly falls to the default) and re-run — the test must FAIL on the
`monthly` assertion. Restore 720 and report that it failed. A test that passes against
the old code proves nothing.

### Step 3 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

## Done criteria

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, at least 145 tests run.
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -c 'equals("daily")?24:168' src/main/java/dev/litreview/service/WorkspaceService.java` → `0`.
4. `grep -c 'routineHours' src/main/java/dev/litreview/service/WorkspaceService.java` → `2` (definition plus one call site).
5. With `case "monthly"->720L;` removed, `aMonthlyRoutineIsDueAfterThirtyDaysNotSeven` fails. Reported, not left reverted.
6. `git diff --name-only` lists exactly the two files in **Scope**.

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aMonthlyRoutineIsDueAfterThirtyDaysNotSeven` | `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` | `flushesBeforeReturningFromADurableMutation` (line 19 of that file) — JUnit 5, one `@Test`, sentence-shaped name, assertion messages only where needed |

## Maintenance note

What interacts with this: the validation list in `WorkspaceController.routine`
(line 42) and `routineHours` must stay in step. Adding a fourth frequency to the form
without adding a `case` here reintroduces exactly this bug, silently, because the
`default` branch swallows it. A reviewer looking at any change to the frequency options
should check both places in the same diff, and should insist the new value appears in
`aMonthlyRoutineIsDueAfterThirtyDaysNotSeven`.

Second thing to watch: the `default->168L` is a deliberate fail-soft. If someone later
"tidies" it into a `throw new IllegalArgumentException`, one bad routine on disk will
abort the hourly sweep for every other routine, because `scheduledRoutines` catches per
routine but a throw from the hours lookup happens inside that try — check which side of
the try it lands on before accepting such a change.
