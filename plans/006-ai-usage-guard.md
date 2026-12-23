# 006 — `AiUsageGuard`: fail closed, and charge once per logical call

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** S–M · **Risk:** low · **Confidence:** HIGH

## Why this matters

`AiUsageGuard` exists to cap spend. Its javadoc says so: *"Stops Gemini calls once a daily
request cap or an estimated monthly spend is reached."* It currently fails open in three
independent ways and miscounts in a fourth, so the cap it advertises is not the cap you get.

### (a) Quota is charged per retry, not per call

`AiProvider.java:53-55` — `GUARD.before()` sits inside **both** loops:

```java
for(String model:models){
    for(int attempt=0;attempt<2;attempt++){
        if(c.gemini())GUARD.before();
```

`models` is `c.model()` plus `c.fallbacks()`. So one logical chat charges up to
2 × (1 + fallbacks) requests against a 200/day cap, and the `code==400` schema-retry
`continue` at `:77` adds another. The user hits "daily cap reached (200 of 200)" after far
fewer than 200 actual calls.

### (b) Spend is recorded only on success

`GUARD.record(...)` is reached only after a successful parse, `AiProvider.java:69`:

```java
if(c.gemini()){JsonNode usage=root.path("usage");long in=usage.path("prompt_tokens").asLong(),total=usage.path("total_tokens").asLong();GUARD.record(in,Math.max(0,total-in));}
```

A request the provider billed but that failed downstream costs nothing against
`GEMINI_MONTHLY_BUDGET_USD`.

### (c) A corrupt counter file silently zeroes the month

`AiUsageGuard.load()`:

```java
Usage u;try{u=Files.exists(file)?mapper.readValue(file.toFile(),Usage.class):new Usage();}catch(Exception e){u=new Usage();}
```

Any read failure returns a fresh zeroed `Usage` — so a truncated file resets both the
daily count and the month's recorded spend, re-arming an exhausted budget.

### (d) Writes are swallowed, and not atomic

```java
private void save(Usage u){try{Files.createDirectories(file.toAbsolutePath().getParent());mapper.writerWithDefaultPrettyPrinter().writeValue(file.toFile(),u);}catch(Exception ignored){/* a lost counter write must not break research */}}
```

`writeValue(file.toFile(), u)` truncates then writes, with no temp-file-and-rename — so a
kill mid-write *produces* exactly the corrupt file that (c) then zeroes. And if `data/` is
read-only, every write fails silently, `requestsToday` never advances, and the cap never
trips at all.

**The correct pattern already exists in this codebase**, two files away.
`WorkspaceService.java:27` writes to a temp sibling, `ATOMIC_MOVE`s it, and **throws** on
failure:

```java
private synchronized void save(){try{Files.createDirectories(file.getParent());Path temp=file.resolveSibling("workspace.json.tmp");mapper.writerWithDefaultPrettyPrinter().writeValue(temp.toFile(),state);try{Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}catch(AtomicMoveNotSupportedException unsupported){Files.move(temp,file,StandardCopyOption.REPLACE_EXISTING);}}catch(Exception e){throw new IllegalStateException("Cannot save workspace",e);}...}
```

Copy that discipline. This plan is mostly "make the money guard as careful as the library
already is".

## Scope

**In scope:** `src/main/java/dev/litreview/service/AiUsageGuard.java`;
`src/main/java/dev/litreview/service/AiProvider.java` (the `before()`/`record()` call sites
only); `src/test/java/dev/litreview/service/AiUsageGuardTest.java` (new);
`tools/AiUsageGuardCheck.java` if its expectations change.

**Out of scope:**
- `AiProvider`'s retry *policy* — how many models, how many attempts. Only where the guard
  is charged changes, not how often the provider is called.
- The price constants and `GEMINI_MONTHLY_BUDGET_USD` resolution.
- `WorkspaceService`. It is the reference, not the target.
- Any other provider. The guard is Gemini-only by design (`if(c.gemini())`).

## Steps

### 1. Charge the daily quota once per logical call

Move `GUARD.before()` out of both loops, to just before the `for(String model:models)`
loop in `AiProvider.chat`. One user-visible AI operation should consume one unit of the
daily request budget, whatever the retry policy does underneath.

Keep `GUARD.record(...)` where it is per-attempt — token spend genuinely is per HTTP
response, and summing real token usage across retries is correct.

Note the deliberate asymmetry and comment it in the source: `before()` is a *rate* gate
(one per call), `record()` is a *cost* ledger (one per billed response).

### 2. Record spend even when the call later fails

Inside the `catch(RestClientResponseException ex)` block, if the error body carries a
`usage` object, record it before deciding what to do with the error. Guard with
`c.gemini()` as the success path does. If there is no usage block, record nothing — do not
estimate.

### 3. Fail closed on a corrupt read

In `load()`, stop conflating "no file yet" with "unreadable file":

```java
private Usage load(){
    Usage u;
    if(!Files.exists(file))u=new Usage();
    else try{u=mapper.readValue(file.toFile(),Usage.class);}
    catch(Exception e){throw new IllegalStateException("Cannot read the AI usage counter at "+file+". Delete it to reset the cap deliberately.",e);}
    ...
}
```

`before()` already declares `throws AiProvider.AiException`; wrap the `IllegalStateException`
into an `AiException` at the `before()`/`record()`/`usage()` boundary so callers see the
app's normal "AI unavailable" path with an actionable message, rather than a 500.

The message must tell the user how to reset deliberately — a cap you cannot clear is its
own bug.

### 4. Write atomically, and surface write failures

Mirror `WorkspaceService.save()`: temp sibling, `ATOMIC_MOVE`, `AtomicMoveNotSupportedException`
fallback to a plain `REPLACE_EXISTING` move, and **throw** on failure instead of swallowing.

The existing comment — `/* a lost counter write must not break research */` — states the
old trade-off explicitly. Replace it with the new one, because the reasoning is the whole
point of this plan:

```java
// A lost counter write means an uncapped bill. Fail the call instead: the user can
// delete data/ai-usage.json to reset the cap on purpose, but must not blow the budget
// because the disk was full.
```

### 5. Keep the day/month rollover behaviour exactly as it is

`load()`'s rollover (`if(!month.equals(u.month))...`, `if(!day.equals(u.day))...`) is
correct and already testable through the `Supplier<LocalDate> today` constructor parameter.
Do not touch it. Step 3 changes only the *failure* branch.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# before() is charged once per call, not per attempt:
grep -n 'GUARD.before()' src/main/java/dev/litreview/service/AiProvider.java   # => exactly 1 line
awk '/GUARD.before\(\)/{print NR": "$0}' src/main/java/dev/litreview/service/AiProvider.java
# that line must sit ABOVE the "for(String model:models)" line — check by eye

# No silently-swallowed writes remain in the guard:
grep -c 'ignored' src/main/java/dev/litreview/service/AiUsageGuard.java   # => 0
grep -c 'ATOMIC_MOVE' src/main/java/dev/litreview/service/AiUsageGuard.java  # => 1

./mvnw -B test 2>&1 | grep "Tests run:"
# => Tests run: 26 + however many AiUsageGuardTest adds, Failures: 0, Errors: 0
python3 tools/run_regressions.py; echo $?   # => 0
```

## Test plan

`AiUsageGuard` is one of the most testable classes in the repo: its constructor already
takes `Path file` and `Supplier<LocalDate> today`, so no clock or filesystem mocking is
needed. Write `src/test/java/dev/litreview/service/AiUsageGuardTest.java`.

**Follow the house test pattern exactly** — read
`src/test/java/dev/litreview/web/ProteinProjectControllerTest.java` first and copy its
shape: plain JUnit 5 (`org.junit.jupiter.api.*` + static `Assertions.*`), `@TempDir Path dir`,
collaborators supplied through the constructor, fakes as lambdas or anonymous
implementations (**no Mockito — it is not a dependency**), package-private class and
methods, sentence-style method names, and the compressed formatting the rest of the source
uses (no spaces around operators, multiple statements per line).

Cases to cover:

1. `refusesWhenTheDailyCapIsReached` — construct with `maxPerDay=2`, call `before()` twice,
   assert the third throws `AiProvider.AiException` whose message contains `2 of 2`.
2. `refusesWhenTheMonthlyBudgetIsReached` — `record()` past the budget, assert `before()`
   throws.
3. `resetsTheCountOnANewDay` — advance the `Supplier<LocalDate>`, assert `requestsToday`
   is 0 and `spentUsdThisMonth` survives.
4. `resetsSpendOnANewMonth` — advance across a month boundary, assert spend is 0.
5. `refusesRatherThanResettingWhenTheCounterFileIsCorrupt` — write `"{"` into the file,
   assert `before()` throws and the message names the file path. **This is the regression
   test for defect (c)** — before this plan it returned a zeroed `Usage` and allowed the call.
6. `survivesAKillMidWrite` — write a valid file, then assert that after a `save` the
   directory holds no leftover `.tmp` sibling and the file still parses.
7. `refusesWhenTheCounterCannotBeWritten` — point the guard at a path inside a read-only
   directory (`dir.toFile().setWritable(false)`), assert the failure surfaces rather than
   being swallowed. Skip this case on a platform where the permission change does not take
   (check the `setWritable` return value) rather than asserting something untrue.

Also check `tools/AiUsageGuardCheck.java` still passes — it exercises the same class and
may assert the old fail-open behaviour. If it does, update it to the new contract and say
so in the report; do not weaken the new tests to match it.

## Maintenance note

- Step 1's "once per logical call" is the invariant. If someone later moves `before()` back
  inside the retry loop to "throttle retries", the daily cap becomes a retry counter again.
  The `grep -c` of exactly 1 in the done-criteria is worth keeping as a permanent check.
- `AiUsageGuard` is constructed with prices and a budget read from configuration; this plan
  does not touch that resolution. If a future change makes the budget dynamic, re-read
  step 3 — a budget that silently resolves to 0 would now hard-fail every call.
- Watch in review: any new `catch(Exception ignored)` in this file. The whole point of the
  change is that this class has no silent failure modes left.

## If something unexpected is true, stop

- If moving `before()` out of the loops makes an existing regression check fail because it
  asserted the per-attempt count, stop and report. Which count is correct is a product
  question (is the cap on calls or on HTTP requests?) and the owner should answer it.
- If `AiProvider.chat` turns out to be called from a path that retries at a higher level
  too, report it — the fix may need to move further out than this plan assumes.
- If `data/ai-usage.json` at HEAD is already corrupt, do not delete it silently. Report it:
  it means the cap has been inoperative, and the owner may want to check their bill.
