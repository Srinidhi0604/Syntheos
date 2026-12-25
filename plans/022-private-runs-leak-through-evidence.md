# 022 — Private note runs must not leak through the protein evidence routes

Written against commit `ae2d4f8` (branch `main`). Check with:

```bash
git rev-parse --short HEAD   # expect ae2d4f8
```

If HEAD is not `ae2d4f8`, re-read every excerpt below against the working tree before
changing anything. If an excerpt no longer matches, **STOP and report back** rather than
guessing which way the code moved.

This plan is self-contained. It does not depend on any other plan, and no other plan
depends on it. It may run in any order, or in parallel with plans 021 and 023–025.

---

## Why it matters

A research run started from someone's handwritten notes is private to the email that made
it. The app has a single rule for that — `SignedIn.maySee` — and every reader of the
session list goes through it. Every reader except one.

`MutationEvidence.savedDocuments()` walks **all** sessions and harvests the papers each one
retrieved, with no owner filter at all. It feeds two public HTTP routes that carry no
requester identity, so the papers another person's private hypothesis run pulled down are
served to anyone who asks.

Concretely, the wrong behaviour a user would see:

* Ana uploads a page of handwritten notes, and the app starts a private run on the
  hypothesis she wrote there. The run retrieves 18 papers about, say, a particular TP53
  variant in a particular cancer. Her notes and her run are hidden from everyone else —
  `/api/agent/sessions` will not list the run, and the workspace page strips it out.
* Bo, signed in as himself, opens the protein page for P04637 and the Evidence panel loads
  `/api/mutations/P04637/evidence`.
* Bo's panel lists Ana's 18 papers, each labelled **"research session"**, with a quoted
  sentence from each. The *subject* of Ana's private hypothesis is legible from the paper
  titles alone.

Nothing about this is intentional. The `"research session"` label was written for shared
runs, back when every run was shared. The notes feature added private runs and added
`owner` filtering to every *other* reader; this one was missed.

---

## Current state

### `src/main/java/dev/litreview/service/MutationEvidence.java` lines 45–72

```java
    /** Reads the library and saved research sessions; when {@code query} is not blank, also the papers a live search for it returns (not saved). */
    public Evidence find(String accession,String query){
        var land=mutations.landscape(accession);
        List<Doc> docs=savedDocuments();
        String searched=null;
        if(query!=null&&!query.isBlank()){searched=query.trim();for(Paper p:workspace.searchDetailed(searched).papers())docs.add(doc(p,"search"));}
        var found=analyse(land,docs);
        return new Evidence(accession,found.pins(),found.unmatched(),found.papersRead(),searched,found.publications());
    }

    /** Reading saved passages does not require an AlphaMissense dataset. */
    public Evidence passages(ProteinSources.Details protein){
        return analyse(protein.accession(),protein.name(),protein.gene(),protein.sequence(),savedDocuments(),null);
    }

    private List<Doc> savedDocuments(){
        List<Doc> docs=new ArrayList<>();
        WorkspaceState state=workspace.state();
        for(Paper p:state.library)docs.add(doc(p,"library"));
        for(var session:state.sessions)for(Paper p:session.sources)docs.add(doc(p,"research session"));
        return docs;
    }
```

Line 64 is the leak. `state.sessions` is every session, private ones included.

### The rule every other reader uses — `src/main/java/dev/litreview/web/SignedIn.java` lines 17–18

```java
    /** Runs started from notes are private to their owner. Every other run is shared, as before. */
    static boolean maySee(AgentSession s, HttpServletRequest request) { return s.owner.isBlank() || s.owner.equals(email(request)); }
```

### The two readers that do it right

`src/main/java/dev/litreview/web/AgentWorkspaceController.java:53`

```java
    public List<Map<String,Object>> sessions(){return workspace.state().sessions.stream().filter(s->SignedIn.maySee(s,request)).map(s->{...
```

`src/main/java/dev/litreview/web/WorkspaceController.java:23`

```java
        var state=workspace.state();state.sessions.removeIf(s->!SignedIn.maySee(s,request));
```

### The routes that reach the leak — `src/main/java/dev/litreview/web/MutationController.java` lines 29–53

```java
    @GetMapping("/api/structures/entry/{accession}/passages")
    public ResponseEntity<?> passages(@PathVariable String accession){
```
```java
    @GetMapping("/api/mutations/{accession}/evidence")
    public ResponseEntity<?> evidence(@PathVariable String accession,@RequestParam(defaultValue="") String search){
```

Neither method takes an `HttpServletRequest`, and `MutationController` holds no `request`
field — so neither can know who is asking.

### Why they cannot know — `platform/auth.mjs` lines 112–118

```js
const USER='x-syntheos-user';
/** Tells the app who is signed in, for the pages that keep things private. A copy sent by the browser is always removed. */
async function identify(req){
  delete req.headers[USER];
  if(!/^\/(?:api\/(?:notes|agent)|app|workspace|agent|reports|reviews)(?:[/?]|$)/.test(req.url)||!has(req,'syntheos.session_token'))return;
  const email=(await auth?.api.getSession({headers:new Headers({cookie:req.headers.cookie})}).catch(()=>null))?.user?.email;
  if(email)req.headers[USER]=encodeURIComponent(email);
}
```

`/api/mutations/...` and `/api/structures/...` match neither alternative in that regular
expression, so the gateway sets no `X-Syntheos-User` header on them. Even if
`MutationController` asked for the request, `SignedIn.email(request)` would return `""`
there, and `maySee` would admit only the shared sessions — which is exactly the behaviour
this plan implements directly.

### `AgentSession.owner` — `src/main/java/dev/litreview/model/WorkspaceState.java` lines 82–83

```java
        /** Set only on runs from handwritten notes: the email that may see the run, the notes as Markdown, and the note they came from. */
        public String owner="", notes="", noteId="";
```

A blank `owner` means an ordinary shared run. Non-blank means private.

---

## The approach to take — one approach, not a menu

**Skip every session whose `owner` is non-blank, inside `savedDocuments()`.**

These two routes have no requester identity and cannot get one without a gateway change, so
the only correct answer they can give is "shared runs only" — which is precisely what
`maySee` would compute for a request with no header. Doing it directly in
`savedDocuments()` is one line, needs no new parameter threaded through two public methods,
and cannot drift from `maySee` because it is the same predicate reduced to the case where
the email is unknown.

**Mentioned, not required, for later:** the better structural answer is a
`sessionsVisibleTo(String owner)` query on `WorkspaceService`, so visibility stops being
re-derived at each of the now-four call sites (`AgentWorkspaceController`,
`WorkspaceController`, `MutationEvidence`, and whatever comes next). **Do not build that in
this plan.** It touches a shared service used by background workers and deserves its own
reviewable change.

---

## Steps

### Step 1 — filter the private sessions out

Edit `src/main/java/dev/litreview/service/MutationEvidence.java`. Replace line 64 so
`savedDocuments()` reads:

```java
    private List<Doc> savedDocuments(){
        List<Doc> docs=new ArrayList<>();
        WorkspaceState state=workspace.state();
        for(Paper p:state.library)docs.add(doc(p,"library"));
        // These routes carry no requester identity (platform/auth.mjs sets X-Syntheos-User only for the notes, agent and page paths), so a run that is private to one person is left out entirely.
        for(var session:state.sessions){if(!session.owner.isBlank())continue;for(Paper p:session.sources)docs.add(doc(p,"research session"));}
        return docs;
    }
```

Style: `MutationEvidence.java` is the **dense** older style — no space around `=`, several
statements per line, braces on the same line. Match it exactly, as written above. The
comment is load-bearing: it says *why* a filter sits here with no email to compare against.

Verify it compiles:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B -q compile
```

Expected: no output and exit status 0.

### Step 2 — add the test

Create `src/test/java/dev/litreview/service/MutationEvidenceTest.java`. There is no test
class for `MutationEvidence` yet; the closest exemplars are
`src/test/java/dev/litreview/service/ResiduePassagesTest.java` (which already drives
`MutationEvidence.analyse` with hand-built `Doc`s) and
`src/test/java/dev/litreview/service/NotesServiceTest.java` (for the `@TempDir` +
`WorkspaceService` setup). Imitate both: JUnit 5, dense, one behaviour-named method
written as a sentence.

```java
package dev.litreview.service;

import dev.litreview.model.Paper;
import dev.litreview.model.WorkspaceState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/** The protein evidence routes carry no requester identity, so they must serve shared runs only. */
class MutationEvidenceTest {
    @TempDir Path dir;
    private static Paper paper(String doi,String text){var p=new Paper("Paper "+doi,"A. Author","2025",doi);p.setAbstractText(text);return p;}
    private static WorkspaceState.AgentSession session(String owner,Paper p){var s=new WorkspaceState.AgentSession();s.owner=owner;s.sources=List.of(p);return s;}

    @Test void aRunThatIsPrivateToOnePersonContributesNoDocuments(){
        var workspace=new WorkspaceService(null,null,new LibraryEvents(),dir.resolve("workspace.json"));
        workspace.addSession(session("",paper("10.1/shared","Shared P02754 mentions L5A.")));
        workspace.addSession(session("ana@x.org",paper("10.1/private","Private P02754 mentions L5A.")));
        var evidence=new MutationEvidence(null,workspace).passages(new ProteinSources.Details("P02754","Example","LGB","Bos taurus",5,"MKCLL",List.of(),null));
        assertEquals(List.of("10.1/shared"),evidence.publications().stream().map(MutationEvidence.Publication::doi).toList(),"another person's private run must not be read");
        assertTrue(evidence.pins().stream().allMatch(pin->pin.doi().equals("10.1/shared")));
    }
}
```

Notes on why this test works, so you can repair it if a detail is off rather than guessing:

* The test sits in package `dev.litreview.service`, so it can reach the package-private
  record `ProteinSources.Details` and the package-private `WorkspaceService` constructor
  `WorkspaceService(DoiService,DoiContentService,LibraryEvents,Path)` —
  `WorkspaceServiceTest.java:17` uses that same constructor with `null` for the first two.
* `passages()` never dereferences the `MutationService`, so `new MutationEvidence(null,
  workspace)` is safe; the constructor only assigns its two fields
  (`MutationEvidence.java:42–43`).
* Both papers must name the protein, or `analyse` skips them before the owner filter would
  matter (`MutationEvidence.java:87–88`: *"a paper that never names the protein is simply
  another paper"*). `P02754` appears in both abstracts for that reason.
* `L5A` against the sequence `MKCLL` is a real match at position 5, so each paper that is
  read produces a pin — the same arrangement `ResiduePassagesTest` uses.

Verify:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B test -Dtest=MutationEvidenceTest
```

Expected: `Tests run: 1, Failures: 0, Errors: 0` and `BUILD SUCCESS`.

Sanity-check that the test actually catches the bug: temporarily revert Step 1, re-run, and
confirm it **fails** with two publications instead of one. Then restore Step 1. Do not
commit the reverted state.

### Step 3 — prove nothing else moved

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
./mvnw -B clean package
python3 tools/run_regressions.py
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```

`./mvnw -B clean package` must come first: `tools/run_regressions.py` reads
`target/literature-review-0.1.0.jar` to build its classpath and fails without it.
`tools/MutationCheck.java` runs inside `run_regressions.py` and exercises
`MutationEvidence.analyse` — it builds its `Doc`s by hand and never touches sessions, so it
should be unaffected. If it fails, **STOP and report back**.

---

## Scope boundaries

**You may touch only these files:**

* `src/main/java/dev/litreview/service/MutationEvidence.java`
* `src/test/java/dev/litreview/service/MutationEvidenceTest.java` (new)

**Do not touch:**

* `platform/auth.mjs` — widening the `identify()` path regex to cover `/api/mutations` and
  `/api/structures` would be a gateway change with its own blast radius, and it is **not**
  this plan. If you think it is required, **STOP and report back**.
* `src/main/java/dev/litreview/web/MutationController.java` — do not add an
  `HttpServletRequest` parameter or a `request` field.
* `src/main/java/dev/litreview/web/SignedIn.java`.
* `src/main/java/dev/litreview/service/WorkspaceService.java` — in particular, do **not**
  add `sessionsVisibleTo(...)` in this plan.
* `src/main/java/dev/litreview/model/WorkspaceState.java`.

**Do not:**

* Refactor the rest of `MutationEvidence.java`. The dense formatting, the `HARMFUL` /
  `TOLERATED` keyword lists, the `analyse` overloads and the record declarations all stay.
* Reformat the file or rewrap its lines.
* Change the `"research session"` source label, the `MAX_PINS` / `MAX_UNMATCHED` caps, or
  the de-duplication keys.
* Fix any of the other four findings in this round (the verdict printing "none contradict
  it" while a counter-claim went unverified, a Word upload losing its typed text on a second
  read, an interrupted research run stuck forever, or both strong page readers hitting
  their cap). Each has its own plan.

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
→ `Tests run: 145, Failures: 0, Errors: 0` across 28 test classes (144 tests in 27 classes
before this plan, plus the 1 test in the 1 new class added here), and `BUILD SUCCESS`.

```bash
./mvnw -B test -Dtest=MutationEvidenceTest
```
→ `Tests run: 1, Failures: 0, Errors: 0`.

```bash
python3 tools/run_regressions.py
```
→ exit status 0.

```bash
node --test platform/ocr.test.mjs platform/auth.test.mjs tools/check-protein-lab.cjs tools/check-benchmark-explorer.cjs tools/check-run-review.cjs tools/check-workpad-topology.cjs tools/check-secondary-structure.cjs tools/check-web-contracts.cjs
```
→ exit status 0, no `fail` lines.

```bash
grep -n 'owner.isBlank' src/main/java/dev/litreview/service/MutationEvidence.java
```
→ exactly one match, inside `savedDocuments()`.

```bash
git diff --stat && git status --porcelain
```
→ exactly one modified file and one new test file, both listed under "You may touch only
these files".

---

## Test plan

| New test | File | Imitate |
|---|---|---|
| `aRunThatIsPrivateToOnePersonContributesNoDocuments` | `src/test/java/dev/litreview/service/MutationEvidenceTest.java` (new) | `src/test/java/dev/litreview/service/ResiduePassagesTest.java` for the protein/variant arrangement, and `src/test/java/dev/litreview/service/WorkspaceServiceTest.java:17` for the `@TempDir` + four-argument `WorkspaceService` constructor |

Existing tests that must keep passing unchanged:

* `src/test/java/dev/litreview/service/ResiduePassagesTest.java` — drives
  `MutationEvidence.analyse` directly with hand-built `Doc`s. Untouched by an owner filter
  one level up, but it is the canary that `analyse` was not altered.
* `src/test/java/dev/litreview/web/NotesPrivacyTest.java` — pins `SignedIn.maySee`,
  including that an ordinary run with a blank owner *stays* shared. Your filter must agree
  with it: blank owner means visible.
* `tools/MutationCheck.java`, run by `python3 tools/run_regressions.py`.

---

## Maintenance note

What interacts with this later:

* **Any new caller of `workspace.state().sessions`.** This is the third place that has had
  to re-derive session visibility by hand, and the first that got it wrong. Before adding a
  fourth, build `WorkspaceService.sessionsVisibleTo(String owner)` and move all of them onto
  it. That is a follow-up, not this plan.
* **Widening `platform/auth.mjs`'s `identify()` regex.** If `/api/mutations` or
  `/api/structures` ever gains an identity header, this filter becomes too strict — the
  signed-in person's *own* private runs would still be skipped. At that point the filter
  should become a real `maySee` call with the request threaded in. Leave a reviewer a reason
  to look here: the comment added in Step 1 names the gateway file.
* **Any new field on `AgentSession` that carries private content** (`notes` and `noteId`
  already do). Anything that reads sessions without an owner check will leak it the same
  way.

What a reviewer should watch for:

* That the filter is on `owner`, not on `notes` or `noteId`. A private run could in
  principle have had its notes cleared (`NotesService.delete` at
  `NotesService.java:137` sets `notes=""` and `noteId=""` but leaves `owner`), and it must
  still stay private.
* That shared runs — `owner` is `""` — are still read. The regression here would be
  silently emptying the Evidence panel for everyone.
* That no identity parameter was threaded into `find()` or `passages()`; their signatures
  must be unchanged.

---

## Escape hatches

**STOP and report back, rather than improvising, if:**

* `git rev-parse --short HEAD` is not `ae2d4f8` and any excerpt above no longer matches the
  file.
* `tools/MutationCheck.java` or `ResiduePassagesTest` fails after your change — that means
  `analyse` was altered, which this plan does not ask for.
* `new MutationEvidence(null, workspace)` throws a `NullPointerException` — the constructor
  would then be doing more than assigning fields, and the test needs a real
  `MutationService`, which needs an AlphaMissense dataset this repo may not carry.
* `ProteinSources.Details` or the four-argument `WorkspaceService` constructor is not
  reachable from a test in package `dev.litreview.service`.
* You conclude the fix needs a change in `platform/auth.mjs` or `MutationController.java`.
  This plan deliberately avoids both; if that is wrong, say so rather than widening the
  change.
