# Plan 052 — Build the safety net the protein page does not have, before anyone splits `proteins.js`

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** M. **Risk:** low (adds tests and one pure module; changes no behaviour). **Depends on:** plans 044–051 landed, so the baseline is the fixed code. **Blocks:** plan 053 (do not start 053 until this is DONE).

## Why this matters

`proteins.js` is 948 lines with a 25-field mutable `state` object, ~60 DOM ids and a cancellation counter. Plan 053 splits it. There is currently **no automated check that exercises it**: the repo's front-end tests are `node:test` / `vm` scripts that load a *pure* module and assert on its exports (`tools/check-protein-lab.cjs` does `require('../src/main/resources/static/protein-lab-math.js')`; `tools/check-lab-explorer.cjs` runs the file in `vm.runInNewContext` with `{window:{}}`). There is no jsdom and no Playwright in the repo (no root `package.json`; `platform/node_modules` holds only the gateway's runtime dependencies), and `proteins.js` is an IIFE that touches `document` at load, so it cannot be loaded that way.

A refactor with no net is a coin flip on exactly the bug class the review found (a stale response landing on the wrong protein). So this plan builds the net in two layers, and **does not add a browser-test dependency** (a new dev dependency is a product decision, not an executor's call).

## Layer 1 — pure logic gets real tests

Extract the pieces of `proteins.js` that need no DOM into one module, loaded with the dual-export pattern `protein-lab-math.js` already uses, and test them with `node:test`.

Candidates, all visible in the file today (confirm each by reading it; **move code verbatim, change nothing**):

- the accession and PDB-id patterns (`proteins.js:10-11`);
- `bandOf` and `BANDS` (`:14-15`);
- `cleanSeq` / the sequence counting rules (`:865-866`);
- the request-shaping parts of `find`, `openProtein`, `openPdb`, `fold` (`:82-180`): which URL is called, how a non-OK response becomes a title and message (`:109-111` shows the 404/400/other mapping).

Name the module `protein-sources.js`. It must contain **no `document`, no `$()`, no `state`**. It takes `api` (the `Shell.result` function) as an argument, so a test passes a fake.

## Layer 2 — a recorded manual smoke checklist for what cannot be unit-tested

For the DOM-bound behaviour, write `plans/052-protein-page-smoke.md`: a numbered checklist an executor runs in the in-app browser (or any browser) against `http://localhost:18080/app/proteins` and records **pass/fail with the observed text** before touching `proteins.js`. Each line is one observable fact, for example:

1. Search `P00698` → the stage shows a 3D model and `#info` is visible; `#modelSelect` is hidden when one model exists.
2. Search `1LYZ` as a PDB id → source switch shows both AlphaFold and PDB; `#srcPdb` selects the PDB entry.
3. Search `ZZZZZ` → the stage shows "No such protein" or "Check the accession", with a **Try again** button.
4. Open protein A, then immediately open protein B (within a second): the page ends showing **B**, never A. (This is the race the token exists to prevent; record which accession is in `#info`.)
5. Click a residue in the strip → the viewer and the readout agree; press the arrow keys → selection moves.
6. Open the Mutation check panel for a UniProt AlphaFold protein; it appears. For a PDB-only structure it is absent.
7. Hide/Reset: open a protein, then run a search that fails; the viewer, legend, confidence and PAE panels are hidden (`hideModel` behaviour).

Record the result of the whole list on the **unmodified** code in the same file. It is the baseline plan 053 is judged against.

## Current state worth quoting

`proteins.js:103-111` (the shape Layer 1 will cover):

```js
async function openProtein(accession,{source,pdb,model}={}){
  const mine=++state.token;hideModel();$('info').hidden=true;
  ...
  let r;try{r=await api('/api/proteins/'+encodeURIComponent(accession)+'/predictions')}catch{r={ok:false,status:0,data:{message:'The protein service could not be reached.'}}}
  if(mine!==state.token)return;
  if(!r.ok){
    const title=r.status===404?'No such protein':r.status===400?'Check the accession':'Lookup failed';
```

`protein-lab-math.js` export pattern (read the bottom of that file and copy it exactly).

## Conventions to match

- Test files: `tools/check-<thing>.cjs`, `node:test` + `node:assert/strict`, loaded in CI by the line in `.github/workflows/*.yml` (`node tools/check-lab-explorer.cjs && ...` at line 48, and `tools/check-protein-lab.cjs` under `node --test` at line 55). Add the new check to the same place.
- Static JS here is plain browser JS, not modules: scripts are included with `<script>` tags in `src/main/resources/templates/`. A new file must be added to the page that needs it **before** `proteins.js`, and to the Thymeleaf template, not just created.

## Scope

**In scope:** new `src/main/resources/static/protein-sources.js`, new `tools/check-protein-sources.cjs`, the `<script>` include in the protein template, the CI line, `plans/052-protein-page-smoke.md`, and **only** the lines of `proteins.js` that are replaced by a call into the new module.

**Out of scope — do not touch:** the layout, any CSS, `mutations.js`, `intelligence.js`, the Java side, and any other function in `proteins.js`. Do not start plan 053.

## Steps

1. Run the smoke checklist on the unmodified page and save the results in `plans/052-protein-page-smoke.md` (write the checklist first from the seven items above, then execute it). *If any item fails on unmodified code, that is a finding: record it and continue; do not fix it here.*
2. Create `protein-sources.js` with the patterns and the lookup/response-mapping logic moved verbatim; export through the dual pattern.
3. In `proteins.js`, replace each moved body with a call into `ProteinSources`. After each replacement re-run the relevant smoke items.
4. Write `tools/check-protein-sources.cjs`: patterns accept/reject a table of ids (valid accession, valid PDB id, `0ABC`, `../x`, lowercase variants, 5 chars); the response mapping returns the three titles for 404/400/other; a fake `api` that rejects yields the "could not be reached" message.
5. Add the check to CI.
6. Re-run the whole smoke checklist; results must equal the baseline.

## Done criteria

```bash
node tools/check-protein-sources.cjs && node --test tools/check-protein-lab.cjs     # pass
node tools/check-lab-explorer.cjs && node tools/check-evidence-desk.cjs && node tools/check-claim-graph.cjs   # still pass
grep -c "document\|\$(" src/main/resources/static/protein-sources.js                 # 0
wc -l src/main/resources/static/proteins.js                                          # fewer than 948
# plans/052-protein-page-smoke.md exists with a before and an after column, identical
```

## Stop and report instead of improvising if

- the smoke checklist cannot be run (no browser, stack will not start) — say so; plan 053 must not proceed without a baseline;
- moving a function would change its behaviour (a closure over `state` you cannot pass in) — leave it where it is and list it;
- you feel the need to add jsdom or Playwright: stop, and put the proposal in the report instead.
