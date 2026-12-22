# 002 — Stop exposing the library: untrack live data, settle the deployment posture

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 1 · **Effort:** S · **Risk:** low (git ignore) / **needs an owner decision** (Dockerfile)
- **Confidence in the findings:** HIGH

## Why this matters

Two unrelated-looking facts combine into one risk: the researcher's entire library can
become public without anyone intending it.

**(a) Live application state is tracked in git.** `git ls-files data` returns 32 paths,
including `data/workspace.json` (1.9 MB), `data/ai-usage.json`, 20 `data/extraction-runs/*.json`
and 9 `data/agent-runs/*/sources.json`. The app writes the live library to exactly that
path — `WorkspaceService.java:18`:

```java
private final Path file=Path.of("data","workspace.json");
```

and rewrites it on every mutation (`:27`). So simply running the app dirties the working
tree with a churning 1.9 MB blob, and `git status` stops being a signal.

Collection **share tokens live in that same document** — `WorkspaceService.java:53`:

```java
if(c.shareToken.isBlank())c.shareToken=UUID.randomUUID().toString()+UUID.randomUUID();save();
```

and a token is the only thing between a public reader and `/shared/{token}`
(`LibraryController.java:54-57`). `data/pdfs/`, where uploaded and possibly unpublished
manuscripts are written (`PdfExtractionService.java:36`), is also unignored.

The tracked copy at HEAD is currently benign — `library: []`, `collections: []`, no
share token — so **nothing is leaked today**. The repo is simply configured so that the
next `git add -A` publishes everything. Fix the configuration, purge nothing.

**(b) 11 MB of generated output is tracked.** `git ls-files graphify-out | wc -l` → 151,
`du -sh graphify-out` → 11M, including `graph.json` (3.4 MB) and `graph.html` (3.1 MB).
This is regenerable derived output and tool-internal state (`.graphify_build_state.json`,
`.graphify_labels.json.sig`). `.gitignore` does not mention it.

**(c) The `Dockerfile` contradicts the documented security posture.** `README.md` states
plainly: "**No authentication, authorization or CSRF protection**" and "Do not expose
this app to the internet as it stands." Commit `a1d4560` is titled *"Add Docker build for
Render deployment"*, and `Dockerfile:14` is:

```dockerfile
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=0.0.0.0 --server.port=${PORT:-10000}"]
```

Render is a public PaaS. The same file does `RUN mkdir -p /app/data` with no volume, so
on an ephemeral container filesystem the entire JSON library is destroyed on every
redeploy — the app's only storage is a directory that does not survive a restart.

## Scope

**In scope:** `.gitignore`; `git rm --cached` of the paths listed below; `Dockerfile`;
`README.md` deployment wording. Possibly `tools/validate_corpus.py` and
`tools/BibliographyCheck.java` — see step 3.

**Out of scope:**
- Any history rewrite. The tracked contents are benign; do not run `filter-repo` or BFG.
- Deleting any file from the working tree. `git rm --cached` only.
- `data/test-corpus/research_papers_combined.xlsx` — **keep this tracked.** It is a real
  fixture that `tools/run_regressions.py:34` requires.
- `src/` — nothing here changes application behaviour.
- `Dockerfile:6`'s `-DskipTests`. Plan 001 makes CI the gate; leave that line alone.

## Steps

### 1. Rewrite the `data/` and generated-output rules in `.gitignore`

Current `.gitignore` enumerates *some* `data/` subdirectories (`data/visuals/`,
`data/design-runs/`, `data/protein-projects/`, `data/wan/`, `data/ai.properties`,
`data/*-key.dpapi`, `data/structure-cache.json*`) and misses the rest. Enumerating
exclusions is the wrong default for a directory the app writes to. Invert it:

```gitignore
# Runtime state. The app writes here; nothing under data/ is source.
data/*
!data/test-corpus/
data/test-corpus/*
!data/test-corpus/research_papers_combined.xlsx

# Generated knowledge-graph output (regenerate with /graphify)
graphify-out/
```

Keep every existing unrelated rule (`target/`, `__pycache__/`, `.env`, `.claude/`,
`.codex-review/`, `tools/ollama/`, `replica/screens/`, `benchmark_summary_report.json`,
`*.pyc`). The explicit key-file rules (`data/ai.properties`, `data/*-key.dpapi`) are now
redundant under `data/*` but **leave them in** — a belt-and-braces rule on credential
paths is worth the duplication.

### 2. Untrack, without deleting

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
git rm -r --cached --quiet graphify-out
git rm -r --cached --quiet data/agent-runs data/extraction-runs
git rm --cached --quiet data/workspace.json data/ai-usage.json
```

Verify nothing was deleted from disk and the fixture survived:

```bash
test -f data/workspace.json && echo "still on disk: good"
git ls-files data            # => data/test-corpus/research_papers_combined.xlsx  (only this)
git ls-files graphify-out | wc -l   # => 0
git status --short | grep -c '^D '  # => 0 deletions staged from the working tree
```

### 3. Handle the `101` coupling

`tools/validate_corpus.py` asserts `len(papers) == 101` and `tools/BibliographyCheck.java`
expects 101 BibTeX entries. Both numbers are only reachable because the committed
`data/workspace.json` ships someone's 101-paper library as the default state — which is
also a confusing first-run experience for a clean clone.

At HEAD the tracked `workspace.json` has `library: []`, so those checks already do not
pass against a fresh clone. Confirm that before changing anything:

```bash
python3 -c "import json;d=json.load(open('data/workspace.json'));print('library entries:',len(d.get('library',[])))"
```

- If it prints `0`: both checks are already broken against the committed state. Do not
  change their constants here — plan 018 deals with these two orphaned programs. Note the
  finding in your report and move on.
- If it prints `101`: **stop and report back.** The working copy differs from what this
  plan was written against, and untracking it will change what those checks see.

### 4. Settle the deployment posture — this needs the owner's decision

`Dockerfile` and `README.md` currently assert opposite things. Pick one and make the repo
say it once:

**Option A — local only (recommended, and the smaller change).** Delete the `Dockerfile`,
or change its `CMD` to bind loopback:

```dockerfile
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=127.0.0.1 --server.port=${PORT:-10000}"]
```

Note that a loopback bind makes the container unreachable from Render's router, which is
the point: it documents that this image is for local container use, not public hosting.
Add a comment in the file saying so, and add a line to the README's "Security and privacy"
section stating that no supported deployment path exposes the app.

**Option B — it really is deployed.** Then authentication is a prerequisite, not a
follow-up, and so is a persistent volume for `/app/data` — without one the library is
wiped on every redeploy, which is a data-loss bug independent of the security question.
That is a much larger piece of work than this plan; if the owner chooses B, **write it up
as a new plan and stop here**, having done steps 1–3 only.

**ESCAPE HATCH.** Do not guess. If you cannot get an answer on A vs B, complete steps 1–3,
leave the `Dockerfile` untouched, and report that step 4 is blocked on an owner decision.
Steps 1–3 are independently valuable and carry no risk.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

git ls-files data                       # => exactly: data/test-corpus/research_papers_combined.xlsx
git ls-files graphify-out | wc -l       # => 0
test -f data/workspace.json && echo on-disk   # => on-disk  (untracked, not deleted)
test -f data/test-corpus/research_papers_combined.xlsx && echo fixture-ok  # => fixture-ok

git check-ignore -q data/workspace.json && echo ignored          # => ignored
git check-ignore -q data/pdfs/anything.pdf && echo pdfs-ignored  # => pdfs-ignored
git check-ignore -q graphify-out/graph.json && echo graph-ignored # => graph-ignored

# The app must still start and still find its state file:
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"   # => Tests run: 26, Failures: 0, Errors: 0
python3 tools/run_regressions.py; echo $?  # => 0

git diff --name-only -- src/ | wc -l      # => 0
```

Then, as a positive check that the ignore rules actually bite:

```bash
git add -A && git status --short | grep -E 'data/|graphify-out/' | grep -v test-corpus
# => no output. If anything lists here, the ignore rules are wrong.
git reset
```

## Test plan

No unit tests — this plan changes no code paths. The verification is the `git check-ignore`
and `git ls-files` assertions above, plus the unchanged 26-test baseline proving nothing
in `src/` moved.

One manual check worth doing once, because it is the actual failure mode this plan
prevents:

```bash
# Start the app, add a paper through the UI, then:
git status --short
# => must show NOTHING under data/. Before this plan it showed a 1.9 MB modification.
```

## Maintenance note

- `data/*` with `!` exceptions is deliberately strict. When a genuinely new *fixture*
  needs committing, it must be added as an explicit negation, which forces a conscious
  decision — that is the feature, not friction.
- `WorkspaceService.java:18` hardcodes `Path.of("data","workspace.json")` relative to the
  working directory, which is why `README.md` warns "Run from the project root". If a
  future change makes the state path configurable, revisit these ignore rules.
- Watch in review: any PR that adds a path under `data/` to git. There should never be
  one again except a fixture with a stated reason.
- The 11 MB already in history is not reclaimed by this plan. That is fine; raise a
  history rewrite only if repo size becomes a real problem, and never as a drive-by.

## If something unexpected is true, stop

- If `data/workspace.json` at HEAD contains a non-empty `library` or any `shareToken`,
  stop and report. Untracking it is still right, but the owner needs to know a real
  library and live tokens were committed, and should rotate those tokens.
- If `git rm --cached` reports anything as deleted from the working tree, revert
  immediately — the `--cached` flag was dropped.
- If `run_regressions.py` starts failing after step 2, the suite depended on a tracked
  `data/` file this plan did not account for. Report which one rather than re-adding it.
