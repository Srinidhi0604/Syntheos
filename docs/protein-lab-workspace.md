# Protein Lab structure review

Open [1LYZ, chain A](http://localhost:8080/app/protein-research?pdb=1LYZ&chain=A&acc=P00698&stage=0). This opens an unsaved view. Use the project brief to create a project before saving annotations or attaching research. Each stage's Research agent link carries the saved project ID and zero-based stage. The Phase Literature tab holds the linked sessions, paper shelf and assigned scientific review.

The 3D pane uses the shared same-origin iCn3D wrapper. It loads one coordinate file per target, keeps the first model and uses observed ATOM residues. The selected chain scopes charts and selections. Other chains remain visible for context. Click a chart or ribbon position to highlight it. Use Zoom to selection and Reset view to change orientation. Structure downloads are independent of the optional saved benchmark service. The lab does not submit sequences to folding or design services.

## Reading the charts

- Sequence estimates apply to the observed chain, including only standard residue codes. The mass sums the existing Workpad average residue masses and one water molecule. The seven-position Kyte-Doolittle mean omits incomplete windows and numbering gaps. Missing residues can affect all estimates.
- The charge chart uses EMBOSS-style pKa constants N terminus 8.6, K 10.8, R 12.5, H 6.5, C terminus 3.6, D 3.9, E 4.1, C 8.5 and Y 10.1. The pI is the zero of that model. Folded-state shifts are outside its scope. The reduced Pace estimate uses W and Y counts only.
- The ribbon uses HELIX, SHEET and SSBOND header records. Missing records indicate missing information. The proximity marker means C-alpha atoms on different chains lie within 6 angstroms in the supplied file. It does not establish an assembly interface.
- Position mapping requires a unique exact match of the observed chain within the linked UniProt sequence. Unplaced quotes stay separate. An annotation is a user statement. A linked document indicates coverage only.
- The B column is averaged across retained ATOM records per residue. The predicted model view labels confidence separately. B values do not measure melting temperature. Benchmark scorecards are prior outputs. Estimates have limited validation and are unsuitable for inferring experimental outcomes.

## Manual smoke test

1. Open the example and save a new brief in a disposable workspace. Click the stage 01 plot and verify seven residues highlight. Toggle Surface and Cartoon. Open the records drawer and inspect the CSV importer and Add record.
2. Switch to stage 02. Move the slider with the network panel open and verify the plot moves without requests. Select Highlight W/Y.
3. In stage 03, choose a range with Shift, enter a label and pin it. Use Pinned Annotations to jump back. Load paper pins. When a matched quote exists, open its diamond and check the DOI and quoted passage. An empty shelf is valid.
4. Open stage 04 and click the B-factor plot. If a matching saved run exists, choose it and expand a row. Verify no POST to the design service. With that service unavailable check that an inline notice appears and the chart still responds.
5. In stage 05, check linked evidence and highlight a residue class. Enter reviewer notes and acknowledge the review. Save, reload and download the Markdown summary. Confirm the target, chain, pH, annotations, linked run and notes. Repeat a save from an older tab and check for HTTP 409.
6. Open a project without workspaceView and confirm records and prior revisions still render. Check all five drawers and stage-linked agent URLs on narrow and desktop layouts.

Run the Java test suite with the supplied Maven wrapper and the dashboard unit tests with `node --test tools/check-protein-lab.cjs`. Run write-enabled integration checks only on disposable volumes.

## From an Agent report to a later review

On a completed Agent session select **Start Protein Lab project**, check the research question and linked report, and save the brief. The report appears in all five literature shelves. The initial stage links back to the originating Agent session. Additional sessions can be linked independently per stage.

Open **Protein Lab** to start empty, or choose a saved project from **Open project**. In stage 01, search by name or gene, select a UniProt match, or press Enter with a PDB ID or UniProt accession. Example chips load only when selected. In **3D Structure View**, use **Structure Source** to switch between an accession's AlphaFold model and listed experimental PDB entries. The chain selector and charts follow the observed coordinates in each file. Different structures can cover different residues. Save the view to retain a public selection.

**Load local .pdb file** opens a private preview across all five stages. It reads the first model of a fixed-column PDB or ENT file up to 12 MB, using ATOM records and selected metadata. The file must contain protein alpha carbons. The preview excludes ligands, additional models and mmCIF. Files without secondary structure records stay unassigned. Preview coordinates, annotations and changes stay in this tab. **Return to project** restores the previous view and enables saving. Older projects may contain previously attached files under **My PDB**. Detaching one leaves earlier revisions intact.

Add review notes per stage. Save view keeps drafts. **Save stage review** stores a revision and its context. **Recheck** indicates a change in the target, file, linked sessions, record timestamps or relevant view settings. This check uses identifiers and timestamps and does not compare underlying paper text. Use Revision history to compare snapshots and **Save re-review** to record another assessment. Stage 05 lists recorded observations separately from review notes. Reopening a project without a stage parameter resumes the last saved stage. A stage review is a self-attestation, separate from assigned review decisions.
