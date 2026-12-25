"""Tier 1: Ssym (Pucci 2018, Bioinformatics bty348): 684 variations, half of them reverse.

Source: VariBench, structure.bmc.lu.se/VariBench/data/effectspecific/stability/bty348_dataset.xlsx
(40,700 bytes by HEAD, 2026-12-25). NOT downloaded yet. The VariBench page's own text says
684 variations, half reverse; the reverse structure is the mutant crystal structure.
Test: antisymmetry, ddG(A->B) == -ddG(B->A). Column mapping is unverified until `inspect`.
"""
import os

from .common import fetch_file, record, sign_evidence, write_jsonl

ASSAY = "ddG"
DECLARED = "low_is_destabilizing"
SOURCES = [{"url": "https://structure.bmc.lu.se/VariBench/data/effectspecific/stability/bty348_dataset.xlsx",
            "filename": "bty348_dataset.xlsx", "bytes": 40700}]


def _num(x):
    return float(str(x).replace(",", "."))

def fetch(dest):
    for s in SOURCES:
        fetch_file(s["url"], os.path.join(dest, "ssym"), s["filename"], s["bytes"])


def inspect(dest):
    rows = _rows(dest)
    return {"pairs": len(rows), "first": rows[:2]}


def _rows(dest):
    import openpyxl
    ws = openpyxl.load_workbook(os.path.join(dest, "ssym", SOURCES[0]["filename"]), read_only=True).worksheets[0]
    return [r for r in ws.iter_rows(min_row=3, values_only=True) if r[0]]


T3 = None


def normalize(dest):
    """Columns (verified from the sheet): 0-6 direct PDB/Chain/WT/ResNum/Mut/RSA/dVol,
    7-13 the same for the inverse structure, 14 ddG of the DIRECT mutation, then PubMed/pH/T.
    Each row yields two records: direct (value v) and inverse (value -v, scored on the inverse structure)."""
    from .common import record
    for i, r in enumerate(_rows(dest)):
        v = _num(r[14])
        for tag, o, val in (("dir", 0, v), ("inv", 7, -v)):
            yield record(protein_id=f"{r[o]}{r[o + 1]}", structure_source="pdb", structure=str(r[o]),
                         chain=str(r[o + 1]), numbering="pdb_author", position=int(r[o + 3]),
                         wt=ONE[r[o + 2].upper()], mut=ONE[r[o + 4].upper()], value=val, assay=ASSAY,
                         sign_convention="TBD:signcheck", source="Ssym", confidence="experimental",
                         variant_id=f"ssym{i}_{tag}", extra={"pair": i, "direction": tag})


ONE = {"ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C", "GLN": "Q", "GLU": "E", "GLY": "G",
       "HIS": "H", "ILE": "I", "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P", "SER": "S",
       "THR": "T", "TRP": "W", "TYR": "Y", "VAL": "V"}


def build(dest):
    rows = list(normalize(dest))
    return write_jsonl(os.path.join(dest, "ssym", "normalized.jsonl"), rows), \
        sign_evidence(rows, os.path.join(dest, "ssym"), DECLARED)
