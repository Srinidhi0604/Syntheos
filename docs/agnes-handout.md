# Where Syntheos uses Agnes, and how

A one-page map for anyone joining the project. Model prices and probe results are in
[agnes-models.md](agnes-models.md). Everything here was checked against the code on 2026-12-29.

Agnes is Syntheos' main outside model. It is reached at `https://apihub.agnes-ai.com/v1` with one key,
`AGNES_API_KEY`. The Java app and the Python benchmark service each call it on their own, so the same
job can be set up in two places.

## At a glance

| Where in the product | What Agnes does | Model | Code |
|---|---|---|---|
| Research agent: query planning, extraction, grid, charts | Reads and structures papers | `agnes-3.0-flash` | `research/Stages.java` |
| Research agent: report, verdict, gap finding, cross-paper analysis | Writes and judges over all kept papers | `agnes-3.0-pro` | `research/Stages.java`, `Model.heavy()` |
| Runs from handwritten notes | Does every step of the run | `agnes-3.0-pro` | `Model.forNotes()` |
| Hypothesis dossier review | Screens and reads sources, checks quotes | `agnes-3.0-pro` | `service/DossierReviewer.java` |
| Abstract screening (second screener) | Answers typed yes/no/maybe questions per paper | `agnes-sys1-1.0` | `research/AgnesScreen.java` |
| Handwritten-note page reading | Transcribes photos of pages | `agnes-3.0-pro` | `service/NoteReader.java` |
| Report visuals | Illustrations, storyboards, short videos | image 2.5 flash, video 2.5 and 2.5 flash | `service/VisualService.java` |
| Stability benchmarks: mutation proposals | Proposes 5 point mutations per round, up to 3 rounds | `agnes-3.0-flash` | `pipeline.py` (`LiveAgnesAIAgent`) |
| Stability benchmarks: ranking | Ranks the candidates that passed the 3D gate | `agnes-3.0-pro` | `agnes_judge.py` |
| Stability benchmarks: behavioural analysis | Stage A triage, Stage B behaviour profile | `agnes-sys1-1.0`, `agnes-3.0-pro` | `compute_benchmark_pipeline.py` |
| Validation scoreboard | Ranks real variants so the ranking can be scored against experiment | `agnes-sys1-1.0` | `validation/agnes_rank.py` |

## The Java app

**Two tiers.** A job is either cheap or heavy. Cheap jobs run on `agnes-3.0-flash` with thinking turned off
(`chat_template_kwargs.enable_thinking:false`), because hidden reasoning otherwise eats the answer budget. Heavy jobs
run on `agnes-3.0-pro` with thinking on, a 32,000-token floor on the answer, and one retry if the answer comes
back empty or damaged. If a model fails, the call falls over to `agnes-2.5-pro`, then `agnes-3.0-flash`.
The tier table lives in `service/AiProvider.java`.

**The research run.** When Agnes is the app's provider (`SYNTHEOS_PROVIDER=agnes`), the stages that read one paper
at a time use the cheap tier, and the four that reason across all kept papers use the heavy tier. With any other
provider the run does not touch Agnes, except for notes runs.

**Runs from notes.** A run started from someone's handwritten notes always uses Agnes for every step, whatever
provider the app is set to. The notes are background only, and the run ends with a verdict the rules produce.

**Dossier review.** The reviewer decomposes the hypothesis, screens abstracts, extracts objections from full text
and verifies them. Agnes takes the heavy tier. The quote gate, not the model, decides what text can reach the
final report.

**Abstract screening with Sys1.** `agnes-sys1-1.0` is a decision model, not a chat model. Each paper is one request
to `POST /v1/systemone`: the abstract goes in once as numbered lines, and each screening rule gets two typed
questions (does the paper meet it, and which line shows that). The answers come back with confidences. Agnes reads
at most 80 papers that already passed the first screen, and both verdicts are kept so conflicts show. It sends
abstracts to Agnes, so it stays opt-in: set `SYNTHEOS_PROVIDER=agnes` or `SYNTHEOS_AGNES_SCREEN=1`.

**Reading note pages.** With no Gemini notes key, or with `SYNTHEOS_NOTES_READER=agnes`, pages go to Agnes one image
per request, with thinking off. The transcript is marked "Read by Agnes" in the notes page so a person checks it
against the photos.

**Visuals.** From a cited passage in a report, the studio page can make:

- an illustration or a three-panel storyboard, from `agnes-image-2.5-flash`, 2K by default (1K to 4K), 16:9 or 21:9.
  If the session already has a picture in the same style, one is sent along as a reference so the palette holds.
- a 10-second video made of two joined 5-second scenes. The `auto` route uses `agnes-video-2.5-flash` at 720P and falls back to a free
  renderer if Agnes is busy. The `hq` route uses `agnes-video-2.5` at 1080P and never falls back on its own.
  Jobs are polled at `/agnesapi` with the model name they were created with.

Every prompt for a visual keeps the same rules: no text, no statistics or plots, no medical advice, no invented
measurements, and only the cited material.

## The Python benchmark service

1. **Proposals** (`pipeline.py`). Agnes proposes point mutations for the engineering goal. Rejected ones are fed back
   so the next round avoids them. The default model is `agnes-3.0-flash` (`SYNTHEOS_AI_MODEL`).
2. **3D gate and scoring.** No model. Geometry, steric and disulfide checks run first, then the benchmarks.
3. **Ranking** (`agnes_judge.py`). The survivors go to Agnes in JSON mode. The prompt carries measured inputs only
   (solvent exposure, contacts, volume change, ESM-2 ratio, secondary structure, conservation when present) and
   states that no predicted ΔΔG is supplied. Primary `agnes-3.0-pro`, failover `agnes-3.0-flash`, 180-second timeout.
4. **Behavioural analysis** (`compute_benchmark_pipeline.py`). For the top five candidates: Stage A (`agnes-sys1-1.0`)
   approves or rejects the site and assigns a stress scenario; Stage B (`agnes-3.0-pro`) writes the operating
   behaviour profile. Each result records `answered_by`, the model that actually replied.
5. **Validation** (`validation/agnes_rank.py`). Agnes is scored as an entrant, not trusted: variants are ranked from
   six different input sets, including shuffled and recall-only controls. Results so far: no better than chance on
   the old scorecard inputs, about +0.25 on measured inputs, behind the linear model on the Tsuboyama set. The
   S669 rows are marked possibly contaminated. See `validation/RESULTS.md`.

## Settings

| Variable | Default | Effect |
|---|---|---|
| `AGNES_API_KEY` | none | The key, for both services |
| `SYNTHEOS_PROVIDER` | none | `agnes` makes Agnes the chat provider for the research agent |
| `SYNTHEOS_AGNES_MODEL` | `agnes-3.0-flash` | Cheap tier |
| `SYNTHEOS_AGNES_HEAVY_MODEL` | `agnes-3.0-pro` | Heavy tier |
| `SYNTHEOS_AGNES_FALLBACK_MODEL` | `agnes-2.5-pro` | First failover |
| `SYNTHEOS_AGNES_MONTHLY_BUDGET_USD` | `20` | Ceiling for the Java app's Agnes spend |
| `SYNTHEOS_AGNES_SCREEN` | none | `1` turns on Sys1 screening beside another provider |
| `SYNTHEOS_NOTES_READER` | none | `agnes` reads note pages with Agnes |
| `AGNES_JUDGE_MODEL`, `AGNES_BEHAVIORAL_MODEL`, `AGNES_PIPELINE_FALLBACK_MODEL` | see README | Python stages |

## Cost and limits

- The Java app counts every Agnes chat, image, video and Sys1 call at list price against the monthly ceiling, and
  refuses a call that would pass it. Spend is in `data/agnes-usage.json`. A model it has no price for is priced like
  the dearest one. Several Agnes models are at a $0 trial price today, so the real bill is lower than the count.
- The Python service and the note-page reader are not counted.
- Repeat requests with an identical start are cached by Agnes at a tenth of the input price. Keep timestamps and run
  ids out of system prompts, or the discount is lost.
- Agnes' video queue can be full (HTTP 503). The `auto` route then uses the free renderer and records why; the `hq`
  route reports the failure and offers a retry.
- Documented video length is 4 to 12 seconds. The full model accepted 13 once; the app does not rely on it.
