# Advisor plans — Syntheos

Written against commit `1a09731` (branch `main`) on 2026-12-22 by a read-only audit.
Every plan is self-contained: an executor needs no other plan and no prior conversation.

**Plan files are deleted once their plan is done.** Every plan below is done, so none remain; this table is the record of what was
planned, what was decided and what was found. The text of any plan is in git history: `git log --diff-filter=D --format=%h -- plans/`
lists the commit that removed them, and `git show <that commit>^:plans/NNN-name.md` reads one.

## How these were produced

Four read-only audits (correctness, security, tests/tooling, architecture/performance)
fanned out over the repo; every finding was then re-opened and verified in the source
before it reached a plan. Only HIGH-confidence findings were planned. Related findings
that touch the same files and would land as one reviewable change share a plan.

## Verification baseline (true at `1a09731`)

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
mvn test
# => Tests run: 26, Failures: 0, Errors: 0 -- BUILD SUCCESS
```

The machine's default Maven JDK is 27; this project targets 17 and there is no `mvnw`.
Every plan's done-criteria assume the `JAVA_HOME` export above.

## Execution order

Plan 001 establishes the gate the rest are checked against. Run it first.
After that, plans within a tier are independent and may run in any order or in parallel.

| Tier | Plans | Why this tier |
|---|---|---|
| 0 | 001 | Verification baseline. Everything else's done-criteria depend on CI running. |
| 1 | 002, 003, 007, 008, 009 | Security and data exposure. No dependency on each other. |
| 2 | 004, 005, 006, 010, 012, 015 | Correctness bugs in isolated units. |
| 3 | 011, 013 | Integrity seam and cheap perf. 011 should land before 017. |
| 4 | 014, 016, 018 | Larger but low-risk consolidation. |
| 5 | 017 | Tests for the integrity seam. Needs 001 (CI) and 011 (seam settled). |
| 6 | 019 | Architecture debt. Needs 017's characterization tests first. |

## Status

| # | Plan | Tier | Effort | Status |
|---|---|---|---|---|
| 001 | Verification baseline: CI, Maven wrapper, JDK pin, runnable regressions | 0 | S | DONE |
| 002 | Stop exposing the library: untrack live data, settle the deployment posture | 1 | S | DONE |
| 003 | Python service: CORS default and Agnes key name | 1 | S | DONE |
| 004 | Design pipeline metrics contract | 2 | S | DONE |
| 005 | composite_score must rank on the metrics it claims | 2 | M | DONE |
| 006 | AiUsageGuard: fail closed, charge once per call | 2 | S | DONE |
| 007 | Server-side SSRF allowlist for fetched PDF URLs | 1 | S | DONE |
| 008 | Reject non-http(s) URLs in templates and JS; add CSP | 1 | S | DONE |
| 009 | CSV formula injection in both exports | 1 | S | DONE |
| 010 | VariantNotation: stop reading T47D as a variant | 2 | S | DONE |
| 011 | One definition of quote provenance | 3 | M | DONE |
| 012 | One DOI normaliser | 2 | S | DONE |
| 013 | Cheap performance wins on hot read paths | 3 | S | DONE |
| 014 | Workspace write amplification and session retention | 4 | M | DONE |
| 015 | Input-parsing robustness and stale import write-back | 2 | M | DONE |
| 016 | Front-end consolidation | 4 | M | DONE (last two ad-hoc wrappers converted; Protein Lab and Benchmarks walked with the console, other pages checked for a 200 only) |
| 017 | Tests for the anti-fabrication seam | 5 | M | DONE |
| 018 | Documentation drift and orphaned checks | 4 | S | DONE (Option A: both export checks run against a jar started on a spare port over a seeded library) |
| 019 | Architecture debt, staged | 6 | L | DONE |
| 020 | Handwritten notes, and a Tools section that explains itself | – | L | DONE |
| 021 | The verdict must not print "none contradict it" when a paper pointed the other way | – | S | DONE |
| 022 | Private note runs must not leak through the protein evidence routes | – | S | DONE |
| 023 | A Word upload's typed text must survive a second reading | – | S | DONE |
| 024 | An interrupted research run must be reported as failed, not left running forever | – | S | DONE |
| 025 | When both strong page readers hit their daily cap mid-read, try the lite ones | – | S | DONE |
| 026 | Network calls must not run while the global workspace lock is held | – | L | DONE |
| 027 | A routine saved as "monthly" silently runs weekly | – | S | DONE |
| 028 | Background workers write stale `Paper` objects back | – | M | DONE (one extra method on WorkspaceService; see the commit) |
| 029 | Reusing an earlier reading drops the "quick reading" warning | – | S | DONE |
| 030 | Word text boxes are extracted twice | – | S | DONE (hand-written XML only: no Word on this machine) |
| 031 | A scheduled note retry fires hours late after the Mac sleeps | – | M | DONE (clock gap measured: 1,118,043 s behind) |
| 032 | The private-notes provider override rides a ThreadLocal | 3 | M | DONE (the provider now rides on `Model`; per-paper extraction and the report prompt also read the provider and were moved too, which the plan had not seen) |
| 033 | `NotesController` has no test | 3 | M | DONE (six rules, six deliberate breakages, six matching failures; the happy path of `send` is not covered, it needs an Agnes key) |
| 034 | The Python benchmark service has no tests | 3 | M | DONE (CI now installs the lock and imports every module; the tests pin behaviour, not correctness) |
| 035 | Python dependencies float, and one import is undeclared | 4 | S | DONE (lock file resolved on Python 3.11; the worker image is 3.12 and was not built, because Docker was not running) |
| 036 | Neither server checks the Host header | 2 | M | DONE (a foreign Host with a matching Origin did pass both servers; a real rebinding browser was never arranged, so this is defence against an unproven path; Compose runs not done, run natively instead) |
| 037 | `pdb_id` reaches a file path unvalidated, `rounds` has no ceiling | 2 | S | DONE (the traversal was not reachable on this machine: RCSB answers 404 first, so it was an unenforced contract, not a demonstrated write) |
| 038 | Say what the active-site gate protected: record it, render it, name sites the chain lacks, gate interface contacts | 2 | S | DONE (no plan file; found in review. `protein.site_protection` shows in the saved report, the no-sites chip no longer ends in "· residue —", `tools/check-site-gate.py` runs in CI. `docs/functional-sites.md` carries the refreshed line references) |
| 039 | The ligand safety check could not find a ligand, so a heme or zinc contact read "no detected risk" | 2 | S | DONE (`find_residue` skips every HETATM residue; ligands now found by their own residue and read from every chain, tested on the committed 1MBN and 4INS. Report-only by decision: it shows in the saved report and does not change PASSED/REJECTED. `pytest` no longer needs the network) |
| 040 | A crashed functional-site assessment became `None`; an unmeasured interface passed the gate as zero | 2 | S | DONE (the assessment is recorded as UNKNOWN with its error; an interface count that failed to measure is rejected, so the gate and `_safety_rate` agree; the 6.0 Å clearance is one constant) |
| 041 | The final safety rate is the gate agreeing with itself, and the page presented it as an improvement | 2 | S | DONE (the card now says so. The number is unchanged: removing it is a product decision) |
| 042 | "Elastic-network hinge centrality" and the strain formula claimed methods the code lacks | 2 | S | DONE (relabelled in the page, docstrings, BENCHMARKS.md, README and glossary; JSON keys kept so saved runs parse. Stage A's prompt still says "critical dynamic hinge" and rejects above 85, hand-picked and unvalidated: left alone because changing it changes model behaviour) |
| 043 | An omitted confidence became 50 and an omitted tier "silver"; no record of which model answered | 3 | S | DONE (both stay absent and show no chip; `rank` still falls back to list order, which is the order the model returned; each behavioral stage records `answered_by`, and a double failure names both models) |

### Plans 021–037 — a later audit, against `ae2d4f8`

Plans 001–020 were written against commit `1a09731`. Plans 021–025 come from a **second,
later read-only audit against commit `ae2d4f8`**, after the handwritten-notes feature of
plan 020 had landed. That audit produced 21 verified findings; these five are the ones that
are user-visible wrongness rather than technical debt. The deferred debt findings (a
ThreadLocal provider seam, full-workspace deep copies on hot paths, god classes) were
knowingly left out of this round.

Each of 021–025 stands entirely on its own. They are independent of each other **and** of
plans 001–020, touch disjoint files, and may be executed in any order or in parallel. They
have no tier: the tier table above governs 001–019 only. Every one of them stamps commit
`ae2d4f8` so an executor can detect drift.

Reconciling with "Considered and rejected" below: that table dismisses *"interrupted runs
not resumed"* as a documented known issue. Plan 024 supersedes that dismissal — the second
audit established the concrete user-visible consequence (an endlessly polling browser and a
run that can never be given up on or have gaps found), so it is now planned rather than
accepted. The other rejected claims stand as written; do not re-audit them.

**Plans 026–031** are the rest of that audit's user-visible findings, written and executed after 021–025 landed. **Plans 032–037** are
the six findings the audit recorded but left unplanned: the deferred debt named above, the two test gaps, and three smaller items. They
were written against commit `83550ca` and executed afterwards. Plan 036 was the only one whose premise had never been reproduced. Its
cheap half was: a foreign `Host` with a matching `Origin` passed both servers. Its expensive half, a real browser rebound to this
machine, was not arranged, so the change is recorded as defence against an unproven path.

## Considered and rejected

Do not re-audit these; each was opened and dismissed with a reason.

| Claim | Why rejected |
|---|---|
| `ResearchRun.java:122` mixes citeKey and UUID map keys, breaking dedup | Unreachable. `queries` is `List.of()` whenever `useLibrary` is true, so the two keyings never populate the same map. The `getCiteKey().isBlank()` ternary is dead code (it never returns blank) but harmless. |
| `ResearchRun.regenerate()` mutates a live session and destroys the original | `WorkspaceService.session()` (`:90`) returns a Jackson deep copy via `convertValue`. Safe. |
| Vendored `jquery-3.5.0.min.js` carries the 3.5.0 htmlPrefilter XSS | The file's banner actually reads jQuery 3.6.0, past that fix. `jquery-ui-1.13.2` is likewise the patched release. Rename the file so scanners stop flagging it; no vulnerability. |
| `Paper.setDoi` lacks the null guard its sibling setters have | Latent only. `BibService.java:22` defaults the field to `""`, so no parser path produces null; it would need a hand-edited or legacy `"doi": null` in persisted JSON. Worth hardening, not a bug. |
| No authentication, authorization or CSRF; binds all interfaces; paper text sent to the LLM provider | `README.md` documents all of these as deliberate for a local single-user prototype. Plan 002 addresses the one place that contradicts it. |
| Routines save without enrichment; interrupted runs not resumed; whole-state deep copy on read | Already in README's known-issues list. The deep-copy item is extended with exact call sites in plans 013 and 014. |

## Not audited

`replica/`, all CSS, 18 templates beyond their URL-sink greps, most `static/*.js` beyond
matched regions, `tools/install_ollama_runtime.py` (it downloads and unpacks a remote
archive — give it its own pass), and git history for secrets added then removed.
