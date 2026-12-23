# Syntheos: UI and UX review

Review as of **23 December 2026**, against commit `1a09731`, judged at 1440×900 on the real templates and the
real stylesheets. Companion to [product-review.md](product-review.md).

---

## 1. Grade

**Overall: C+ — 6.0 / 10.** A good design system carrying an unfinished application.

| Area | Grade | Why |
|---|---|---|
| Design tokens and typography | **B+** 8.0 | One real `tokens.css`, roles not colours, contrast checked with 0 AA failures, self-hosted variable fonts, one accent with a stated job. Better than most shipped products |
| Accessibility | **B** 7.5 | `aria-pressed`, `role="toolbar"`, `aria-live`, `.sr` labels, `:focus-visible`, and `prefers-reduced-motion` honoured globally. Genuinely above the bar |
| Empty and error states | **C−** 4.5 | `/app/proteins` has a textbook empty state. `/app/benchmarks` prints a `uvicorn` command into a paragraph of prose |
| Layout and density | **C** 5.5 | Two sidebars eat 39 % of the viewport; panes sit empty at 45 % |
| Information architecture | **D+** 4.0 | 22 nav targets, five of which are query parameters of one page |
| Consistency | **D+** 4.0 | Two design generations ship side by side |
| **Motion and fluidity** | **D** 3.0 | Five `@keyframes` in the whole app, three of them spinners. `workpad.css` has **zero** transitions |

The foundation is not the problem. Nothing is built on top of it.

---

## 2. Why it reads as slop

Six root causes. Every symptom traces to one of them.

### 2.1 Two design generations ship at once

| Generation | Pages | Looks like |
|---|---|---|
| **New** | `/search`, `/app/agent`, `/app/library`, `/app/proteins`, `/app/benchmarks`, `/app/workpad` | Toolbars, popovers, drawers, cards, considered empty states |
| **Old** | `/routines`, `/admin`, `/reports?saved=1`, `/reviews?saved=1` — all still `workspace.html` | `<p class="lede">` + a bare form + a `.list` of `<article>` with raw `<pre>` dumps |

`workspace.html` is one 500-line template serving eight views by `th:if`. Five of those views are superseded —
`WorkspaceController` now redirects `/library`, `/agent`, `/reports` and `/reviews` to the `/app/*` pages — but
the old markup still renders for `?saved=1` and for Routines and Admin.

The eye does not grade pages individually. It sees one inconsistency and marks the whole app unfinished.

### 2.2 Interaction is server round-trips

Every mutation in the old views is `form POST → 302 → full reload`. Create a routine, save a screening
decision, add a member: the page reloads and the scroll position resets. Nothing anywhere is optimistic.

`@view-transition{navigation:auto}` in `tokens.css` is a nice touch, but it cross-fades documents — it cannot
hide a server render, and it is ignored outside Chromium.

### 2.3 There is no loading language

The entire application contains five `@keyframes`:

```
agent-workspace.css:186  @keyframes spin
proteins.css:52          @keyframes spin
workpad.css:50           @keyframes wpspin
tokens.css:44            @keyframes vt-out
tokens.css:45            @keyframes vt-in
```

Three spinners and the two view-transition halves. **No skeletons anywhere.** So every fetch is either a frozen
panel or a sudden jump. `POST /api/workpad/structure` can run 30–60 s serially (see product-review §B1) behind a
button that gives no sign of life.

### 2.4 Content pops; it never arrives

Cards, chips, steps and table rows are painted with `replaceChildren()` and appear instantly. There is no enter
animation in any app stylesheet. `workpad.css` — the newest page, the one meant to impress — declares **zero**
`transition` properties.

This single fact explains most of "not fluid". Nothing in the app ever moves except a spinner.

### 2.5 Chrome outweighs content

| Page | Chrome | Content |
|---|---|---|
| `/app/proteins`, `/app/benchmarks` | 248 px sidebar + 320 px panel = **568 px (39 %)** | the rest |
| `/app/agent` | thread column 515 px + **Artifacts pane 650 px, empty**, with four inert icon buttons in its header | — |
| every page | `.side-recents{min-height:132px}` reserves the Recent block even when it is empty | — |

The agent's Artifacts pane holds 45 % of the screen showing "Select an artifact from the thread", pinned near
the bottom rather than centred, under a toolbar whose every control is dead.

### 2.6 Hierarchy is inverted, and decoration fights text

```css
.wp-side h2 { font-size:12px; font-weight:500; color:var(--muted) }   /* section heading */
.empty      { font-size:13px; color:var(--muted) }                     /* body under it  */
.wp-hyp-text{ font-size:13px; line-height:1.45 }                       /* 14px ink elsewhere */
```

Section headings are **smaller and lighter** than the content beneath them. The anchor is the quietest thing on
the panel, so the right rail reads as an undifferentiated column of grey.

Separately, `#homeArt` paints the lime protein ribbon directly behind body copy on the workspace home — "No
papers found…" sits on top of it. Art behind running text is the oldest legibility mistake there is.

And on first contact, `/app/proteins` shows three **disabled** buttons in the header (Research this protein,
Save image, Download PDB) and the Workpad shows a greyed Undo/Redo pair. Dead pixels in the most valuable strip
of the screen.

---

## 3. The sidebar

### What is there

Jump to · New · Search · Library · **Research**: Research agent, Workpad, Reports, Systematic reviews, Pharma,
Protein structures, Stability benchmarks · **Protein Lab**: 01–05 · **Tools**: Routines, Batch import,
DOI & PDF ingestion, Team & usage · Recent · Guides · Local workspace

**Up to 22 targets**, and the nav scrolls at 900 px tall.

### What is wrong

1. **The five Protein Lab stages are query parameters of one page.** `/app/protein-research?stage=0…4` occupies
   five permanent top-level rows for a single destination. They are a wizard. A wizard's steps belong inside the
   page, as a stepper — never in global navigation.
2. **Three nav idioms in one list.** Icon + label links, bare numerals `01`–`05`, and a collapsible group. The
   numerals read like a different product pasted in.
3. **Asymmetric behaviour.** Tools collapses; Protein Lab cannot. The stages have no active state at all.
4. **Recent is pinned open when empty** (`flex:1 0 132px; min-height:132px`), so most pages show a label over
   blank space — visible in every screenshot.
5. **Pharma is one page** sitting at the same level as Research agent.

### The fix

| Change | Effect |
|---|---|
| Collapse Protein Lab to **one** entry; move the 01–05 stepper inside the page | 22 → 18 targets; the nav stops scrolling |
| Label the top three as **Workspace** (New, Search, Library) | Three idioms → one |
| Move Pharma into Tools | Research keeps only the things a run touches |
| Drop `min-height` on Recent; render nothing when empty | Removes blank space from every page |
| Make the second column the rule, not the exception | `/app/proteins` and `/app/benchmarks` already put page-specific navigation in a second panel. That is the right pattern: the global rail stays short and stable, and context lives beside the content |

---

## 4. Motion: the specification

GSAP 3 and ScrollTrigger are **already vendored** in `static/vendor/gsap/` and used only by `landing.js`. Nothing
in the application uses them. There is no new dependency to add.

`prefers-reduced-motion:reduce` is already honoured globally in `app.css`, so everything below is safe by
construction.

### 4.1 Easing and duration

`tokens.css` defines `--ease:cubic-bezier(.22,1,.36,1)` — effectively the same expo-out curve as the
`cubic-bezier(0.16,1,0.3,1)` long soft ease-out. **Keep the project's token.** One curve, one name.

| Role | Token | Duration |
|---|---|---|
| Micro-feedback (press, toggle, swatch) | `--ease` | 120–160 ms |
| Panel, drawer, popover | `--ease` in, `--ease-io` out at 60 % | 220–300 ms |
| Page and view change | `--ease` | 300 ms out / 450 ms in |
| Entrance sequences | `--ease` | 500–900 ms total, staggered |

Rules: animate **`transform` and `opacity` only**; enter on `--ease`, exit on `--ease-io` and shorter; no bounce
or overshoot on everyday controls.

**There is a live bug here.** `.side{transition:width}` and `.app-main{transition:margin-left}` both animate
layout properties, every frame, on the most-used control in the app — with a three.js canvas mounted. Switch the
collapse to a `transform` + FLIP, or accept measurable jank.

### 4.2 The named techniques, and exactly where

| # | Technique | Where | How |
|---|---|---|---|
| 1 | **Staggered list reveal** | `#steps` (Workpad checklist), `.sr-table tbody tr`, `.wp-cards`, library cards | `gsap.from('.wp-step',{y:8,opacity:0,duration:.28,stagger:.045,ease:'power2.out'})`. Cap at ~12, then paint the rest instantly. Pairs with SSE streaming (product-review §B3) so cards land *as each step finishes* |
| 2 | **Skeleton shimmer** | Agent artifacts pane, proteins entry card, benchmark results, Workpad right rail | A 1.2 s linear-gradient sweep, `ease-in-out`. The skeleton must match the loaded card's shape exactly, so nothing jumps. Replaces every frozen panel in the app |
| 3 | **FLIP** (GSAP `Flip`, already vendored) | (a) sidebar collapse/expand; (b) search row → `.sr-drawer`, so the clicked row *becomes* the drawer header; (c) protein list item → viewer | The single technique that most separates "app" from "web page". Also fixes the layout-thrash bug above |
| 4 | **Shared-element view transition** | Protein card → 3D viewer; search row → details | `@view-transition` is already on. Add matching `view-transition-name` to both elements: two CSS lines, morph instead of cross-fade, silent fallback elsewhere |
| 5 | **Sliding highlight pill** | `.side-nav a.active`, Workpad `.wp-tool[aria-pressed]`, proteins Find/Fold tabs | One pill element that slides between items on a spring (stiffness ≈ 420, damping ≈ 38), with a fainter one following hover. Today the active background simply cuts between items |
| 6 | **Optimistic press + release** | Save to library, Add paper, colour and width swatches | Apply state instantly, reconcile after. `.btn:active{transform:scale(.97)}` already exists — add the release |
| 7 | **Determinate step progress** | Agent run rail, Workpad full analysis | The step count is known. Drive the bar by steps completed, never by elapsed time. Plus a thin top progress line that appears only after ~200 ms |
| 8 | **Draw-on** (`stroke-dashoffset`) | **Workpad — the hero moment.** When analysis returns, trace a translucent `--accent` overlay along each recognised stroke, in chain order, ~500 ms total | Pure SVG + CSS, no library. It shows the machine *seeing* the drawing. This is the single most valuable animation in the product |
| 9 | **Count-up** | pLDDT, molecular weight, GRAVY, benchmark scores | 400 ms, `power1.out`, snapped to the printed precision. `.num{font-variant-numeric:tabular-nums}` already exists, so no width jitter |
| 10 | **Toast** | Every old-view form POST that currently gives no feedback at all | `translateY(8px)` + fade, 200 ms in / 150 ms out, auto-dismiss |
| 11 | **Crossfade on panel switch** | Workpad Find/Fold, proteins Find/Fold, `.sr-pop` popovers | 150 ms opacity on `--t-fast`. Use the native popover API with `@starting-style` — no JS |
| 12 | **ScrollTrigger reveal** | **Landing and marketing pages only** | Sections rise ~36 px and fade in, 0.07 s stagger, once. Never inside a working tool: scroll animation in an instrument is noise |

### 4.3 The persistent scene

`ribbon.js` (three.js) already renders live protein ribbons on the landing page and the workspace home. The
expensive half of "one real moving 3D object, made for this subject" is built, and a protein ribbon is exactly
the right object for this product.

Mount it **once in the app shell** instead of per page, keep it behind every screen, and glide the camera to a
new viewpoint on navigation (~1.8 s, `power3.inOut`) so the app reads as one continuous place. Let it drift
gently when idle and lag behind the pointer rather than tracking it.

Two conditions, both already half-met: cap `devicePixelRatio` at ~1.5 and pause when off-screen; and keep it
**behind chrome, never behind running text** — which means fixing `#homeArt` first (§2.6).

### 4.4 The completion moment

The product's one true "record created" event is a finished analysis: a design with its steps, each carrying its
own source. That is the place for a physical-object moment rather than a toast — a result slip that feeds out
with monospace rows, the design's identifier in large type, each number beside its source, and a tear-off that
is genuinely useful because it is the dossier export (product-review §G9).

Use it **once**, for that moment only. Everywhere else, a toast.

---

## 5. Ranked by effect per hour

| # | Change | Fixes |
|---|---|---|
| 1 | Skeletons + staggered reveal on every fetching panel | §2.3, §2.4 — the two biggest causes of "not fluid" |
| 2 | Draw-on overlay of what the sketch reader recognised | The hero moment; costs no library |
| 3 | Collapse Protein Lab to one entry, stepper inside the page | §3 — 22 → 18 targets |
| 4 | Fix inverted rail hierarchy; move `#homeArt` out from behind text | §2.6 — pure CSS |
| 5 | Hide disabled header buttons until they apply | §2.6 |
| 6 | Sliding pill for nav and tool toggles | §4.2 #5 |
| 7 | FLIP the sidebar collapse and the search drawer | §4.1 bug + §4.2 #3 |
| 8 | Retire the old `workspace.html` views (Routines, Admin, `?saved=1`) onto the new shell | §2.1 — the consistency fix |
| 9 | Toasts for the form-POST views | §2.2 |
| 10 | Persistent ribbon scene in the shell | §4.3 |

Items 1–5 are a day's work and move the grade from **C+ to B**. Item 8 is what moves it past B.
