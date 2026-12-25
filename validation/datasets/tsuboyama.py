"""Tier 4: Tsuboyama 2023 mega-scale ddG (cDNA display proteolysis), single substitutions.

Primary source (now parsed directly, replacing the FireProtDB route that kept 2,520 variants): zenodo.org/records/7992926 (CC-BY-4.0); K50_dG_tables.zip (449,818,840 B) and
AlphaFold_model_PDBs.zip (13,977,225 B) downloaded 2026-12-25. The Lib1-4 CSVs there are raw
per-sequence tables (columns name, dna_seq, deltaG, ...; Lib1 alone has 262,953 rows, 228,860 with
a single-substitution-looking name) with no curation flags and no ddG column, so ddG is NOT
re-derived here. The curated ddG comes from FireProtDB 2.0's MegaScale slice (experiment dataset 2:
775,239 experiments, 604,920 ddG measurements, 770,726 dG measurements), which cites the same paper
(PMC10412457). Cross-check against the raw tables before trusting it, and note that this slice
is a re-distribution, not an independent measurement.
"""
import os

from .common import fetch_file, record, sign_evidence, write_jsonl

ASSAY = "ddG"
DECLARED = "low_is_destabilizing"   # ddG = dG_mut - dG_wt; signcheck verifies
TIER = "tsuboyama"
SOURCES = [{"url": "https://zenodo.org/api/records/7992926/files/K50_dG_tables.zip/content",
            "filename": "K50_dG_tables.zip", "bytes": 449818840},
           {"url": "https://zenodo.org/api/records/7992926/files/AlphaFold_model_PDBs.zip/content",
            "filename": "AlphaFold_model_PDBs.zip", "bytes": 13977225}]


def fetch(dest):
    for s in SOURCES:
        fetch_file(s["url"], os.path.join(dest, "tsuboyama"), s["filename"], s["bytes"])


def inspect(dest):
    import zipfile
    z = zipfile.ZipFile(os.path.join(dest, "tsuboyama", SOURCES[0]["filename"]))
    return {"members": [(i.filename, i.file_size) for i in z.infolist() if not i.filename.startswith("__")]}


ZIP = "K50_dG_tables.zip"
PAT = None


def normalize(dest):
    """ddG = dG(mutant) - dG(wild type), positive = stabilizing, from the raw per-library tables.

    My filter, not the paper's curation (the raw tables carry no flags): wild type and mutant both
    need -1 <= dG <= 5 kcal/mol (the assay's dynamic range) and a 95% CI width <= 1 kcal/mol.
    A mutant counts if its name is `<wt row name>_<WT><pos><MUT>` and a model file
    <wt name>.pdb (or the name before '.pdb') exists in AlphaFold_model_PDBs.zip. Positions index
    those model files (verified: 191,984 of 192,056 Lib1 variants have the named wild-type residue there).
    Variants seen in several libraries are averaged.
    """
    import csv
    import io
    import re
    import zipfile
    from collections import defaultdict

    d = os.path.join(dest, "tsuboyama")
    mdir = os.path.join(d, "models")
    if not os.path.isdir(mdir):
        zipfile.ZipFile(os.path.join(d, SOURCES[1]["filename"])).extractall(d)
        os.rename(os.path.join(d, "AlphaFold_model_PDBs"), mdir)
    files = set(os.listdir(mdir))
    pat = re.compile(r"^(.*)_([A-Z])(\d+)([A-Z])$")
    z = zipfile.ZipFile(os.path.join(d, ZIP))
    acc = defaultdict(list)
    stats = {"rows": 0, "single_like": 0, "no_wt_row": 0, "no_model": 0, "out_of_range_or_wide_ci": 0}
    for lib in ("Lib1", "Lib2", "Lib3", "Lib4"):
        rows = {}
        for r in csv.DictReader(io.TextIOWrapper(z.open(f"K50_dG_tables/{lib}_K50dG.csv"), "utf-8")):
            stats["rows"] += 1
            try:
                rows[r["name"]] = (float(r["deltaG"]), float(r["deltaG_95CI"]))
            except ValueError:
                continue
        ok = lambda v: -1.0 <= v[0] <= 5.0 and v[1] <= 1.0  # noqa: E731
        for name, v in rows.items():
            m = pat.match(name)
            if not m:
                continue
            stats["single_like"] += 1
            base = m.group(1)
            if base not in rows:
                stats["no_wt_row"] += 1
                continue
            f = base + ".pdb" if base + ".pdb" in files else base.split(".pdb")[0] + ".pdb"
            if f not in files:
                stats["no_model"] += 1
                continue
            if not (ok(v) and ok(rows[base])):
                stats["out_of_range_or_wide_ci"] += 1
                continue
            acc[(base, f, m.group(2), int(m.group(3)), m.group(4))].append(v[0] - rows[base][0])
    normalize.stats = {**stats, "unique_variants_kept": len(acc)}
    plddt = {}

    def mean_plddt(path):
        if path not in plddt:
            b = [float(l[60:66]) for l in open(path) if l.startswith("ATOM") and l[12:16].strip() == "CA"]
            plddt[path] = sum(b) / len(b)
        return plddt[path]

    for (base, f, wt, pos, mu), vals in acc.items():
        design = bool(re.match(r"^(HEEH|HHH|EEHEE|EHEE)", base))
        yield record(protein_id=base, structure_source="af", structure=os.path.join(mdir, f), chain="A",
                     numbering="model_residue", position=pos, wt=wt, mut=mu,
                     value=sum(vals) / len(vals), assay=ASSAY, sign_convention="positive=stabilizing",
                     source="Tsuboyama2023_raw_Lib1-4", confidence="experimental_filtered",
                     variant_id=f"{base} {wt}{pos}{mu}",
                     extra={"n_libs": len(vals), "mean_plddt": mean_plddt(os.path.join(mdir, f)), "class": "design" if design else "natural_or_other"})


def build(dest):
    rows = list(normalize(dest))
    n = write_jsonl(os.path.join(dest, "tsuboyama", "normalized.jsonl"), rows)
    ev = sign_evidence(rows, os.path.join(dest, "tsuboyama"), DECLARED)
    ev["extract_stats"] = normalize.stats
    return n, ev
