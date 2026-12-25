# 030 — Word text boxes are extracted twice (`mc:AlternateContent`)

- **Written against:** commit `ae2d4f8`, branch `main`
- **Effort:** S–M · **Risk of the change:** low · **Confidence in the finding:** MEDIUM
- **This finding was never tried against a file Microsoft Word itself produced. Step 1 is to verify it. If it does not reproduce, STOP and report — do not apply a speculative fix.**

## Why this matters

`NotePages.word(...)` turns an uploaded `.docx` into the note's typed text and its page
images. It walks *every* element of `word/document.xml` in document order and appends
every `w:t` it meets and every `blip`/`imagedata` it meets.

Word does not store a text box once. For anything it must render in both modern and
legacy clients — text boxes, shapes, SmartArt, some charts — it writes an
`mc:AlternateContent` element holding an `mc:Choice` subtree *and* an `mc:Fallback`
subtree that carry **the same content** in two representations (DrawingML in the Choice,
VML in the Fallback). A consumer is supposed to pick one. This walker picks both.

What a user would see: a lab note written with a text box gets that box's text pasted
into the note twice, which then flows into `NoteParts.find(...)` — so a hypothesis or a
variant inside a box is extracted twice and shown twice in the key-parts list. A picture
placed inside such a shape can likewise become two pages, and every page costs reading
allowance against the handwriting reader.

## Current state

`src/main/java/dev/litreview/service/NotePages.java`, lines 92–110 at `ae2d4f8`:

```java
        NodeList all = xml(parts.get("word/document.xml")).getElementsByTagNameNS("*", "*");
        for (int i = 0; i < all.getLength(); i++) {
            Element e = (Element) all.item(i);
            switch (e.getLocalName()) {
                case "p" -> { if (!typed.isEmpty() && !typed.toString().endsWith("\n\n")) typed.append("\n\n"); }
                case "t" -> typed.append(e.getTextContent());
                case "tab" -> typed.append(' ');
                case "br" -> typed.append('\n');
                case "blip", "imagedata" -> {
                    String id = "";
                    for (int a = 0; a < e.getAttributes().getLength(); a++) if (Set.of("embed", "id").contains(String.valueOf(e.getAttributes().item(a).getLocalName())) && e.getAttributes().item(a).getPrefix() != null) id = e.getAttributes().item(a).getNodeValue();
                    byte[] picture = parts.get("word/" + targets.getOrDefault(id, ""));
                    if (picture == null || !(starts(picture, 0xFF, 0xD8, 0xFF) || starts(picture, 0x89, 'P', 'N', 'G'))) continue;
                    BufferedImage image = photo(picture);
                    if (Math.max(image.getWidth(), image.getHeight()) >= 300) add(pages, image);// smaller ones are logos and icons
                }
                default -> {}
            }
        }
```

`getElementsByTagNameNS("*", "*")` returns **every** element in the document in document
order, descendants included. There is no filter on ancestry: an `mc:Fallback` subtree is
walked exactly like body content. Note also that `blip` and `imagedata` are *both*
handled — those are the DrawingML and VML picture elements respectively, i.e. precisely
the Choice and Fallback representations of the same picture. The parser is namespace-aware
(`factory.setNamespaceAware(true)`, line 114), so `e.getLocalName()` and a namespace test
on the ancestor chain are both available.

### What the plan's author could verify, and what they could not

- **Verified:** the traversal semantics. A hand-built `document.xml` of the shape Word
  writes, with one `mc:AlternateContent` containing a `mc:Choice` and a `mc:Fallback`
  that each hold `<w:txbxContent><w:p><w:r><w:t>Box text</w:t></w:r></w:p></w:txbxContent>`,
  walked with the same "all elements in document order" DOM call, yields the `w:t` text
  **twice**: body text once, then `Box text`, then `Box text` again.
- **NOT verified:** that Microsoft Word, on a real machine, writes that structure for a
  plain text box in a document a researcher would actually upload. No `.docx` exists
  anywhere in this repository (`find . -name '*.docx' -not -path './.git/*'` → nothing)
  and no copy of Word was available. Whether Word emits `mc:AlternateContent` for a given
  box depends on its version and the compatibility mode of the document.

That gap is why Step 1 exists and why this plan may end in "stopped, did not reproduce".

## Scope

**You may touch, and only these:**

- `src/main/java/dev/litreview/service/NotePages.java` — only inside `word(...)`
- `src/test/java/dev/litreview/service/NotesServiceTest.java`

**Do not touch:** `NotesService.java`, `NoteParts.java`, `NoteReader.java`, `Note.java`,
anything else.

**Do not:** reformat `NotePages.java` — it is one of the newer, conventionally formatted
notes files (4-space indent, spaces around `=`); match it, not the dense
`WorkspaceService.java` style. `src/main/java/dev/litreview/service/NotePages.java` is
its own exemplar. Do not refactor the PDF or image branches of `NotePages`, do not touch
the EXIF/orientation code, and do not fix any other finding you notice.

## Steps

### Step 0 — baseline

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

Expected: `Tests run: 144, Failures: 0, Errors: 0`, `BUILD SUCCESS`; regressions exit 0.

### Step 1 — VERIFY THE DUPLICATION BEFORE CHANGING ANYTHING

Get a real `.docx` containing a text box and look at its `word/document.xml`.

Try, in this order:

1. If LibreOffice is installed (`ls /Applications/LibreOffice.app` or `which soffice`),
   build a document with a text box and save as `.docx`. **Caveat: LibreOffice's
   round-trip is not Word's.** If this is all you have, say so explicitly in your report
   — it demonstrates the extractor's behaviour on a plausible file, not on Word's output.
2. If the user has any `.docx` on the machine that contains a text box, use it. Do not go
   hunting through personal documents; ask rather than browse.
3. Otherwise, write the `document.xml` by hand to the structure described above and treat
   the result as a **structural** confirmation only.

Then unzip and inspect:

```bash
mkdir -p /tmp/docxcheck && cd /tmp/docxcheck && unzip -o <the>.docx word/document.xml && grep -c "AlternateContent" word/document.xml
```

Expected if the finding holds: a count of 1 or more, and inside each
`mc:AlternateContent` you will find the box's text under both `mc:Choice` and
`mc:Fallback`. Check that by eye:

```bash
python3 -I -c "
import sys,xml.dom.minidom as m
d=m.parse('word/document.xml')
print([e.firstChild.data for e in d.getElementsByTagNameNS('*','t') if e.firstChild])
"
```

Expected if the finding holds: the box's text appears twice in that list.

Finally prove it end to end: feed the file through the real extractor. Add a temporary
test to `NotesServiceTest` that reads the bytes and asserts on
`NotePages.read(List.of(new NotePages.Source("box.docx", bytes))).typed()` — count the
occurrences of the box's text.

**ESCAPE HATCH (mandatory):**

- If the document has **no** `mc:AlternateContent`, or the box's text appears **once**
  in `typed()`, then the finding does not reproduce for this file. **STOP. Report that
  it did not reproduce, with the grep output and the `typed()` value.** Do not apply the
  fix, and do not go looking for a different file to make it reproduce.
- If the duplication reproduces but through some *other* mechanism (a `w:txbxContent`
  that Word genuinely stores twice, a nested `v:textbox` without `mc:AlternateContent`),
  **STOP and report the actual structure** rather than skipping `mc:Fallback`, which
  would not fix it.

Only continue to Step 2 if `mc:Fallback` is demonstrably the second copy.

### Step 2 — skip `mc:Fallback` subtrees

The namespace is
`http://schemas.openxmlformats.org/markup-compatibility/2006`; the local name is
`Fallback`. Because the walk is a flat `NodeList` rather than a recursion, you cannot
"not descend" — you must test each element for a `Fallback` ancestor and skip it.

Add a private helper beside `xml(...)` (line 112), and a constant for the namespace:

```java
    private static final String MARKUP_COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
    /** Word stores a text box or shape twice, as an mc:Choice and an mc:Fallback of the same content. Reading both puts the box's text in the note twice and its picture on two pages. */
    private static boolean inFallback(Element e) {
        for (Node n = e.getParentNode(); n != null; n = n.getParentNode())
            if (n.getNodeType() == Node.ELEMENT_NODE && "Fallback".equals(n.getLocalName()) && MARKUP_COMPATIBILITY.equals(n.getNamespaceURI())) return true;
        return false;
    }
```

`org.w3c.dom.*` is already imported (line 21), so `Node` needs no new import. `NotePages`
is a package-private `final class`, which is why the test in the same package can call
`NotePages.read(...)` directly — keep it that way.

and guard the loop body, right after the cast:

```java
            Element e = (Element) all.item(i);
            if (inFallback(e)) continue;
```

Two judgement calls, decided here so you do not have to:

- **Match on the namespace URI, not just the local name.** A document could legitimately
  contain some other element called `Fallback`. The parser is namespace-aware, so
  `getNamespaceURI()` is populated.
- **Skip the whole subtree, not just `w:t`.** A picture inside the Fallback must be
  skipped too, which is the second half of the finding. The single `continue` does both.

Cost: `inFallback` walks up the ancestor chain per element, so the loop becomes O(n·depth)
rather than O(n). Word documents are shallow and `MAX_BYTES` already caps the input; this
is not worth optimising. Do not add a memo map.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

Expected: `BUILD SUCCESS`. In particular `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages`
(line 114) must still pass — it builds a `.docx` with no `AlternateContent`, so the guard
must be a no-op for it.

### Step 3 — the test

`NotesServiceTest` already has everything you need: a `zip(Map<String,byte[]>)` helper
(line 122) that builds a docx-shaped archive, a `file(name, bytes)` helper (line 44), and
`aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` (line 114) as the model, whose
XML template is:

```java
        String xml="<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\"><w:p><w:r><w:t>Hypothesis: R175H lowers stability.</w:t></w:r></w:p>%s</w:document>";
```

Add:

```java
    @Test void aWordTextBoxIsNotReadTwice()throws Exception{
```

Build a `document.xml` that declares the real markup-compatibility namespace and holds
one `mc:AlternateContent` with an `mc:Choice` and an `mc:Fallback` carrying the same
`<w:t>` text and the same `r:embed` picture reference. Then:

- assert the box's text occurs exactly once in the note's `text` — count with
  `n.text.split("Box text",-1).length-1 == 1`, not `contains`, since `contains` passes
  either way;
- assert `n.pages.size()` is 1, not 2, for the picture inside the box.

Note the existing test's placeholder namespaces (`xmlns:w="w"`) are deliberately fake and
work because the code matches on local names. For **your** test the `mc` namespace must
be the real URI, because `inFallback` matches on it. Declare
`xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"` and keep `w`,
`a`, `r` as they are.

Verification:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test -Dtest=NotesServiceTest
```

Then prove it catches the bug: remove the `if (inFallback(e)) continue;` line and re-run
— `aWordTextBoxIsNotReadTwice` must FAIL with the count at 2. Restore it and report that
it failed.

Delete the temporary Step 1 test if you added one; the permanent test above replaces it.

### Step 4 — full gate

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test
python3 tools/run_regressions.py
```

## Done criteria

Either:

**(A) the finding did not reproduce** — nothing committed beyond the removal of any
temporary test, and a report stating what the real `.docx` contained, with the grep and
`typed()` output. This is a legitimate outcome, not a failure.

Or **(B) it reproduced and is fixed**, all machine-checked:

1. `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 && ./mvnw -B test` → `Failures: 0, Errors: 0`, `BUILD SUCCESS`, at least 145 tests run.
2. `python3 tools/run_regressions.py` → exit 0.
3. `grep -c "inFallback" src/main/java/dev/litreview/service/NotePages.java` → `2` (definition plus one call site).
4. `grep -c "markup-compatibility" src/main/java/dev/litreview/service/NotePages.java` → `1`.
5. `grep -c "aWordTextBoxIsNotReadTwice" src/test/java/dev/litreview/service/NotesServiceTest.java` → `1`.
6. With the guard line removed, `aWordTextBoxIsNotReadTwice` fails. Reported, not left reverted.
7. `git diff --name-only` lists exactly the two files in **Scope**.

Your report must state, in one sentence, **which kind of file you verified against** —
Word-produced, LibreOffice-produced, or hand-written XML — because that is the difference
between confirming the finding and confirming only the traversal.

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aWordTextBoxIsNotReadTwice` | `src/test/java/dev/litreview/service/NotesServiceTest.java` | `aTypedWordFileNeedsNoReadingAndItsPicturesBecomePages` (line 114) — same `zip`/`file` helpers, same inline XML template approach |

JUnit 5, terse, behaviour-named. Count occurrences; never assert with `contains` on a
duplication bug.

## Maintenance note

What interacts with this: any extension of `word(...)` to read more of OOXML — headers
and footers (`word/header*.xml`, not read today), footnotes, comments, or
`w:txbxContent` handling. Each new part has the same `mc:AlternateContent` problem, and
the `inFallback` guard only covers `document.xml` because that is the only part the zip
filter at line 80 keeps.

A reviewer should watch for two things. First, anyone "simplifying" the ancestor walk
back out — the flat `getElementsByTagNameNS("*","*")` traversal makes ancestry the only
way to express "skip this subtree", and that is not obvious from the one-line guard.
Second, the inverse bug: if a future change starts preferring `mc:Fallback` over
`mc:Choice` (VML is simpler to parse), text in documents that only have a Choice subtree
would silently vanish — the opposite failure, and much harder to notice than a duplicate.
