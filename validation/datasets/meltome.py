"""Tier 6: Meltome Atlas (Jarzab 2020), protein-level melting temperature.

No verified bulk URL: meltomeatlas.proteomics.wzw.tum.de answered HTTP 200 with a 1.6 MB
single-page app, not a data file. Place the table by hand (columns: uniprot, organism, Tm)
at <dest>/meltome/meltome.csv. Tm is protein-level, so this benchmark has no variants:
its own table, never pooled with ddG/fitness. Higher Tm = more stable.
The ~48k proteins / 13 organisms in the plan are from memory and unverified.
"""
import os

from .common import record, write_jsonl
from .tabular import read_table, require

ASSAY = "Tm"
SOURCES = []


def fetch(dest):
    raise SystemExit(__doc__)


def normalize(dest):
    rows = read_table(os.path.join(dest, "meltome", "meltome.csv"))
    require(rows, ["uniprot", "organism", "Tm"], "meltome")
    for r in rows:
        yield record(protein_id=r["uniprot"], uniprot=r["uniprot"], structure_source="af",
                     assay=ASSAY, value=float(r["Tm"]), sign_convention="higher=more stable",
                     source="Meltome", confidence="experimental", variant_id=r["uniprot"],
                     extra={"organism": r["organism"]})


def build(dest):
    return write_jsonl(os.path.join(dest, "meltome", "normalized.jsonl"), list(normalize(dest))), None
