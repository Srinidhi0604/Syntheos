# 015 — Unguarded parses escape as 500s; import workers write back stale snapshots

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** M · **Risk:** low (a, b) / medium (c) · **Confidence:** HIGH

## Why this matters

Three defects on the ingest and fold paths. (a) and (b) are small and local; (c) is a real
concurrency bug and is the reason this plan is rated M.

### (a) `FoldService.scaleConfidence` parses the B-factor column unguarded

`FoldService.java:69` and `:75`:

```java
for(String l:lines)if(isAtom(l))max=Math.max(max,Double.parseDouble(l.substring(60,66).trim()));
...
double v=Double.parseDouble(l.substring(60,66).trim())*factor;
```

`isAtom` checks only length and the record name — nothing numeric:

```java
private static boolean isAtom(String l){return l.length()>=66&&(l.startsWith("ATOM  ")||l.startsWith("HETATM"));}
```

A blank or non-numeric B-factor column — common in hand-edited or non-standard PDB output —
throws `NumberFormatException`. And `scaleConfidence` is invoked at `:52`, **outside** the
`try/catch` at `:49-50` that converts failures into `ProteinSources.Unavailable`:

```java
try{pdb=CompletableFuture.supplyAsync(()->post.apply(FOLD_URL,seq),runner).orTimeout(BUDGET_MS,TimeUnit.MILLISECONDS).join();}
catch(Exception e){throw new ProteinSources.Unavailable(e);}
if(pdb==null||!pdb.contains("ATOM  "))throw new ProteinSources.Unavailable(new IllegalStateException("No structure returned"));
return scaleConfidence(pdb,seq.length());
```

So it escapes as an opaque 500 instead of the "structure service unavailable" path the
callers are written to handle (`WorkpadAnalysis.foldStep:112-121` catches `Unavailable`).

`MutationService.readConfidence:85-86` does the identical parse and wraps it in
`catch(NumberFormatException ignored)` — the reference implementation is already here.

Secondary, same method, `:77`: `String.format(Locale.ROOT,"%6.2f",v)` emits **seven**
characters for any value ≥ 1000 (`"1000.00"`), silently shifting every column after 66 in
the rewritten PDB. `%6.2f` is a minimum width, not a maximum.

### (b) Spreadsheet import throws past its own error message

`CorpusImportService.java:28`:

```java
NodeList v=cell.getElementsByTagName("v");String value=v.getLength()>0?v.item(0).getTextContent():cell.getTextContent();if(cell.getAttribute("t").equals("s"))value=strings.get(Integer.parseInt(value));
```

`strings` is populated only when the archive contains `xl/sharedStrings.xml`
(`:25`). A workbook with `t="s"` cells but no shared-strings part — several non-Excel
producers emit this — makes `strings.get(...)` throw `IndexOutOfBoundsException`, and a
non-numeric index makes `Integer.parseInt` throw `NumberFormatException`. Neither is an
`IOException`, so the carefully worded user-facing error at `:33` is never reached:

```java
if(seeds.isEmpty())throw new IOException("No DOI rows found. Include DOI and Paper Title columns.");
```

and the upload returns an unexplained 500.

Credit where due, and **do not change these**: `:35` correctly disables DOCTYPE and both
external-entity features, so XXE is properly defended, and `:24` caps entry and total size.

Also on `:28`: `cell.getTextContent()` as the no-`<v>` fallback yields the string for an
`inlineStr` cell but the **formula source** for a formula cell.

### (c) Import workers write back stale deep copies

Every background path in `CorpusImportService` captures a `Paper` from `workspace.state()`
— which is a **deep copy** — and later writes the whole stale object back via
`importPapers`. `CorpusImportService.java:47-48`:

```java
private void retrieve(Paper stored){
  stored.setRetrievalStatus("Retrieving metadata and full text");workspace.importPapers(List.of(stored));
```

and `WorkspaceService.importPapers` (`:46`) ends each paper with:

```java
state.library.removeIf(x->x.getId().equals(p.getId()));state.library.add(p);
```

Two consequences:

- **Resurrection.** `fillMissing` guards with `saved(x->x.getId().equals(id))` (`:61`), but
  `retrieve` (`:48`), `publishers` (`:80`) and `extract` (`:84,85,89`) have no such guard.
  Delete a paper while an import or extraction is in flight and `importPapers` re-adds it —
  it removes-then-appends by id and never consults `deletedPapers`.
- **Lost update.** `importPapers` backfills from `old` only when the incoming field is
  *blank*, so a concurrent extraction that wrote fresh `insights`/`fullText` to the live
  record is overwritten by the stale snapshot's non-blank values. With `workers` = 4 threads
  plus `extractionWorker`, these paths overlap routinely during a 500-row import.
- Cosmetic but visible: `removeIf` + `add` moves the paper to the end of `library` on every
  status tick, so the library reorders itself during an import.

## Scope

**In scope:** `service/FoldService.java` (`scaleConfidence`, `isAtom`);
`service/CorpusImportService.java` (`spreadsheet`, and the four background paths);
`service/WorkspaceService.java` (one new `updatePaper` method).

**Out of scope:**
- `importPapers`'s merge precedence itself. Plan 019.
- The XXE and size-cap defences in `CorpusImportService` — correct, leave them.
- `FoldService`'s unavailability (`api.esmatlas.com` returns HTTP 410) — documented in the
  README as a known limit. This plan only fixes how a malformed response is *handled*.
- `DoiService.normalise` at `CorpusImportService.java:30` — plan 012.

## Steps

### 1. Guard the B-factor parse

Add a tolerant parse helper in `FoldService` and use it at both `:69` and `:75`. A
non-numeric column should be treated as "no confidence recorded", not as a crash — mirror
`MutationService.readConfidence:85-86`.

Then move `scaleConfidence(pdb,seq.length())` **inside** a try that converts a parse failure
into `ProteinSources.Unavailable`, so a malformed structure reaches the handled path:

```java
try{return scaleConfidence(pdb,seq.length());}
catch(RuntimeException e){throw new ProteinSources.Unavailable(e);}
```

Fix the column-width bug at `:77` too: clamp `v` to the PDB B-factor range (0–999.99) before
formatting, so the record never grows past column 66. A value outside that range is not a
confidence score and clamping it is correct, not lossy.

### 2. Make the spreadsheet reader fail with its own message

Wrap the shared-string lookup so an out-of-range index or non-numeric value produces an
`IOException` the handler already renders:

```java
if(cell.getAttribute("t").equals("s")){
    int index;
    try{index=Integer.parseInt(value.trim());}catch(NumberFormatException e){throw new IOException("This spreadsheet has a cell this reader cannot interpret. Export it from Excel or Google Sheets as .xlsx and try again.");}
    if(index<0||index>=strings.size())throw new IOException("This spreadsheet is missing its shared-strings part. Export it from Excel or Google Sheets as .xlsx and try again.");
    value=strings.get(index);
}
```

Two separate messages because they are two different user situations. Keep the wording in
the same register as `:33`: say what to do, not what threw.

### 3. Stop passing `Paper` objects to background workers

Add to `WorkspaceService`:

```java
/** Applies a change to the live library copy of a paper, under the lock. Returns false
 *  when the paper is no longer in the library — a deleted paper must not come back. */
public synchronized boolean updatePaper(String id,java.util.function.Consumer<Paper> change){
    for(Paper p:state.library)if(p.getId().equals(id)){change.accept(p);save();return true;}
    return false;
}
```

This mirrors the existing `updateSession` (`:88`) exactly — same shape, same contract, same
"returns false when it no longer exists". Use the sibling as the model.

Then convert `retrieve`, `publishers` and `extract` to take an **id**, re-read the live
paper under the lock, and mutate in place. The deletion guard then comes for free: if the
paper is gone, `updatePaper` returns false and the worker stops.

Where a worker genuinely needs to *read* a snapshot to do slow network work — it does, and
it must not hold the lock across a fetch — the shape is: read a snapshot, do the slow work
outside the lock, then apply only the fields it computed via `updatePaper`. Do not write the
whole object back.

This is the part to take slowly. Convert one path, run the suite, then the next.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# (a) no bare Double.parseDouble on a PDB column, and scaleConfidence is guarded:
grep -c 'Double.parseDouble' src/main/java/dev/litreview/service/FoldService.java  # => 0
grep -c 'Unavailable' src/main/java/dev/litreview/service/FoldService.java         # => 3 or more

# (b) the xlsx reader raises IOException, not an index error:
grep -c 'IOException' src/main/java/dev/litreview/service/CorpusImportService.java  # => 3 or more
# XXE defence untouched:
grep -c 'disallow-doctype-decl' src/main/java/dev/litreview/service/CorpusImportService.java  # => 1

# (c) workers no longer hand whole Papers to importPapers:
grep -c 'updatePaper' src/main/java/dev/litreview/service/WorkspaceService.java    # => 1
grep -c 'importPapers(List.of(stored))' src/main/java/dev/litreview/service/CorpusImportService.java  # => 0

./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
```

`run_regressions.py` is the important gate here. `RegressionCheck` covers the 101-row xlsx
import, workspace persistence and reload, and — per its own comments — the
*retry-must-not-clobber-stored-data* invariant at lines 47-58. That invariant is precisely
what step 3 touches.

The defining assertion for (c), by hand, because no automated test covers it:

```
# Start a 500-row import. While it is running, delete one paper from the library
# through the UI. When the import finishes, confirm the paper is still gone.
# Before this plan it reappeared.
```

And for (a):

```bash
# A PDB line with a blank B-factor column must not 500. Build one and fold it
# through the same code path, or call scaleConfidence directly in a probe.
```

## Test plan

**`FoldServiceTest`** is the easy win: `scaleConfidence` is `static` and takes a string, and
`FoldService` already accepts a `(url,body)->pdb` lambda — `WorkpadAnalysisTest` constructs
it that way (`new FoldService((url,body)->pdb)`), so copy that. Follow the house pattern:
plain JUnit 5, static `Assertions.*`, `@TempDir` where disk is touched, anonymous
implementations or lambdas as fakes, **no mock library**, package-private, sentence-style
names, compressed formatting.

Cases:
1. `treatsABlankBFactorAsNoConfidence` — an ATOM line with spaces in columns 61-66 →
   no throw. **Regression test for (a).**
2. `reportsAMalformedStructureAsUnavailable` — a PDB whose B-factor is `abc` → the fold
   call throws `ProteinSources.Unavailable`, not `NumberFormatException`.
3. `keepsPdbColumnsAlignedForLargeValues` — a B-factor of `1234.5` → every output line is
   at most as wide as its input and column 66 onward is unchanged. **Regression test for
   the `%6.2f` overflow.**
4. `rescalesEsmfoldZeroToOneOntoZeroToHundred` — pin the existing documented behaviour so
   the guard cannot change it. `WorkpadAnalysisTest` already asserts a mean pLDDT of 80.0
   from a two-ATOM PDB; reuse that fixture shape.

**`CorpusImportServiceTest`**: build a minimal `.xlsx` in memory as a zip of XML parts.
Cases: a workbook with `t="s"` and no `xl/sharedStrings.xml` → `IOException` with the
shared-strings message; a `t="s"` cell with a non-numeric index → `IOException` with the
other message; a well-formed workbook → the expected `Seed` list. Do **not** add a real
`.xlsx` fixture to git — build the bytes in the test.

For (c), a deterministic unit test needs two threads and will flake. Prefer the manual check
above plus the existing `RegressionCheck` invariant, and say in the report that (c) is
covered by the regression suite and a manual check, not by a new unit test.

## Maintenance note

- `updatePaper` now sits beside `updateSession` as the two "mutate one live record under the
  lock" methods. Any new background worker must use one of them; handing a detached deep
  copy to a writer is the bug class this plan closes, and it looks completely reasonable
  every time.
- `%6.2f` on a fixed-column format is a trap that will recur anywhere PDB records are
  written. `StructureService` and `WorkpadAnalysis` also touch PDB text — worth a look, not
  in this plan.
- Watch in review: any `Double.parseDouble` or `Integer.parseInt` on bytes that came from a
  file or an HTTP response without a surrounding catch.

## If something unexpected is true, stop

- If `RegressionCheck`'s retry invariant fails during step 3, stop and report. That check
  exists specifically to catch the lost-update class and is more authoritative than this
  plan's reasoning about it.
- If converting a worker to ids reveals it needs a field the live record does not have,
  report it rather than reverting to passing the object.
- If clamping the B-factor changes the mean pLDDT that `WorkpadAnalysisTest` asserts, stop:
  the clamp is hitting normal values, which means the range is wrong.
