# 008 — Reject non-http(s) URLs before they become an `href`; add a CSP

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 1 · **Effort:** S · **Risk:** low
- **Confidence:** HIGH on the missing validation; MEDIUM on exploitability (needs one click)

## Why this matters

Four places put a third-party string straight into an `href`. Thymeleaf escapes the
attribute *value* but does not validate its *scheme*, and the JavaScript does neither. A
record whose URL is `javascript:...` therefore becomes a clickable link that runs script
in the app's own origin — which can read the whole library, the workspace state and any
collection share token through the same-origin API.

What makes this unambiguous is that **every one of the four sits beside a sibling link
that is built correctly**. The codebase already knows how to do this.

`src/main/resources/templates/workspace.html:36` — safe DOI link, raw open-access link, in
the same element:

```html
<a class="sr-chip" th:href="|https://doi.org/${paper.doi}|" ...>DOI</a>
<a class="sr-chip" th:if="${!#strings.isEmpty(paper.openAccessUrl)}" th:href="${paper.openAccessUrl}" ...>Open-access PDF</a>
```

`src/main/resources/static/agent-workspace.js`, in `renderWritten` — note `encodeURI` on
the DOI branch and nothing on the `r.url` branch:

```js
if(!local)link.href=r.url||'https://doi.org/'+encodeURI(r.doi);
```

`agent-workspace.js`, in `inspect` — same asymmetry, two lines apart:

```js
if(!source.doi&&source.sourceUrl){const link=make('a',null,source.sourceUrl);link.href=source.sourceUrl;...}
if(source.doi){const link=make('a',null,'https://doi.org/'+source.doi);link.href='https://doi.org/'+encodeURI(source.doi);...}
```

`src/main/resources/templates/agent-report.html:63`:

```html
<a th:if="${!x.doi.startsWith('lib:')}" th:with="u=${#strings.isEmpty(x.url)} ? 'https://doi.org/' + ${x.doi} : ${x.url}" th:href="${u}" th:text="${u}"></a>
```

Where those values come from: `LiteratureSearchService.java:73,75`
(`primary_location.landing_page_url`, `open_access.oa_url` from OpenAlex),
`ExtraSources.java:34` (`openAccessPdf.url` from Semantic Scholar),
`ZoteroImportService.java:34` (`data.url` from a possibly-shared Zotero library), and
`CorpusImportService.java:41` (column G of an uploaded spreadsheet). A crafted import
spreadsheet is the easiest path and needs no third-party service at all.

And there is **no `Content-Security-Policy`** anywhere — Spring Security is not a
dependency and no `WebMvcConfigurer` adds headers — so nothing blunts it.

## Scope

**In scope:** `workspace.html`, `agent-report.html`, `agent-workspace.js`; a new
`web/SecurityHeaders.java` (a `WebMvcConfigurer` or `Filter`); a new shared JS helper;
`src/test/java/dev/litreview/.../SafeUrlTest.java` (new, if the Java helper is added).

**Out of scope:**
- Adding Spring Security. A single `Filter` sets the header; do not pull in the framework.
- `static/vendor/**`.
- Server-side fetching of these URLs — plan 007.
- `th:utext` auditing: there is exactly one occurrence, on a hardcoded title string in
  `workspace.html:4`, and it is fine. Leave it.

## Steps

### 1. One helper per side of the wire

**Java** — add a small static helper (put it next to the other `web/` helpers, or in
`research/`/`service/` beside `Citations` if that reads better):

```java
/** A URL fit to put in an href, or "" when the value is not a web link. */
public static String webLink(String raw){
    if(raw==null)return "";
    String s=raw.strip();
    String lower=s.toLowerCase(java.util.Locale.ROOT);
    return lower.startsWith("http://")||lower.startsWith("https://")?s:"";
}
```

Deliberately a prefix allowlist, not a denylist of `javascript:`. Denylists lose to
`java\tscript:`, `JaVaScRiPt:`, leading control characters and `data:` — an allowlist does
not.

**JavaScript** — `shell.js` is loaded first on every app page and already exists to hold
shared helpers ("Helpers every page script uses, so none of them keeps its own copy"). Add
`Shell.webLink(raw)` there with the same prefix rule, returning `''` for anything else.

### 2. Apply it at all four sinks

- `workspace.html:36` → `th:href="${T(...).webLink(paper.openAccessUrl)}"`, or cleaner,
  expose an already-safe value from the controller and bind that. Prefer the controller
  approach if `WorkspaceController` already shapes this model — a `T(...)` call in a
  template is a code smell worth avoiding where there is an alternative.
- `agent-report.html:63` → wrap the `th:with` result. Keep `th:text="${u}"` showing the
  original string even when the href is dropped: the user should still see what the record
  claimed.
- `agent-workspace.js` `renderWritten` → `link.href=Shell.webLink(r.url)||'https://doi.org/'+encodeURI(r.doi);`
- `agent-workspace.js` `inspect` → `const href=Shell.webLink(source.sourceUrl); if(href) link.href=href;`

When the href is dropped, render the text as a non-link (`make('span', ...)`) rather than a
dead `<a>`. `renderWritten` already has exactly this `local ? 'span' : 'a'` pattern — reuse it.

### 3. Send a Content-Security-Policy

Add a `WebMvcConfigurer`/`Filter` in `web/` setting these on every response:

```
Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; connect-src 'self' http://localhost:8000 http://127.0.0.1:8000; object-src 'none'; base-uri 'self'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

Notes for whoever implements this:
- `connect-src` must include the Python benchmark service, which `benchmarks.js` calls and
  `BenchmarkPageController.java:11-13` points at. If plan 003 has changed that origin, match it.
- `frame-src 'self'` is required: iCn3D runs in a same-origin iframe
  (`structure-viewer.html`).
- `style-src 'unsafe-inline'` is a concession to existing inline styles. Do **not** add
  `'unsafe-inline'` to `script-src` — that would defeat the point. If a page breaks because
  of an inline `<script>` or an inline event handler, move the code into a file rather than
  widening the policy.
- Ship it in report-only mode first if you want (`Content-Security-Policy-Report-Only`),
  but do not leave it that way — note in the report which mode landed.

### 4. Walk every page once

A CSP that breaks the app is worse than none. With the header on, open and exercise each
app page and read the browser console: `/`, `/workspace`, `/app/agent`, `/app/reports`,
`/app/reviews`, `/app/pharma`, `/app/proteins`, `/app/benchmarks`, `/app/workpad`,
`/imports`, and a shared library URL. Record any CSP violation in the report. Do not
silence a violation by widening the policy without saying so.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH

# No raw third-party value reaches an href any more:
grep -n 'th:href="${paper.openAccessUrl}"' src/main/resources/templates/workspace.html | wc -l  # => 0
grep -n 'link.href=r.url' src/main/resources/static/agent-workspace.js | wc -l                  # => 0
grep -n 'link.href=source.sourceUrl' src/main/resources/static/agent-workspace.js | wc -l       # => 0

# The helper exists on both sides:
grep -c 'webLink' src/main/resources/static/shell.js   # => at least 1

./mvnw -B test 2>&1 | grep "Tests run:"   # => 0 failures
python3 tools/run_regressions.py; echo $?  # => 0
```

With the app running:

```bash
curl -sI http://127.0.0.1:8080/workspace | grep -i -E 'content-security-policy|x-content-type-options|referrer-policy'
# => all three present
```

And the behavioural check that defines the plan. Add a paper whose `openAccessUrl` is
`javascript:alert(document.domain)` — easiest via an import spreadsheet column G — then
view it in `/workspace`:

```
# The chip must render WITHOUT an href (or not as a link at all).
# Before this plan it rendered as a working javascript: link.
```

State in the report whether you actually performed this check or only the greps.

## Test plan

Write `SafeUrlTest.java` for the Java helper, following
`src/test/java/dev/litreview/service/HostedVideoTest.java` — plain JUnit 5, static
`Assertions.*`, package-private, sentence-style names, compressed formatting, no mock library.

Must return `""`: `javascript:alert(1)`, `JaVaScRiPt:alert(1)`, `  javascript:alert(1)`,
`java\tscript:alert(1)`, `data:text/html,<script>`, `vbscript:x`, `file:///etc/passwd`,
`//evil.example/x` (protocol-relative), `null`, `""`, `"   "`.

Must pass through unchanged: `https://www.nature.com/articles/x`,
`http://example.org/a.pdf`, `HTTPS://EXAMPLE.ORG/A` (scheme comparison is
case-insensitive, the value is not rewritten).

The JS helper has no test harness in this repo and this plan should not add one. Mirror
the same case table in a comment above `Shell.webLink` so the two implementations can be
diffed by eye, and say in the report that the JS side is covered by inspection only.

## Maintenance note

- Two implementations of one rule (Java + JS) will drift. The comment in step 2 is the
  mitigation; a shared source of truth would be better but needs a build step this project
  deliberately does not have (no bundler).
- `connect-src` in the CSP is coupled to `BenchmarkPageController`'s default and to plan
  003's `SYNTHEOS_BENCHMARK_ORIGINS`. Three places now encode "where the benchmark service
  lives"; a future change must touch all three.
- Watch in review: any new `.href=` assignment or `th:href="${...}"` binding a value that
  did not come from a literal prefix.

## If something unexpected is true, stop

- If adding the CSP breaks iCn3D, vega, gsap or three.js, report the exact violation
  before changing the policy. Those are all self-hosted under `/vendor/`, so `'self'`
  should cover them; a violation means something is loading from a CDN this plan did not
  find.
- If an existing paper in the library already has a `javascript:` URL, stop and report it
  — that would mean this is not hypothetical.
- If `shell.js` turns out not to be loaded on a page that needs `Shell.webLink`, do not
  copy the helper into that page's script. Report it; `workpad.js` already duplicates
  `Shell.el` and that duplication is a finding plan 016 addresses.
