# 025 — When both strong page readers hit their daily cap mid-read, try the lite ones

Written against commit `ae2d4f8` (branch `main`). Check with:

```bash
git rev-parse --short HEAD   # expect ae2d4f8
```

If HEAD is not `ae2d4f8`, re-read every excerpt below against the working tree before
changing anything. If an excerpt no longer matches, **STOP and report back** rather than
guessing which way the code moved.

This plan is self-contained. It does not depend on any other plan, and no other plan
depends on it. It may run in any order, or in parallel with plans 021–024.

---

## Why it matters

`NoteReader` reads a note's pages with Google's free tier. It has four models: two strong
ones it prefers, and two lite ones it falls back to. Each model has its own small daily
allowance, and the reader's whole job is to route around whichever ones are used up.

It decides which models are allowed **once, at the top of the call**, from the state of the
allowances at that instant. If both strong models still have allowance when the call
starts, only those two may be used — and if both of them then return a daily-limit refusal
*during that same call*, the lite models are never tried. The reader gives up and tells the
note to wait until Google's next day, roughly midnight Pacific, even though both lite models
still have their full allowance.

Concretely, the wrong behaviour a user would see:

* A researcher uploads a page of handwriting in the evening. Both strong readers are one
  request away from their daily cap.
* The note shows **"Continues 08:01 tomorrow"** — a wait of up to about a day — with the
  message *"The page reader has finished for today."*
* They press **"Try now"** and it reads immediately, on a lite model.

That last step is the tell: the only thing the button changes is that the allowance state is
re-read at the start of a fresh call. The reader already knew how to use the lite models; it
just never looked again within the call where the strong ones ran out.

---

## Current state

### `src/main/java/dev/litreview/service/NoteReader.java` lines 24–27 — the model list

```java
    /** Best first. All have a free tier (ai.google.dev/gemini-api/docs/pricing, checked 2026-12-25). */
    private static final int STRONG = 2;
    private static final System.Logger LOG = System.getLogger(NoteReader.class.getName());
    static final List<String> MODELS = List.of("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite");
```

### `src/main/java/dev/litreview/service/NoteReader.java` lines 65–95 — the whole `read` method

```java
    /** attempt counts from 1. The small models misread sequences more often, so they are used only when the strong ones are used up for the day or have been tried twice.
     *  When a model fails, or stays silent for SILENCE, the next one starts as well and the first good answer wins. */
    Reading read(List<Note.Page> pages, List<byte[]> images, int attempt) throws Later, Failed {
        boolean strongOnly = attempt <= 2 && MODELS.subList(0, STRONG).stream().anyMatch(s -> !today(s).usedUp);
        List<String> usable = strongOnly ? MODELS.subList(0, STRONG) : MODELS;
        Deque<String> next = new ArrayDeque<>(usable.stream().filter(m -> today(m).until == null).toList());
        Map<String, CompletableFuture<?>> running = new HashMap<>();
        BlockingQueue<Answer> answers = new LinkedBlockingQueue<>();
        String refused = "";
        try {
            for (boolean silent = false; !next.isEmpty() || !running.isEmpty();) {
                if (!next.isEmpty() && (running.isEmpty() || silent)) {
                    String model = next.poll();
                    running.put(model, http.sendAsync(request(model, pages, images), HttpResponse.BodyHandlers.ofString()).whenComplete((r, e) -> answers.add(new Answer(model, r, e))));
                }
                Answer got = answers.poll(next.isEmpty() ? TIMEOUT.toSeconds() + 10 : SILENCE.toSeconds(), TimeUnit.SECONDS);
                silent = got == null;
                if (silent) { if (next.isEmpty()) break; continue; }
                running.remove(got.model);
                if (got.error == null && got.response.statusCode() == 200) return parse(got.response.body(), pages, got.model, MODELS.indexOf(got.model) >= STRONG);
                String reason = refusal(got, attempt);
                if (!reason.isEmpty()) refused = reason;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failed("The reading was stopped. Try again.");
        } finally { running.values().forEach(r -> r.cancel(true)); }
        Instant soonest = usable.stream().map(this::today).filter(m -> m.until != null).map(m -> Instant.parse(m.until)).min(Comparator.naturalOrder()).orElse(null);
        if (soonest == null) throw new Failed(refused.isEmpty() ? "The page reader did not answer. Try again, or type the text yourself." : refused);
        throw new Later(soonest.isAfter(clock.get().plusSeconds(600)) ? "The page reader has finished for today." : "The page reader is busy right now.", soonest, usable.stream().anyMatch(m -> today(m).limited));
    }
```

Three lines matter:

* **Line 68** computes `strongOnly` from a snapshot of the allowances taken before any
  request goes out.
* **Line 69** freezes `usable` from it for the whole call.
* **Line 92** computes `soonest` from that same frozen `usable`, so even the wait time it
  reports only considers the strong models.

The loop between them calls `refusal(got, attempt)` (line 85), which for a daily 429 calls
`limited(...)` → `rest(model, nextDay(), true)` and sets `usedUp = true` — the very
condition line 68 was testing. Nothing re-reads it.

### `src/main/java/dev/litreview/service/NoteReader.java` lines 32–33 and 158–173 — the allowance

```java
    /** One model's day. until is set while it must rest, usedUp when that is for the rest of the day, limited when the free tier asked for it. */
    public static class Allowance { public String day = "", until; public boolean usedUp, limited; }
```

```java
    private void limited(String model, String body, String header) {
        boolean daily = body.toLowerCase(Locale.ROOT).matches("(?s).*per[ _]?day.*");
        Matcher retry = RETRY.matcher(body);
        today(model).limited = true;
        double seconds = retry.find() ? Double.parseDouble(retry.group(1)) / (retry.group(2).equalsIgnoreCase("ms") ? 1000 : 1) : header.matches("\\d{1,6}") ? Double.parseDouble(header) : 60;
        rest(model, daily ? nextDay() : clock.get().plusSeconds((long) Math.ceil(seconds) + 2), daily);
    }

    private synchronized Allowance today(String model) {
        Allowance a = days.computeIfAbsent(model, x -> new Allowance());
        String day = LocalDate.ofInstant(clock.get(), GOOGLE_DAY).toString();
        if (!day.equals(a.day)) { a.day = day; a.usedUp = a.limited = false; a.until = null; }
        if (a.until != null && !Instant.parse(a.until).isAfter(clock.get())) a.until = null;
        return a;
    }
    private synchronized void rest(String model, Instant until, boolean usedUp) { Allowance a = today(model); a.until = until.toString(); a.usedUp = usedUp; save(); }
```

Only a *daily* 429 (or a 404) sets `usedUp = true`. A per-minute 429 or a 5xx sets `until`
without `usedUp`, which is the distinction the fix must respect: a model resting for 31
seconds is not a reason to drop to the lite readers.

---

## The approach to take — one approach, not a menu

**Recompute the usable set inside the loop, the moment both strong models become used up,
and add the lite models that are free to the queue.**

Nothing else changes. In particular:

* Keep `strongOnly`'s initial computation at line 68 exactly as it is.
* Keep the "strong only for the first two attempts" policy. The expansion fires only on
  `usedUp` — the daily cap — never on a short rest. A model waiting 31 seconds for its
  per-minute limit is still the best reader available and the existing behaviour (report
  "busy right now", retry soon) is correct for it.
* `usable` must become a mutable list so the lite models can be appended, because line 92's
  `soonest` must consider them too — otherwise the reported wait time would still be
  tomorrow even after the lite models were tried and refused.

---

## Steps

### Step 1 — make `usable` mutable and expand it when the strong readers run out

Edit `src/main/java/dev/litreview/service/NoteReader.java`. The `read` method becomes:

```java
    Reading read(List<Note.Page> pages, List<byte[]> images, int attempt) throws Later, Failed {
        boolean strongOnly = attempt <= 2 && MODELS.subList(0, STRONG).stream().anyMatch(s -> !today(s).usedUp);
        List<String> usable = new ArrayList<>(strongOnly ? MODELS.subList(0, STRONG) : MODELS);
        Deque<String> next = new ArrayDeque<>(usable.stream().filter(m -> today(m).until == null).toList());
        Map<String, CompletableFuture<?>> running = new HashMap<>();
        BlockingQueue<Answer> answers = new LinkedBlockingQueue<>();
        String refused = "";
        try {
            for (boolean silent = false; !next.isEmpty() || !running.isEmpty();) {
                if (!next.isEmpty() && (running.isEmpty() || silent)) {
                    String model = next.poll();
                    running.put(model, http.sendAsync(request(model, pages, images), HttpResponse.BodyHandlers.ofString()).whenComplete((r, e) -> answers.add(new Answer(model, r, e))));
                }
                Answer got = answers.poll(next.isEmpty() ? TIMEOUT.toSeconds() + 10 : SILENCE.toSeconds(), TimeUnit.SECONDS);
                silent = got == null;
                if (silent) { if (next.isEmpty()) break; continue; }
                running.remove(got.model);
                if (got.error == null && got.response.statusCode() == 200) return parse(got.response.body(), pages, got.model, MODELS.indexOf(got.model) >= STRONG);
                String reason = refusal(got, attempt);
                if (!reason.isEmpty()) refused = reason;
                // Both strong readers can use up their day inside one read. The lite ones still have allowance, so bring them in now rather than telling the researcher to wait for Google's next day.
                if (strongOnly && MODELS.subList(0, STRONG).stream().allMatch(s -> today(s).usedUp)) {
                    strongOnly = false;
                    for (String lite : MODELS.subList(STRONG, MODELS.size())) if (usable.add(lite) && today(lite).until == null) next.add(lite);
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failed("The reading was stopped. Try again.");
        } finally { running.values().forEach(r -> r.cancel(true)); }
        Instant soonest = usable.stream().map(this::today).filter(m -> m.until != null).map(m -> Instant.parse(m.until)).min(Comparator.naturalOrder()).orElse(null);
        if (soonest == null) throw new Failed(refused.isEmpty() ? "The page reader did not answer. Try again, or type the text yourself." : refused);
        throw new Later(soonest.isAfter(clock.get().plusSeconds(600)) ? "The page reader has finished for today." : "The page reader is busy right now.", soonest, usable.stream().anyMatch(m -> today(m).limited));
    }
```

The changes are exactly three:

1. Line 69: `List<String> usable = new ArrayList<>(strongOnly ? MODELS.subList(0, STRONG) : MODELS);` — a mutable copy.
2. `boolean strongOnly` is now reassigned inside the loop, so it must stay a plain local (it
   is never captured by a lambda, so this compiles; if you find it must be effectively
   final, you have captured it somewhere and should not).
3. The new guarded block after `refused = reason;`, with its comment.

`usable.add(lite)` always returns `true` on an `ArrayList`, so the `&&` reads as "append it,
and queue it if it is not resting". If you find that unclear, write it as two statements
instead — but keep both effects.

`java.util.*` is already imported at line 13, so `ArrayList` needs no new import.

Style: `NoteReader.java` is the newer, more conventionally formatted code — four-space
indent, spaces around `=`, rare comments that say **why**. Match it. The new comment is
load-bearing: without it the guard looks like an optimisation rather than a correctness fix.
Do not reformat the rest of the method.

Verify it compiles:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 2 — check the existing reader tests still pass

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=NoteReaderTest
```

Expected: `Tests run: 6, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Two of those six are the ones to think about, and both should pass **unchanged** — work
through them before you trust a green run:

**`everythingUsedUpWaitsForGooglesNextDay` (`NoteReaderTest.java:66–72`)**

```java
    @Test void everythingUsedUpWaitsForGooglesNextDay(){
        for(String m:NoteReader.MODELS)answers.put(m,new Object[]{429,DAILY});
        var r=reader();
        var later=assertThrows(NoteReader.Later.class,()->read(r,1));
        assertEquals(Instant.parse("2026-12-26T08:01:00Z"),later.at);assertTrue(later.limit);
        assertThrows(NoteReader.Later.class,()->read(r,1));assertEquals(4,asked.size(),"no request is spent while every model is used up");
    }
```

Before the fix, the first `read` asks the two strong models and the second `read` asks the
two lite ones — four requests over two calls. After the fix, the **first** `read` asks all
four (the expansion fires once both strong ones are used up) and the **second** asks none
(every model now has `until` set, so `next` starts empty and the loop body never runs).
Still four requests in total, so `assertEquals(4, asked.size())` holds, and `later.at` is
still `nextDay()` because every model returned a daily refusal. The assertion message *"no
request is spent while every model is used up"* becomes true in a stronger sense than before.

**`aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice` (`NoteReaderTest.java:57–65`)**

```java
        answers.put("gemini-3.8-flash",new Object[]{429,MINUTE});answers.put("gemini-3.6-flash",new Object[]{503,"{}"});
```

A per-minute 429 and a 503 both set `until` without setting `usedUp`, so
`allMatch(s -> today(s).usedUp)` is false and the expansion never fires. That test's
assertion `assertEquals(List.of("gemini-3.8-flash","gemini-3.6-flash"),asked)` and its
`assertEquals(3,asked.size(),"the limited one is left alone until its time")` are unaffected.
This is exactly why the guard tests `usedUp` and not `until`.

If either test fails, **STOP and report back**; do not edit the test.

### Step 3 — add the test

Edit `src/test/java/dev/litreview/service/NoteReaderTest.java`. Add one test after
`everythingUsedUpWaitsForGooglesNextDay`. That file already stands up a local `HttpServer`
stand-in for Google in `@BeforeEach` and keys canned answers by model name — follow it
exactly: JUnit 5, dense, behaviour-named method written as a sentence, assertions on
`asked` and on the returned `Reading`.

```java
    @Test void bothStrongReadersUsingUpTheirDayFallsToALiteOneInTheSameRead()throws Exception{
        answers.put("gemini-3.8-flash",new Object[]{429,DAILY});answers.put("gemini-3.6-flash",new Object[]{429,DAILY});
        var got=read(reader(),1);
        assertEquals("gemini-3.5-flash-lite",got.model(),"the lite reader still had allowance");assertTrue(got.second());
        assertEquals(List.of("gemini-3.8-flash","gemini-3.6-flash","gemini-3.5-flash-lite"),asked,"no second call and no wait for tomorrow");
    }
```

Why each piece is there:

* `DAILY` (line 22) is the canned per-day 429 body; `limited(...)` matches `per day` in it
  and so sets `usedUp = true` for that model. `MINUTE` would not — that is the whole
  distinction.
* `attempt = 1` makes `strongOnly` true at the top of the call, which is the case that was
  broken.
* The default stub answer for any model with no entry in `answers` is a 200 with
  `read("R175H lowers p53 stability.")` (lines 29–30), so `gemini-3.5-flash-lite` answers
  successfully and `read` returns rather than throwing `Later`.
* `got.second()` is `true` because `MODELS.indexOf("gemini-3.5-flash-lite") >= STRONG`
  (line 84) — that flag is what makes the note show *"This was a quick reading, because the
  careful reader was not available."*
* Asserting the full `asked` list proves the fix happened **inside one call**: three
  requests, in order, with no `Later` thrown in between.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=NoteReaderTest
```

Expected: `Tests run: 7, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Sanity-check that the test catches the bug: temporarily revert Step 1, re-run, and confirm
the new test **fails** with a `NoteReader.Later` being thrown instead of a reading returned.
Then restore Step 1. Do not commit the reverted state.

### Step 4 — prove nothing else moved

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B clean package
python3 tools/run_regressions.py
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```

`./mvnw -B clean package` must come first: `tools/run_regressions.py` reads
`target/literature-review-0.1.0.jar` to build its classpath and fails without it.

---

## Scope boundaries

**You may touch only these files:**

* `src/main/java/dev/litreview/service/NoteReader.java`
* `src/test/java/dev/litreview/service/NoteReaderTest.java`

**Do not touch:**

* `src/main/java/dev/litreview/service/NotesService.java` — the retry scheduling, the
  `MAX_ATTEMPTS` cap and the `waiting`/`failed` handling are all correct and are not part of
  this fix.
* `src/main/resources/static/notes.js` — the "Try now" button stays as it is; it is the
  workaround this fix makes unnecessary, not a bug.
* `src/main/java/dev/litreview/service/NotePages.java`,
  `src/main/java/dev/litreview/service/NoteParts.java`.
* `src/main/java/dev/litreview/model/Note.java`.

**Do not:**

* Change `MODELS`, `STRONG`, `TIMEOUT`, `SILENCE`, the model names, or the ordering.
* Change the "strong only for the first two attempts" policy (`attempt <= 2`). Dropping that
  guard would send every first read to a lite model whenever the strong ones are briefly
  resting, which misreads sequences — the exact thing the policy exists to prevent.
* Make the expansion fire on `until` rather than `usedUp`. A model resting 31 seconds for a
  per-minute limit must keep its turn.
* Add retries, change the request body, the prompt (`TASK`), the schema, or the
  `thinking_level`.
* Change `Allowance`, its persistence through `JsonStore`, or `nextDay()`.
* Refactor the `read` loop's concurrency — the "start the next one when the first goes
  silent, first good answer wins" structure stays.
* Reformat the file or rewrap its lines.
* Fix any of the other four findings in this round (the verdict printing "none contradict
  it" while a counter-claim went unverified, private note runs leaking through the protein
  evidence routes, a Word upload losing its typed text on a second read, or an interrupted
  research run stuck forever). Each has its own plan.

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
→ `Tests run: 145, Failures: 0, Errors: 0` across 27 test classes (144 before this plan,
plus the 1 added here), and `BUILD SUCCESS`.

```bash
./mvnw -B test -Dtest=NoteReaderTest
```
→ `Tests run: 7, Failures: 0, Errors: 0`, with
`everythingUsedUpWaitsForGooglesNextDay` and
`aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice` among the passes and **unedited**.

```bash
python3 tools/run_regressions.py
```
→ exit status 0.

```bash
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```
→ exit status 0, no `fail` lines.

```bash
git diff -- src/test/java/dev/litreview/service/NoteReaderTest.java | grep '^-' | grep -v '^---'
```
→ no output. The new test is purely additive; no existing line was changed or removed.

```bash
grep -n 'usedUp' src/main/java/dev/litreview/service/NoteReader.java
```
→ matches at the `Allowance` declaration, in `strongOnly`'s initial computation, in the new
guard, and in `rest(...)`. No match in the `soonest` computation.

```bash
git diff --stat
```
→ exactly two files changed, both listed under "You may touch only these files".

---

## Test plan

| New test | File | Imitate |
|---|---|---|
| `bothStrongReadersUsingUpTheirDayFallsToALiteOneInTheSameRead` | `src/test/java/dev/litreview/service/NoteReaderTest.java` | `everythingUsedUpWaitsForGooglesNextDay` and `aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice` in the same file — same local `HttpServer` stand-in, same `answers` map keyed by model, same assertions on the `asked` list |

Existing tests that must keep passing unchanged, all in the same file:

* `everythingUsedUpWaitsForGooglesNextDay` — the request count it pins (`4`) is the same
  before and after the fix, but the *distribution* across the two calls changes. Work through
  the reasoning in Step 2 before accepting a green run; if it passes for a different reason
  than the one given there, say so.
* `aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice` — pins that a per-minute limit and
  a 5xx do **not** drop to the lite readers. This is the test that keeps the fix narrow.
* `readsWithTheBestModelInOneRequest`, `aUsedUpDayMovesToTheNextModelAndIsNotAskedAgain`,
  `aBadKeyAndUnreadablePagesSaySo`, `aDeadServiceWaitsInsteadOfFailing`.

---

## Maintenance note

What interacts with this later:

* **Changing `STRONG` or adding models to `MODELS`.** The guard reads
  `MODELS.subList(0, STRONG)` and `MODELS.subList(STRONG, MODELS.size())`, so it follows the
  constant automatically — but a *third* tier would need the expansion to repeat rather than
  fire once. If a third tier appears, revisit this method rather than nesting another flag.
* **Any new refusal that should count as "done for today".** Today only a `per day` 429
  (via `limited`) and a 404 (`refusal`, line 111) set `usedUp`. Anything new that sets it
  will also start triggering the expansion, which is almost certainly right — but it is a
  behaviour change worth noticing.
* **The reported wait time.** `soonest` is now computed over the expanded `usable`, so after
  a fall-through the note waits for whichever model frees up first, not for tomorrow. If
  `usable` is ever made immutable again, that regresses silently with no compile error.
* **`NotesService`'s retry loop.** `MAX_ATTEMPTS` is 8 and `attempt` is what gates
  `strongOnly`. This fix reduces how often a note ends up in `waiting` at all, so some
  `waiting` paths will see less traffic. They still need to work.

What a reviewer should watch for:

* That the guard tests `usedUp`, not `until`. Testing `until` would send first reads to lite
  models over a 31-second rest.
* That `usable` is mutable **and** that `soonest` and the `limited` flag at the bottom both
  read the expanded list.
* That `strongOnly` is set to `false` when the expansion fires, so it cannot run twice and
  append duplicates.
* That `attempt <= 2` is untouched.

---

## Escape hatches

**STOP and report back, rather than improvising, if:**

* `git rev-parse --short HEAD` is not `ae2d4f8` and any excerpt above no longer matches the
  file.
* `everythingUsedUpWaitsForGooglesNextDay` fails. Its request count holds across this fix
  for the reason given in Step 2; a failure means the expansion is firing more than once, or
  on the wrong condition, or the second call is spending requests. Do not edit the test to
  make it pass.
* `aSmallModelReadsOnlyAfterTheStrongOnesWereTriedTwice` fails. That means the guard is
  reading `until` rather than `usedUp`, or `strongOnly` is not gating it.
* The compiler objects that `strongOnly` must be effectively final. That means it is
  captured by a lambda somewhere this plan did not find — report the call site rather than
  hoisting it into an array or an `AtomicBoolean`.
* The new test is flaky — the stand-in server answers on a real socket and the loop has a
  40-second silence timeout, so a slow machine should still be far inside it. Flakiness would
  mean a request is being started that this plan did not predict.
* You conclude the right fix is to drop the `attempt <= 2` policy, or to run all four models
  concurrently from the start. Both are larger behaviour changes with a real cost in
  transcription accuracy and in free-tier requests; say so rather than doing it here.
