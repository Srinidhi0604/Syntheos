# 010 — `VariantNotation` reads the T47D cell line as a mutation

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** S · **Risk:** low (assertion) / medium (regex) · **Confidence:** HIGH

## Why this matters

Three artefacts in this repo disagree about one behaviour, and the regression suite
currently defends the wrong one.

**The comment says T47D is excluded.** `VariantNotation.java:28`:

```java
// In text, one letter forms must be upper case and stand alone (so "H2O" or "T47D" are not read as changes); three letter forms may be any case.
```

**The regex does not exclude it.** `VariantNotation.java:29`:

```java
private static final Pattern IN_TEXT=Pattern.compile("(?<![A-Za-z0-9])(?:p\\.\\(?)?(?:([ACDEFGHIKLMNPQRSTVWY])([1-9]\\d{0,4})([ACDEFGHIKLMNPQRSTVWY])|(Ala|Arg|...|Val)([1-9]\\d{0,4})(Ala|Arg|...|Val))\\)?(?![A-Za-z0-9])");
```

The only guards are `(?<![A-Za-z0-9])` and `(?![A-Za-z0-9])`. In `"in T47D cells"` the
token is space-delimited, `T` and `D` are both in the one-letter class, and `47` matches —
so it parses as Thr47Asp. "Stand alone" is exactly what T47D does; the comment's
parenthetical is simply false, and nothing in the pattern implements it.

**The regression check locks the bug in.** `tools/MutationCheck.java:28`:

```java
require(codes.equals(List.of("R175H", "R248Q", "R273H", "T47D", "R175H")), "Scan finds every spelling, in order, and skips H2O, gene names and same-letter changes: " + codes);
```

`T47D` is in the expected list, under a message claiming it is skipped. The assertion and
its own description contradict each other. So a future correct fix to the scanner will be
reported as a regression and probably reverted.

Why it matters beyond tidiness: `MutationEvidence` scans paper text for variants and pins
the surrounding sentence as the paper's statement about that variant, then reads
HARMFUL/TOLERATED cues from it. T47D is one of the most common breast-cancer cell lines in
the literature, and the hotspot variants in that same test string (R175H, R248Q, R273H) are
p53 variants — so "T47D cells" and real p53 variants co-occur constantly in exactly the
papers this feature targets. Every such paper gains a fabricated variant.

Mitigating, and worth knowing before you panic: per `README.md`, a pin also requires the
paper to name the protein and the right amino acid to sit at that position, so a false
T47D mention is often dropped later. The scan is still wrong, the quote and cue are still
computed from it, and a protein that genuinely has Thr at 47 would get a false pin.

## The hard part: T47D is syntactically identical to a real variant

There is no regex that separates the cell line `T47D` from a genuine Thr47Asp written
`T47D`. They are the same string. So the fix cannot be purely syntactic, and **this plan
must not pretend otherwise**.

## Scope

**In scope:** `src/main/java/dev/litreview/service/VariantNotation.java` (the `IN_TEXT`
pattern, `scan`, and the comment on line 28); `tools/MutationCheck.java` (the one
assertion); a new `src/test/java/dev/litreview/service/VariantNotationTest.java`.

**Out of scope:**
- `MutationEvidence`'s pinning rules. The position/residue corroboration is correct and is
  the real guard; do not weaken or duplicate it here.
- `TYPED_ONE` / `TYPED_THREE` and `parse(...)`. Typed input is unambiguous — a user who
  types `T47D` into the variant box means the variant. Only text *scanning* changes.
- `MutationService`'s verdict rules.

## Steps

### 1. Decide which artefact is wrong, and say so

The comment states the intended behaviour and the code does not implement it. Treat the
comment as the specification: **a bare one-letter token in running text that is immediately
followed by cell-line or reagent context is not a variant.** Record that decision in the
source.

### 2. Add context exclusion to `scan`, not to the regex

Keep `IN_TEXT` as the candidate matcher and filter afterwards in `scan`. A regex that tries
to encode English context becomes unreadable, and this codebase's style — dense but
linear — is better served by an explicit filter with a comment.

In `scan`, after a one-letter match (the three-letter branch is unambiguous and must be
left alone), drop the mention when the following text begins with cell-line or reagent
context. Match case-insensitively on the text immediately after the match, skipping one
space:

```java
// "T47D cells" is a cell line, not Thr47Asp. One-letter tokens are ambiguous by
// construction, so the only signal is what follows. Three-letter forms are unambiguous
// and are never filtered. See plans/010.
private static final Pattern CELL_LINE_CONTEXT=Pattern.compile("^\\s{0,2}(?:cell|cells|line|lines|strain|clone|xenograft|medium)\\b",Pattern.CASE_INSENSITIVE);
```

Apply it only when the match came from the one-letter alternative — i.e. when
`matcher.group(1)!=null`.

### 3. Consider, and probably add, a small known-identifier list

Context alone misses `"...expressed in T47D and MCF7"`. Add a short denylist of tokens
that are never variants, checked against the matched text:

```java
private static final Set<String> NOT_VARIANTS=Set.of("T47D","A549","H1299","H1975","T24","A375","C33A","T98G","U87MG","G401","D54","H460");
```

Keep it short and only for tokens that actually match the one-letter grammar — most cell
lines (MCF7, HEK293, SK-BR-3) do not, so they need no entry. Comment that the list is
heuristic and that the authoritative guard is `MutationEvidence`'s residue corroboration.

**ESCAPE HATCH.** If the owner would rather not carry a curated denylist, step 2 alone is a
real improvement — ship it and say the denylist was declined. Do not grow the list beyond a
dozen entries in this change.

### 4. Fix `tools/MutationCheck.java` to assert the intended behaviour

Change the expected list to drop `T47D`:

```java
require(codes.equals(List.of("R175H", "R248Q", "R273H", "R175H")), "Scan finds every spelling, in order, and skips H2O, cell lines, gene names and same-letter changes: " + codes);
```

The assertion's message already claimed this. Now it is true.

### 5. Correct the comment on line 28

It currently asserts an exclusion the pattern never implemented. Say what is actually true:
one-letter forms must be upper case and stand alone, which excludes `H2O` (the `2` is not a
valid position start and `O` is not in the class) but **not** `T47D`, which is why `scan`
filters by context afterwards.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

grep -c 'T47D' tools/MutationCheck.java   # => 1  (in the input string only, not the expected list)

./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures, count = 26 + new tests
python3 tools/run_regressions.py; echo $?   # => 0  (MutationCheck must pass with the NEW expectation)
```

The defining assertion, runnable directly:

```bash
cat > /tmp/ScanProbe.java <<'EOF'
import dev.litreview.service.VariantNotation;
import java.util.*;
public class ScanProbe{public static void main(String[] a){
  var s="We studied R175H and Arg248Gln (p.R273H) in T47D cells, H2O, and BRCA1 and 5'-UTR; also p.Arg175His, R175R.";
  List<String> codes=VariantNotation.scan(s).stream().map(m->m.variant().code()).toList();
  System.out.println(codes);
  if(codes.contains("T47D"))throw new AssertionError("T47D still read as a variant");
  System.out.println("OK");}}
EOF
javac -cp target/classes -d /tmp /tmp/ScanProbe.java && java -cp target/classes:/tmp ScanProbe
# => [R175H, R248Q, R273H, R175H]
# => OK
```

## Test plan

Write `src/test/java/dev/litreview/service/VariantNotationTest.java`. Follow the house
pattern — read `src/test/java/dev/litreview/service/WorkpadAnalysisTest.java` first; it is
the closest model for a pure-logic class and already asserts exact strings and includes
"must not invent" negative assertions. Plain JUnit 5, static `Assertions.*`,
package-private, sentence-style method names, compressed formatting, no mock library.

Cases:
1. `readsEverySpellingOfATypedVariant` — the `parse` table from `MutationCheck.java:20-21`:
   `R175H`, `p.R175H`, `Arg175His`, `p.Arg175His`, `r175h`, `(R175H)`, `ARG175HIS`, `" R175H "`
   all → `R175H`. Typed parsing is unchanged by this plan; pin it so the change cannot
   regress it.
2. `rejectsMalformedTypedInput` — the bad table from `:22-23`, each throwing
   `IllegalArgumentException`.
3. `skipsCellLinesWhenScanningText` — **the regression test for this plan.**
   `"in T47D cells"` → empty; `"in T47D and MCF7 lines"` → empty (needs step 3);
   `"T98G xenograft"` → empty.
4. `stillFindsARealVariantNextToACellLine` — `"R175H in T47D cells"` → exactly `[R175H]`.
   This is the case a careless fix breaks.
5. `stillReadsAGenuineThr47AspWhenWrittenInThreeLetters` — `"Thr47Asp"` → `[T47D]`. The
   three-letter form is unambiguous and **must keep working**; this is the test that stops
   someone from fixing the bug by deleting position-47 support.
6. `knowsWhereEachMentionSits` — carry over `MutationCheck.java:31`'s invariant, that
   `sample.substring(m.start(),m.end()).equals(m.written())`.
7. `findsNoChangeInIdentifiersOrLowercaseText` — `"rs12345 and e.g. A1B2"` → empty.

Case 5 is the one that keeps the fix honest. Do not drop it.

## Maintenance note

- The denylist in step 3 is heuristic and will be incomplete forever. That is acceptable
  because it is defence-in-depth: `MutationEvidence`'s requirement that the named protein
  actually carry that residue at that position is the authoritative check. Say so in the
  comment so nobody mistakes the list for the guarantee.
- `tools/MutationCheck.java` and `VariantNotationTest` now assert overlapping things.
  That is fine, but if the behaviour changes again, both must change together — plan 018
  proposes folding the orphaned checks in, which would reduce this duplication.
- Watch in review: any widening of the one-letter character class, or removal of the
  `(?<![A-Za-z0-9])` / `(?![A-Za-z0-9])` guards. Both would reopen this.

## If something unexpected is true, stop

- If `tools/MutationCheck.java` does **not** currently pass at `1a09731`, stop and report.
  This plan assumes the suite is green and that the T47D expectation reflects observed
  behaviour; if the check is already failing, the premise is wrong.
- If filtering by context changes the result of any *other* assertion in `MutationCheck`,
  report it — it would mean real variants were being matched through cell-line context.
- If the owner says T47D-as-a-variant is intended (because some corpus genuinely writes
  Thr47Asp that way), stop: the correct fix is then to fix the *comment* only, and leave
  the scanner and the check alone.
