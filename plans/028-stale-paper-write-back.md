# 028 — Background workers write stale `Paper` objects back through `importPapers`

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** M · **Risk of the change:** medium · **Confidence in the finding:** HIGH

## Why this matters

`WorkspaceService` documents the rule in a comment on `updatePaper`:

> *Background workers use this (or `updateSession`) instead of writing a stale deep copy
> back through `importPapers`.*

Five call sites break it. They capture a `Paper` (often a detached copy from
`workspace.state()`), spend seconds or minutes on a DOI lookup or a PDF download, then
hand that object to `importPapers`, which removes the current library entry and re-adds
the captured one.

What a user sees:

- **A deleted paper comes back.** Delete a paper while its metadata job is queued; when
  the job finishes, `importPapers` re-adds it. There is no "is it still in the library?"
  test on this path — `updatePaper` has one (`return false` when the paper is gone) and
  that is exactly why it exists.
- **Tags they removed reappear.** `mergeFromStored` *unions* tags. Remove a tag while a
  job is in flight and the job's stale copy, merged against the stored paper, puts it
  back.
- **Edits are overwritten.** Correct a title or a finding while a job runs; when the job
  returns, its older copy of that field wins, because for a non-blank incoming field the
  incoming value is preferred.

## Current state

### The rule, and the helper that implements it

`src/main/java/dev/litreview/service/WorkspaceService.java`, lines 189–195 at `ae2d4f8`:

```java
    /** Applies a change to the live library copy of a paper, under the lock. Returns false when the paper is no longer in the library: a deleted paper must not come back.
     *  Background workers use this (or updateSession) instead of writing a stale deep copy back through importPapers. */
    public synchronized boolean updatePaper(String id,java.util.function.Consumer<Paper> change){for(Paper p:state.library)if(p.getId().equals(id)){change.accept(p);saveSoon();return true;}return false;}
    /** A detached copy of one library paper, for slow work done outside the lock. */
    public synchronized Optional<Paper> paper(String id){return state.library.stream().filter(p->p.getId().equals(id)).findFirst().map(p->mapper.convertValue(p,Paper.class));}
```

### Why `importPapers` makes this harmful

Same file, lines 64–99:

```java
    /** Adds or merges papers into the library. An incoming field wins when it is non-blank; a blank one is filled from the stored paper (see ImportPapersTest). */
    public synchronized void importPapers(List<Paper> papers){
        for(Paper p:papers){
            blankUnverifiedEvidence(p);
            Paper old=findStored(p);
            if(old!=null)mergeFromStored(p,old);
            state.library.removeIf(x->x.getId().equals(p.getId()));
            state.library.add(p);// moves the paper to the end of the library: today's behaviour, pinned by ImportPapersTest
        }
        state.extractions=state.library.stream().filter(p->!p.getInsights().isEmpty()).count();
        save();
    }
```

```java
    private static void mergeFromStored(Paper p,Paper old){
        p.setId(old.getId());
        for(String tag:old.getTags())if(!p.getTags().contains(tag))p.getTags().add(tag);
        if(p.getZoteroKey().isBlank())p.setZoteroKey(old.getZoteroKey());
        ...
    }
```

`removeIf` + `add` means there is no "update in place"; and `mergeFromStored` reconciles
the incoming object against the stored one with a blank/non-blank rule, not with a
timestamp. A stale non-blank field therefore wins over a newer one.

### The pattern to copy

`src/main/java/dev/litreview/service/CorpusImportService.java`, lines 82–98 — `publishers()`
already does this correctly, and its comment states the reason:

```java
    public void publishers(){
        for(Paper snap:workspace.state().library){
            if(!snap.isMetadataVerified()||!snap.getConclusionText().isBlank()||snap.getSourceUrl().isBlank())continue;
            String id=snap.getId();
            workers.submit(()->{
                if(!workspace.updatePaper(id,x->x.setRetrievalStatus("Retrieving publisher full text")))return;
                Paper work=workspace.paper(id).orElse(null);if(work==null)return;
                try{content.publisherFullText(work);}catch(Exception ignored){}
                // Apply only what the slow fetch computed, to the live record: a stale snapshot must never overwrite newer data or revive a deleted paper.
                workspace.updatePaper(id,x->{
                    if(x.getConclusionText().isBlank()&&!work.getConclusionText().isBlank()){x.setConclusionText(work.getConclusionText());x.setSourceFile(work.getSourceFile());x.setFullText(work.getFullText());if(!work.getInsights().isEmpty())x.setInsights(work.getInsights());}
                    if(x.getAbstractText().isBlank())x.setAbstractText(work.getAbstractText());
                    x.setRetrievalStatus(x.getConclusionText().isBlank()?(x.getAbstractText().isBlank()?"Metadata only; upload source PDF":"Abstract available; upload PDF for conclusion"):"Full text and conclusion available");
                });
            });
        }
    }
```

Three moves: capture only the **id**, mark status through `updatePaper` (and bail when it
returns `false`), take a detached copy with `paper(id)` for the slow work, then apply the
computed fields to the live record inside one `updatePaper`, guarding each field with the
live record's own state. Note it also uses `extract()` (lines 99–118) as a second
example of the same shape.

### The five call sites that break the rule

**(a) `LibraryController` line 64 — `queueImported`.** `p` is captured, the DOI fetch and
`content.enrich` run on a `LibraryJobs` thread, then `p` goes back through `importPapers`
three times (success, enrich, and the failure branch):

```java
    private void queueImported(List<Paper> papers){for(Paper p:papers){if(!p.getDoi().isBlank())p.setRetrievalStatus("Queued for metadata and open full text");workspace.importPapers(List.of(p));if(!p.getDoi().isBlank())jobs.run(()->{try{List<Paper> found=dois.fetch(p.getDoi());if(!found.isEmpty()&&found.get(0).isMetadataVerified()){Paper official=found.get(0);p.setTitle(official.getTitle());p.setAuthors(official.getAuthors());p.setYear(official.getYear());p.setMetadataVerified(true);p.setOriginalBibtex(official.getOriginalBibtex());}content.enrich(p);workspace.importPapers(List.of(p));}catch(Exception ex){p.setRetrievalStatus("Metadata lookup failed; retry by DOI");workspace.importPapers(List.of(p));}});}}
```

**(b) `LibraryController` line 65 — `syncZoteroPdfs`.** `current` comes from
`workspace.state()`, which is a deep copy; the Zotero download then runs, then the copy
is written back:

```java
    private void syncZoteroPdfs(List<Paper> papers,String userId,String key,boolean local){jobs.runZoteroPdfs(()->{for(Paper reference:papers)try{Paper current=workspace.state().library.stream().filter(p->p.getId().equals(reference.getId())).findFirst().orElse(null);if(current==null||!current.getFullText().isBlank())continue;byte[] bytes=zotero.attachedPdf(reference,userId,key,local);if(bytes==null)continue;pdf.process(current,bytes,"Zotero attached PDF");workspace.importPapers(List.of(current));}catch(Exception e){LOG.log(System.Logger.Level.WARNING,"Zotero PDF attach failed: "+e);}});}
```

**(c) `LibraryController` line 53 — `attachPdf`.** Not a background job, but the same
shape: the PDF is parsed (slow, and it can call the LLM) before the write-back.

```java
    @PostMapping(value="/api/library/papers/{id}/pdf",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)@ResponseBody public Map<String,Object> attachPdf(@PathVariable String id,@RequestParam MultipartFile file)throws Exception{if(file.isEmpty()||!Objects.toString(file.getOriginalFilename(),"").toLowerCase(Locale.ROOT).endsWith(".pdf"))throw new IllegalArgumentException("Choose a PDF file");Paper paper=paper(id);pdf.process(paper,file);workspace.importPapers(List.of(paper));return Map.of("ok",true,"availability",availability(paper));}
```

**(d) `CorpusImportService` lines 62–75 — `fillMissing`.** `saved(...)` (line 61) returns
an element of `workspace.state().library`, i.e. a copy; `fillMissing` mutates that copy
and writes it back:

```java
    private Paper saved(java.util.function.Predicate<Paper> match){return workspace.state().library.stream().filter(match).findFirst().orElse(null);}
    private void fillMissing(String id,Paper found){
        Paper s=saved(x->x.getId().equals(id));if(s==null)return;// removed while retrieving
        if(!s.isMetadataVerified()&&found.isMetadataVerified()){s.setTitle(found.getTitle());...}
        boolean newText=s.getFullText().isBlank()&&!found.getFullText().isBlank();
        if(newText){s.setFullText(found.getFullText());s.setSourceFile(found.getSourceFile());}
        ...
        keepPdf(found.getId(),id,newText);
        String status=...;
        s.setRetrievalStatus(s.isMetadataVerified()?status:"DOI metadata could not be verified; "+status);
        workspace.importPapers(List.of(s));
    }
```

Here the check-then-write window is the whole of `fillMissing` plus `keepPdf`'s file move.

**(e) `CorpusImportService` line 125 — `reparse`.** Classic check-then-write: it tests
`workspace.paper(paperId).isPresent()` and *then* writes a copy taken earlier:

```java
            workers.submit(()->{
                Paper work=workspace.paper(paperId).orElse(null);if(work==null)return;
                try{pdf.process(work,java.nio.file.Files.readAllBytes(path),work.getSourceFile());if(workspace.paper(paperId).isPresent())workspace.importPapers(List.of(work));}
                catch(Exception e){workspace.updatePaper(paperId,x->x.setRetrievalStatus("PDF reparse failed: "+e.getMessage()));}
            });
```

### Two further instances this plan does NOT ask you to change

While confirming the above I found two more write-backs of whole stale copies. **Do not
fix them in this change; report that they exist.**

- `CorpusImportService` line 22, `resume()`: `workspace.importPapers(workspace.state().library)`
  writes the entire library back as copies, and then per-paper copies again. It runs once
  at `@PostConstruct` before any user request, so the race cannot bite; the churn is a
  separate concern.
- `CorpusImportService` lines 41–44, `start()`: `p` comes from `saved(...)`, so it is a
  copy, but it is written back immediately with no slow work in between, so there is no
  meaningful window.

## HARD WARNING — `ImportPapersTest`

`src/test/java/dev/litreview/service/ImportPapersTest.java` is a **characterization
test**: its own header says it "pins what it does today so a refactor cannot change it
silently". It asserts the incoming-wins rule, the blank-backfill rule, id/Zotero/DOI
matching, tag unioning (`assertEquals(List.of("shared","kept"), ...)`) and the extraction
recount.

**Every one of those assertions must keep passing.** You are changing *callers*, not
`importPapers`. If you find yourself unable to keep them green, that means your change
has altered `importPapers` or `mergeFromStored` — **STOP and report rather than editing
the test.** Do not relax, delete, or `@Disabled` any assertion in that file.

## Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/web/LibraryController.java` — call sites (a), (b), (c)
- `src/main/java/dev/litreview/service/CorpusImportService.java` — call sites (d), (e),
  plus the new home for the enrichment logic moved out of the controller
- `src/test/java/dev/litreview/service/CorpusImportServiceTest.java`
- `src/test/java/dev/litreview/service/ImportPapersTest.java` — **read-only**; it must
  compile and pass unchanged

**Do not touch:** `WorkspaceService.java` (`importPapers`, `mergeFromStored`,
`findStored`, `blankUnverifiedEvidence`, `updatePaper`, `paper` all stay exactly as
they are), `ImportPapersTest.java`, `Paper.java`, `ZoteroImportService`,
`PdfExtractionService`, `DoiContentService`, `LibraryJobs`, templates, or anything else.

**Do not:** reformat either file (both are dense — several statements per line, no spaces
around `=`; `CorpusImportService.java` is the exemplar to match), refactor neighbouring
methods, rename anything, or fix any other finding you notice.

## Steps

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS`; regressions exit 0.

### Step 1 — re-confirm the call sites

Open both files and check each excerpt above still matches. Record in your report any
line that has moved or changed.

**ESCAPE HATCH (mandatory):** if `importPapers`, `mergeFromStored` or `updatePaper` no
longer match the excerpts in this plan — in particular if `importPapers` has gained an
in-place update path or `updatePaper` has lost its `return false` for a missing paper —
**STOP and report.** The whole plan rests on those three shapes.

```bash
grep -o "workspace.importPapers" src/main/java/dev/litreview/web/LibraryController.java | wc -l
```

Expected at `ae2d4f8`: `5` — one in `attachPdf` (line 53), three in `queueImported`
(line 64), one in `syncZoteroPdfs` (line 65). (A sixth textual match, on line 59, is
inside a comment in `upload`; that comment stays.)

```bash
grep -o "workspace.importPapers" src/main/java/dev/litreview/service/CorpusImportService.java | wc -l
```

Expected at `ae2d4f8`: `5` — two in `resume()` (line 22), one in `start()` (line 44),
one in `fillMissing` (line 74), one in `reparse` (line 125).

### Step 2 — move enrichment out of `LibraryController` into `CorpusImportService`

The controller should not own DOI-enrichment logic. Add to `CorpusImportService` a
public method that takes the ids of freshly imported papers and does the work in the
`publishers()` shape. Something like:

```java
    /** Fills in Crossref metadata and open full text for freshly imported papers, id by id: a controller must not hold a Paper across a network call. */
    public void enrichImported(List<String> ids){
        for(String id:ids){
            if(!workspace.updatePaper(id,x->x.setRetrievalStatus("Queued for metadata and open full text")))continue;
            workers.submit(()->{
                Paper work=workspace.paper(id).orElse(null);if(work==null)return;
                try{
                    var found=doi.fetch(work.getDoi());
                    boolean verified=!found.isEmpty()&&found.get(0).isMetadataVerified();
                    Paper official=verified?found.get(0):null;
                    content.enrich(work);
                    // Apply to the live record only: a stale copy must never revive a deleted paper or overwrite a reviewer's edit.
                    workspace.updatePaper(id,x->{
                        if(official!=null){x.setTitle(official.getTitle());x.setAuthors(official.getAuthors());x.setYear(official.getYear());x.setMetadataVerified(true);x.setOriginalBibtex(official.getOriginalBibtex());}
                        if(x.getAbstractText().isBlank())x.setAbstractText(work.getAbstractText());
                        if(x.getFullText().isBlank()){x.setFullText(work.getFullText());x.setSourceFile(work.getSourceFile());}
                        if(x.getConclusionText().isBlank()){x.setConclusionText(work.getConclusionText());x.setConclusionLabel(work.getConclusionLabel());}
                        if(x.getSourceUrl().isBlank())x.setSourceUrl(work.getSourceUrl());
                        x.setRetrievalStatus(work.getRetrievalStatus());
                    });
                }catch(Exception ex){workspace.updatePaper(id,x->x.setRetrievalStatus("Metadata lookup failed; retry by DOI"));}
            });
        }
    }
```

Check every setter you use actually exists on `Paper` before you write it — read
`src/main/java/dev/litreview/model/Paper.java` rather than assuming. If a field you need
has no setter, STOP and report; do not add one.

Then rewrite `queueImported` in `LibraryController` to do the import and hand the ids
over:

```java
    private void queueImported(List<Paper> papers){workspace.importPapers(papers);imports.enrichImported(papers.stream().filter(p->!p.getDoi().isBlank()).map(Paper::getId).toList());}
```

`imports` is already a field on the controller (constructor parameter
`CorpusImportService imports`, line 20) — no new injection needed. The `jobs` field may
become unused for this path; leave the field in place if `syncZoteroPdfs` still uses it
(it does), and do not delete `LibraryJobs`.

> Note the behavioural detail you must preserve: today `queueImported` calls
> `importPapers(List.of(p))` **once per paper** inside the loop. Passing the whole list
> in one call is equivalent for library content (the loop body is per-paper) but it
> recounts `state.extractions` once instead of N times and writes once instead of N
> times. That is the intended improvement. If `CorpusImportServiceTest` or any other
> test counts `importPapers` invocations, keep the per-paper loop instead.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=ImportPapersTest,CorpusImportServiceTest,AddPapersTest
```

Expected: `BUILD SUCCESS`, `Failures: 0`.

### Step 3 — `syncZoteroPdfs` and `attachPdf`

`syncZoteroPdfs`: keep the download outside the lock, but take the working copy with
`workspace.paper(id)` and apply the result with `updatePaper`, guarding on the live
record's `getFullText().isBlank()` inside the `updatePaper` body as well as before the
download. The pre-check saves a pointless download; the in-lock check is what makes it
correct.

`attachPdf`: keep `paper(id)` (the controller's own private helper) for parsing, then
replace `workspace.importPapers(List.of(paper))` with a `workspace.updatePaper(id, x->{...})`
that copies across only the fields `pdf.process` filled in. If `updatePaper` returns
`false`, the paper was deleted mid-upload — throw the same
`IllegalArgumentException("Choose a PDF file")`-style user-facing error the method
already uses for bad input, worded for this case (the controller has an
`@ExceptionHandler(IllegalArgumentException.class)` at line 21 that turns it into a 400).

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
grep -o "workspace.importPapers" src/main/java/dev/litreview/web/LibraryController.java | wc -l
```

Expected: `BUILD SUCCESS`; the count is `1` (only the one in `queueImported`).

### Step 4 — `fillMissing` and `reparse`

`fillMissing(String id, Paper found)`: replace the `saved(...)` copy with a single
`workspace.updatePaper(id, s->{...})` containing the same field-by-field logic, reading
every condition off the live `s`. Two wrinkles:

- `keepPdf(found.getId(), id, newText)` moves a file on disk. Do **not** call it inside
  the `updatePaper` lambda — that would do file I/O while holding the workspace monitor.
  Compute `newText` inside the lambda into a local `boolean[]` or an `AtomicBoolean`
  declared outside it, and call `keepPdf` after `updatePaper` returns.
- If `updatePaper` returns `false` the paper was removed while retrieving; today the
  equivalent is `if(s==null)return;`. Keep that early return, and still clean up the
  downloaded PDF — call `keepPdf(found.getId(), id, false)` so the orphan file is
  deleted rather than left behind.

`reparse`: the check-then-write becomes one `updatePaper` applying what `pdf.process`
computed onto the live record. The existing catch branch already uses `updatePaper`
correctly — leave it.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
grep -o "workspace.importPapers" src/main/java/dev/litreview/service/CorpusImportService.java | wc -l
```

Expected: `BUILD SUCCESS`; the count is `3` — the two in `resume()` (line 22) and the one
in `start()` (line 44), all three of which this plan leaves alone.

### Step 5 — tests

Add to `src/test/java/dev/litreview/service/CorpusImportServiceTest.java`:

1. `@Test void aPaperDeletedWhileAJobRunsDoesNotComeBack()` — import a paper, capture its
   id, delete it with `workspace.remove(...)`, then run the enrichment path for that id
   and assert `workspace.state().library` stays empty and
   `workspace.paper(id).isEmpty()`.
2. `@Test void aTagRemovedWhileAJobRunsStaysRemoved()` — import a paper with a tag, start
   a slow enrichment, remove the tag with `workspace.tagPapers(List.of(id),"kept",false)`
   while the job is in flight, let it finish, and assert the tag is still absent.
3. `@Test void anEditDuringAJobIsNotOverwritten()` — same shape, editing the title via
   `workspace.updatePaper(id, x->x.setTitle("Reviewer's title"))` mid-job, asserting the
   reviewer's title survives.

Use a stubbed `DoiService` and `DoiContentService` whose calls block on a
`CountDownLatch` so you control the window. `AddPapersTest` line 25 shows the
`new DoiService(){@Override public List<Paper> fetch(String input){...}}` idiom.

Each of these three must FAIL against the pre-change code. Verify that: stash your
`CorpusImportService`/`LibraryController` changes, keep the tests, re-run, confirm red,
then restore. Report which ones were red. A test green on both sides proves nothing.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=CorpusImportServiceTest,ImportPapersTest
```

### Step 6 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

## Done criteria

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, at least 147 tests run (144 plus the three new ones).
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -o "workspace.importPapers" src/main/java/dev/litreview/web/LibraryController.java | wc -l` → `1`.
4. `grep -o "workspace.importPapers" src/main/java/dev/litreview/service/CorpusImportService.java | wc -l` → `3`.
5. `git diff --name-only -- src/test/java/dev/litreview/service/ImportPapersTest.java` → no output (that file is untouched).
6. `git diff --name-only` lists only the files named in **Scope**.
7. All three new tests fail against the pre-change code. Reported, not left reverted.
8. `grep -n "dois.fetch\|content.enrich" src/main/java/dev/litreview/web/LibraryController.java` → no output (enrichment has left the controller).

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aPaperDeletedWhileAJobRunsDoesNotComeBack` | `src/test/java/dev/litreview/service/CorpusImportServiceTest.java` | the existing tests in that file; for the stubbing idiom, `AddPapersTest` line 25 |
| `aTagRemovedWhileAJobRunsStaysRemoved` | same | same |
| `anEditDuringAJobIsNotOverwritten` | same | same |

Note: `CorpusImportServiceTest` today holds only three spreadsheet-parsing tests and has
**no** `@TempDir` or `WorkspaceService` harness — you will add one. Copy the two-line
harness from `src/test/java/dev/litreview/service/WorkspaceServiceTest.java` lines 16–17:
`@TempDir Path dir;` and a `private WorkspaceService open(){return new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));}`,
substituting your stubbed `DoiService`/`DoiContentService` for the nulls where the test
needs them.

JUnit 5, `@TempDir`, behaviour-named methods written as sentences, terse bodies — see
`src/test/java/dev/litreview/research/VerdictJudgeTest.java` and
`src/test/java/dev/litreview/service/NotesServiceTest.java` for the house style.

## Maintenance note

What interacts with this: any future background job that touches a `Paper`. The
invariant is one sentence — **a background worker holds an id, never a `Paper`, across a
slow call** — and nothing enforces it mechanically. A reviewer should treat
`importPapers(List.of(someCapturedPaper))` inside a lambda, an executor submission, or
any method that does I/O before it, as a defect on sight.

Second: `importPapers` remains the *only* path that merges tags and backfills blanks, and
`ImportPapersTest` pins that behaviour. If someone later wants to make `importPapers`
update in place instead of remove-and-add, they must change that test deliberately, with
the characterization header updated to say what changed and why — that is the signal
reviewers should look for.

Third: `fillMissing` now does file I/O (`keepPdf`) outside the lock by construction. If a
later change folds it back inside the `updatePaper` lambda, the workspace monitor is held
across a `Files.move` — watch for that.

Fourth, left deliberately undone: `CorpusImportService.resume()` (line 22) still writes
the whole library back as stale copies at startup, and `start()` (lines 41–44) still
writes a copy with no intervening slow work. Both are reported, not fixed here.
