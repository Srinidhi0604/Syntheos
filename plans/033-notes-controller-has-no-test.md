# 033 — `NotesController` has no test, and it is the gate on unconfirmed text

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 3 · **Effort:** M · **Risk:** low · **Confidence:** HIGH
- **Audit finding:** 15

## Why this matters

`NotesService` has 19 tests. `NotePages` and `NoteParts` are covered through them.
`NotesController` — the only thing standing between a browser and all of it — has none.

That matters because the controller is not a thin pass-through. It holds four rules that
exist nowhere else:

**(a) Only confirmed text may leave.** `NotesController.java:90-93`:

```java
private static Note confirmed(Note n) {
    if (!n.confirmed) throw new IllegalStateException("Check the text and confirm it first.");
    return n;
}
```

`confirmed(...)` guards both `/send` and the `notes.md` download. The whole point of the
handwriting flow is that a model's reading of someone's handwriting is checked by a human
before it is acted on. If this check is dropped or inverted, an unreviewed transcription —
possibly from the *quick* reader, with misread variants and transposed digits — goes
straight to the research agent, which spends API budget on it and writes a report from it.

**(b) `[unclear]` must be resolved before a run starts** (`:78`). The reader writes
`[unclear]` where it could not read the handwriting. Sending that to the agent means
searching for the wrong thing.

**(c) The private fields are stripped from every response.** `:96-97`:

```java
m.keySet().removeAll(Set.of("owner", "fingerprint", "attempts"));
if (n.readBy.startsWith("gemini")) m.put("readBy", "handwriting");
```

`owner` is an email address. `fingerprint` is what links two uploads of the same pages.
Both are removed on the way out, on every single response, because `view(...)` is the one
exit. One `@ResponseBody` returning a `Note` directly would leak both.

**(d) Not signed in means no notes at all** (`:85-88`): `owner()` throws 401, and `list()`
returns an empty list rather than someone else's. `SignedIn.email` trusts the
`X-Syntheos-User` header the gateway sets — so this is the second half of the privacy
boundary that plan 007 and the loopback bind cover from the other side.

None of (a) through (d) is asserted anywhere. `NotesPrivacyTest` tests `SignedIn.maySee`,
which is a different method on a different class and does not reach the controller.

### Why it has no test, and why that is now fixable

This project has **no Spring context tests at all** — no `@SpringBootTest`, no `MockMvc`,
no `@WebMvcTest`. Controllers are tested by constructing them directly:
`ProteinProjectControllerTest` builds a `ProteinProjectController` with an `ObjectMapper` and
a `@TempDir`, calls its methods, and asserts on the returned records and the thrown
`ResponseStatusException`. `NotesPrivacyTest` builds a `MockHttpServletRequest` and adds the
header by hand.

Both pieces needed are therefore already in use in this codebase. This is not a plan to
introduce a web test framework — **do not introduce one**.

## Scope

**In scope:** a new `src/test/java/dev/litreview/web/NotesControllerTest.java`.

**Out of scope:**
- Changing `NotesController` itself. If a rule cannot be tested without changing it, say so
  and stop — a controller change is a different plan with different risk.
- `NotesService` behaviour, which has its own 19 tests. Where a test here needs a real
  service, build one on a `@TempDir` as `NotesServiceTest` does; do not re-test reading.
- The gateway's half of the privacy boundary (`platform/auth.test.mjs` covers it).
- `/api/notes/{id}/pages/{number}` image bytes beyond "a stranger cannot fetch them".

## Steps

### 1. Build the controller by hand, the way the two existing tests do

`NotesController(NotesService, ResearchRun, WorkspaceService, HttpServletRequest)`. The
request is Spring's per-request stand-in; a `MockHttpServletRequest` substitutes for it
directly, as in `NotesPrivacyTest`.

`NotesServiceTest` already shows how to construct a `NotesService` on a `@TempDir` with a
stubbed reader — copy that setup rather than inventing one. For `ResearchRun` and
`WorkspaceService`, prefer real instances on temp directories over mocks; this project does
not use a mocking library and should not start here.

**If `ResearchRun` cannot be constructed in a test without a live provider, stop and report
that** — it is a design observation worth more than the test, and plan 032 may change it.

### 2. Write one test per rule, named as a sentence

Match the existing naming (`aWaitingNoteIsContinuedBySweepWhenItsTimerNeverFires`):

```
unconfirmedTextCannotBeSentToTheAgent
unconfirmedTextCannotBeDownloaded
aHypothesisStillHoldingUnclearCannotBeSent
aNoteResponseNeverCarriesTheOwnerOrTheFingerprint
whichModelReadThePagesIsNotToldToTheBrowser
signedOutCallersGetNoNotesAndCannotReachAnother
```

For the sent-to-agent tests, assert on the *refusal* — the exception and its message — not
on the agent. The message text is user-facing and worth pinning: "Check the text and confirm
it first." is what the page shows.

### 3. Make the stripping test resistant to new fields

`a NoteResponseNeverCarriesTheOwnerOrTheFingerprint` should assert the three keys are absent,
and should also fail loudly if `Note` gains a new field that `view(...)` does not consider.
The cheap way: assert the response key set equals an expected set, so a new private field
appearing in `Note` breaks this test rather than silently shipping.

That is the single highest-value assertion in this plan. A future field called `email`,
`deviceId` or `rawText` would otherwise reach the browser with nothing objecting.

### 4. Confirm each test fails without its rule

For each of (a)–(d), break the rule in a scratch copy and confirm the matching test fails.
Do **not** break them in the repo. `NotesServiceTest`'s own plans used
`/private/tmp/.../mut-*` scratch copies for exactly this; follow that.

Report the six results. A test that still passes with its rule removed is not a test.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

test -f src/test/java/dev/litreview/web/NotesControllerTest.java && echo present

# No web test framework was introduced:
grep -rc 'SpringBootTest\|MockMvc\|WebMvcTest\|Mockito\|@Mock' src/test/java/dev/litreview/web/NotesControllerTest.java  # => 0

# The controller itself did not change:
git diff --name-only -- src/main/java/dev/litreview/web/NotesController.java | wc -l   # => 0

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test -Dtest=NotesControllerTest 2>&1 | grep "Tests run:"   # => 6+ run, 0 failures
./mvnw -B test 2>&1 | grep "Tests run:"                              # => 0 failures
```

## Test plan

The plan *is* the test plan. What makes it credible is step 4: six rules, six deliberate
breakages, six confirmed failures, reported individually. State them as a table:

```
rule                         | broken by                          | test failed?
unconfirmed text cannot send | removing the !n.confirmed throw    | yes
owner is stripped            | removing "owner" from removeAll    | yes
...
```

Without that table this is six tests that compile and pass, which proves nothing about
whether they would catch a regression.

## Maintenance note

- `view(...)` being the single exit is what makes (c) hold. If a new endpoint returns a
  `Note` without going through it, the key-set assertion will not catch that — it only
  guards the fields, not the exits. A reviewer should treat any new `@ResponseBody` in this
  controller that does not call `view(...)` as a bug.
- These tests construct real collaborators on temp directories, so they are slower than pure
  unit tests. If `NotesControllerTest` starts dominating the suite, make the `ResearchRun`
  collaborator a fake rather than reaching for a mocking library.
- Watch in review: a new field on `Note` with no corresponding decision in `view(...)`.

## If something unexpected is true, stop

- If any of the four rules turns out **not** to hold today — for instance if some path
  reaches the agent without `confirmed(...)` — that is a live bug, not a missing test.
  Report it as a new finding with the call path, and write the test as a failing one rather
  than quietly fixing the controller.
- If constructing `NotesController` needs more than the four collaborators, that is a
  dependency the audit did not see; report the list before writing six tests around it.
