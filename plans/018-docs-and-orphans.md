# 018 — Documentation drift and orphaned checks

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 4 · **Effort:** S · **Risk:** low · **Confidence:** HIGH

## Why this matters

`README.md` is unusually candid — it lists about fifteen of its own limits, which is rarer
and more valuable than most projects manage. That is exactly why the places where it is
wrong matter: readers have been given good reason to trust it.

### (a) Every agent-mode number in the README is wrong

The README's agent table says:

| Mode | Sources used (as documented) |
|---|---|
| Balanced | "Up to 24 screened" |
| Deep | "Up to 40 requested, but screening sees at most 40 candidates" |

The code says otherwise. `ResearchRun.java:124` sets the candidate pool:

```java
List<Paper> ranked = ai && !owner.useLibrary ? agent.rank(question, results).stream().limit(deep ? 80 : 50).toList() : results.stream().limit(ai ? 80 : 10).toList();
```

and `:157` sets how many are selected:

```java
int max = deep ? 24 : 12;
```

So Balanced is pool 50 / selected 12, and Deep is pool 80 / selected 24. The README's "24"
is Deep's *selected* count printed against Balanced, and Deep's "40 / 40" matches neither
number. All four figures are wrong.

### (b) Two check programs are never run, and one writes into the repo

`tools/run_regressions.py:20` compiles seven files and **does not include**
`tools/BibliographyCheck.java`. Nothing at all invokes `tools/validate_corpus.py`.

Both require a hand-started server: `BibliographyCheck.java:4` fetches
`http://localhost:8080/references.bib`, and `validate_corpus.py:10` sets
`BASE = 'http://localhost:8080'`. Both hardcode the constant `101`, which is only reachable
because a 101-paper `data/workspace.json` was committed — and plan 002 untracks it.

Worse, `validate_corpus.py` **writes `CORPUS_VALIDATION.md` into the repo root** as a side
effect, so it cannot be run from CI without producing a diff.

The effect is dead weight that looks like coverage: the end-to-end export checks — CSV
shape, 101 BibTeX entries, every stored evidence quote present in its source text — run only
when somebody remembers to do it by hand, which is to say never.

### (c) A comment that contradicts its own code

`VariantNotation.java:28` claims `T47D` is not read as a change, and the regex does not
implement that. **Plan 010 owns this** — it is listed here only so the documentation sweep
does not "fix" the comment independently and mask the real bug.

## Scope

**In scope:** `README.md` (the agent-mode table and the routes/flows figures);
`tools/run_regressions.py`; `tools/BibliographyCheck.java`; `tools/validate_corpus.py`;
`CORPUS_VALIDATION.md`; `.gitignore` if `CORPUS_VALIDATION.md` becomes generated.

**Out of scope:**
- `VariantNotation.java:28` — plan 010.
- `README.md`'s "Build and test" section — plan 001 rewrites it.
- `README.md`'s security and known-issues sections. They are accurate and are the reason the
  rest of this audit could exclude so much; leave them alone except where plan 002's
  deployment decision requires a line.
- Rewriting the README's prose style. It is good. Change figures, not voice.

## Steps

### 1. Correct the agent-mode figures from the source

Read `ResearchRun.java:119-205` yourself and derive every number in the table — do not copy
them from this plan. State pool and selected separately, since conflating them is how the
error arose:

| Mode | AI calls in the run | Candidates ranked | Sources selected |
|---|---|---|---|
| Fast | none | 10 | 10 |
| Balanced | ~4, plus up to 6 per-paper | 50 | 12 |
| Deep | ~4, plus up to 6 per-paper | 80 | 24 |

Then check the rest of the "End-to-end data flows" section against the code the same way —
the search-flow figures ("OpenAlex semantic search, 50 results", "up to 10 pages of 100",
"add 20 from Crossref", "11 OpenAlex requests") are all checkable against
`LiteratureSearchService`, and at least some are likely to have drifted too. **Report which
ones you verified and which you corrected.**

### 2. Decide what happens to the two orphans

Both need a running server, so they cannot simply be added to `run_regressions.py`. Pick one:

**Option A — wire them in behind a server step (preferred).** Extend `run_regressions.py`
with an optional stage that starts the packaged jar on a free port, waits for readiness,
runs both checks against it, and shuts it down. Parameterise the `101` from the actual
library size rather than hardcoding it, and make `validate_corpus.py` write its report to a
path given on the command line — defaulting to the scratch directory, never the repo root.

**Option B — delete them and fold their assertions into `RegressionCheck`.** The valuable
assertions are the CSV shape, the BibTeX entry count and "every stored evidence quote
appears in its source text". `RegressionCheck` already constructs a `WorkspaceService`
directly and could assert all three without a server. This is less faithful (it skips the
HTTP layer) but it actually runs, which is worth more.

**ESCAPE HATCH.** If you cannot get a decision, do step 1 and step 3 and report step 2 as
open. Do **not** delete a check on your own judgement — a check nobody runs is still a record
of what someone once thought worth asserting.

### 3. Stop `validate_corpus.py` writing into the working tree

Whatever is decided in step 2, this is unconditional: a script must not emit a tracked file
as a side effect. Either take an output path argument defaulting outside the repo, or add
`CORPUS_VALIDATION.md` to `.gitignore` and note in the file's header that it is generated.

Check whether the committed `CORPUS_VALIDATION.md` (120 lines) is currently stale relative
to what the script would produce. If it is, say so — a stale generated file in git is how
readers get misled twice.

### 4. Decouple the `101` constant

`tools/validate_corpus.py`, `tools/BibliographyCheck.java` and the committed
`data/workspace.json` are coupled through that number, and plan 002 untracks the workspace
file. Derive the expected count from the library at runtime instead of hardcoding it. If
either check is deleted under Option B, this resolves itself.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# The README's agent figures now match the code:
grep -n 'limit(deep ? 80 : 50)' src/main/java/dev/litreview/research/ResearchRun.java   # => 1
grep -n 'deep ? 24 : 12' src/main/java/dev/litreview/research/ResearchRun.java           # => 1
grep -c '40 requested' README.md     # => 0
grep -c 'Up to 24 screened' README.md # => 0

# No script writes a tracked file:
grep -n 'CORPUS_VALIDATION' tools/validate_corpus.py
# => the path must come from an argument or default outside the repo
git check-ignore -q CORPUS_VALIDATION.md && echo ignored || echo "tracked — acceptable only if regenerated deliberately"

# The magic number is gone from both checks (or they are deleted):
grep -rn '101' tools/validate_corpus.py tools/BibliographyCheck.java 2>/dev/null | wc -l   # => 0

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures
python3 tools/run_regressions.py; echo $?   # => 0
git diff --name-only -- src/main/ | wc -l   # => 0  (docs and tools only)
```

That last line is the point: this plan changes no application behaviour at all.

## Test plan

No unit tests — nothing in `src/main` changes. The verification is that each corrected
figure was derived from the source by reading it, and the report must say so figure by
figure:

```
README claim            | code location                  | was | is
Balanced sources used   | ResearchRun.java:124,157        | 24  | 50 ranked / 12 selected
Deep sources used       | ResearchRun.java:124,157        | 40  | 80 ranked / 24 selected
...
```

A documentation fix with no audit trail is just a different set of unverified numbers.

If Option A is taken, the test is that `run_regressions.py` still exits 0 with the new
server stage, and still exits non-zero when a check fails — induce one failure deliberately
and confirm, as plan 001 does for CI.

## Maintenance note

- Figures in prose drift silently because nothing checks them. The three constants in this
  plan (`80`, `50`, `24`, `12`) are the ones most likely to be tuned next. A comment at
  `ResearchRun.java:124` and `:157` saying "if you change this, update the agent table in
  README.md" is cheap and is the only mechanism available without a docs test.
- Under Option A, `run_regressions.py` gains a server lifecycle and becomes slower and more
  fragile. If it starts flaking in CI, the answer is to move the assertions down to
  `RegressionCheck` (Option B), not to add retries.
- Watch in review: a new generated file appearing in the repo root.

## If something unexpected is true, stop

- If the README's search-flow figures turn out to be *correct* and only the agent table
  drifted, say so plainly — it narrows the problem and means the docs are in better shape
  than this plan assumed.
- If `BibliographyCheck` or `validate_corpus.py` fails for a reason unrelated to the `101`
  constant when run against a live server, that is a live bug in an export path. Report it
  as a new finding; do not fix it here.
- If plan 002 has already untracked `data/workspace.json`, both checks will report 0 papers.
  That is expected, not a regression — note it and proceed with step 4.
