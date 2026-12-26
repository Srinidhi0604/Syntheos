# Syntheos: Slide 3 and Live Demo Script

Total time: about 5 minutes (slide 3 about 45 s, demo about 4 min, close 15 s).
Story: Syntheos is a protein stability engineering platform. Cited literature is the
evidence layer behind it. Anyone can drive it by describing a goal in plain English.

## Before you start

- App on localhost:8080 and the Python benchmark service on port 8000.
- AGNES_AI_API_KEY set (needed for the Agnes ranking and behavioral analysis).
- Browser has WebGL on (the 3D views need it).
- Tabs ready: Protein structures (p53 mutations and 1LYZ), Stability benchmarks,
  Protein Lab, one saved research report.
- Backup: a saved 1LYZ run in data/design-runs.

## Slide 3: Working Prototype (45 s)

"Syntheos is a closed-loop platform for protein stability engineering. It is
running today.

You describe a goal in plain English, like 'make this enzyme more stable without
breaking its active site'. An AI proposes mutations, a 3D physics gate checks each
one against the real structure, eight benchmarks score the survivors, and Agnes AI
ranks them. Every claim stays tied to its source.

The screenshots show three parts: the protein structure viewer, the stability
benchmarks, and the research agent that supplies the cited evidence. Let me show
it live."

## Demo

### 1. Protein structures: see the target (30 s)
Open Protein structures, load p53 (P04637), switch to Mutations.

"This is p53. Each position is coloured by how risky a change is: blue likely
tolerated, red likely damaging. It is built from AlphaFold and AlphaMissense
scores, so you see the whole landscape in 3D."

### 2. Mutation check: test one change (40 s)
Type R175H in the Check box.

"I type a mutation in any spelling. It gives a verdict, a score and written
reasons: how many of the 19 possible changes at this position are harmful, and
how confident AlphaFold is. It also lists the three least risky alternatives."

Point at a paper pin.

"If a paper in our library mentions this change, its exact sentence appears here,
and we show whether it agrees with the prediction."

### 3. Ask AI for candidate changes (35 s)
Type a goal in plain English and run it.

"I describe the goal in a sentence. The AI proposes five changes. Fixed rules
check each one, and if three or more fail, the reasons go back to the AI for a
second round. The AI writes proposals only, it can never change a verdict."

### 4. Stability benchmarks: the main event (90 s)
Open Stability benchmarks. Enter 1LYZ, chain A, protected sites 35 and 52, goal
'Enhance thermostability without losing catalytic activity', Agnes ranking ticked.
Click Run benchmark.

While it runs:
"The 3D gate rejects any mutation within 6 angstrom of the catalytic residues,
any that breaks a disulfide bond, and any that crowds the site. Rejections go
back to the AI for another round."

When it finishes:
- Benchmark cards: "In our run, safe proposals went from 80 percent to 100
  percent, in 4.9 seconds, against a 30 second target."
- Ranked candidates: "Each survivor gets a scorecard: folding energy,
  melting-temperature shift, salt bridges, solubility, evolutionary fit. Agnes
  ranks them against the goal."
- Behavioral analysis: "The top candidates get a stress scenario, such as high
  temperature or acid, and a final disposition: deployable, conditional or hold
  for refinement."

"These are proxy scores for prioritising what to test in the lab. They are not
lab results."

### 4b. Workpad: sketch a protein, live (45 s)
Open /app/workpad. Draw a coil (helix) and a line (strand) with the pen, add a typed
label with the protein name and a mutation, then run the analysis.

"No forms, no IDs. I sketch the protein the way I would on paper and write the
name and the mutation beside it. Syntheos checks live against UniProt, AlphaFold
and the PDB whether this structure already exists, and hands my hypothesis to the
research agent. Every number is computed or fetched, nothing is invented."

Use typed labels, not handwriting: they skip OCR, so no GPU or OCR server is needed.
Say it plainly: the Workpad does not run the benchmarks. It hands the protein to the
benchmark form, with a PDB entry's ID and chain filled in; you add the goal and any protected
sites and run it there. It gives no single score.

### 5. Protein Lab (30 s)
Open Protein Lab.

"A project links the protein, its literature and five lab stages: lysis,
purification, antibodies, reagents and detection. It records samples, batches and
lots and flags missing links, so the design connects to real bench work. It can
export a dossier."

### 6. Evidence: the research agent (25 s)
Open one saved report.

"When we need background, the agent searches the literature from one plain
question and writes a cited brief. Each quote is checked against the paper text.
This is how every design decision stays traceable."

## Close (15 s)

"Syntheos goes from a plain-English goal to a ranked, physics-checked,
evidence-backed shortlist of mutations in under 30 seconds. Anyone on a lab team
can use it, and every score and claim is traceable."

## If something goes wrong

- Benchmark slow or no key: open the saved 1LYZ run and say "this is a stored run".
- 3D view blank: show the screenshot on slide 3.
- Mutation check on a non-human protein: AlphaMissense covers human proteins only.
  Use p53 for the mutation demo and 1LYZ for the benchmark demo.
- Agnes steps skipped: no API key on this machine. The geometry gate and benchmarks
  still run.

## Accuracy notes

- On the benchmarks page the goal is plain English, but the protected residue numbers are
  typed in (the PDB ID and chain arrive from the Workpad or the saved run). With no
  protected sites the report says the active-site check protected nothing; say so too.
- AlphaMissense predicts disease risk, not stability. The benchmark scores are
  proxies, not experiments. Say so if asked.
- The 80 to 100 percent and 4.9 s figures are from one 1LYZ run on 2026-12-22.
  Round 1 comes from LLM proposals, so it varies run to run (five-protein mean
  80 percent, 7.0 s); the final 100 percent comes from the gate. Slide 5 still
  shows the older 66.7 percent and 16.5 s, so update it or say "in one run". The workflow image on slide 4 no longer carries baseline numbers.
- Protein Lab and the mutation check were scripted from the README. Click through
  them once before presenting.
