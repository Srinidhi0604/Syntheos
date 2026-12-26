# Functional-site coverage: what the gate protects, what it misses

The investigation below was written on 2026-12-25 against the tree as it stood; its findings are kept as written. Line references were refreshed on 2026-12-26 after the site-gate reporting work and the functional-site analysis landed, and rows that work changed say so in a **Now** note. External claims were checked against live responses, noted per claim.

**Judge's point:** the pipeline focuses on the active site; it should also cover substrate binding and other functional parts. **Verdict: correct.** The only thing standing in for function is one hand-supplied list of residue numbers and one distance cutoff.

## 1. What exists today

| Claim in the plan | Status | Evidence |
|---|---|---|
| One untyped list, `protected_sites` | Confirmed | `main.py:26` `protected_sites: list[int]`; passed as `catalytic_sites=` at `main.py:58`; stored in the context at `pipeline.py:127`; passed to `evaluate` at `pipeline.py:544`. Nothing records what kind of site a number is. |
| One 6.0 Å rejection | Confirmed | `pipeline.py:178-187`: minimum all-atom distance from the mutated residue (backbone included) to any atom of any listed residue; `<= 6.0` adds "Active-site breach". |
| Disulfides also handled | Confirmed | `pipeline.py:194-198`: a Cys whose SG has another SG within 3.0 Å is rejected. |
| Nothing discovers sites | Confirmed | Callers hand-type them: `run_benchmark_suite.py:12` etc. (1LYZ `[35, 52]`). No UniProt, SITE or HETATM lookup anywhere in the Python path. |
| No sites supplied → nothing protected | Confirmed | The loop at `pipeline.py:178` simply does not run; `active_site_dist_A` stays `None`; `_safety_rate` returns `None` (`pipeline.py:419`). The LLM prompt said "Known Catalytic Residues … []". **Now:** the prompt says `NONE SUPPLIED` (`pipeline.py:276`), the run records `protein.site_protection` (`_site_protection_note`, `pipeline.py:372`), the report shows it, and the viewer carries a highlight saying nothing was protected. |
| HETATM discarded | Confirmed | `pipeline.py:147` and `benchmarks.py:100` keep only `a.parent.id[0] == " "`. The `NeighborSearch` therefore contains no ligand, metal, cofactor or water atoms. (`fetch_and_prepare` filters the sequence the same way, `pipeline.py:119`.) **Now:** `functional_site_analysis.py` reads non-water HETATM from every chain and records them as ligands. Until 2026-12-26 its contact check could not find a ligand at all (the lookup skipped every HETATM residue), so a heme or zinc contact always read "no detected risk"; that is fixed and tested on the committed 1MBN and 4INS. The check is shown in the saved report and is report-only: it does not change PASSED or REJECTED (see §5, option 2). |
| `interface_contacts` not gated | Confirmed, then fixed | Defined at `benchmarks.py:196` (other-chain residues within 4.5 Å) and required to be `0` by `_safety_rate` (`pipeline.py:425`). It was computed after the loop and `evaluate` never read it, so PASSED/REJECTED ignored it and the "safety rate" was stricter than the gate. **Now:** it is computed per proposal (`pipeline.py:540`) and passed into `evaluate` (`pipeline.py:544`), which rejects an interface contact (`pipeline.py:191`), so the rate and the gate agree. |
| `esm_llr` at weight 0.0 | Confirmed | `benchmarks.py:74`, computed per variant at `benchmarks.py:316`. Comment at `benchmarks.py:69-73` cites Spearman +0.25 on 669 ddG values and `validation/RESULTS.md`; I did not re-verify that number. |

### Corrections to the plan

1. **`ft_*` fields are not at `WebProteinSources.java:26`.** That line is `UNIPROT_FIELDS="accession,protein_name,gene_names,organism_name,length,xref_pdb"`. No `ft_` string exists anywhere under `src/main/java`. Features are not requested at all today (used at lines 47 and 60). Adding them is a new request, not a toggle.
2. **`ft_metal` is not a UniProt field.** A live request with it returns HTTP 400 `Invalid fields parameter value 'ft_metal'`. The result-fields listing (`rest.uniprot.org/configure/uniprotkb/result-fields`) offers `ft_act_site`, `ft_binding`, `ft_site`, `ft_dna_bind`, `ft_motif`, `ft_region`, `ft_zn_fing`. Metal ligands arrive as `ft_binding` features whose `ligand.name` is e.g. `Zn(2+)`.
3. **PDB `SITE` records are unreliable as a source.** They exist for some files and not others (see 2.2). Using HETATM coordinates does not depend on them.
4. **A numbering trap the plan did not mention.** UniProt positions are UniProt-sequence numbers; PDB residue numbers differ. Hen lysozyme: UniProt active site is 53 and 70, the PDB (1LYZ) and `run_benchmark_suite.py` use 35 and 52, an offset of 18 (`DBREF 1LYZ A 1 129 UNP P00698 19 147`). Any UniProt-driven protection needs a mapping (DBREF for simple cases, SIFTS for the general one) or it protects the wrong residues silently.
5. **The gate only sees the requested chain and silently skips absent residues** (`if cat_num in chain`, `pipeline.py:179`). A wrong or renumbered site produced no warning, only a missing protection. **Now:** `sites_absent` (`pipeline.py:131`) names them, the report says so, and a list of only absent sites earns no safety rate (`_has_protected_sites`, `pipeline.py:408`).

## 2. External claims, checked against real responses

### 2.1 UniProt (fetched 2026-12-25)

Request: `https://rest.uniprot.org/uniprotkb/<acc>?fields=accession,ft_act_site,ft_binding,ft_site&format=json`

| Entry | Features returned | Evidence |
|---|---|---|
| P00918 (human carbonic anhydrase 2) | Active site 64 (proton donor/acceptor); binding 94, 96, 119 with `Zn(2+)`; binding 198-199 `substrate`; site 7, 62, 67, 92 | ECO:0000269 (experimental) on the Zn and substrate binding and most sites; ECO:0000305 (curator inference) on the active site and sites 7/62/67 |
| P00698 (hen lysozyme) | Active site 53, 70; binding 119 `substrate` | **No evidence block returned** |
| P61626 (human lysozyme) | Active site 53, 71 | **No evidence block returned** |

Consequences: the three feature types exist and carry typed information the current list cannot express (active / metal / substrate / other). Evidence is present for some entries and absent for others, so the code must treat "evidence unknown" as a distinct state, not as experimental. ECO:0000269 vs ECO:0000305 vs by-similarity (ECO:0000250) are different strengths of claim and should be kept on each site. I did not see ECO:0000250 in these three; do not assume the distribution from them.

### 2.2 PDB files (downloaded from files.rcsb.org, 2026-12-25)

| Entry | HETATM (non-water) | SITE records | Notes |
|---|---|---|---|
| 1LYZ (lysozyme) | none, waters only (101 HOH) | 0 | Nothing for a HETATM filter to find. The substrate-binding cleft is empty in this crystal. |
| 1CA2 (carbonic anhydrase II) | `ZN` A 262 | 1 | `LINK` records Zn to His94 (2.00 Å) and His96 (2.10 Å); `REMARK 800` says "BINDING SITE FOR RESIDUE ZN A 262", `EVIDENCE_CODE: SOFTWARE` |
| 4HHB (haemoglobin) | 172 `HEM` atoms, 2 `PO4` | 16 | Cofactor sites with `REMARK 800` descriptions |
| 1TIM (triosephosphate isomerase) | none, no waters | 0 | Also nothing to find |

What this shows:

- HETATM-derived sites are real where ligands exist (1CA2 Zn, 4HHB heme) and are exactly the atoms `id[0] == " "` discards.
- **They are empty for two of the four structures I tried, including the repo's own benchmark protein 1LYZ.** A HETATM-only fix would add nothing for lysozyme. UniProt is the only one of the three sources that has substrate positions for it (hen lysozyme 119, mapped to PDB 101).
- PDB `SITE`/`REMARK 800` entries are author- or software-generated (`EVIDENCE_CODE: SOFTWARE` for 1CA2) and absent in 2 of 4. Treat them as a hint, not an annotation source.

## 3. The Java path

`MutationService` and `MutationProposer` use no site geometry. `MutationService.java:13` documents the model as AlphaMissense; the verdict comes from the score class (benign < 0.34, pathogenic > 0.564, `:19`) and the reasons text from the score (`:104-116`). Structure enters only as per-residue pLDDT read from the AlphaFold model's B-factor column (`:52`, `:81`) and is used for a caveat, not a verdict (`:120-125`). There is no distance to any site, no ligand, no UniProt feature, no substrate. `MutationProposer.java:63` states the verdicts come from "fixed rules over AlphaMissense scores". AlphaMissense can indirectly reflect functional constraint (it is trained on pathogenicity), but nothing in this path knows or says which functional region a position is in. `WebProteinSources` is the place that already calls UniProt and is where features would be fetched.

## 4. What the project can honestly say today

- The gate protects residues within 6.0 Å (any atom) of a hand-supplied list, plus disulfide Cys.
- It does not protect substrate-binding, metal-coordinating, cofactor-contacting, allosteric, interface (in the gate), PTM or folding-nucleus residues unless the user typed them in as "catalytic".
- The objective is thermostability and there is no activity-retention term. The site gate is the only stand-in for function.
- "Active-site safety rate" (`benchmark_1_...`) measures compliance with the same list and cutoff the gate already enforces, plus an interface check the gate lacks. It is not an independent measure of function preservation. The project's own memory records that scorecard scores do not predict ddG; the geometry gate is the sound part, so this is where coverage matters.

## 5. Ranked fix options (recommend only)

| # | Option | Cost | Would let the project claim | Would not |
|---|---|---|---|---|
| 1 | **Label the existing list and say what it is.** Rename in UI/docs to "protected residues (user-supplied)"; surface in results which sites were supplied and which were absent from the chain (`pipeline.py:131`); warn when the list is empty. **Landed 2026-12-26** (labels in the run archive and report; the form still says "protected sites"). Also add `interface_contacts == 0` to the gate or stop calling the benchmark a gate. | Hours. | "We protect what you tell us to, and we tell you when we protected nothing." Removes the benchmark-stricter-than-gate inconsistency. | Anything about discovering sites. |
| 2 | **Derive ligand-contact sites from HETATM** already on disk: keep non-water HETATM in a separate neighbor search; protect residues within ~4.5 Å of any non-water, non-excluded HET group (exclude common buffer/crystallisation additives such as `SO4`, `GOL`, `PO4` by a stated list, since 4HHB shows `PO4` is not a cofactor). Type sites as metal / cofactor / ligand. | ~1 day plus tests. Small code: a second `NeighborSearch`. | "Residues in contact with the ligands, metals and cofactors present in the supplied structure are protected." Real for 1CA2 (Zn) and 4HHB (heme). | Substrate sites for apo structures (1LYZ, 1TIM have none). Ligands that are crystallisation artefacts. Catalytic residues not touching a ligand. |
| 3 | **Fetch UniProt `ft_act_site`, `ft_binding`, `ft_site` (+ `ft_region`/`ft_motif` optional)**, keep the type and the ECO code on each site, map UniProt→PDB numbers with SIFTS (not by assuming identity: lysozyme is off by 18). Use the correct field list; `ft_metal` does not exist. | 2-3 days. Needs a numbering mapper, a no-network path, and a decision about by-similarity evidence. | "Annotated active, binding and functional sites from UniProt, with evidence level shown, are protected." Covers 1LYZ substrate (UniProt 119 → PDB 101) that HETATM cannot. | Unannotated function. Entries with no evidence block (hen lysozyme above) cannot be graded. Wrong mapping is a silent failure, so it needs a test per structure. |
| 4 | **`esm_llr` as a gate flag, not a score weight.** Flag (do not reject) proposals whose ESM-2 log-likelihood ratio is strongly negative, as a cross-category "this position may matter" signal. | 1-2 days plus a threshold chosen on held-out data. Existing metric; the cost is calibration. | "Proposals at positions a protein language model finds intolerant are flagged." Spearman +0.25 on S669 (from `benchmarks.py:69-73`, unverified here) is weak but is the only metric with measured signal. | That flagged positions are functional, or that unflagged ones are safe. It does not say which category, and it is a ddG-tuned signal not a function label. A flag threshold picked on S669 and evaluated on S669 is circular. |
| 5 | **Combine 2 + 3 + typed sites with per-type radii** (e.g. metal 5 Å, ligand 4.5 Å, UniProt site 6 Å). | A week; radii have no ground truth here. | Everything in 2 and 3. | Per-type radii would be guesses; do not present them as validated. |

Suggested order: 1 now (cheap, removes an inconsistency we can be questioned on), then 3 (covers the judge's "substrate binding", including our own benchmark protein), then 2, then 4 as an experiment. Option 5 only if there is evidence for radii.

## 6. How to report any later measurement

Re-run the benchmark proteins with the widened gate and report, per site kind (metal / ligand / UniProt active / binding / site), **how many previously PASSED proposals now fail**. Phrase it as **"gate coverage changed"**. Do not call it "safety improved": the safety rate is computed from the same sites used to gate, so a wider gate raises its own score by construction, which is the circularity already present in benchmark 1. A real function-preservation claim needs an activity measurement or a held-out functional-effect set, and neither exists in this repository.

## 7. Method and limits

Files read: `pipeline.py`, `benchmarks.py`, `main.py`, `run_benchmark_suite.py`, `WebProteinSources.java`, `MutationService.java`, `MutationProposer.java`, `MutationEvidence.java`. External checks: 3 UniProt entries and 4 PDB files (downloaded to a scratch directory, not committed). Four structures and three UniProt entries are a spot check, not a survey. I did not run the pipeline, did not verify the S669 numbers, and did not test a SIFTS mapping.
