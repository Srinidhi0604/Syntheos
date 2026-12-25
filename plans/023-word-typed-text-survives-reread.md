# 023 — A Word upload's typed text must survive a second reading

Written against commit `ae2d4f8` (branch `main`). Check with:

```bash
git rev-parse --short HEAD   # expect ae2d4f8
```

If HEAD is not `ae2d4f8`, re-read every excerpt below against the working tree before
changing anything. If an excerpt no longer matches, **STOP and report back** rather than
guessing which way the code moved.

This plan is self-contained. It does not depend on any other plan, and no other plan
depends on it. It may run in any order, or in parallel with plans 021, 022, 024 and 025.

---

## Why it matters

A `.docx` upload can hold two kinds of content at once: typed paragraphs, and scanned or
pasted pictures of handwriting. The app keeps both — it takes the typed paragraphs straight
out of the file (no model call needed) and sends each embedded picture to the page reader.
When the reading comes back, the typed half is prepended to the transcribed half so the
note holds everything the file held.

That prepend happens **once**. It is gated on `readBy` being empty, and the same block that
does the prepend then fills `readBy` in. So the second time the pages are read, the typed
paragraphs are dropped — and they cannot be recovered, because `create()` stores only the
page JPEGs, never the original file.

Concretely, the wrong behaviour a user would see:

* A researcher uploads `plan.docx`. It has two typed paragraphs at the top — the protocol
  they wrote at their desk — and below them a photo of the bench page they scribbled during
  the experiment.
* The note comes back holding both: the typed protocol, then `## Page 1` with the
  transcribed handwriting. They check it over.
* The transcription has a mistake in a sequence, so they press **"Read the pages again"**
  and confirm the dialog (*"Read these pages again? This replaces the text and key parts on
  this page."*).
* The handwriting is re-transcribed — and **the two typed paragraphs are gone**. They are
  not in the note, not in a previous revision they can reach, and not recoverable from
  disk. The `.docx` itself was never kept.

Nothing in the UI warns that this will happen. The confirm dialog says it replaces the text
on "this page" — the page being re-read — not that it discards text that came from the file
and was never on a page at all.

---

## Current state

### `src/main/java/dev/litreview/service/NotesService.java` lines 176–190

```java
            synchronized (this) {
                n = load(id);
                if (n == null || !n.status.equals("reading")) return;
                if (reading != null) {
                    String typed = n.readBy.isEmpty() && !n.text.isBlank() ? n.text + "\n\n" : "";// what a Word file already held
                    var checked = NoteParts.check(typed + reading.text(), reading.parts());
                    n.text = typed + reading.text(); n.parts = checked.parts(); n.dropped = checked.dropped();
                    n.readBy = reading.model(); n.reusedFrom = ""; n.status = "ready"; n.confirmed = false;
                    n.message = reading.second() ? "This was a quick reading, because the careful reader was not available. Check numbers, variants and sequences letter by letter." : "";
                } else if (later != null && (later.limit || n.attempts < MAX_ATTEMPTS)) {
                    n.status = "waiting"; n.message = later.getMessage(); n.retryAt = later.at.toString();
                } else { n.status = "failed"; n.message = failure != null ? failure : later.getMessage() + " Try again later, or type the text yourself."; }
                save(n);
                if (n.status.equals("waiting")) schedule(id, Instant.parse(n.retryAt));
            }
```

Line 180 reads the typed text out of `n.text` only while `n.readBy` is empty. Line 183 sets
`n.readBy`. On the next pass line 180 yields `""`.

### Where the typed text is first stored — `src/main/java/dev/litreview/service/NotesService.java` lines 59–87

```java
    /** files maps each file's name to its bytes, in page order. */
    public Note create(String owner, List<Map.Entry<String, byte[]>> files) throws IOException {
        NotePages.Upload upload = NotePages.read(files.stream().map(f -> new NotePages.Source(f.getKey(), f.getValue())).toList());
        boolean writing = upload.pages().stream().anyMatch(p -> !p.blank());
        if (!writing && upload.typed().isBlank()) throw new IllegalArgumentException("Every page looks blank. Check the photos and try again.");
        if (writing && !reader.ready()) throw new IllegalStateException(NOT_SET_UP);
        Note n = new Note();
        n.owner = owner;
        n.files = files.stream().map(Map.Entry::getKey).toList();
        n.title = clip(n.files.get(0).replaceFirst("\\.[A-Za-z0-9]{1,5}$", ""), 120);
        n.fingerprint = fingerprint(files);
        n.text = upload.typed();
        for (NotePages.Image image : upload.pages()) {
            Note.Page p = new Note.Page();
            p.number = n.pages.size() + 1; p.width = image.width(); p.height = image.height(); p.blank = image.blank();
            n.pages.add(p);
            store.writeBytes(image(n.id, p.number), image.jpeg());
        }
```

Only the page JPEGs are written to disk (`store.writeBytes`). The `.docx` is not kept, so
once `n.text` is overwritten the typed paragraphs are gone for good.

### Why `NotePages` cannot give it back later — `src/main/java/dev/litreview/service/NotePages.java` lines 30–31 and 55

```java
    /** typed is the text a Word file already holds, which needs no reading. */
    record Upload(List<Image> pages, String typed) {}
```
```java
        return new Upload(pages, typed.toString().trim());
```

`typed` exists only inside the `Upload` returned from `NotePages.read(...)`, which is
discarded at the end of `create()`.

### The button that triggers it — `src/main/resources/static/notes.js` lines 226–228

```js
$('againBtn').onclick=async()=>{
  if(!confirm('Read these pages again? This replaces the text and key parts on this page.'))return;
  clearTimeout(saveTimer);await save();if(!dirty)change('again','/retry');
```

and `src/main/resources/static/notes.js:293`, which shows the button whenever the note has
at least one non-blank page:

```js
  $('againBtn').hidden=note.pages.every(p=>p.blank)||!status.reader.ready;$('againBtn').disabled=!!working||!!other;
```

So a `.docx` with both typed paragraphs **and** a picture shows the button; a typed-only
`.docx` (all pages blank, or no pages) does not. That is exactly the shape of this bug.

### The retry path — `src/main/java/dev/litreview/service/NotesService.java` lines 115–124

```java
    public synchronized Note retry(String owner, UUID id) throws IOException {
        Note n = find(owner, id);
        if (Set.of("queued", "reading").contains(n.status)) throw new IllegalStateException("These pages are already being read.");
        if (n.pages.stream().allMatch(p -> p.blank)) throw new IllegalStateException("There are no pages to read in this note.");
        if (!reader.ready()) throw new IllegalStateException(NOT_SET_UP);
        n.status = "queued"; n.message = ""; n.retryAt = null; n.attempts = 0; n.confirmed = false;
        save(n);
        schedule(n.id, Instant.now());
        return n;
    }
```

`retry` does not clear `readBy`, which is why line 180's guard is false on the second pass.

### `src/main/java/dev/litreview/model/Note.java` lines 19–34

```java
    public String id = UUID.randomUUID().toString(), owner = "", title = "";
    public List<String> files = new ArrayList<>();
    public String created = java.time.Instant.now().toString(), updated = created;
    public int revision = 1;
    /** queued, reading, waiting, ready or failed. */
    public String status = "queued", message = "", retryAt;
    /** The model that read the pages, "you", "Word file" or "". */
    public String readBy = "", reusedFrom = "";
    public List<Page> pages = new ArrayList<>();
    public String text = "";
    public List<Part> parts = new ArrayList<>();
    public int dropped;
    public boolean confirmed;
    /** Hash of the uploaded files, so the same pages never cost a second reading. */
    public String fingerprint = "";
    public int attempts;
```

---

## The approach to take — one approach, not a menu

**Give `Note` its own field for the Word file's typed text, set it in `create()`, and
prepend from that field instead of inferring it from `readBy`.**

The current code infers "this note still holds unprepended Word text" from "`readBy` is
empty and `text` is not blank". That inference is only ever true once. Storing the fact
directly removes the inference, and the prepend then works on every read.

Call the field `typed`, matching `NotePages.Upload.typed()` so the two read as the same
thing.

---

## Steps

### Step 1 — add the field to the model

Edit `src/main/java/dev/litreview/model/Note.java`. Add one field after `text`:

```java
    public String text = "";
    /** The text a Word file already held, kept so a second reading can prepend it again: the uploaded file itself is never stored. */
    public String typed = "";
```

Style: `Note.java` is the newer conventionally-formatted code — four-space indent, spaces
around `=`, a javadoc line that says **why**. Match it. Do not reorder or reformat the
other fields.

Jackson compatibility: every note already on disk at `data/notes/<id>/note.json` was written
without a `typed` key. Adding a field with a default is the safe direction — Jackson leaves
it at `""`, and a pre-existing Word note then behaves exactly as it does today (its typed
text already sits in `text`, and with `typed` blank nothing is prepended on a re-read, so it
is replaced as before). Do not write a migration and do not add custom deserialisation.

Verify it compiles:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 2 — fill the field on upload

In `src/main/java/dev/litreview/service/NotesService.java`, in `create()`, change line 69
from

```java
        n.text = upload.typed();
```

to

```java
        n.text = n.typed = upload.typed();
```

`text` must keep its value: a typed-only `.docx` has no pages to read and goes straight to
`status = "ready"` with `readBy = "Word file"` (lines 78–79), so `text` is the whole note.

Style: this file is the newer conventionally-formatted code. One statement per line, as its
neighbours are. Do not add a comment here — the field's own javadoc already carries the
reason.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 3 — prepend from the field

In the same file, change line 180 from

```java
                    String typed = n.readBy.isEmpty() && !n.text.isBlank() ? n.text + "\n\n" : "";// what a Word file already held
```

to

```java
                    String typed = n.typed.isBlank() ? "" : n.typed + "\n\n";// what a Word file already held: re-read, so it is not lost when the pages are read again
```

Leave lines 181–184 exactly as they are. In particular `n.text = typed + reading.text();`
is still correct: `typed` is now the stored Word text rather than whatever happened to be
in `text`.

Verify the existing notes tests still pass:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=NotesServiceTest
```

Expected: `Tests run: 10, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Pay particular attention to two existing tests in that class:

* `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` (lines 114–121) asserts
  `scanned.text.startsWith("Hypothesis: R175H lowers stability.")` after the **first** read.
  With `typed` now driving the prepend, that must still hold.
* `aFailedReadCanBeRetriedAndAWaitingOneCanBeTyped` (lines 80–90) uploads a plain `.png`,
  so `upload.typed()` is `""` and `n.typed` stays `""` — nothing is prepended, and line 88's
  assertion that an edit sets `readBy = "you"` and re-finds the parts is unaffected.

If either fails, **STOP and report back**; do not edit the test.

### Step 4 — add the test

Edit `src/test/java/dev/litreview/service/NotesServiceTest.java`. Add one test right after
`aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages`, reusing that test's `zip()` helper
(line 122) and its XML template. Imitate that file's style exactly: JUnit 5, dense, no
blank lines inside a test, behaviour-named method written as a sentence.

```java
    @Test void readingAWordFilesPagesAgainKeepsTheTextItAlreadyHeld()throws Exception{
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\"><w:p><w:r><w:t>Hypothesis: R175H lowers stability.</w:t></w:r></w:p><w:p><a:blip r:embed=\"r1\"/></w:p></w:document>";
        Note n=done(notes.create("a@x.org",List.of(file("mixed.docx",zip(Map.of("word/document.xml",xml.getBytes(),
            "word/_rels/document.xml.rels","<Relationships><Relationship Id=\"r1\" Target=\"media/image1.png\"/></Relationships>".getBytes(),"word/media/image1.png",png(900,1200,true)))))));
        assertTrue(n.text.startsWith("Hypothesis: R175H lowers stability."));assertEquals(1,readings);
        Note again=done(notes.retry("a@x.org",UUID.fromString(n.id)));
        assertEquals(2,readings);assertEquals("ready",again.status);
        assertTrue(again.text.startsWith("Hypothesis: R175H lowers stability."),"the typed half must survive a second reading: "+again.text);
        assertTrue(again.text.contains("R175H lowers the thermal stability of p53."),"and the re-read handwriting is there too");
    }
```

Why each piece is there:

* The `.docx` must hold **both** a typed paragraph and an embedded picture — a typed-only
  file is marked `ready` with no reading at all and has no pages to re-read. The XML above
  is `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages`'s `scanned` fixture with the
  `<w:p><a:blip .../></w:p>` inlined rather than passed through `String.formatted`.
* `png(900,1200,true)` (line 39) draws real ink, so `NotePages` records a non-blank page
  and the note is queued for reading. A blank picture would be skipped.
* `done(...)` (lines 45–48) polls until the status leaves `queued`/`reading`.
* The stub reader in `@BeforeEach` (lines 27–35) returns
  `"## Page 1\n\nHypothesis: R175H lowers the thermal stability of p53."` every time and
  counts `readings`, so `readings == 2` proves the re-read actually happened rather than
  short-circuiting.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=NotesServiceTest
```

Expected: `Tests run: 11, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Sanity-check that the test catches the bug: temporarily revert Steps 1–3, re-run, and
confirm the new test **fails** on `"the typed half must survive a second reading"`. Then
restore them. Do not commit the reverted state.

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

* `src/main/java/dev/litreview/model/Note.java`
* `src/main/java/dev/litreview/service/NotesService.java`
* `src/test/java/dev/litreview/service/NotesServiceTest.java`

**Do not touch:**

* `src/main/java/dev/litreview/service/NotePages.java` — `Upload.typed()` already carries
  exactly what is needed; nothing there changes.
* `src/main/java/dev/litreview/service/NoteReader.java`.
* `src/main/java/dev/litreview/service/NoteParts.java` — `NoteParts.check(typed +
  reading.text(), reading.parts())` keeps its current argument; only the value of `typed`
  changes.
* `src/main/resources/static/notes.js` — the confirm dialog's wording is now accurate, so
  leave it alone.
* Any template under `src/main/resources/templates/`.

**Do not:**

* Store the uploaded `.docx` bytes on disk. That is a larger change (retention, size caps,
  deletion) and is **not** this plan. If you think it is needed, **STOP and report back**.
* Clear `readBy` in `retry()` as an alternative fix. It would make line 180's inference
  work again, but it also wipes the record of which model last read the note — which
  `notes.js:279` renders as provenance text — and it would reintroduce the same bug for any
  future caller that resets state differently.
* Write a migration over `data/notes/*/note.json`.
* Refactor the surrounding `read()` method, re-indent it, or split the `synchronized`
  blocks.
* Reformat either Java file or rewrap its lines.
* Fix any of the other four findings in this round (the verdict printing "none contradict
  it" while a counter-claim went unverified, private note runs leaking through the protein
  evidence routes, an interrupted research run stuck forever, or both strong page readers
  hitting their cap). Each has its own plan.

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
./mvnw -B test -Dtest=NotesServiceTest
```
→ `Tests run: 11, Failures: 0, Errors: 0`.

```bash
python3 tools/run_regressions.py
```
→ exit status 0.

```bash
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```
→ exit status 0, no `fail` lines.

```bash
grep -n 'readBy.isEmpty' src/main/java/dev/litreview/service/NotesService.java
```
→ no matches. The inference is gone.

```bash
grep -n 'n.typed' src/main/java/dev/litreview/service/NotesService.java
```
→ exactly two matches: one in `create()`, one in `read()`.

```bash
git diff --stat
```
→ exactly three files changed, all three listed under "You may touch only these files".

---

## Test plan

| New test | File | Imitate |
|---|---|---|
| `readingAWordFilesPagesAgainKeepsTheTextItAlreadyHeld` | `src/test/java/dev/litreview/service/NotesServiceTest.java` | `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` in the same file (lines 114–121) — same `zip()` helper, same XML fixture, same `done()` polling |

Existing tests that must keep passing unchanged, all in the same file:

* `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` — pins both halves of the first
  read, including `assertEquals(1,readings)` for the typed-only file (no model call) and
  `scanned.text.startsWith(...)` for the mixed one.
* `aFailedReadCanBeRetriedAndAWaitingOneCanBeTyped` — pins the retry path for a plain photo
  and the `readBy = "you"` transition after an edit.
* `readsAPageAndDropsPartsThatAreNotWordForWord`, `theSamePagesNeverCostASecondReading`,
  `onePersonCannotReachAnothersNotes`, `anEditRechecksThePartsAndNeedsConfirmingAgain`,
  `aWaitingReadContinuesByItself`, `deletingRemovesTheFilesAndTheNotesOnItsRuns`,
  `checksFileTypesAndLimits`, `aSidewaysPhonePhotoIsTurnedUpright`.

---

## Maintenance note

What interacts with this later:

* **`notes.js`'s re-read dialog.** It says the re-read "replaces the text and key parts on
  this page". After this change the typed half is *not* replaced, which is the intent. If
  anyone later changes that wording, `typed` is the field that makes it true.
* **`NotesService.edit(...)`.** A researcher can edit the note's text, including deleting
  the typed paragraphs. A later re-read prepends them again from `typed`. That is deliberate
  — `typed` is a record of what the file held, not of what the researcher currently wants —
  and it matches the first read's behaviour exactly. A reviewer may reasonably ask about it;
  the answer is "the file's own text, re-stated, as on the first read".
* **Any future upload type that carries both text and images** (a PDF with an embedded text
  layer, say). It should set `typed` the same way, and `NotePages.Upload.typed()` is already
  the right seam.
* **The reuse path** at `NotesService.java:77–82`, which copies `text`, `parts` and `readBy`
  from an earlier note with the same fingerprint. It does **not** copy `typed`, and must
  not: the reused note's own `create()` already set `typed` from its own upload.

What a reviewer should watch for:

* That `n.text` is still assigned in `create()` — a typed-only `.docx` has nothing but
  `text`, and dropping that assignment would empty those notes.
* That `typed` is written in exactly one place (`create()`) and read in exactly one place
  (`read()`), so there is no second inference to drift.
* That a note saved before this change still opens: `typed` defaults to `""`, no prepend
  happens, and the behaviour is the old one. Nothing crashes.

---

## Escape hatches

**STOP and report back, rather than improvising, if:**

* `git rev-parse --short HEAD` is not `ae2d4f8` and any excerpt above no longer matches the
  file.
* `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` fails after your change. Its
  first-read assertions are the contract this fix must preserve; a failure there means the
  prepend moved rather than being made durable. Do not edit that test.
* Jackson throws on an existing `data/notes/<id>/note.json` after the field is added
  (`UnrecognizedPropertyException` or similar) — that would mean the mapper is configured
  more strictly than this plan assumes.
* The new test's `.docx` fixture produces zero pages (so `done()` never sees a reading) or
  the picture is treated as blank. `NotePages.java:105–108` skips a picture whose longest
  side is under 300 px; `png(900,1200,true)` is well over that, so if it is skipped
  something else has changed.
* You conclude the real fix is to keep the uploaded `.docx` on disk. That is a different,
  larger change; say so rather than doing it here.
