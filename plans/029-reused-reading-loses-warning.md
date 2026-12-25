# 029 — Reusing an earlier reading drops the "quick reading" warning

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** S · **Risk of the change:** low · **Confidence in the finding:** HIGH

## Why this matters

When the careful handwriting reader is unavailable, a weaker model reads the pages and
the note carries a warning: *"This was a quick reading, because the careful reader was
not available. Check numbers, variants and sequences letter by letter."* For handwritten
lab notes that warning is the whole safety story — a misread `R175H` or a transposed
digit in a sequence is exactly the kind of error that propagates into a protein design
run.

Upload the same pages again and the app reuses the earlier reading to avoid paying for a
second one. It copies the text, the model name and the extracted parts — but **not** the
warning. The second note presents a low-accuracy reading as if it had been read
carefully. The researcher has no way to tell the two apart: `readBy` is the same model
name in both cases.

## Current state

### The warning is set here

`src/main/java/dev/litreview/service/NotesService.java`, lines 179–184 at `ae2d4f8`
(inside `read(String id)`):

```java
                if (reading != null) {
                    String typed = n.readBy.isEmpty() && !n.text.isBlank() ? n.text + "\n\n" : "";// what a Word file already held
                    var checked = NoteParts.check(typed + reading.text(), reading.parts());
                    n.text = typed + reading.text(); n.parts = checked.parts(); n.dropped = checked.dropped();
                    n.readBy = reading.model(); n.reusedFrom = ""; n.status = "ready"; n.confirmed = false;
                    n.message = reading.second() ? "This was a quick reading, because the careful reader was not available. Check numbers, variants and sequences letter by letter." : "";
                }
```

`reading.second()` is the flag — `NoteReader.Reading` is a record whose last component is
that boolean (see `NotesServiceTest` line 35, which constructs
`new Reading(text, parts, "gemini-3.8-flash", false)`).

### The reuse path drops it

Same file, lines 76–84, inside `create(...)`:

```java
        synchronized (this) {
            Optional<Note> earlier = all().stream().filter(o -> o.owner.equals(owner) && o.fingerprint.equals(n.fingerprint) && o.status.equals("ready") && o.readBy.startsWith("gemini")).findFirst();
            if (!writing) { n.status = "ready"; n.readBy = "Word file"; n.parts = NoteParts.find(n.text); }
            else if (earlier.isPresent()) {
                Note o = earlier.get();
                n.status = "ready"; n.readBy = o.readBy; n.reusedFrom = o.title; n.text = o.text; n.parts = o.parts;
            }
            save(n);
        }
```

`o.message` is never consulted.

### Why `message` alone is the wrong place for it

`type(...)`, lines 125–130, deliberately blanks `message`:

```java
    public synchronized Note type(String owner, UUID id) throws IOException {
        Note n = find(owner, id);
        n.status = "ready"; n.message = ""; n.retryAt = null;
        save(n);
        return n;
    }
```

and so do `retry(...)` (line 120) and `read(...)` itself (line 164). `message` is a
transient status line — "Used up.", "The connection dropped.", "Next in a moment." — that
every state transition resets. Storing a durable safety caveat in it is fragile: a later
change that resets `message` on some new transition silently loses the warning again,
which is precisely how this bug class recurs.

### The model

`src/main/java/dev/litreview/model/Note.java`, lines 19–35 at `ae2d4f8`:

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

Plain public fields, serialised by Jackson to `data/notes/<id>/note.json` via
`JsonStore` (see `save(Note)`, line 199). A new `boolean` field defaults to `false` and
Jackson reads existing JSON that lacks it without complaint, so notes already on disk
stay readable and are treated as "not a quick reading" — which is right, since the only
ones that were quick carry the warning in `message` today.

## The fix

Add a dedicated boolean to `Note` that survives every transition, set it where the
warning is set, and copy it on the reuse path. Keep `message` doing exactly what it does
now — it is still the right place for the user-visible sentence; the boolean is what
makes the sentence reconstructable after a reset.

### Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/model/Note.java`
- `src/main/java/dev/litreview/service/NotesService.java`
- `src/test/java/dev/litreview/service/NotesServiceTest.java`
- at most one template under `src/main/resources/templates/` — only if the notes page
  renders `message` and needs to render the warning for a reused note; check first and
  say in your report whether you changed one

**Do not touch:** `NoteReader.java`, `NotePages.java`, `NoteParts.java`,
`JsonStore.java`, `WorkspaceService.java`, or anything else.

**Do not:** reformat `NotesService.java` or `Note.java` — these are the *newer*,
conventionally formatted notes files (4-space indent, spaces around `=`, one statement
per line in most places). Match them, **not** the dense style of `WorkspaceService.java`.
`src/main/java/dev/litreview/service/NotesService.java` is its own exemplar. Do not
refactor `create()` or `read()` beyond the lines this plan names, and do not fix any
other finding you notice.

## Steps

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS`; regressions exit 0.

### Step 1 — add the field

In `Note.java`, beside `confirmed` (line 31), add:

```java
    /** True when a weaker model read the pages: the caveat must survive a reuse and every status reset, so it does not live in message. */
    public boolean quickReading;
```

Place the comment above the field. Keep the file's conventional formatting.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
```

Expected: `BUILD SUCCESS`, `Failures: 0` — adding a defaulted field changes nothing yet.

### Step 2 — set it where the warning is set, and clear it where a careful read replaces it

In `read(...)`, line 184's block becomes:

```java
                    n.quickReading = reading.second();
                    n.message = n.quickReading ? "This was a quick reading, because the careful reader was not available. Check numbers, variants and sequences letter by letter." : "";
```

The assignment must be unconditional, not `if (reading.second())` — a retry that
succeeds with the careful reader has to clear a `true` left by the earlier quick one.
`retry(...)` already resets `status`, `message`, `retryAt` and `attempts`; leave it
alone, because `read` will set `quickReading` correctly on the way out either way.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

Expected: `BUILD SUCCESS`.

### Step 3 — carry it across the reuse path

In `create(...)`, the reuse branch (line 81) becomes:

```java
            else if (earlier.isPresent()) {
                Note o = earlier.get();
                n.status = "ready"; n.readBy = o.readBy; n.reusedFrom = o.title; n.text = o.text; n.parts = o.parts;
                n.quickReading = o.quickReading; n.message = o.message;// a reused reading is exactly as accurate as the one it copies
            }
```

Copying `message` as well as the flag is what the user actually sees; the flag is what
makes it reconstructable if `message` is later reset. Both.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

### Step 4 — check `type()` and the page

`type(...)` (line 127) clears `message` on purpose: the person has chosen to type the
text themselves, so a caveat about the machine reading is no longer about the text on
screen. **Leave `quickReading` alone there** — it still records how the stored reading
was produced. If you decide it should be cleared, STOP and report your reasoning rather
than deciding it yourself; the field's meaning is "the reading was quick", not "the
current text is suspect".

Then check whether any template reads `message`:

```bash
grep -rn "message\|quickReading" src/main/resources/templates/ | grep -i note
```

If a notes template renders `message`, it now renders the reused note's warning too with
no change needed. If it instead renders the warning from some other condition, update
that condition to `quickReading`. Report either way.

### Step 5 — the test

Add to `src/test/java/dev/litreview/service/NotesServiceTest.java`. The existing test
`theSamePagesNeverCostASecondReading` (line 56) is the one to imitate and extend; its
stub reader is configured in `open()` at line 27 and returns
`new Reading(..., "gemini-3.8-flash", false)` — the `false` is the `second()` flag, so
your test needs a variant that returns `true`.

```java
    @Test void aReusedReadingKeepsTheQuickReadingWarning()throws Exception{
```

Shape: make the stub return `second() == true`, create a note, wait with `done(...)`
(line 45), assert `quickReading` is true and `message` contains "letter by letter"; then
create a second note from the *same* `file(...)` bytes and assert the reused note has
`reusedFrom` set, `quickReading` true, and the same `message`. Also assert `readings`
stayed at 1, so you have proved it went down the reuse path and not a second reading.

Add a second assertion in the same test or a second test: a careful reading
(`second() == false`) leaves `quickReading` false and `message` blank, and reusing it
does the same.

To vary the stub's `second()` per test, add a mutable field beside `readings` and
`refusal` (lines 23–24) — e.g. `private boolean quick;` — and have the stub return
`new Reading(..., "gemini-3.8-flash", quick)`. Changing the existing stub's last
argument from the literal `false` to that field must leave every current test passing,
because the field defaults to `false`.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

Expected: `BUILD SUCCESS`, `Failures: 0`.

Then prove the test catches the bug: revert only the `n.quickReading = o.quickReading; n.message = o.message;`
line from Step 3 and re-run — `aReusedReadingKeepsTheQuickReadingWarning` must FAIL.
Restore it and report that it failed.

### Step 6 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

Also confirm an existing on-disk note still loads — a Jackson default must not break
old files:

```bash
ls data/notes 2>/dev/null | head -3
```

If `data/notes` exists and holds note folders, start the app once and confirm the notes
list renders. If it does not exist, say so in your report; the Jackson-default argument
then rests on the field's type alone, which is sound but untested here.

## Done criteria

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, at least 145 tests run.
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -c "quickReading" src/main/java/dev/litreview/model/Note.java` → `1`.
4. `grep -o "quickReading" src/main/java/dev/litreview/service/NotesService.java | wc -l` → at least `3` (set in `read`, copied in `create`, read in the `message` ternary).
5. `grep -c "quickReading" src/test/java/dev/litreview/service/NotesServiceTest.java` → at least `3`.
6. With the copy line in `create(...)` reverted, `aReusedReadingKeepsTheQuickReadingWarning` fails. Reported, not left reverted.
7. `git diff --name-only` lists only the files in **Scope**.

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aReusedReadingKeepsTheQuickReadingWarning` | `src/test/java/dev/litreview/service/NotesServiceTest.java` | `theSamePagesNeverCostASecondReading` (line 56) in the same file — it already covers the reuse path and the `readings` counter |

JUnit 5, terse, method names read as sentences; this file is the house exemplar for
notes tests.

## Maintenance note

What interacts with this: every new status transition in `NotesService`. The three that
reset `message` today (`retry` line 120, `type` line 127, `read` line 164) are the
pattern; a fourth will be written eventually. A reviewer should ask, for any new
transition that touches `message`, whether `quickReading` should also change — and the
default answer is no, because the field records how the stored reading was made, not what
the current status line says.

Second: the reuse branch in `create(...)` copies a fixed list of fields from the earlier
note. Any field added to `Note` that describes *the reading* rather than *this upload*
must be added to that list. There is nothing mechanical stopping an omission — this bug
was exactly such an omission. A reviewer seeing a new reading-describing field on `Note`
should check `create(...)`'s reuse branch in the same diff.

Third: `reading.second()` is the only producer of `quickReading`. If `NoteReader` ever
gains a third tier of model, `second()` as a boolean stops being expressive enough and
this flag will need to become a model-quality value instead — at which point the stored
JSON needs a migration story.
