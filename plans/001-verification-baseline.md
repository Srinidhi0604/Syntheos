# 001 — Verification baseline: CI, Maven wrapper, JDK pin, runnable regressions

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 0 — run this before any other plan
- **Effort:** S · **Risk of the change:** low · **Confidence in the finding:** HIGH

## Why this matters

This repo has 26 JUnit tests and seven substantial regression programs, and **nothing
ever runs them**. There is no `.github/` directory and no CI configuration of any kind.
The only automated build path that exists, the `Dockerfile`, builds with `-DskipTests`
(line 6), so it proves only that the code compiles.

Worse, the regression suite — which is where this project's real coverage lives — cannot
be run as documented. `tools/run_regressions.py` shells out to bare `javac` and `java`,
and on a stock macOS box those resolve to `/usr/bin/java`, the Apple stub:

```
$ java -version
The operation couldn't be completed. Unable to locate a Java Runtime.
```

Maven works only because Homebrew Maven carries its own JDK (27). So `mvn test` runs,
`python3 tools/run_regressions.py` does not, and the two test systems target different
Javas. There is also no `mvnw`, so every contributor must hand-install a matching
Maven and JDK.

Every other plan in this directory states its done-criteria as "CI is green". That is
only meaningful once CI exists. Hence tier 0.

## Current state

`tools/run_regressions.py` (56 lines, no `main()`, no argparse) — the java invocations:

```python
subprocess.run(['javac', '-cp', classpath, '-d', str(classes), str(root / 'tools/RegressionCheck.java'), ...], check=True)
subprocess.run(['java', '-cp', classpath, 'AiUsageGuardCheck'], check=True)
subprocess.run(['java', '-cp', classpath, 'SourceAndChartCheck'], check=True)
subprocess.run(['java', '-cp', classpath, 'StructureCheck', str(root)], check=True)
subprocess.run(['java', '-cp', classpath, 'MutationCheck'], check=True)
```

It builds its classpath by unzipping `BOOT-INF/lib/*.jar` out of the packaged fat jar
into `.codex-review/test-libs/`, so it requires `mvn package` to have run first. Each
`subprocess.run(..., check=True)` raises on a non-zero child and the checks use
`throw new AssertionError(...)`, so the script already exits non-zero on failure — it is
usable as a CI gate today, unchanged in that respect.

`Dockerfile:6`:

```dockerfile
RUN mvn -B -DskipTests package
```

`.gitignore` already covers `target/` and `.codex-review/`.

## Scope

**In scope — create or modify only these:**
- `.github/workflows/ci.yml` (new)
- `mvnw`, `mvnw.cmd`, `.mvn/wrapper/` (new, generated)
- `tools/run_regressions.py` (java resolution only)
- `.editorconfig` (new)
- `README.md` — the "Build and test" section only
- `requirements.txt` — add upper bounds

**Out of scope — do not touch:**
- Any file under `src/`. This plan adds no tests and changes no behaviour.
- `pom.xml` dependency or plugin lists. Plan 017 adds `spring-boot-starter-test`; do not
  pre-empt it here.
- `Dockerfile`. Its `-DskipTests` is defensible once CI is the gate; plan 002 touches
  this file for a different reason and will conflict if you edit it too.
- The `tools/*Check.java` programs themselves. Plan 010 changes one assertion in
  `MutationCheck.java`; plan 018 deals with the orphaned checks.

## Steps

### 1. Add the Maven wrapper

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
mvn -N wrapper:wrapper -Dmaven=3.9.9
```

Verify:

```bash
./mvnw -v        # must print Apache Maven 3.9.9
git status --short   # must show mvnw, mvnw.cmd, .mvn/ as new
```

Expected: three new paths, no modification to `pom.xml`.

### 2. Make `tools/run_regressions.py` resolve a real JDK

Replace the bare `'javac'` and `'java'` strings with paths resolved at startup. Add this
near the top of the file, after the existing imports, and use `JAVAC` / `JAVA` in every
`subprocess.run` call in the file:

```python
def _jdk_tool(name):
    """Resolve a JDK tool, preferring JAVA_HOME; PATH java is an Apple stub on macOS."""
    home = os.environ.get('JAVA_HOME')
    if home:
        candidate = pathlib.Path(home) / 'bin' / name
        if candidate.is_file():
            return str(candidate)
    found = shutil.which(name)
    if found:
        probe = subprocess.run([found, '-version'], capture_output=True, text=True)
        if probe.returncode == 0:
            return found
    raise SystemExit(
        f'Cannot find a working {name}. Set JAVA_HOME to a JDK 17 install, e.g.\n'
        f'  export JAVA_HOME=/opt/homebrew/opt/openjdk@17'
    )

JAVAC = _jdk_tool('javac')
JAVA = _jdk_tool('java')
```

`os` and `subprocess` are already imported; add `pathlib` and `shutil` to the imports if
they are not present.

Verify the failure path first, then the success path:

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
env -u JAVA_HOME python3 tools/run_regressions.py; echo "exit=$?"
# Expected: the "Cannot find a working javac" message and a non-zero exit,
# NOT a Python traceback.
```

### 3. Run the regression suite once, for real, and record which checks need network

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
mvn -q -DskipTests package && python3 tools/run_regressions.py; echo "exit=$?"
```

Expected: `exit=0`.

**ESCAPE HATCH.** If any individual check fails here, **stop and report back** with that
check's name and output. Do not "fix" it — a failing check at `1a09731` is itself a
finding this plan did not anticipate, and the owner needs to see it before anything is
changed. In particular, if a check fails because it tried to reach the network
(`doi.org`, `api.openalex.org`, `files.rcsb.org`), record which one and proceed to step 4
with that check excluded from CI via an env guard rather than deleting it.

### 4. Add the CI workflow

Create `.github/workflows/ci.yml`:

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
          cache: maven
      - name: Unit tests
        run: ./mvnw -B test
      - name: Package
        run: ./mvnw -B -DskipTests package
      - uses: actions/setup-python@v5
        with:
          python-version: '3.11'
      - name: Regression checks
        run: python3 tools/run_regressions.py
```

Notes for whoever runs this:
- `actions/setup-java` sets `JAVA_HOME`, which is exactly what step 2 now reads.
- `run_regressions.py` needs `data/test-corpus/research_papers_combined.xlsx`, which is
  tracked in git, so no secrets or fixtures need provisioning.
- `run_regressions.py` already scrubs `GEMINI_API_KEY` / `OPENAI_API_KEY` /
  `OPENROUTER_API_KEY` from the child environment, so no AI provider is contacted.

### 5. Add `.editorconfig`

The main source uses an unusually compressed style (no spaces around operators, multiple
statements per line). Nothing enforces it, so the first contributor whose IDE reformats
on save will produce an unreviewable diff. This file does not reformat anything; it only
stops editors from fighting the existing style.

```ini
root = true

[*]
charset = utf-8
end_of_line = lf
insert_final_newline = true
trim_trailing_whitespace = true

[*.{java,py,js,css,html,xml,yml,yaml,md}]
indent_style = space
indent_size = 4

[*.{js,css,html,yml,yaml,json}]
indent_size = 2

[*.md]
trim_trailing_whitespace = false
```

### 6. Put upper bounds on the Python dependencies

`requirements.txt` currently uses floors only, so a future major release of numpy or
FastAPI lands silently:

```
biopython>=1.83
freesasa>=2.2
fastapi>=0.110
uvicorn>=0.29
requests>=2.31
numpy>=1.26
```

Add ceilings at the next major for each, e.g. `numpy>=1.26,<3`, `fastapi>=0.110,<1`.
Do not pin exact versions and do not add a lockfile — that is a larger decision and this
plan should not make it.

### 7. Update the README's build section

In `README.md`, under "Build and test", replace the bare `mvn` commands with `./mvnw`
and state the `JAVA_HOME` requirement explicitly, because this is the single most common
way a clean clone fails:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17   # macOS/Homebrew; any JDK 17 works
./mvnw test
./mvnw -DskipTests package && python3 tools/run_regressions.py
```

Do not rewrite any other part of the README. Plan 018 handles the documentation drift.

## Done criteria

All of these must hold. They are commands, not judgements.

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

./mvnw -v | head -1                      # => Apache Maven 3.9.9
./mvnw -B test 2>&1 | grep "Tests run:"  # => Tests run: 26, Failures: 0, Errors: 0
./mvnw -B -DskipTests package            # => BUILD SUCCESS
python3 tools/run_regressions.py; echo $? # => 0

env -u JAVA_HOME python3 tools/run_regressions.py 2>&1 | grep -c "Cannot find a working"
# => 1  (a clear message, not a traceback)

test -f .github/workflows/ci.yml && echo ci-present   # => ci-present
test -f .editorconfig && echo editorconfig-present    # => editorconfig-present
git diff --name-only -- src/ | wc -l                  # => 0  (no source touched)
```

The test count must be exactly 26 — this plan adds no tests. If it differs, something
outside scope was changed.

## Test plan

No new tests. This plan's deliverable *is* the mechanism that runs the existing ones.

The one thing to verify by hand is that CI actually fails on a real break. After the
workflow is committed and green once, confirm the gate works:

```bash
git switch -c ci-gate-check
# Introduce a deliberate failure in an existing test, e.g. change an expected
# string in src/test/java/dev/litreview/service/HostedVideoTest.java
./mvnw -B test   # => must FAIL
git switch main && git branch -D ci-gate-check
```

Do not push that branch. The point is to confirm locally that a red test turns the build
red; a CI config that passes unconditionally is worse than none.

## Maintenance note

- Plan 017 adds `spring-boot-starter-test` and MockMvc slices. When it lands, the
  `./mvnw -B test` step here will start running many more tests; the `Tests run: 26`
  assertion in *this* plan's done-criteria is a point-in-time check and should not be
  copied forward as a permanent CI assertion.
- `run_regressions.py` reconstructs its classpath from `target/literature-review-0.1.0.jar`.
  That filename embeds the version from `pom.xml`. If the version is ever bumped, this
  script breaks silently with a confusing classpath error — worth a follow-up to derive
  the name rather than hardcode it. Out of scope here.
- Watch in review: anyone adding a step to `ci.yml` that needs a secret. The regression
  suite's value is that it needs none; keep it that way.

## If something unexpected is true, stop

- If `./mvnw -B test` reports anything other than 26 passing tests at `1a09731`, stop.
  The baseline in this plan is wrong and every other plan's gate is built on it.
- If `mvn -N wrapper:wrapper` modifies `pom.xml` beyond adding the wrapper plugin
  metadata, revert and report.
- If any regression check turns out to require network access, do not delete it and do
  not add retries — report which one, and leave it out of CI behind an env guard.
