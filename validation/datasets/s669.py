"""Tier 0: S669 (Pancotti 2022), 669 variants / 94 proteins, ddG with 20 published baselines.

Source: zenodo.org/records/7568094, S669.zip (44 MB, verified by download 2026-12-25;
sha256 recorded in sources.json). 669 rows / 763 structures confirmed on disk.
Sign: negative = destabilizing (499/669 negative; see sign_evidence.json).
"""
import csv
import os

from .common import record, sign_evidence, write_jsonl

ASSAY = "ddG"
DECLARED = "low_is_destabilizing"
SOURCES = [{"url": "https://zenodo.org/api/records/7568094/files/S669.zip/content",
            "filename": "S669.zip", "bytes": 44_000_000, "note": "approx; exact in sources.json"}]


def fetch(dest):
    import runpy
    import sys
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    runpy.run_path(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                "fetch_s669.py"), run_name="not_main")["main"](dest)


def normalize(dest):
    base = os.path.join(dest, "S669")
    for row in csv.DictReader(open(os.path.join(base, "S669.csv"))):
        mut = row["PDB_Mut"].strip()
        try:
            pos = int(mut[1:-1])
        except ValueError:
            pos = None
        yield record(
            protein_id=row["Protein"].strip(), structure_source="pdb",
            structure=os.path.join(base, "pdbs", row["WT_PDB"].strip() + ".pdb"),
            chain=row["Chain"].strip(), numbering="pdb_author", position=pos,
            wt=mut[0], mut=mut[-1], value=float(row["Experimental_DDG_dir"]), assay=ASSAY,
            sign_convention="negative=destabilizing", source="S669", confidence="experimental",
            variant_id=row["Protein"].strip() + " " + mut,
            extra={"pdb_mut": mut, "baselines": {
                k[:-4]: (None if row[k] in ("", "NA") else float(row[k]))
                for k in row if k.endswith("_dir") and k != "Experimental_DDG_dir"}})


def build(dest):
    rows = list(normalize(dest))
    n = write_jsonl(os.path.join(dest, "s669", "normalized.jsonl"), rows)
    return n, sign_evidence(rows, os.path.join(dest, "s669"), DECLARED)
