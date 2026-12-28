# Plan 053 — Split `proteins.js` along the seams it already has

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** L. **Risk:** medium to high (a 948-line page with no automated UI test). **Depends on:** plan 052 DONE, with its smoke baseline recorded. **Do not start without it.**
- **Rule for every step:** move code **verbatim**. No renames, no tidying, no behaviour change in the same commit as a move. One commit per step. After each step, re-run the plan 052 smoke checklist and compare to its baseline.

## Why this matters

`src/main/resources/static/proteins.js` (948 lines) holds, in one IIFE: the lookup/fold fetchers, the 3D stage, the confidence plot, the PAE heatmap, the residue strip and selection, the mutation overlay, recent history and project saving, all coupled through one mutable object (`proteins.js:26-27`):

```js
const state={kind:null,accession:null,name:'',details:null,source:null,pdbId:null,text:null,residues:[],colour:null,predicted:false,token:0,cur:-1,sel:-1,
  models:[],model:null,modelMeta:null,selectedModelId:null,pae:null,paeSource:null,stripItems:[],overlay:[],overlayWarning:'',confGeom:null,paeGeom:null};
```

Evidence from reading it: 62 distinct element ids reached through `$()`; `hideModel()` (`:50-64`) resets about 30 state and DOM facts by hand and must be kept in step with every new field; the cancellation counter `state.token` is bumped 13 times (`++state.token`) and compared 12 times, on 26 lines in all (`grep -c "state.token" proteins.js`).

Two outbound channels leave the file, to **different** consumers:

- `document.dispatchEvent(new CustomEvent('protein:shown', {detail:{viewer, kind, source, accession, name, details, residues, model, models, pae, confidence, ...}}))` (`:315`) and `'protein:hidden'` (`:52`), consumed by `mutations.js:34,39` (its own header, `mutations.js:3`, documents the two events as the contract);
- `window.ProteinFocus` (`:465`), consumed by `intelligence.js:55-58` (`peek`/`clear` on hover).

(An earlier audit note said both fed `mutations.js`; reading the consumers shows they do not.)

## The seams (function inventory from `grep -nE "^(async )?function" proteins.js`)

| Concern | Functions (line) | Target module |
|---|---|---|
| Lookup/fold I/O, id patterns | `find` 82, `openProtein` 103, `openPdb` 148, `fold` 165, patterns `:10-11` | `protein-sources.js` (**exists after plan 052**) |
| Stage: loading, errors, draw | `setStage` 37, `loading` 46, `showAlphaFoldModel` 193, `showStructure` 253, `draw` 277, `renderModelSelect` 181 | `protein-stage.js` |
| Residue strip and selection | `renderStrip` 397, `applyStripMarkers` 420, `readout` 430, `setCur` 439, `select` 442 | `protein-strip.js` |
| Confidence plot | `renderConfidencePanel` 493, `drawConfidencePlot` 516, `confPointAt` 557, `showConfReadout` 565, `bindConfidenceEvents` 579 | `protein-confidence.js` |
| PAE heatmap | `setupPae` 597 … `bindPaeEvents` 717 | `protein-pae.js` |
| Mutation overlay | `renderMutationOverlay` 737, `focusMarker` 755, `applyMutationEvent` 762 | stays with the controller (it is the receiving end of `protein:*`) |
| Facts, legend | `renderLegend` 326, `renderFacts` 346, `loadPdbInfo` 393 | `protein-facts.js` |
| Recents, saving to a project | `renderRecent` 75, `projectJson` 816 and neighbours | `protein-projects.js` |

## Steps

1. **Inventory first, in the report.** For each function above, list which `state` fields it reads and writes and which element ids it touches. Paste the table in your report. Where two modules would both write one field, that field is the design problem: name its single owner.
2. **Strip and confidence plot first** (leaf modules: they read `state.residues`/`stripItems` and draw into their own elements). Each module is an IIFE exposing a small object on `window` (`ProteinStrip`, `ProteinConfidence`), taking `{state, $, el}`-style dependencies as arguments, not reaching for globals. Move, re-run smoke, commit.
3. **PAE**, same way.
4. **Facts and legend.**
5. **Stage.** This is the one that owns cancellation. Replace the integer `state.token` with the helper from plan 054 **only if 054 is already DONE**; otherwise leave the integer exactly as is.
6. **Controller.** What remains in `proteins.js` is event wiring, the `protein:*` dispatch, `ProteinFocus`, and `start()`. Target: about 150 to 250 lines. If it is much larger, say what is still in it.
7. **Replace `protein:shown`'s 12-field payload (optional, only after 1–6 are green).** Pass one record (a frozen object built once per show) instead of a bag assembled at the dispatch site, **keeping the event name and the keys `mutations.js` reads** (read `mutations.js:34-60` first and list the keys it uses; the record must contain at least those). Do not change `mutations.js`.

Every new file gets a `<script>` tag in the protein template before `proteins.js`, in dependency order.

## Conventions to match

- Browser IIFEs with `'use strict'`, `const {el,icon}=Shell`, no bundler, no ES modules (the repo ships static files as-is). Look at `structure-viewer.js` for a module that exposes an object on `window`.
- Style is dense and terse; keep each moved line byte-identical.

## Scope

**In scope:** `proteins.js`, the new `protein-*.js` files, the protein page template's script includes, `plans/053-*-smoke.md` (the after-column of the 052 checklist).

**Out of scope — do not touch:** `mutations.js`, `intelligence.js`, `structure-viewer.js`, `shell.js`, CSS, any Java, any element id or CSS class (renaming one breaks CSS and other scripts silently).

## Done criteria

```bash
node tools/check-protein-sources.cjs && node --test tools/check-protein-lab.cjs                      # pass
node tools/check-lab-explorer.cjs && node tools/check-evidence-desk.cjs && node tools/check-claim-graph.cjs
wc -l src/main/resources/static/proteins.js                                                          # <= ~250
grep -c "state.token" src/main/resources/static/proteins.js                                          # fewer than 26 (or 0 if 054 landed)
# the plan 052 smoke checklist, re-run in full, matches its baseline column on every line
```

## Maintenance note

The split is only worth keeping if the dependency direction stays one-way: controller → modules, never module → controller. If a module needs something from the controller, pass it in; if it needs three things, the boundary is wrong, say so in the review.

## Stop and report instead of improvising if

- any smoke item regresses after a step: revert that step and report which function moved;
- a function writes `state` fields owned by two modules and no single owner is evident (step 1);
- `mutations.js` reads a key you cannot supply from the new record.
