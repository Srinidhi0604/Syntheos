# 016 — Front-end: one fetch contract, one set of helpers, conditional vendor loading

- **Written against:** commit `1a09731`, branch `main`
- **Tier:** 4 · **Effort:** M · **Risk:** low · **Confidence:** HIGH

## Why this matters

There is no bundler and no framework — deliberately — so the discipline has to come from
convention. `shell.js` exists for exactly that: it is loaded first on every app page and
its own comment says *"Helpers every page script uses, so none of them keeps its own copy."*
`library.js:2` honours it (`const el=Shell.el,icon=Shell.icon;`). Several other files do not.

### (a) Five HTTP wrappers with three different contracts

- `agent-workspace.js:29` — `async function requestJson(url,options)`, **throws** on failure
- `proteins.js:21` — `async function api(url,options)`, **returns** `{ok,status,data}`
- `mutations.js:31` — `async function api(url)`, same shape, no `options` argument
- `workpad.js:264` — `async function getJson(url,opt)`, byte-identical to `mutations.js`'s
  body apart from a trailing full stop in the message
- ad-hoc `fetch` at `protein-research.js:77` and `benchmarks.js:41`; `library.js:3` uses a
  bare `fetch` with `throw Error(...)`

So the same backend error is handled three different ways depending on which page you are
on, and a fix to one wrapper reaches none of the others.

### (b) Helpers are redefined despite `shell.js` being loaded

`workpad.js:261` defines its own `function el(tag,cls,text)` even though `workpad.html`
loads `shell.js`, which provides `Shell.el`.

### (c) Global namespace coupling, with a cost already paid

`charts.js:1-2` states it "Shares state, make, $, clean and inspect with
agent-workspace.js, which loads after this file", and `agent-workspace.js:95` reads
`chartView` declared at `charts.js:5`. Both declare top-level `const`/`function` in window
scope. The bill has already arrived — `structure-viewer.js:1-4`:

> iCn3D runs in its own same-origin iframe (/structure-viewer.html) because
> agent-workspace.js owns the global `$`, which iCn3D needs for jQuery.

An entire iframe boundary exists to work around a global variable collision.

### (d) 746 KB of Vega loaded on every agent page, needed by few

`agent-workspace.html:2` loads both unconditionally:

```html
<script src="/vendor/vega.min.js" defer></script><script src="/vendor/vega-lite.min.js" defer></script>
```

Measured: `vega.min.js` 514,536 bytes, `vega-lite.min.js` 250,129 bytes — **746 KB**. That
one template serves `/app/agent`, `/app/reports`, `/app/reviews` and `/app/pharma`
(`AgentWorkspaceController.java:31`). Charts are optional per session:
`agent-workspace.js:44` only pushes chart artifacts `if(session.sources?.length)`, and
`ResearchRun.java:265` gives `chart = kept.isEmpty() ? List.of() : chartData.build(...)`.

Credit where due, and the pattern to copy: the 5.9 MB `vendor/icn3d` and 2.0 MB
`vendor/three` are **not** eagerly tagged — `structure-viewer.js` loads them on demand from
`const V='/vendor/icn3d/'`.

### (e) `library.js` re-renders seven times per keystroke with an O(n) comparator

`library.js:7` — the default `added` sort calls `Array.indexOf` *inside* the comparator:

```js
return [...papers].sort((a,b)=>sort==='title'?a.title.localeCompare(b.title):data.papers.indexOf(b)-data.papers.indexOf(a))
```

and `render()` (`:8`) calls `current()` seven times — for the count, the row loop, the
empty-state flag, the table-wrap flag and the select-all checkbox. `library.js:23` binds
`$('searchInput').oninput` straight to `render()` with no debounce. At 1,000 papers one
keystroke is seven filter-and-sort passes each doing an O(n) scan per comparison.

## Scope

**In scope:** `static/shell.js`, `static/library.js`, `static/workpad.js`,
`static/proteins.js`, `static/mutations.js`, `static/protein-research.js`,
`static/benchmarks.js`, `static/agent-workspace.js`, `templates/agent-workspace.html`.

**Out of scope:**
- `static/vendor/**`.
- Introducing a bundler, a module system or a framework. The no-build-step choice is
  deliberate; work within it.
- Unpicking the `charts.js` / `agent-workspace.js` global sharing (c). It is recorded here
  because it explains the iframe, but undoing it is plan 019's altitude work. **Do not
  attempt it here** — it would touch the structure pane and the chart rendering at once.
- `.href` scheme validation — plan 008 edits `agent-workspace.js` too; land 008 first.

## Steps

### 1. One request helper in `shell.js`

Add `Shell.request(url, options)` and pick **one** contract. Choose the throwing contract:
`library.js` already relies on it via its global `unhandledrejection` handler (`:5`), which
is the most robust error surface in the app and should not be given up.

```js
// Shell.request: throws on a non-2xx or unparseable response. Pages rely on the global
// unhandledrejection handler to surface the message, so do NOT swallow here.
Shell.request = async function(url, options){ ... }
```

The message must come from the server's `message` field when present, then `statusText`,
then a generic fallback — matching what `library.js:4` already does.

### 2. Convert the call sites one file at a time

`proteins.js`, `mutations.js` and `workpad.js` currently branch on `{ok,status,data}`, so
converting them to a throwing helper means wrapping their call sites in `try/catch` or
giving them the page's own `unhandledrejection` handler. **Check each page has a handler
before removing its `ok` checks** — a page with neither silently does nothing on failure,
which is worse than today.

Convert, run the page, confirm an induced failure still shows a message, then move on. Do
not convert all five in one commit.

### 3. Delete the duplicated helper

Remove `workpad.js:261`'s local `el` and use `Shell.el`, as `library.js:2` does. Confirm
`workpad.html` loads `shell.js` before `workpad.js` first.

### 4. Load Vega only when a chart is needed

Drop the two `<script>` tags from `agent-workspace.html:2` and load them on demand, copying
the `structure-viewer.js` pattern. The trigger is the point where a chart artifact is
actually rendered (`charts.js`, reached from `agent-workspace.js:44`).

```js
let vegaReady;
function loadVega(){return vegaReady ||= Promise.all([
  Shell.script('/vendor/vega.min.js'), Shell.script('/vendor/vega-lite.min.js')]);}
```

Add a small `Shell.script(src)` that injects a `<script>` and resolves on load — it is three
lines and belongs in `shell.js` with the other shared helpers.

`charts.js` references `vega` at module scope in places; make the chart entry point `await
loadVega()` before touching it. **If `charts.js` turns out to reference `vega` during
initial parse rather than inside a render function, stop and report** — making it lazy then
needs restructuring that belongs with (c), which is out of scope.

### 5. Make `library.js` render once per change

Three independent fixes, all small:
- Call `current()` **once** in `render()` and reuse the result.
- Precompute an index map for the `added` sort instead of `indexOf` per comparison:
  `const order=new Map(data.papers.map((p,i)=>[p.id,i]));`
- Debounce `oninput` by ~150 ms. Keep `onchange` on the sort select immediate.

Behaviour must not change — same rows, same order, same counts.

## Done criteria

```bash
cd /Users/shoaib/Desktop/projects/Syntheos-github

# One request contract:
grep -c 'Shell.request' src/main/resources/static/shell.js            # => at least 1
grep -rn 'async function api(\|async function getJson(\|async function requestJson(' \
  src/main/resources/static/ | grep -v vendor | wc -l                 # => 0

# No duplicated el helper:
grep -c 'function el(tag' src/main/resources/static/workpad.js        # => 0

# Vega is not eagerly tagged:
grep -c 'vega' src/main/resources/templates/agent-workspace.html      # => 0

# indexOf is gone from the comparator:
grep -c 'data.papers.indexOf' src/main/resources/static/library.js    # => 0

export JAVA_HOME=/opt/homebrew/opt/openjdk@17 PATH=/opt/homebrew/opt/openjdk@17/bin:$PATH
./mvnw -B test 2>&1 | grep "Tests run:"    # => 0 failures (no Java changed)
python3 tools/run_regressions.py; echo $?   # => 0
```

Then, with the app running, confirm the payload actually dropped and nothing broke:

```bash
# /app/reports must no longer pull 746 KB of Vega:
curl -s http://127.0.0.1:8080/app/reports | grep -c 'vega'   # => 0
```

**Walk every page with the console open** and record any error: `/workspace`, `/app/agent`,
`/app/reports`, `/app/reviews`, `/app/pharma`, `/app/proteins`, `/app/benchmarks`,
`/app/workpad`, `/imports`, and a shared library URL. Specifically confirm:
- a session **with** a chart still renders it (Vega loads on demand),
- a session **without** one renders with no Vega request at all,
- the library search box still filters correctly and feels faster at scale,
- an induced API failure on each converted page still shows a message.

State in the report which pages you actually opened. A grep-only report is not sufficient
for this plan — there are no front-end tests to catch what you miss.

## Test plan

There is no JS test harness and this plan should not add one — that would mean a build step
the project deliberately avoids. The verification is the manual page walk above plus the
greps.

Because that is weak, keep the change shape defensive: convert one file per commit, and
after each, open that page. The commit granularity *is* the test strategy here. Say so in
the report rather than implying coverage that does not exist.

One thing worth automating cheaply, if you want a single guard: a grep in CI asserting that
no `static/*.js` outside `vendor/` declares its own `el`, `api`, `getJson` or `requestJson`.
That is a one-line check and it stops the duplication returning.

## Maintenance note

- `Shell.request`'s throwing contract depends on each page having an
  `unhandledrejection` handler. If a new page is added without one, failures go silent.
  Worth a comment at the top of `shell.js` saying so.
- The global-namespace coupling (c) is untouched and still costs an iframe. When plan 019
  gets to it, the `structure-viewer.js` comment is the best record of why it exists.
- Lazy-loading Vega means the first chart render is slower. If that is visible, preload on
  idle rather than reverting to eager tags.
- Watch in review: a new page script that copy-pastes a fetch wrapper. It is the most
  natural thing in the world to do in a no-bundler project, which is why it has happened
  five times.

## If something unexpected is true, stop

- If `charts.js` references `vega` at parse time, ship steps 1–3 and 5 and report step 4 as
  blocked on the `charts.js` / `agent-workspace.js` global coupling.
- If a page converted in step 2 has no `unhandledrejection` handler and no `try/catch`, add
  the handler rather than keeping the `{ok,status,data}` contract for that one file — but
  say so, because it is a behaviour change on the error path.
- If debouncing the search input breaks the select-all checkbox or the counts, revert step 5
  and report: it means `render()` depends on being called synchronously somewhere this plan
  did not find.
