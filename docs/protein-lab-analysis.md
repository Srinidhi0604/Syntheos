# Protein Lab evidence and structure review

Open [Protein Lab](http://localhost:8080/app/protein-research). The analysis tools appear across all five stages. Click the active tool a second time to collapse it. Switching the reference or chain clears the comparison and local plots. Save the project to retain confirmed quotes.

## Read the passage before assigning a residue

A number printed near a protein name can be a figure label, a reference, a control, or a result for a different sample. [MeasEval](https://aclanthology.org/2021.semeval-1.38/) treats the quantity, unit, measured entity, property and qualifying information as distinct parts of extraction. Matching a string is only one of those tasks.

**Paper evidence** searches the shared library for a literal identifier or name. It checks the saved full text, abstract and conclusion for thermal, catalytic efficiency, pH and expression host mentions. Numeric topics require a digit in the excerpt. Host matches use explicit phrases. The interface distinguishes a target in the excerpt from one elsewhere in the document. Numbers are highlighted for inspection. They may refer to citations or other entities.

- Try the exact name used in the paper when a PDB ID yields no results. Titles can establish document relevance. The passage itself comes from a stored text field.
- Check the field, character position, DOI when present, and the original PDF. Offsets refer to the stored text. PDF columns, tables, subscripts, images and reading order may be lost during ingestion. No new OCR runs here.
- Select a residue or contiguous span in the current chain, choose **Link to 3D selection**, check the displayed target and confirm the pin. A pin records a researcher association. A whole-protein value does not establish a residue-level property.
- For a new project choose **Save brief**. For an existing project choose **Save view**. Reopen **Pinned Annotations** and choose **Show in 3D**. The same evidence appears in the existing dossier.
- The reader returns up to 12 passages per paper and 80 total. It searches saved library text, excludes private Agent sessions and makes no remote model call. It does not resolve tables into comparable measurements or infer experimental conditions.

## Compare two observed chains

Select [1LYZ chain A](http://localhost:8080/app/protein-research?pdb=1LYZ&chain=A&stage=0) and open **3D comparison**. Load 1AKI as the comparison and select chain A. The local browser check paired 129 observed positions with 100% sequence identity and yielded 0.545 Å RMSD. These numbers are computed from the two files on load. Another coordinate revision or alignment method can change the result.

The reference is the current chain. A second PDB ID, UniProt accession for an AlphaFold model or browser-local PDB file supplies the moving chain. The browser aligns the observed sequences globally with match +2, mismatch −1 and gap −2. It drops gaps, unknown residues and positions missing a Cα coordinate. Substitutions remain paired. It then fits a translation and proper rotation with [Horn's quaternion method](https://opg.optica.org/josaa/abstract.cfm?uri=josaa-4-4-629). There is no rescaling, reflection or outlier trimming.

RMSD is the square root of the mean squared distance over those pairs. Check each chain's coverage and pair identity. A small matched region can have a small RMSD even when most of the protein has no counterpart. Sequence alignment can also give misleading correspondences for repeats or remote relatives. [RCSB's comparison guide](https://www.rcsb.org/docs/tools/pairwise-structure-alignment) explains why alignment algorithms and selected pairs matter.

For public structures, the browser also posts the two public ATOM selections and paired Cα coordinates to `/api/v1/superpose`. Biopython's Superimposer returns aligned points, a rigid transform, RMSD, individual distances and an in-memory two-chain PDB. The page cross-checks the two fits and labels the browser fallback when the worker is offline. Comparisons involving a local file stay in the browser. The fit needs at least three noncollinear pairs. Sequence alignment is capped at six million cells.

In the iCn3D overlay, green shows the reference. Blue through red shows increasing displacement on the moving chain. Gray marks unpaired moving residues. Click a spike, use the arrow keys on the chart or pick a matched residue to focus the overlay and select its reference counterpart. A spike is a single distance after the global fit. It cannot establish a change in stability or activity. **Download aligned PDB** saves a display copy of the selected chains as A and B with first-model ATOM records only. Original files remain unchanged. The separate Cα trace view supports dragging and arrow-key rotation.

## Start from files in Stage 01

Drop two PDB or ENT files together to compare them, or open one CSV/TSV trace or PNG image for local inspection. **Sample trace** and **Sample image** show illustrative synthetic examples. Image notes are temporary and disappear on dismissal or reload. These previews do not attach files to the project, diagnose a failure or infer a structural cause.

## Read confidence in relative placement

Open [P00698](http://localhost:8080/app/protein-research?acc=P00698&stage=0) and choose **PAE map**. The application retrieves the AlphaFold DB matrix corresponding to the same accession and version as the model URL. The current implementation supports single-chain F1 models with continuous numbering from 1 and a matching square matrix up to 2,200 positions. It does not project an accession matrix onto an experimental PDB or private structure.

The [AlphaFold DB guide](https://www.alphafold.ebi.ac.uk/faq) distinguishes local pLDDT confidence from predicted aligned error. Read the row as the alignment reference and the column as the evaluated position. The reverse value can differ. Inspect the pair with the mouse, arrow keys, or numeric controls. Click or press Enter to show the residues in iCn3D. Drag a rectangle to select the union of the row and column spans. The 5 Å and 15 Å guides are illustrative confidence bands. High uncertainty does not demonstrate flexibility. The color scale saturates at 32 Å. The readout uses the matrix value. High error between regions means the relative placement is uncertain even if local geometry is confident. PAE is a prediction and cannot establish a physical interaction.

## Inspect exported fluorescence traces

**DSF traces** accepts a header followed by increasing temperature readings and one or more signal columns. Choose the columns and switch between raw and min–max normalized display. Use the pointer or arrow keys to see individual readings. PNG export includes the selected axes. Files are handled locally and discarded with the view.

Comma, tab and semicolon delimiters are supported with decimal points, up to 5 MB, 50,000 rows and 385 columns. A missing value, duplicate temperature or nonnumeric selected cell is reported. Constant signals can be viewed raw. Source columns and the original measurements are preserved.

The [DSF interpretation discussion](https://pmc.ncbi.nlm.nih.gov/articles/PMC10663957/) describes limitations of fluorescence-based thermal readouts. Background fluorescence, multiple transitions and other artifacts complicate interpretation. The plot displays the recorded signal. It does not call derivative peaks, assign a melting temperature, rank samples or recommend conditions.

## Review instrument exports

**DSF traces** overlays up to 12 numeric columns against an increasing horizontal axis. Use precomputed ratio columns for ratio displays. Choose a separate measured signal in **Lower panel** for synchronized review. Move the cursor or use arrow keys to see recorded values. The three synthetic examples exercise the display only. W and Y counts reflect observed chain coverage.

**Mass spectrum** takes one neutral mass in Da and one intensity per row, up to 5,000 rows. Provide an independent reference mass using the same convention. The dashed line marks that reference. The cursor shows observed minus reference in Da. The viewer does not infer chemical modifications or deconvolute charge states.

## Maintenance and checks

- The template loads `lab-comparison.js` for numerical functions and `lab-analysis.js` for UI. `protein-lab-viz.js` supplies the current chain, selection and existing project pin callbacks.
- The shared library reader uses `GET /api/structures/library-passages?target=...`. The model matrix uses `GET /api/structures/pae/{accession}`. The browser cannot supply a remote file URL.
- Run `node --test tools/check-lab-analysis.cjs` and `./mvnw -B test`. The numerical tests cover a known rigid transform, missing positions, reflections, invalid matrices and CSV handling. The Java tests check passage offsets and provider URL restrictions.
- In a disposable workspace, import a searchable PDF, pin a confirmed passage, save the brief, reload and check the pin. Try the comparison and PAE examples and a small multi-column trace. Check the tools with a narrow viewport and after changing chain.
