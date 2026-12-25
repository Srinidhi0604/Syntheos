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
| 016 | [Front-end consolidation](016-frontend-consolidation.md) | 4 | M | PARTIAL (see report) |
| 017 | [Tests for the anti-fabrication seam](017-integrity-tests.md) | 5 | M | DONE |
| 018 | [Documentation drift and orphaned checks](018-docs-and-orphans.md) | 4 | S | PARTIAL (orphan checks not wired in) |
| 019 | [Architecture debt, staged](019-architecture-debt.md) | 6 | L | DONE |
| 020 | [Handwritten notes, and a Tools section that explains itself](020-handwritten-notes.md) | – | L | IN PROGRESS (Part 1 built, Part 2 on `feature/clear-tools`) |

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
