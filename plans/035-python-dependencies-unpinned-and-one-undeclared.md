# 035 — Python dependencies float, and one import is not declared at all

- **Written against:** commit `83550ca`, branch `fixes/plans-026-031-v2`
- **Tier:** 4 · **Effort:** S · **Risk:** low · **Confidence:** HIGH
- **Audit finding:** 19

## Why this matters

`requirements.txt` is seven lines, every one of them a range:

```
biopython>=1.83,<2
freesasa>=2.2,<3
fastapi>=0.110,<1
uvicorn>=0.29,<1
requests>=2.31,<3
numpy>=1.26,<3
anthropic>=1,<2
```

Two separate problems live here.

### (a) An import that is in no requirements file

`pipeline.py:243-244`, inside `LiveAgnesAIAgent.poll_proposals`:

```python
if self.provider == "gemini":
    from google import genai
    from google.genai import types
```

`google-genai` appears nowhere in `requirements.txt`. The import is lazy, inside a provider
branch, so the service starts fine and the failure waits until someone sets
`SYNTHEOS_AI_PROVIDER=gemini` — a documented, supported configuration (README's environment
table lists `SYNTHEOS_AI_PROVIDER` with `gemini` as a value). They then get an
`ImportError` mid-run, after the structure has been fetched and the physics engine built.

Note the asymmetry that makes this an oversight rather than a decision: the Claude branch
immediately below (`pipeline.py:256`) does `import anthropic`, and `anthropic>=1,<2` **is**
declared. The same author declared one lazy import and not the other.

**There is a third undeclared import, and it is deliberate — do not "fix" it.** `benchmarks.py:7`
imports `esm_scorer`, which uses `torch` and `fair-esm`, neither of which is in
`requirements.txt`. That is on purpose, and `esm_scorer.py:16-18` says so:

> Everything here is optional. `torch` and `fair-esm` are not in requirements.txt, so
> `score_mutation` returns None when they are absent and the rest of the engine is unaffected.

The module imports cleanly without them (`torch` is imported lazily inside `_load`) and every
caller handles `None`. That is exactly what the gemini branch fails to do. The distinction to
carry through this plan: an undeclared dependency whose absence is **handled** is an optional
feature; one whose absence raises `ImportError` halfway through a run is a defect. Adding
`torch` to `requirements.txt` would put a multi-hundred-megabyte download into the worker
image to no benefit, so leave it out and say why in the report.

### (b) Ranges, and a container that resolves them fresh every build

`platform/worker.Dockerfile` runs `pip install --no-cache-dir -r requirements.txt`. With
ranges and no lock file, two builds a week apart install different code from the same commit.
`numpy>=1.26,<3` spans the NumPy 2.0 boundary, which changed scalar promotion and repr; this
service does float arithmetic in `benchmarks.py` and `pipeline.py` and formats the results
for display. `biopython<2` and `freesasa<3` cover whole major-version ranges of libraries
that parse PDB files and compute surface areas — the inputs to every score.

Combined with plan 034's finding that **nothing in CI installs or imports this service at
all**, there is no point at which a bad resolution would be noticed before a user sees it.

This is a low-risk, small-effort plan whose value is almost entirely in (a). Do not let the
pinning discussion crowd it out.

## Scope

**In scope:** `requirements.txt`; a lock file if one is chosen; `platform/worker.Dockerfile`
if the install command changes; the README's dependency or benchmark-service section if it
states how to install.

**Out of scope:**
- Adding CI steps to install and import — that is plan 034 step 1. The two plans meet here; whichever lands second should check the other did it, not do it twice.
- `platform/package.json` and the Node side, which has `package-lock.json` already.
- Changing provider code, adding a provider, or touching `poll_proposals` beyond what declaring a dependency requires.
- Upgrading anything. Pin what is installed and working now; a version bump is a separate change with its own testing.

## Steps

### 1. Find out what the gemini branch actually needs, and whether it works

Do not simply add a line. `from google import genai` and `from google.genai import types`
are the modern `google-genai` package, not the older `google-generativeai`. Confirm which
one provides `genai.Client(api_key=...)` and
`types.GenerateContentConfig(response_mime_type=..., temperature=...)` as used at
`pipeline.py:245-253`.

**If the call signatures in `pipeline.py` do not match the current `google-genai` API, stop
and report.** That would mean the branch is not merely undeclared but broken, which is a
bigger finding than this plan covers and should not be quietly fixed while adding a
dependency line.

### 2. Declare it

Add the package with the same range style its neighbours use. It belongs in
`requirements.txt` proper, not a dev file: it is needed at runtime for a supported
configuration.

Note in the commit message that this branch has no test and no CI coverage, so "declared"
here means "installable", not "verified to work".

### 3. Decide pinning, and say which you chose

Two defensible answers. Pick one, state it, do not do both:

**Option A — a lock file (preferred).** Keep `requirements.txt` as the human-edited range
list, and add a resolved `requirements.lock` (`pip-compile`, or `pip freeze` from a clean
install) that the Dockerfile and CI install instead. Reproducible builds, ranges still
readable, upgrades become a visible diff.

**Option B — pin exact versions in `requirements.txt`.** Simpler, one file, no new tool.
Costs the readable intent of the ranges and makes upgrades a manual edit.

Whichever is chosen, the resolved versions must come from an install that actually works on
**Python 3.11**, which is what CI uses (`.github/workflows/ci.yml:24`) — not from whatever
Python happens to be on the machine doing the work. This matters: the development machine
these plans were written on runs Python 3.14, where several of these packages resolve
differently or not at all.

### 4. Make the container use it

If a lock file is chosen, `platform/worker.Dockerfile` must install from it. A lock file
nothing installs from is worse than none, because it looks like a guarantee.

### 5. Verify a clean install, twice

In a fresh virtual environment on Python 3.11, install from whatever the Dockerfile now
uses, then import every module:

```bash
python -c "import main, pipeline, benchmarks, agnes_judge, compute_benchmark_pipeline"
```

Then do it a second time in a second clean environment and confirm the installed versions
are identical. That second run is the entire point of the change; without it this is a
guess.

Report both version lists.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# The gemini import is declared:
grep -ci 'google' requirements.txt     # => at least 1

# Every third-party top-level import appears in requirements, EXCEPT the deliberate optional
# pair (torch, esm) documented in esm_scorer.py. Compare by eye; stdlib and local modules excluded:
grep -rhoE '^\s*(import|from) [a-zA-Z_][a-zA-Z0-9_]*' *.py | awk '{print $2}' | sort -u
# => expected third-party: Bio anthropic fastapi freesasa google numpy pydantic requests
# => expected and intentionally absent: torch, esm

# If Option A: the Dockerfile installs the lock, not the ranges
grep -n 'requirements' platform/worker.Dockerfile

# A clean 3.11 environment builds and imports:
python3.11 -m venv /tmp/syntheos-dep-check
/tmp/syntheos-dep-check/bin/pip install -q -r <the file the Dockerfile uses>
/tmp/syntheos-dep-check/bin/python -c "import main, pipeline, benchmarks, agnes_judge, compute_benchmark_pipeline" && echo imports

# Nothing in the application changed:
git diff --name-only -- '*.py' | wc -l   # => 0
```

That last line is the shape of this plan: it is a packaging change, not a code change.

## Test plan

There is nothing to unit-test. The verification is the two clean installs in step 5 and the
version comparison between them, reported as a list. State explicitly:

- which Python version the resolution was done on,
- the resolved version of all eight packages,
- whether the two environments matched.

If plan 034 has already landed, `python -m pytest` passing in the clean environment is a
stronger end-to-end check than the import line, and should be used instead.

## Maintenance note

- The lazy provider imports (`google.genai`, `anthropic`) are the reason this was invisible: an undeclared dependency inside an `if` branch fails only for whoever picks that branch. Any new provider added to `poll_proposals` has the same trap — declare its package in the same commit.
- A lock file goes stale silently. If Option A is chosen, say in the README how to regenerate it, or the next person will edit `requirements.txt` and wonder why nothing changed.
- `numpy<3` is the range most likely to bite, because 2.0 changed behaviour this service depends on. If a pin is ever relaxed, that is the one to test first.
- Watch in review: a new `import` inside a function body with no matching requirements line.

## If something unexpected is true, stop

- If the gemini branch's API calls do not match the current `google-genai`, report it and stop (step 1). Do not fix the branch here.
- If pinning current versions makes a clean install fail on Python 3.11 — because something already installed is only available for another version — that is a live packaging bug. Report the package and the error rather than loosening the pin to make it pass.
- If `freesasa` or `biopython` turn out to need system libraries not in `python:3.12-slim` beyond the `build-essential` the Dockerfile already installs and removes, say so: it means the image build is more fragile than the requirements file suggests.
