# Plan 054 — One structure loader, one `add()`, one cancellation helper, one set of id patterns

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** M. **Risk:** medium (touches five pages). **Depends on:** nothing hard; do it **before** plan 053 step 5 if you want 053 to use the cancellation helper. **Blocks:** nothing.
- **Four independent parts (A–D). Do them in order, one commit each.**

## A. The structure loader exists three times

The same sequence — fetch `/api/structures/file/<source>/<id>.pdb`, parse it with `LabMath.parse`, require a non-empty chain map, fill a chain `<select>`, pick the first chain with a real residue, hand the text to `StructureViewer.load` — is written out in:

- `benchmarks.js:239-264` (`fetch('/api/structures/file/'+source+'/'+(id||accession)+'.pdb',{signal:AbortSignal.timeout(24000)})`, `LabMath.parse(text)`, `if(!model.chains.size)throw Error()`, `new Option(c||'Blank',c)`, preferred chain `[...model.chains].find(([,rr])=>rr.some(r=>r.aa!=='X'))?.[0]??model.chains.keys().next().value` at `:247`, then `viewer.load({text,id,source,kind:...,colour:'secondary structure'})` at `:264`);
- `protein-lab-viz.js:199-217` (same fetch, same `LabMath.parse(text)` at `:210`, same `Option` fill at `:211`, same `viewer.load` at `:217`);
- `lab-analysis.js:154-175` (same fetch with a 30000 ms timeout, `LabMath.parse` at `:170`, an explicit `'No recognized ATOM records.'` error at `:172`, `Option` fill at `:175`).

They have already diverged: timeouts are 24000 / 24000 / 30000 ms; the absent-chain handling differs (`benchmarks.js:249` appends a `(absent)` option; the others do not); only `lab-analysis.js` gives a specific error message.

- **Step A1:** create `structure-loader.js` (dual-export, no DOM): `StructureLoader.fetchModel({source,id,signal,timeoutMs=24000}) → {text, model}` throwing an `Error` with a usable `message` for HTTP failure, empty chain map (`'No recognized ATOM records.'`), and abort; plus `StructureLoader.preferredChain(model)` returning the expression above. **It must not touch the DOM** (the `<select>` fill stays in each page).
- **Step A2:** replace the three call sites. Keep each page's own UI behaviour (`benchmarks.js`'s `(absent)` option stays in `benchmarks.js`).
- **Test:** `tools/check-structure-loader.cjs` with a fake `fetch` returning (1) a real PDB (`src/main/resources/static/data/pdb/1LYZ.pdb`, 129 residues in chain A, as `check-protein-lab.cjs` asserts), (2) a 404, (3) a body with no ATOM records, (4) an aborted signal. Assert the model has chain `A`, the three error messages differ and are readable, and `preferredChain` skips a chain whose residues are all `X`.
- **Stop if** the three call sites differ in a way that needs a fourth parameter you cannot justify.

## B. Eight `add(parent, tag, …)` helpers, one with the arguments reversed

All wrap `Shell.el(tag, cls, text)` and append, but the parameter order differs:

| File | Definition | Order |
|---|---|---|
| `protein-lab-viz.js:4` | `add=(parent,tag,text,cls)=>…` | text, cls |
| `lab-analysis.js:5` | `add=(p,t,text,cls)=>…` | text, cls |
| `lab-overlay.js:3` | `add=(p,t,label,cls)=>…` | text, cls |
| `lab-signals.js:4` | `add=(p,t,label,cls)=>…` | text, cls |
| `lab-explorer.js:16` | `function add(p,t,v='',cls='')` | text, cls |
| `intelligence.js:5` | `function add(parent,tag,text,cls)` | text, cls |
| `lab-review.js:5` | `el=(parent,tag,text,cls)=>…` | text, cls |
| `benchmarks.js:73` | `add=(p,tag,cls,text)=>…` | **cls, text** |

Seven agree; `benchmarks.js` is the outlier. Copy a line between `benchmarks.js` and any other file and it still renders, with the label as the class name.

- **Step B1:** add `Shell.add(parent,tag,text,cls)` to `shell.js` (majority order), returning the node. Replace the seven agreeing local helpers with `const {add}=Shell` (or a one-line alias where the local name differs, such as `lab-review.js`'s `el`).
- **Step B2:** in `benchmarks.js` **do not flip its call sites** (many, and a mechanical flip of nested calls is the kind of change that hides bugs). Rename its local helper to `addCls` so a pasted `add(...)` fails with a `ReferenceError` instead of silently misrendering, and update its call sites by a plain identifier rename (`add(` → `addCls(` within that file only; leave `.add(` method calls such as `menu.add(new Option(...))` alone). Verify with `git diff` that **only** the identifier changed.
- *Before renaming*, record the count of bare calls: `grep -oE '(^|[^.[:alnum:]_])add\(' src/main/resources/static/benchmarks.js | wc -l` (a plain `grep -o 'add('` gives 63 but includes `.add(` method calls, so it overstates).
- *Verify:* `grep -n "const add=\|function add(" src/main/resources/static/*.js` lists none of the seven (only `shell.js` defines it); the count of `addCls(` equals the recorded count of bare `add(`; the count of bare `add(` in `benchmarks.js` is now 0.

## C. One cancellation idiom, and an audit of every `await` after it

The same idiom — `const mine=++counter; … await …; if(mine!==counter)return;` — appears with different names: `proteins.js` (`state.token`, 13 bumps, 12 checks), `benchmarks.js:64,211,293` (`token`, `loadSerial`), `protein-lab-viz.js:188` (`token`, `drawToken`), `shell.js:197,227` (`version`), `lab-explorer.js:278` (`version`), `workpad-studio.js:116` (`ticket`).

A helper alone does not remove the bug class: the bug is a **guard missing after one `await`**, not the counter.

- **Step C1:** add `Shell.latest()` returning `{next(), is(ticket), current()}` (about four lines) and migrate the sites to it. Behaviour must be identical.
- **Step C2 (the part that matters):** for every migrated site, write a table in your report: each `await` in the function, and whether a `latest.is(ticket)` check follows it before any write to page state or the DOM. Fix each gap with the same guard. List the gaps you found, even if you found none.
- Where a request is cancellable (`fetch`), pass an `AbortSignal` from an `AbortController` per ticket **only** where it is a one-line change; do not restructure.

## D. Accession and PDB-id patterns

Java is the source of truth (`ProteinSources`: `ACCESSION`, `PDB_ID`; the comment at `proteins.js:9` says "Keep identical"). The JS has independent copies: `proteins.js:10-11`, `protein-lab-viz.js:12-13`, `benchmarks.js` (`pdb=x=>/^[1-9][A-Z0-9]{3}$/i.test(x||'')` and an `acc` that routes through `RunReview.context`), and others.

- **Step D1:** `grep -rnE "\[1-9\]\[A-Za-z0-9\]\{3\}|\[1-9\]\[A-Z0-9\]\{3\}|\[1-9\]\[a-z0-9\]\{3\}|\[OPQ\]\[0-9\]" src/main/resources/static/*.js` and put the exact count and locations in your report.
- **Step D2:** define both patterns once (`Shell.isAccession`, `Shell.isPdbId`), case-insensitive as the call sites already are, and replace the copies. **Where two copies genuinely differ** (case sensitivity, or one allows a character the other does not), do not pick silently: list each difference and keep the strictest, unless a test or page depends on the looser one.
- **Test:** extend `tools/check-protein-sources.cjs` (from plan 052) or `check-structure-loader.cjs` with the table: `P00698`, `A0A024R161`, `1LYZ`, `1lyz` valid; `0ABC`, `P0069`, `../x`, empty, `12345` invalid; and assert `Shell.isAccession` agrees with a regex literally copied from `ProteinSources.java`.

## Conventions to match

Browser IIFEs, dual-export for testable pure files (`protein-lab-math.js`), `node:test` checks under `tools/` wired into the CI lines at `.github/workflows/*.yml:48,55`.

## Scope

**In scope:** `shell.js`, `structure-loader.js` (new), the files named in parts A–D, `tools/check-structure-loader.cjs` (new), template script includes.

**Out of scope — do not touch:** `proteins.js` structure (plan 053), the Java, CSS, `benchmarks.js`'s `el` helper (`:9`, which reformats every text node — recorded as rejected in `plans/README.md`).

## Done criteria

```bash
node tools/check-structure-loader.cjs && node tools/check-protein-sources.cjs                         # pass
node tools/check-lab-explorer.cjs && node tools/check-evidence-desk.cjs && node tools/check-claim-graph.cjs && node --test tools/check-protein-lab.cjs
grep -n "const add=\|function add(" src/main/resources/static/*.js     # only the benchmarks addCls remains under another name
grep -c "fetch('/api/structures/file" src/main/resources/static/{benchmarks,protein-lab-viz,lab-analysis}.js   # 0 0 0
```

Then open the benchmarks page, the protein lab page and the lab analysis page once each and confirm a structure still loads (record the three ids you used).

## Stop and report instead of improvising if

a page loads a structure in a way part A cannot express; the id patterns differ in a way a page depends on; or any page shows a different first chain than before.
