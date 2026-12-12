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
