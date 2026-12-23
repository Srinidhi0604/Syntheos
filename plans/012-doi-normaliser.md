# 012 — One DOI normaliser, and the duplicate-paper bug it fixes

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 2 · **Effort:** S · **Risk:** low · **Confidence:** HIGH

## Why this matters

Ten places normalise a DOI and they do not agree. The disagreement produces a user-visible
bug on the main "add a paper" path.

**The bug.** `WorkspaceService.add()`:

```java
public synchronized boolean add(String doi) {
    if(doi==null||doi.isBlank())return false;
    doi=doi.replaceFirst("(?i)^https?://doi.org/","");
    for(Paper p:state.library)if(p.getDoi().equalsIgnoreCase(doi))return false;
    List<Paper> found=dois.fetch(doi);if(found.isEmpty())return false;
    Paper p=found.get(0);content.enrich(p);state.library.add(p);save();return true;
}
```

Line 40 strips only `https://doi.org/`. It does **not** strip `dx.doi.org` or the `doi:`
prefix. Line 41 then dedups against the library using that half-normalised string, and it
does so **before** `dois.fetch(doi)` runs — and `DoiService.parseInput` (`:42`) *does*
normalise properly, so the fetched paper is stored with a clean bare DOI.

Net effect: paste `https://dx.doi.org/10.1234/abc` for a paper already in the library, the
dedup check compares `https://dx.doi.org/10.1234/abc` against the stored `10.1234/abc`,
misses, and a second copy is added. Same for `doi:10.1234/abc`.

**The disagreement.** At least three distinct patterns are in use:

| Pattern | Sites |
|---|---|
| `(?i)^(?:https?://(?:dx\.)?doi\.org/\|doi:)` — handles `dx.`, handles `doi:` | `Citations.java:21`, `DoiService.java:42` |
| `(?i)^https?://doi.org/` — no `dx.`, no `doi:`, **unescaped dot** | `WorkspaceService.java:40`, `LiteratureSearchService.java:71`, `DoiContentService.java:107` |
| `(?i)^https?://(?:dx\.)?doi.org/` — handles `dx.`, no `doi:`, unescaped dot | `CorpusImportService.java:30` |

Further DOI handling, not all of it normalisation, at `LibraryController.java:58,69`,
`ZoteroImportService.java:34`, `DoiContentService.java:54`.

The unescaped `.` in `doi.org` means the pattern also matches `doiXorg`. Harmless in
practice, but it shows these were copied rather than written.

## Scope

**In scope:** a new normaliser (place it beside the other DOI logic — `service/DoiService`
has the most complete implementation today and is the natural home, as a public static
method); the ten call sites listed above; a new test for the normaliser.

**Out of scope:**
- `Citations.isAllowed` / `canonical`. They normalise for *citation matching*, which has
  extra rules (trailing punctuation tolerance). Have them call the shared normaliser for
  the prefix-stripping part only, and leave their punctuation logic alone.
- `importPapers`'s dedup keys (id / zoteroKey / doi). Plan 019.
- `Paper.setDoi`'s missing null guard — rejected as latent-only; see `plans/README.md`.
- DOI *validation*. This plan normalises; it does not decide what a well-formed DOI is.

## Steps

### 1. Write the normaliser once

```java
/** A DOI as the library stores it: bare, lower case, with any resolver prefix removed.
 *  Accepts https://doi.org/, http://doi.org/, dx.doi.org, doi:, and surrounding space.
 *  Returns "" for null or blank. Does not validate the DOI's shape. */
public static String normalise(String raw){
    if(raw==null)return "";
    return raw.strip()
        .replaceFirst("(?i)^(?:https?://(?:dx\\.)?doi\\.org/|doi:)","")
        .strip()
        .toLowerCase(java.util.Locale.ROOT);
}
```

Two decisions to be deliberate about:

- **Lower-casing.** DOIs are case-insensitive by specification, and the existing code
  already compares with `equalsIgnoreCase` everywhere, so folding case in the normaliser is
  consistent and lets call sites use plain `equals`. But `Paper.getCiteKey()` returns the
  **stored** DOI verbatim and reports cite it that way. So normalise for *comparison*, and
  do not rewrite what is stored. Keep `setDoi` receiving the publisher's own casing.
- **The escaped dot.** `doi\\.org` — fix it here so the copied-around unescaped version
  dies with the duplicates.

### 2. Fix the dedup bug explicitly

In `WorkspaceService.add()`, normalise once and compare normalised-to-normalised:

```java
String wanted=DoiService.normalise(doi);
if(wanted.isEmpty())return false;
for(Paper p:state.library)if(DoiService.normalise(p.getDoi()).equals(wanted))return false;
List<Paper> found=dois.fetch(wanted);
```

Normalising the *stored* side too is the actual fix — a library populated before this
change may hold DOIs with prefixes, and comparing a clean input against a dirty stored
value fails in the other direction.

### 3. Replace the other call sites

Route each of the sites in the table through `normalise`. For each, check whether it wanted
case folding; `DoiContentService.java:107` compares with `equalsIgnoreCase` already, so it
can simplify to `equals` once both sides are normalised.

Do them one at a time and run the suite between each, rather than a bulk find-and-replace —
these sites are embedded in very long single lines and a careless edit is hard to spot.

### 4. Check for duplicates the bug already created

This bug has been live, so the library may already contain pairs:

```bash
# With the app running:
curl -s http://127.0.0.1:8080/api/library | python3 -c "
import json,sys,re,collections
d=json.load(sys.stdin)
def norm(s): return re.sub(r'(?i)^(?:https?://(?:dx\.)?doi\.org/|doi:)','',(s or '').strip()).strip().lower()
seen=collections.Counter(norm(p.get('doi')) for p in d.get('papers',[]) if p.get('doi'))
dupes={k:v for k,v in seen.items() if v>1}
print('duplicate DOIs already in the library:', dupes or 'none')
"
```

Report what you find. Do **not** auto-merge them — `WorkspaceService.mergePapers` exists
and is the user's call, and silently deleting a researcher's records is not this plan's
business.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# One pattern, one place:
grep -rn 'doi\\\\.org/\|doi\.org/' --include=*.java src/main/java | grep -c 'replaceFirst'
# => 1   (only inside normalise)

# No unescaped-dot copies survive:
grep -rn 'https\?://doi\.org/' --include=*.java src/main/java | grep replaceFirst | wc -l   # => 0

./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
```

The defining assertion — the duplicate bug, directly:

```bash
cat > /tmp/DoiProbe.java <<'EOF'
import dev.litreview.service.DoiService;
public class DoiProbe{public static void main(String[] a){
  String[] forms={"10.1234/abc","https://doi.org/10.1234/abc","http://doi.org/10.1234/abc",
                  "https://dx.doi.org/10.1234/abc","doi:10.1234/abc","DOI:10.1234/ABC","  10.1234/abc  "};
  String first=DoiService.normalise(forms[0]);
  for(String f:forms){String n=DoiService.normalise(f);
    System.out.println(String.format("%-32s -> %s",f,n));
    if(!n.equals(first))throw new AssertionError("not normalised to the same key: "+f);}
  if(!DoiService.normalise(null).isEmpty()||!DoiService.normalise("  ").isEmpty())
    throw new AssertionError("null/blank must normalise to empty");
  System.out.println("OK — every resolver form maps to one key");}}
EOF
javac -cp target/classes -d /tmp /tmp/DoiProbe.java && java -cp target/classes:/tmp DoiProbe
```

Before this plan the `dx.doi.org` and `doi:` rows produce different keys — which is the bug.

## Test plan

Write `src/test/java/dev/litreview/service/DoiServiceTest.java` (or extend one if plan 007
created it). Follow the house pattern — read
`src/test/java/dev/litreview/service/HostedVideoTest.java` first; a pure static
string-in/string-out method is exactly its shape. Plain JUnit 5, static `Assertions.*`,
package-private, sentence-style method names, compressed formatting, no mock library.

Cases:
1. `normalisesEveryResolverPrefixToTheSameKey` — the seven forms from the probe.
2. `returnsEmptyForNullBlankAndWhitespace`.
3. `leavesABareDoiAlone` — `10.1234/abc` → `10.1234/abc`.
4. `doesNotStripAPrefixFromTheMiddle` — `10.1234/doi:abc` keeps its `doi:`; the pattern is
   anchored and must stay anchored.
5. `treatsTheDotInDoiOrgLiterally` — `https://doiXorg/10.1/a` must **not** be stripped.
   This is the regression test for the unescaped dot.
6. `foldsCaseForComparison` — `10.1234/ABC` and `10.1234/abc` give the same key.

Then one behavioural test for the dedup fix itself. `WorkspaceService` needs collaborators,
so if it cannot be constructed in a test without Spring, say so and rely on the probe plus
the manual check below rather than writing a test that boots a context (`spring-boot-starter-test`
is not a dependency until plan 017):

```
# Manual: add 10.1234/abc, then add https://dx.doi.org/10.1234/abc.
# The second must be refused. Before this plan it created a second copy.
```

## Maintenance note

- `normalise` folds case for comparison but the stored DOI keeps the publisher's casing.
  That split is deliberate (reports cite the stored form via `Paper.getCiteKey()`); if
  someone later "simplifies" it by lower-casing on write, citation strings change. Say so
  in the javadoc.
- `Citations.isAllowed` keeps its own trailing-punctuation tolerance on top of the shared
  prefix stripping. Those are two different jobs and should stay separate.
- Watch in review: any new `replaceFirst` with a `doi.org` pattern. There should never be
  an eleventh one; the `grep -c` of 1 in the done-criteria enforces it.

## If something unexpected is true, stop

- If normalising the stored side in step 2 makes `add()` start refusing papers that used to
  be accepted, stop — it means the library holds DOIs that normalise onto each other, i.e.
  the duplicates from step 4. Report the pairs; do not weaken the comparison.
- If `DoiService.normalise` cannot be made `public static` without disturbing that class's
  structure, put it in its own tiny class rather than widening something else.
- If any regression check asserts a DOI string with a resolver prefix still attached,
  report it instead of changing the normaliser to preserve it.
