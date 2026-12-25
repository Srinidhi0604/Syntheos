# 021 — The verdict must not print "none contradict it" when a paper pointed the other way

Written against commit `ae2d4f8` (branch `main`). Check with:

```bash
git rev-parse --short HEAD   # expect ae2d4f8
```

If HEAD is not `ae2d4f8`, re-read every excerpt below against the working tree before
changing anything. If an excerpt no longer matches, **STOP and report back** rather than
guessing which way the code moved.

This plan is self-contained. It does not depend on any other plan, and no other plan
depends on it. It may run in any order, or in parallel with plans 022–025.

---

## Why it matters

A run started from someone's handwritten notes ends with a verdict on their hypothesis:
a short sentence such as *"Supported. 2 papers support it and none contradict it."*
Researchers read that sentence and nothing else.

Today that sentence can be **false**. When the model says a paper contradicts the
hypothesis but the quote it offers is not actually in the paper, the code throws away the
direction the paper pointed and files it as `unverified`. The verdict is then computed as
if that paper had never pointed anywhere, so it can print "none contradict it" while a
paper in the very same list claimed to contradict it.

Concretely, the wrong behaviour a user would see:

* Three papers. The model says paper 0 supports, paper 1 supports, paper 2 contradicts.
* Paper 2's quote is a near-miss — one word off from the paper's real sentence.
* The verdict box prints **"Supported — 2 papers support it and none contradict it."**
* Immediately below it, under the heading *"Not counted, because the quote was not found
  word for word in the paper"*, paper 2 is listed. The headline contradicts the page.

This reads as an oversight, not a tradeoff: the authors reasoned about exactly this hazard
for the `unread` case. `src/test/java/dev/litreview/research/VerdictJudgeTest.java:37`
carries the assertion message *"nobody can say none contradict it while one is unread"*.
They guarded `unread` and missed `unverified`.

---

## Current state

### `src/main/java/dev/litreview/research/VerdictJudge.java` lines 40–58

```java
    /** Counts the findings and applies the rules. The same findings always give the same verdict. */
    static void decide(Verdict v) {
        v.supports = count(v, "supports");
        v.contradicts = count(v, "contradicts");
        v.silent = count(v, "silent");
        v.unverified = count(v, "unverified");
        int unread = count(v, "unread");
        String counts = papers(v.supports) + (v.supports == 1 ? " supports it and " : " support it and ") + (v.contradicts == 0 ? "none contradict it." : papers(v.contradicts) + (v.contradicts == 1 ? " contradicts it." : " contradict it."));
        if (v.supports > 0 && v.contradicts > 0) set(v, "mixed", "Mixed", counts);
        // "None contradict it" cannot be said while papers are still unread.
        else if (unread > 0) set(v, "unavailable", "No verdict", "The model gave no answer for " + unread + " of " + v.papers.size() + " papers, so the counts are not complete. Regenerate the report to try again.");
        else if (v.supports >= 2) set(v, "supported", "Supported", counts);
        else if (v.contradicts >= 2) set(v, "contradicted", "Contradicted", papers(v.contradicts) + " contradict it and none support it.");
        else set(v, "insufficient", "Not enough evidence", v.supports + v.contradicts == 0 ? "None of the papers found support or contradict it with a quote that could be checked."
                : "Only one paper " + (v.supports == 1 ? "supports" : "contradicts") + " it. A verdict needs at least two.");
    }
    private static void set(Verdict v, String result, String label, String reason) { v.result = result; v.label = label; v.reason = reason; }
    private static int count(Verdict v, String stance) { return (int) v.papers.stream().filter(p -> p.stance.equals(stance)).count(); }
    private static String papers(int n) { return n == 0 ? "No papers" : n + (n == 1 ? " paper" : " papers"); }
```

### `src/main/java/dev/litreview/research/VerdictJudge.java` lines 87–98 — where the direction is discarded

```java
            for (JsonNode a : answers) {
                int i = a.path("number").asInt(-1);
                if (i < from || i >= to) continue;
                Verdict.Finding f = findings.get(i);
                String stance = a.path("stance").asText(""), quote = a.path("quote").asText("").trim();
                if (stance.equals("silent")) { f.stance = "silent"; f.quote = ""; }
                else if (Set.of("supports", "contradicts").contains(stance)) {
                    boolean found = Citations.quoteFound(quote, papers.get(i));
                    f.stance = found ? stance : "unverified";
                    f.quote = found ? quote : "";
                }
            }
```

`stance` — the direction the model gave — is a local variable that goes out of scope.
Nothing records it, so `decide()` cannot see it.

### `src/main/java/dev/litreview/model/Verdict.java` — the whole file

```java
package dev.litreview.model;

import java.util.ArrayList;
import java.util.List;

/** What the included papers say about one hypothesis. Fixed rules pick the result; see VerdictJudge. */
public class Verdict {
    public static class Finding {
        public String title = "", study = "", doi = "", url = "";
        /** The paper's number in the report's reference list, 0 when it has none. */
        public int reference;
        /** supports, contradicts, silent, unverified (its quote is not in the paper) or unread (the model gave no answer). */
        public String stance = "unread", quote = "";
    }
    /** supported, contradicted, mixed, insufficient or unavailable. */
    public String result = "unavailable", label = "No verdict", reason = "", hypothesis = "", judgedBy = "";
    public int supports, contradicts, silent, unverified;
    public List<Finding> papers = new ArrayList<>();
}
```

---

## The approach to take — one approach, not a menu

**Record the claimed direction on the finding, keep `stance` exactly as it is, and change
only the wording of the two sentences that assert an absence.**

Rationale for each half:

* **Keep `stance` unchanged.** Two renderers group papers by the literal `stance` string:
  `src/main/resources/static/agent-workspace.js:97–105` and
  `src/main/resources/templates/agent-report.html:78–79`. A new stance value such as
  `"unverified-contradicts"` would silently vanish from the JS lists (it matches no
  `of(stance)` filter) and would be mislabelled *"Could not be judged"* by the Thymeleaf
  template. Adding a separate field touches neither renderer.
* **Do not change the `result` codes.** `result` drives CSS classes and an icon lookup
  (`agent-workspace.js:89`), and the existing tests pin all five codes. The verified
  counts are real evidence; a verified pair of supports is still "supported". What is
  wrong is only the clause claiming nothing pointed the other way.

So: when `v.contradicts == 0` but some paper *claimed* to contradict, the sentence becomes
"…and none contradict it **with a quote that could be checked**." Symmetrically for the
"none support it" clause in the `contradicted` branch. That sentence is true in both cases,
and the already-rendered *"Not counted, because the quote was not found word for word in
the paper"* section below it says which papers those were.

---

## Steps

Each step says what to verify and what to expect.

### Step 1 — add the field to the model

Edit `src/main/java/dev/litreview/model/Verdict.java`. Inside `Finding`, after the
`stance`/`quote` line, add one field:

```java
        /** The direction the model gave, kept even when the quote failed its check, so a counter-claim is never reported as an absence. "" when it gave none. */
        public String claimed = "";
```

Style: this file is the conventionally-formatted newer code — four-space indent, a space
around `=`, one javadoc line explaining **why**. Match it. Do not reorder or reformat the
other fields.

Jackson compatibility: a `Verdict` already saved inside `data/workspace.json` has no
`claimed` key. Adding a field with a default is the safe direction — Jackson leaves it at
`""`. Do not add any custom deserialisation.

Verify it compiles:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 2 — record the claimed direction

In `src/main/java/dev/litreview/research/VerdictJudge.java`, inside `ask()`, change only
the `supports`/`contradicts` branch (currently lines 93–97):

```java
                else if (Set.of("supports", "contradicts").contains(stance)) {
                    boolean found = Citations.quoteFound(quote, papers.get(i));
                    f.stance = found ? stance : "unverified";
                    f.quote = found ? quote : "";
                    f.claimed = stance;
                }
```

That is one added line. Do not touch the `silent` branch, the batching loop, the prompt, or
the schema.

Style: this file is dense — several statements per line, no space around `=` in the older
classes but this file does use spaces. Match this file: it already writes `f.stance = ...`
with spaces. One statement per line here, as its neighbours are.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 3 — stop the two sentences asserting a false absence

In `decide()`, add a counter for claimed-but-unverified directions and use it in the two
sentences. The result after editing should read:

```java
    /** Counts the findings and applies the rules. The same findings always give the same verdict. */
    static void decide(Verdict v) {
        v.supports = count(v, "supports");
        v.contradicts = count(v, "contradicts");
        v.silent = count(v, "silent");
        v.unverified = count(v, "unverified");
        int unread = count(v, "unread");
        // A paper whose counter-claim failed its quote check still pointed the other way, so "none contradict it" would be false.
        int counterClaims = claimed(v, "contradicts"), supportClaims = claimed(v, "supports");
        String none = counterClaims == 0 ? "none contradict it." : "none contradict it with a quote that could be checked.";
        String counts = papers(v.supports) + (v.supports == 1 ? " supports it and " : " support it and ") + (v.contradicts == 0 ? none : papers(v.contradicts) + (v.contradicts == 1 ? " contradicts it." : " contradict it."));
        if (v.supports > 0 && v.contradicts > 0) set(v, "mixed", "Mixed", counts);
        // "None contradict it" cannot be said while papers are still unread.
        else if (unread > 0) set(v, "unavailable", "No verdict", "The model gave no answer for " + unread + " of " + v.papers.size() + " papers, so the counts are not complete. Regenerate the report to try again.");
        else if (v.supports >= 2) set(v, "supported", "Supported", counts);
        else if (v.contradicts >= 2) set(v, "contradicted", "Contradicted", papers(v.contradicts) + " contradict it and " + (supportClaims == 0 ? "none support it." : "none support it with a quote that could be checked."));
        else set(v, "insufficient", "Not enough evidence", v.supports + v.contradicts == 0 ? "None of the papers found support or contradict it with a quote that could be checked."
                : "Only one paper " + (v.supports == 1 ? "supports" : "contradicts") + " it. A verdict needs at least two.");
    }
```

and add one helper beside `count`:

```java
    private static int claimed(Verdict v, String stance) { return (int) v.papers.stream().filter(p -> p.stance.equals("unverified") && p.claimed.equals(stance)).count(); }
```

Note `counterClaims` is only ever consulted where `v.contradicts == 0`, and `supportClaims`
only in the `contradicted` branch where `v.supports` is 0 or 1 — do not add further
branches on them.

Verify the existing suite still passes before writing a new test:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=VerdictJudgeTest
```

Expected: `Tests run: 4, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

If `fixedRulesPickAllFourVerdicts` fails on the assertion
`assertEquals("2 papers support it and none contradict it.", judge("supports","supports").reason)`,
you have changed the wording for the no-claim case. That case must print exactly the old
sentence. Fix it; do not edit the test.

### Step 4 — add the two tests

Edit `src/test/java/dev/litreview/research/VerdictJudgeTest.java`.

Imitate that file exactly: JUnit 5, dense one-line helpers, method names written as
sentences, no blank line inside a test. Add an overloaded helper beside the existing ones
so one paper's quote can be broken on purpose, then one test and its mirror:

```java
    private static String answer(int broken,String... stances){StringBuilder b=new StringBuilder("{\"papers\":[");for(int i=0;i<stances.length;i++)b.append(i==0?"":",").append("{\"number\":").append(i).append(",\"stance\":\"").append(stances[i]).append("\",\"quote\":\"").append(i==broken?QUOTE.replace("lowered","doubled"):QUOTE).append("\"}");return b.append("]}").toString();}
    private static Verdict judge(int broken,String... stances){return new VerdictJudge((s,u,n,schema,max)->answer(broken,stances)).judge("H",papers(stances.length),null,"agnes");}
```

```java
    @Test void aCounterClaimThatCouldNotBeCheckedIsNeverReportedAsNoneContradictIt(){
        var v=judge(2,"supports","supports","contradicts");
        assertEquals("supported",v.result);assertEquals(2,v.supports);assertEquals(0,v.contradicts);assertEquals(1,v.unverified);
        assertEquals("contradicts",v.papers.get(2).claimed);
        assertFalse(v.reason.endsWith("and none contradict it."),"a paper pointed the other way: "+v.reason);
    }
    @Test void aSupportClaimThatCouldNotBeCheckedIsNeverReportedAsNoneSupportIt(){
        var v=judge(2,"contradicts","contradicts","supports");
        assertEquals("contradicted",v.result);assertEquals(0,v.supports);assertEquals(2,v.contradicts);
        assertEquals("supports",v.papers.get(2).claimed);
        assertFalse(v.reason.endsWith("and none support it."),"a paper pointed the other way: "+v.reason);
    }
```

Why `QUOTE.replace("lowered","doubled")` breaks the check: `papers(n)` in that file gives
every paper the abstract `"Background. The change lowered the melting temperature. More text."`,
so a quote saying "doubled" is not in the paper and `Citations.quoteFound` returns false —
the same trick `aQuoteThatIsNotInThePaperDoesNotCount` already uses at line 25.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=VerdictJudgeTest
```

Expected: `Tests run: 6, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

### Step 5 — prove nothing else moved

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

* `src/main/java/dev/litreview/model/Verdict.java`
* `src/main/java/dev/litreview/research/VerdictJudge.java`
* `src/test/java/dev/litreview/research/VerdictJudgeTest.java`

**Do not touch:**

* `src/main/resources/static/agent-workspace.js` and
  `src/main/resources/templates/agent-report.html` — the whole point of keeping `stance`
  unchanged is that these need no edit. If you believe one of them must change, **STOP and
  report back**.
* `src/main/java/dev/litreview/research/Citations.java` — the quote check itself is correct
  and is covered by `CitationsTest`.
* `src/main/java/dev/litreview/research/ResearchRun.java`.
* Anything under `src/main/java/dev/litreview/service/`.

**Do not:**

* Refactor neighbouring code in `VerdictJudge.java`. The dense one-line helpers, the
  batching loop, the `BATCH`/`MOST`/`TEXT` constants and the prompt all stay as they are.
* Reformat either file, add or remove blank lines, or rewrap long lines. The project's
  style is deliberately dense; a reformat makes the diff unreviewable.
* Change the model prompt or the JSON schema to try to get better quotes. That is a
  different problem.
* Fix any of the other four findings in this round (private note runs leaking through the
  protein evidence routes, a Word upload losing its typed text on a second read, an
  interrupted research run stuck forever, or both strong page readers hitting their cap).
  Each has its own plan.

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
→ `Tests run: 146, Failures: 0, Errors: 0` across 27 test classes (144 before this plan,
plus the 2 added here), and `BUILD SUCCESS`.

```bash
./mvnw -B test -Dtest=VerdictJudgeTest
```
→ `Tests run: 6, Failures: 0, Errors: 0`.

```bash
python3 tools/run_regressions.py
```
→ exit status 0.

```bash
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```
→ exit status 0, no `fail` lines.

```bash
git diff --stat
```
→ exactly three files changed, all three listed under "You may touch only these files".

```bash
grep -c '"unverified-' src/main/java/dev/litreview/ -r
```
→ `0`. No compound stance string was invented.

---

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aCounterClaimThatCouldNotBeCheckedIsNeverReportedAsNoneContradictIt` | `src/test/java/dev/litreview/research/VerdictJudgeTest.java` | `aQuoteThatIsNotInThePaperDoesNotCount` in the same file (lines 24–27) — same broken-quote trick, same assertion density |
| `aSupportClaimThatCouldNotBeCheckedIsNeverReportedAsNoneSupportIt` | same file | its own mirror, above |

Existing tests that must keep passing unchanged, all in the same file:

* `fixedRulesPickAllFourVerdicts` — pins all five result codes **and** the exact sentence
  `"2 papers support it and none contradict it."` for the no-claim case.
* `aQuoteThatIsNotInThePaperDoesNotCount` — pins `stance == "unverified"` and `quote == ""`
  for a failed check. Your change must not alter either.
* `aPreprintAndItsPublishedVersionCountOnce`.
* `unansweredPapersGiveNoVerdictInsteadOfAWrongOne` — pins the `unread` guard. Leave that
  branch alone.

`decide(Verdict)` is a **pure static method** pinned by these assertions. Treat every one
of them as a contract. If making the new tests pass requires editing an existing
assertion, you have taken the wrong approach — **STOP and report back**.

---

## Maintenance note

What interacts with this later:

* **Any new stance value.** `VerdictJudge.SCHEMA` (line 16–19) restricts the model to
  `supports`/`contradicts`/`silent`. If a fourth is ever added, `claimed` and the two
  "none …" sentences both need revisiting, as do the stance-grouped lists in
  `agent-workspace.js` and `agent-report.html`.
* **Any change to `Citations.quoteFound`.** Loosening it moves papers from `unverified`
  back into the counted stances and makes `counterClaims` rarer; tightening it does the
  reverse. The sentence stays true either way, but the counts shift.
* **The two renderers.** They still group by `stance`, so an unverified counter-claim shows
  under *"Not counted, because the quote was not found word for word in the paper"* with no
  hint of which way it pointed. Surfacing the direction there is a reasonable follow-up, but
  it is **out of scope here** — do not do it.

What a reviewer should watch for:

* That `result` codes did not change. A verified pair of supports is still `"supported"`;
  only the sentence changed.
* That the no-claim wording is byte-identical to before — `"…and none contradict it."` with
  no extra clause — so the pinned assertion at `VerdictJudgeTest.java:22` passes for the
  right reason and not because the test was relaxed.
* That `claimed` is set in exactly one place, and that nothing reads `claimed` without also
  checking `stance.equals("unverified")`.

---

## Escape hatches

**STOP and report back, rather than improvising, if:**

* `git rev-parse --short HEAD` is not `ae2d4f8` and any excerpt above no longer matches the
  file.
* Making the new tests pass seems to require editing an existing assertion in
  `VerdictJudgeTest.java`, or deleting or renaming an existing test.
* `./mvnw -B test` fails in a class other than `VerdictJudgeTest` after your change — that
  means `Verdict.Finding` is serialised or compared somewhere this plan did not find.
* Adding the `claimed` field makes Jackson throw on an existing `data/workspace.json`
  (`UnrecognizedPropertyException` or similar). That would mean the mapper is configured
  more strictly than this plan assumes.
* You conclude that the clean fix needs a change in `agent-workspace.js` or
  `agent-report.html`. The decision in this plan was explicitly to avoid that; if it is
  wrong, say so rather than widening the change.
