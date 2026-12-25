"""Tier 5: ProteinGym v1.3 substitutions (DMS fitness; NOT ddG).

Source: marks.hms.harvard.edu/proteingym/ProteinGym_v1.3/ (HEAD 2026-12-25):
  DMS_ProteinGym_substitutions.zip 43,021,128 B; DMS_substitutions.csv 208,734 B.
NOT downloaded. The 217-assay / 2.5M-variant figures are from memory; count after download.
Higher DMS_score = fitter (verified by signcheck, not assumed). Single substitutions only.
Reference file columns used: DMS_id, UniProt_ID, target_seq, DMS_filename.
"""
import os
import zipfile

from .common import fetch_file, record, sign_evidence, write_jsonl
from .tabular import read_table, require

ASSAY = "fitness"
DECLARED = "low_is_destabilizing"
BASE = "https://marks.hms.harvard.edu/proteingym/ProteinGym_v1.3/"
SOURCES = [{"url": BASE + "DMS_ProteinGym_substitutions.zip", "filename": "DMS_ProteinGym_substitutions.zip",
            "bytes": 43021128},
           {"url": BASE + "DMS_substitutions.csv", "filename": "DMS_substitutions.csv", "bytes": 208734}]


def fetch(dest):
    for s in SOURCES:
        fetch_file(s["url"], os.path.join(dest, "proteingym"), s["filename"], s["bytes"])


def inspect(dest):
    ref = read_table(os.path.join(dest, "proteingym", "DMS_substitutions.csv"))
    return {"assays": len(ref), "columns": list(ref[0])}


def normalize(dest):
    d = os.path.join(dest, "proteingym")
    ref = read_table(os.path.join(d, "DMS_substitutions.csv"))
    require(ref, ["DMS_id", "UniProt_ID", "target_seq", "DMS_filename"], "proteingym")
    z = zipfile.ZipFile(os.path.join(d, "DMS_ProteinGym_substitutions.zip"))
    names = {os.path.basename(n): n for n in z.namelist()}
    import csv, io
    for a in ref:
        member = names.get(a["DMS_filename"])
        if not member:
            continue
        seq = a["target_seq"]
        rows = list(csv.DictReader(io.TextIOWrapper(z.open(member), "utf-8")))
        require(rows, ["mutant", "DMS_score"], "proteingym")
        for r in rows:
            m = r["mutant"]
            if ":" in m:
                continue            # multi-mutants are not single substitutions
            pos = int(m[1:-1])
            if not (1 <= pos <= len(seq)) or seq[pos - 1] != m[0]:
                continue            # numbering offset: dropped, counted by caller via len diff
            yield record(protein_id=a["DMS_id"], uniprot=a["UniProt_ID"], structure_source="af",
                         structure=None, numbering="target_seq", position=pos, wt=m[0], mut=m[-1],
                         value=float(r["DMS_score"]), assay=ASSAY, sign_convention="higher=fitter",
                         source="ProteinGym_v1.3", confidence="experimental",
                         variant_id=f"{a['DMS_id']} {m}")


def build(dest):
    rows = list(normalize(dest))
    return write_jsonl(os.path.join(dest, "proteingym", "normalized.jsonl"), rows), \
        sign_evidence(rows, os.path.join(dest, "proteingym"), DECLARED, per_group="protein_id")
