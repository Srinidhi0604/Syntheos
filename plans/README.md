# Advisor plans — Syntheos

Written against commit `1a09731` (branch `main`) on 2026-12-22 by a read-only audit.
Every plan is self-contained: an executor needs no other plan and no prior conversation.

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
| 001 | [Verification baseline: CI, Maven wrapper, JDK pin, runnable regressions](001-verification-baseline.md) | 0 | S | DONE |
| 002 | [Stop exposing the library: untrack live data, settle the deployment posture](002-untrack-live-data.md) | 1 | S | DONE |
| 003 | [Python service: CORS default and Agnes key name](003-python-service-config.md) | 1 | S | DONE |
| 004 | [Design pipeline metrics contract](004-design-metrics-contract.md) | 2 | S | DONE |
| 005 | [composite_score must rank on the metrics it claims](005-composite-score.md) | 2 | M | DONE |
| 006 | [AiUsageGuard: fail closed, charge once per call](006-ai-usage-guard.md) | 2 | S | DONE |
| 007 | [Server-side SSRF allowlist for fetched PDF URLs](007-ssrf-allowlist.md) | 1 | S | DONE |
| 008 | [Reject non-http(s) URLs in templates and JS; add CSP](008-url-scheme-and-csp.md) | 1 | S | DONE |
| 009 | [CSV formula injection in both exports](009-csv-injection.md) | 1 | S | DONE |
| 010 | [VariantNotation: stop reading T47D as a variant](010-variant-notation-t47d.md) | 2 | S | DONE |
| 011 | [One definition of quote provenance](011-quote-provenance.md) | 3 | M | DONE |
| 012 | [One DOI normaliser](012-doi-normaliser.md) | 2 | S | DONE |
| 013 | [Cheap performance wins on hot read paths](013-cheap-perf-wins.md) | 3 | S | DONE |
| 014 | [Workspace write amplification and session retention](014-workspace-writes.md) | 4 | M | DONE |
| 015 | [Input-parsing robustness and stale import write-back](015-parsing-robustness.md) | 2 | M | DONE |
| 016 | [Front-end consolidation](016-frontend-consolidation.md) | 4 | M | DONE (last two ad-hoc wrappers converted; Protein Lab and Benchmarks walked with the console, other pages checked for a 200 only) |
| 017 | [Tests for the anti-fabrication seam](017-integrity-tests.md) | 5 | M | DONE |
| 018 | [Documentation drift and orphaned checks](018-docs-and-orphans.md) | 4 | S | DONE (Option A: both export checks run against a jar started on a spare port over a seeded library) |
| 019 | [Architecture debt, staged](019-architecture-debt.md) | 6 | L | DONE |
| 020 | [Handwritten notes, and a Tools section that explains itself](020-handwritten-notes.md) | – | L | DONE |
| 021 | [The verdict must not print "none contradict it" when a paper pointed the other way](021-verdict-unverified-counterclaim.md) | – | S | DONE |
| 022 | [Private note runs must not leak through the protein evidence routes](022-private-runs-leak-through-evidence.md) | – | S | DONE |
| 023 | [A Word upload's typed text must survive a second reading](023-word-typed-text-survives-reread.md) | – | S | DONE |
| 024 | [An interrupted research run must be reported as failed, not left running forever](024-recover-interrupted-research-runs.md) | – | S | DONE |
| 025 | [When both strong page readers hit their daily cap mid-read, try the lite ones](025-lite-readers-after-strong-cap.md) | – | S | DONE |
| 026 | [Network calls must not run while the global workspace lock is held](026-workspace-lock-holds-network.md) | – | L | DONE |
| 027 | [A routine saved as "monthly" silently runs weekly](027-monthly-routine-runs-weekly.md) | – | S | DONE |
| 028 | [Background workers write stale `Paper` objects back](028-stale-paper-write-back.md) | – | M | DONE (one extra method on WorkspaceService; see the commit) |
| 029 | [Reusing an earlier reading drops the "quick reading" warning](029-reused-reading-loses-warning.md) | – | S | DONE |
| 030 | [Word text boxes are extracted twice](030-word-text-boxes-extracted-twice.md) | – | S | DONE (hand-written XML only: no Word on this machine) |
| 031 | [A scheduled note retry fires hours late after the Mac sleeps](031-scheduled-retry-fires-late-after-sleep.md) | – | M | DONE (clock gap measured: 1,118,043 s behind) |
| 032 | [The private-notes provider override rides a ThreadLocal](032-provider-override-rides-a-threadlocal.md) | 3 | M | TODO |
| 033 | [`NotesController` has no test](033-notes-controller-has-no-test.md) | 3 | M | TODO |
| 034 | [The Python benchmark service has no tests](034-python-service-has-no-tests.md) | 3 | M | TODO |
| 035 | [Python dependencies float, and one import is undeclared](035-python-dependencies-unpinned-and-one-undeclared.md) | 4 | S | TODO |
| 036 | [Neither server checks the Host header](036-no-host-allowlist-on-either-server.md) | 2 | M | TODO (not reproduced) |
| 037 | [`pdb_id` reaches a file path unvalidated, `rounds` has no ceiling](037-unvalidated-pdb-id-and-unbounded-rounds.md) | 2 | S | TODO |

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

**Plans 026–031** are the rest of that audit's user-visible findings, written and executed
after 021–025 landed. **Plans 032–037** are the six findings the audit recorded but left
unplanned: the deferred debt named above, the two test gaps, and three smaller items. They
are written against commit `83550ca` rather than `ae2d4f8`, because the code had moved by
then — every line reference in them was re-derived against that commit, not copied from the
audit. Plan 036 is the only one in the set whose premise was never reproduced, and it says
so in its own first section; its step 1 is to reproduce it or withdraw it.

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
