# Plan 056 — One "is the page mid-edit?" predicate, and `workpad-studio.js create()` decomposed

- **Written against:** `a98396e` (branch `main`), 2026-12-28.
- **Effort:** M. **Risk:** medium (no UI tests; see plan 052 for the safety-net approach). **Depends on:** plans 052 and 054 DONE. **Two independent parts: A first, B second.**

## A. `protein-research.js` re-states one precondition in seven places

The page tracks three flags (`busy`, `dirty`, `briefDirty`, declared at `protein-research.js:21`) plus `LabViz.dirty()` and asks "may the user act now?" with these spellings (`grep -n briefDirty protein-research.js`):

| Line | Expression | Meaning |
|---|---|---|
| 77, 429 | `dirty:()=>dirty\|\|briefDirty\|\|LabViz.dirty()\|\|busy` | any pending state |
| 86 | `!busy&&(!(dirty\|\|briefDirty\|\|LabViz.dirty())\|\|confirm('Discard unsaved edits?'))` | discard prompt |
| 87 | `if(dirty\|\|briefDirty\|\|LabViz.dirty()\|\|busy){e.preventDefault()…}` | unload guard |
| 296, 311 | `blocked:()=>busy\|\|dirty\|\|briefDirty` | **omits `LabViz.dirty()`** |
| 297 | `targetBlocked:()=>busy\|\|dirty\|\|(briefDirty&&!!project.revision)` | brief only counts once saved |
| 299, 313 | `if(busy\|\|dirty\|\|briefDirty\|\|!project.revision)` | **omits `LabViz.dirty()`**; adds "unsaved project" |
| 473 | `if(!project.revision\|\|briefDirty)` | brief only |
| 608 | `if(dirty\|\|briefDirty\|\|LabViz.dirty()\|\|busy)` | export guard |

Some differences are intentional (297, 473 are narrower on purpose). **Two look accidental:** lines 296/311 and 299/313 do not consult `LabViz.dirty()`, while the discard, unload and export guards do. So a user with unsaved Lab-visualization edits can start a target change or an import that the other guards would have stopped. I did not reproduce this in a browser; it is read from the code.

- **Step A1:** add `const pending=()=>dirty||briefDirty||LabViz.dirty()||busy;` beside the flags. Replace the lines whose meaning is exactly "any pending state" (77, 86's inner clause, 87, 429, 608) with it. Behaviour identical.
- **Step A2:** for 296/311/299/313, decide **per site**, with the reason in a one-line comment: either they should include `LabViz.dirty()` (then switch to `pending()`), or the omission is deliberate (then say why in the comment). **Do not guess.** If the reason is not evident from the code or `git log -S"blocked:()=>busy" -- src/main/resources/static/protein-research.js`, **STOP and report** both candidates and the user-visible difference.
- **Step A3:** leave 297 and 473 as they are, with a comment naming why they are narrower.
- *Test:* none automated (DOM-bound). Put the three manual checks in `plans/056-smoke.md`: edit a Lab-viz field, then try (1) changing the target, (2) importing, (3) exporting; record which is blocked before and after.

## B. `WorkpadStudio.create()` is a 400-line function holding a string state machine

`workpad-studio.js:113` `function create({st,commit,setTool,save,bbox,editable,isShared})` runs to the end of the file (513 lines total). Its link-drawing state is one variable declared at `:116`:

```js
let active='',linking='',drag=null,previous,previousItems,model=null,cached='',ticket=0,meta=null,ready=false;
```

`linking` takes the values `''`, `'path'`, `'bridge'`, `'startBridge'`, **and an object `{first:id}`** (`:231`: `linking={first:id}`). It is assigned at twelve lines (`:140,173,175,181,187,231,235,243,268,275,377,460`) and read at `:229,239`. Reading it requires knowing all of them.

Inner functions (from `grep -nE "^    (async )?function" `): `mark, select, draw, inspect, insert, block, add, stamp, pick, dragged, cancelDrag, beautify, read, coordinates, menus, explain, sync, open, closeHits, links, render, figure, png, download, correct`.

- **Step B1 (characterise):** list the transitions of `linking` as a table in your report (from-state, event, to-state, the line). This is the whole point: the table is the state machine, currently implicit.
- **Step B2:** replace the string/object with one small explicit machine at the top of `create()`: `const link={mode:'idle',first:null}` with `link.reset()`, `link.start(mode)`, `link.pick(id)`. Behaviour identical; the sites that assign `''` become `link.reset()`.
- **Step B3 (extract, verbatim):** move the **structure-loading half** (`read, coordinates, menus, explain, sync, open, closeHits`, `:177-300` region, which talks to `/api/structures/...` and the viewer) into `workpad-structure.js`; leave drawing and editing in `workpad-studio.js`. Use the loader from plan 054 for the fetch/parse part.
- **Step B4:** export-related functions (`figure, png, download`) into `workpad-export.js` if, and only if, B3 left them as an obvious separable block.
- After each step: open the workpad (`/app/workpad`, which is deliberately open signed-out), draw two blocks, link them with the path tool, then with Bridge, press Escape mid-link, load a structure, export a PNG. Record pass/fail per action in `plans/056-smoke.md`.

## Conventions to match

Browser IIFE style; no ES modules; new files need `<script>` tags in the workpad template, before `workpad-studio.js`.

## Scope

**In scope:** `protein-research.js` (part A), `workpad-studio.js` and the new `workpad-*.js` files (part B), `plans/056-smoke.md`, the templates' script includes.

**Out of scope — do not touch:** `workpad.js`, `LabViz`, shared-board code (`workpad-shared.js`), CSS, any element id, any Java.

## Done criteria

```bash
node tools/check-lab-explorer.cjs && node tools/check-evidence-desk.cjs && node tools/check-claim-graph.cjs && node --test tools/check-protein-lab.cjs
grep -c "briefDirty" src/main/resources/static/protein-research.js        # fewer than 15 (it is 15 lines today); and pending() is used at the "any pending state" sites
grep -n "linking=''" src/main/resources/static/workpad-studio.js          # none: replaced by link.reset()
wc -l src/main/resources/static/workpad-studio.js                          # at least 150 lines smaller
# plans/056-smoke.md: before and after columns identical on every action
```

## Stop and report instead of improvising if

the reason for the omission in A2 is not evident; the transition table in B1 has a transition you cannot explain; or any smoke action differs after a step.
