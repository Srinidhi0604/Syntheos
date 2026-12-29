# Demo script, running from your own PC

About 5 minutes. You are driving the shared instance, so everything below is
already saved on it. Nothing is installed on your machine and nothing is
rebuilt. If the host machine is asleep, none of this works: check with whoever
runs it before you start.

## Before you stand up

1. Tailscale is running and signed in. See [team access](team-access.md).
1. Open `https://<host>.<tailnet>.ts.net` and sign in. Ask the host for the
   URL; the sign-in details are in `DEMO_CREDENTIALS.local.md`.
1. Open the five pages below in tabs now, in order. Loading a structure the
   first time takes a few seconds, and you do not want that on stage.
1. Tell the others you are demoing. Four people running live AI at once share
   one budget and one rate limit, and a live search can fail mid-sentence.

## 1. Stability benchmarks, about 90 s

Go to `/app/benchmarks`, choose saved report `1LYZ / A / 9d0323e3`.

> "The goal was more thermostability without losing catalytic activity.
> Sites 35 and 52 are protected, because that is the catalytic pair."

Four ranked candidates in 22 seconds, against a 30 second target. The lead
call is ARG128 to GLU at a predicted minus 0.7 kcal/mol, with ILE124 to VAL
as the low-risk backup.

Then open the **3D gate audit trail**, which is the part worth slowing down
for. Round 1 rejected 5 of 5. Round 2 rejected 5 of 5. Round 3 passed 4 of 5.

> "That is the loop correcting itself. The model proposes, the geometry gate
> measures against the real coordinates, and bad proposals do not survive."

If anyone asks how accurate the scores are, open the **Accuracy** tab. It says
plainly that the scorecard ranks at chance on S669, which is why a ten-feature
linear model does the ranking. Do not talk around this. It reads better as an
answer than as a dodge.

## 2. Hypothesis dossier, about 90 s

Go to `/app/dossier` and open the newest two.

The lysozyme one, `74d57d6a`, answered all five steps. R128E passed the
geometry gate at 21.11 Å from the nearest protected site, and the measured
line reports solvent exposure 0.85, three atoms within 4.5 Å, a volume change
of minus 35 Å³ and an ESM-2 log-likelihood ratio of minus 5.45.

> "Every line names where it came from, and none of them is a stability
> prediction. They are measurements off the coordinates."

The ubiquitin one, `1df33486`, is the better story. V5I sits fully buried,
exposure 0.00, with 16 atoms packed within 4.5 Å and a 6.02 Å clearance from
the recognition patch.

Reviewer 2 found no objection in either, and the page says so without
claiming agreement. Worth reading that sentence out loud.

## 3. Research agent, about 60 s

Open the saved session, "What stabilising mutations have been reported for hen
egg-white lysozyme (1LYZ)…". Fifty sources gathered, five included,
25 data points extracted, every claim numbered to a reference.

The line to read aloud is Ueda 2000: the Glu35–Trp108 and Lys1–His15
cross-links give plus 13.9 °C and plus 5.2 °C, and **plus 20.8 °C combined**.
Shih 1995 spans Tm 60.9 to 77.3 °C across 24 core mutants.

Export **report.md**, **table.csv** or **references.bib** from the run header
if someone asks what they would walk away with.

## 4. Protein Lab, about 60 s

**Open project… → Hen egg-white lysozyme thermal stability**. Revision 2,
nine records across all five phases, each one traced to its batch, antibody
and lot. The detection phase has the number that matters: Tm 62.4 °C wild
type against 66.1 °C for the variant, with 87% activity left after the heat
challenge.

Show **Revision history**. Revision 1 to 2 adds the heat-challenge
observation, so the diff is real rather than decorative.

## 5. Architecture, about 30 s

Finish on `/architecture`, which needs no sign-in. Pick a workflow tab and let
it animate once.

> "One gateway, one Java core, one Python worker. Your browser only ever talks
> to the gateway, and Agnes is called server-side, never from the page."

## When something goes wrong

- **A live run stalls.** Stop waiting and open a saved report instead. Every
  number above is already stored; nothing in this script needs a live call.
- **The literature search returns nothing.** OpenAlex rate-limits us and the
  page says the source was unavailable. Say that, and move on.
- **A page shows a teammate's half-finished work.** You are all on one
  instance. Refresh, and do not edit a project someone else has open.
- **The whole site is unreachable.** The host machine slept or left the
  network. Nobody can fix that from your PC.

## Questions that come up

- **Does it predict ΔΔG?** No. The scorecard ranks at chance on S669, and the
  app refuses to print a stability score it cannot stand behind. What it does
  is measure geometry and sequence likelihood, and gate on the real structure.
- **Why abstracts and not full text?** For some papers that is all we could
  retrieve. The report marks it per row.
- **Why does AlphaMissense say nothing for lysozyme?** It covers human
  proteins, and this is chicken. The tool refuses rather than guesses, which
  is the behaviour we want.
