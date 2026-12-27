# Glossary

**Report canvas**: The middle pane of a research run that shows the selected artifact: the report, table, chart or analysis.

**Run rail**: The right pane of a research run. It shows the run's status steps, links to its artifacts and the follow-up question box.

**Structure pane**: The pane beside the report canvas that shows a protein's 3D structure.

**Experimental structure**: A protein structure determined in the lab and published in the Protein Data Bank (PDB), named by a four-character PDB ID.

**Predicted model**: A protein structure computed by AlphaFold, named by its UniProt accession. It is an estimate for researcher review, never a measured result.

**Structure catalog**: The fixed list of reference proteins the structure pane offers in its picker.

**Confidence (pLDDT)**: AlphaFold's and ESMFold's own score, from 0 to 100, for how sure the model is about each residue. Above 90 is very high, 70 to 90 confident, 50 to 70 low, under 50 very low (often a floppy region).

**Fold a sequence**: Predicting a structure for a pasted amino-acid sequence with ESMFold, a model from Meta that is similar to AlphaFold. The sequence is sent to the ESM Atlas service.

**Accent**: The one warm colour (amber) the app uses to mark focus, the active item and the thing to look at. Proteins use violet ribbons; amber is kept for the site of interest. Primary buttons are light pills. All colours live in `static/tokens.css`, and `/design.html` shows every component.

**AlphaMissense score**: A number from 0 to 1 from the AlphaFold team's model for how likely a single amino-acid change is to cause disease. Below 0.34 is likely benign, above 0.564 likely pathogenic, between them uncertain. It exists for human proteins only, and it is not a measure of stability or of whether a change improves the protein.

**Mutation check**: Looking up one change, such as R175H, and giving a verdict with reasons from the AlphaMissense score and AlphaFold's local confidence. Fixed rules decide the verdict, never a language model, so the same change always gets the same answer.

**Verdict**: The result of a mutation check. Passed (likely benign), Flagged (uncertain) or Rejected (likely pathogenic). Always an estimate for researcher review.

**Evidence pin**: A change found in a paper's text, shown on the map with the paper's own sentence. It appears only when the paper names the protein and the amino acid it writes is the one at that position. A circle means the paper agrees with AlphaMissense, a diamond that it conflicts, a hollow circle that there is no clear call.

**Candidate round**: One pass of the AI loop. The AI proposes five changes, the fixed rules judge them, and when three or more do not pass, the reasons go back to the AI for a second round.

**Key part**: A hypothesis, protein, variant, sequence or planned test found in a handwritten note. It must match the note's text word for word, or it is left out.

**Hypothesis verdict**: The result of a run started from handwritten notes: Supported, Contradicted, Mixed or Not enough evidence. A model judges each paper with an exact quote, then fixed rules pick the verdict. It judges the papers found, not whether the hypothesis is true. Not the same as the mutation check's Verdict.

**Contact-graph betweenness percentile**: How central a residue is on a graph that joins C-alpha atoms within 8 Å. It is a graph rank, not a dynamics calculation. It is stored under the older key `allosteric_centrality_percentile`, and the 85 cut-off Stage A rejects on is hand-picked and not validated.

**Strain propagation**: A yes or no from a hand-picked formula over a mutation's volume change and estimated ΔΔG. It is an estimate, not a measured B-factor change.

**Round 1 safety rate**: The share of the model's round 1 proposals that clear the active-site limit and have no interface contacts, before any gate. A rate over the proposals that passed is not reported: passing already requires both, so it could not fall below 100.
