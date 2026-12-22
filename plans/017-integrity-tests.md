# 017 — Tests for the anti-fabrication seam

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 5 — needs 001 (CI) and 011 (seam settled) · **Effort:** M · **Risk:** low
- **Confidence:** HIGH

## Why this matters

26 tests cover 4 of 78 main classes. **28 main classes have zero references** from either
`src/test/` or `tools/*Check.java` — verified by name-matching every class against both trees:

```
CrossPaperAnalysis Extraction Json GapFinder AgnesApi ResearchAgent AgnesScreen Citations
GridBuilder PaperAnalysis ReportWriter RunAnalysis LocalVideo HttpClients
SemanticDuplicateService ZoteroImportService LiteratureReviewApplication
+ 11 controllers (CorpusController WorkspaceController BenchmarkPageController
  PharmaTrialsController ProteinPageController MarketingController MutationController
  WorkpadController AgentWorkspaceController VisualController LibraryController)
```

The first group is the problem. `Citations` (65 lines) holds the DOI regex, `isAllowed`,
`canonical`, `requireOnlyAllowed` and `quoteFound` — **the anti-fabrication seam the whole
product rests on** — and it is untested. `ReportWriter` (298 lines) renders the markdown
report and numbers the citations. A silent break in either produces a plausible-looking
literature review with wrong or invented citation numbers, which is the single worst failure
mode this product has.

**The good news: most of it is testable right now with no new dependencies.**
`research/Model.java:7` is a `@FunctionalInterface`:

```java
@FunctionalInterface
public interface Model {
    String chat(String system, String user, String schemaName, Map<String, Object> schema, int maxTokens) throws AiProvider.AiException;
```

so a lambda satisfies it — exactly as `WorkpadAnalysisTest` already does with
`new FoldService((url,body)->pdb)`. `Citations`, `ReportWriter`, `GapFinder`, `Extraction`,
`CrossPaperAnalysis`, `GridBuilder` and `ChartData` all take a `Model` or are static. Only
the 11 controllers need `spring-boot-starter-test`.

`pom.xml:12` declares `junit-jupiter` as the sole test dependency — no MockMvc,
`@SpringBootTest`, AssertJ, Mockito, JSONassert or Awaitility. The ceiling is already being
hit: `tools/RegressionCheck.java:62` hand-writes a `java.lang.reflect.Proxy` fake of
`HttpSession`, and `:52` polls with `for(int i=0;i<100;i++){...Thread.sleep(50);}` — a flaky
5-second spin — because there is no `Awaitility`.

## Scope

**In scope:** new test classes under `src/test/java/dev/litreview/research/` and
`.../service/`; `pom.xml` (add `spring-boot-starter-test`, test scope only).

**Out of scope:**
- Changing any `src/main` behaviour. If a test exposes a bug, **report it, do not fix it** —
  that is a new finding and gets its own plan.
- The 11 controllers' MockMvc slices. Adding the dependency is in scope; writing the slices
  is a follow-up, because it is a large body of work and the unit tests are the leverage.
- `CitationsTest`'s first five cases — plan 011 lands those. This plan extends that file.
- Coverage tooling. Plan 001 notes jacoco; adding it is not this plan.

## Prerequisites

- **Plan 001 must have landed.** Tests nothing runs are worth little.
- **Plan 011 must have landed.** It changes `Citations.sourceText` into `paperText` /
  `paperTextWithFindings` and fixes `quoteFound`. Writing tests against the current
  (tautological) behaviour would pin the bug. If 011 has not landed, **stop and say so**.

## Steps

### 1. Add `spring-boot-starter-test`

```xml
<dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-test</artifactId><scope>test</scope></dependency>
```

The parent POM pins a compatible version, so no `<version>` and no risk to the runtime
classpath. Confirm the existing 26 tests still pass before writing anything new — AssertJ
and JUnit arriving together have been known to shift assertion imports.

Note for the executor: adding this does **not** mean rewriting the existing tests to use
Mockito or AssertJ. The house style is hand-written fakes and plain JUnit assertions, and
it is a good style for this codebase. The dependency is there for MockMvc later.

### 2. Finish `CitationsTest`

Plan 011 creates `src/test/java/dev/litreview/research/CitationsTest.java` (it must be in
that package to reach the package-private class) with five cases. Add the rest of the seam:

6. `acceptsAnAllowedDoiWithTrailingPunctuation` — `isAllowed` tolerates `10.1/x).` and
   `10.1/x,` per its javadoc, but **not** `10.1/x.1` — the suffix must match
   `[.,;)]{1,3}` and `1` is not in that class. This boundary is the whole safety of the
   prefix match; pin it.
7. `rejectsADoiOutsideTheSuppliedSources` — `requireOnlyAllowed` throws
   `IllegalStateException` for a DOI not in the allowed set.
8. `rejectsAnAnswerThatCitesNothing` — `requireOnlyAllowed` throws when the count is 0.
9. `countsEveryCitationItAccepts` — the returned count matches the matches found.
10. `recognisesEveryCiteKeyForm` — the `DOI` pattern must match a bare DOI, `pmid:123`,
    `nct:NCT12345678` and `lib:0a1b2c3d`, matching what `Paper.getCiteKey()` can produce.
    **These two must agree**; they are the same vocabulary written twice.
11. `stripsResolverPrefixesBeforeComparing` — `https://doi.org/`, `https://dx.doi.org/`
    and `doi:` forms all match the same allowed key.
12. `returnsTheSourceSpellingOfAnAllowedDoi` — `canonical` returns the paper's own casing,
    not the lower-cased comparison key.

### 3. `ReportWriterTest` — the citation numbering

This is the highest-value new file. Construct with a lambda `Model` returning a fixed JSON
payload, and assert the rendered report.

Cases:
1. `numbersReferencesInFirstCitedOrder`.
2. `rendersEveryCitedSourceInTheReferenceList` — no citation number without a reference.
3. `omitsASourceThatWasNeverCited`, if that is the current behaviour — **check first and
   pin what is true**, do not assume.
4. `fallsBackToAnExcerptBriefWhenTheModelAnswerCitesAnUnknownDoi` — the documented
   behaviour: `ResearchRun.java:251-255` catches and substitutes
   `agent.research(...)` with `"Short brief only: "+e.getMessage()`.
5. `producesNoCitationNumberWithoutAMatchingReference` — a negative assertion in the spirit
   of `WorkpadAnalysisTest`'s `assertFalse(s.detail().matches(".*\\d+\\.\\d+.*"))`.

### 4. `GapFinderTest` and `ExtractionTest`

`GapFinderTest`:
1. `dropsAGapWhoseQuoteIsNotInThePaper` — the model path (`GapFinder.java:104`).
2. `dropsAGapFromTheFallbackWhoseEvidenceIsNotInThePaper` — **the regression test for plan
   011's dead guard.** Before 011 this passes vacuously; after 011 it is real.
3. `capsGapsAtTheDocumentedMaximum` — `MAX_GAPS`.
4. `fallsBackToStatedLimitationsWhenTheModelFails` — a `Model` lambda that throws.

`ExtractionTest`:
1. `marksAValueUnverifiedWhenItsQuoteIsNotInTheSource` and
2. `clearsTheQuoteOfAnUnverifiedValue` — together these pin `Extraction.java:144-146`, the
   write-time guard that is currently correct and **must stay correct**. If someone
   "unifies" it into something weaker, these fail.
3. `leavesNotReportedValuesAlone`.

### 5. `SemanticDuplicateServiceTest`

`SemanticDuplicateService.java:24-26` encodes a 0.27 similarity threshold and a ±2-year
dedup gate — untested magic numbers. `similarity`/`tokens` are private; either test through
the public entry point with a fake `Model`, or widen them to package-private and say so in
the report. Do not make them public.

Also pin `:39`'s discard of pairs whose ids were not in the submitted batch — that is the
guard keeping plan 011's prompt-injection concern low-impact.

## House test pattern — follow it exactly

Read `src/test/java/dev/litreview/web/ProteinProjectControllerTest.java` and
`src/test/java/dev/litreview/service/WorkpadAnalysisTest.java` before writing a line. The
conventions, all of which the four existing tests follow:

- Plain JUnit 5: `org.junit.jupiter.api.*` plus static `Assertions.*`. **No Mockito, no
  AssertJ**, even once the starter is on the classpath.
- Collaborators injected through the constructor; fakes are lambdas or anonymous interface
  implementations (`WorkpadAnalysisTest` hand-writes `ProteinSources` three times).
- `@TempDir Path dir` for anything touching disk.
- A loopback `com.sun.net.httpserver.HttpServer` on port 0 for anything touching HTTP —
  see `OcrServiceTest:32-40`.
- `@Service`/`@Controller` classes instantiated with `new`; assert on
  `ResponseStatusException.getStatusCode().value()` rather than booting Spring.
- Exact strings and exact numbers. `WorkpadAnalysisTest` asserts MW 2395.7 Da, net charge
  +0, GRAVY -0.490.
- At least one "must not fabricate" negative assertion per file.
- Package-private classes and methods; sentence-style method names
  (`saysWhyThereIsNoFoldInsteadOfInventingOne`).
- The compressed formatting of the surrounding source: no spaces around operators, multiple
  statements per line.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

./mvnw -B test 2>&1 | grep "Tests run:"
# => Failures: 0, Errors: 0, and the total well above 26

# The seam is no longer untested:
for c in Citations ReportWriter GapFinder Extraction SemanticDuplicateService; do
  printf '%-26s ' "$c"; grep -rlw "$c" src/test | wc -l
done
# => each must be at least 1

# No mock library crept in:
grep -rc 'mockito\|org.assertj' src/test/ pom.xml | grep -v ':0' | wc -l   # => 0

python3 tools/run_regressions.py; echo $?   # => 0
git diff --name-only -- src/main/ | wc -l   # => 0  (tests only; no behaviour changed)
```

That last assertion matters: if `src/main` changed, a test was made to pass rather than a
bug being reported.

## Test plan

This plan *is* the test plan. What it needs instead is a statement of what remains
uncovered, in the report:

- the 11 controllers (dependency added, slices not written),
- `AgnesApi`, `AgnesScreen`, `HttpClients`, `LocalVideo`, `ZoteroImportService`, `Json`,
  `PaperAnalysis`, `RunAnalysis`,
- `ResearchRun` end-to-end — `tools/ResearchRunCheck.java` covers it with a fake model, so
  it is not strictly untested; say which parts that check reaches.

Name them explicitly. A coverage claim without a stated boundary is the thing this plan is
meant to replace.

## Maintenance note

- Cases 10 (`recognisesEveryCiteKeyForm`) and `Paper.getCiteKey()` are two statements of one
  vocabulary. If a new cite-key form is added, both change together or citations silently
  stop validating.
- `ExtractionTest`'s two cases guard code that is currently *correct*. Tests that pin
  correct behaviour are easy to delete as redundant; the comment in the file should say they
  are the guard for the write-time quote check.
- Watch in review: a new test using Mockito or AssertJ. The starter makes it possible; the
  house style says no, and consistency is worth more here than convenience.
- Once this lands, drop plan 001's `Tests run: 26` assertion from any permanent check — it
  was a point-in-time baseline.

## If something unexpected is true, stop

- **If a test exposes a real bug, stop and report it as a new finding.** Do not fix
  `src/main` in this plan. That is the whole discipline here: tests written to pass are
  worth nothing.
- If plan 011 has not landed, stop. Tests written against the tautological `quoteFound`
  would pin the bug and make 011 look like a regression.
- If `spring-boot-starter-test` breaks the existing 26 tests, report the failure rather than
  adjusting them — a version conflict with the parent POM is a finding in itself.
- If a class cannot be tested without widening visibility beyond package-private, report it
  rather than making production API public for a test.
