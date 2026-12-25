"""Tier 2: FireProtDB 2.0 curated ddG (dataset 1, ProTherm-derived).

Source: loschmidt.chemi.muni.cz/static/fireprotdb/fireprotdb_dump_2025_09_22.zip (406,698,842 B,
downloaded 2026-12-25, sha256 in sources.json): a 4.8 GB pg_dump, parsed by fireprot_extract.py.
VERIFIED COUNTS (measurements by experiment dataset): ProTherm-derived 8,277 ddG / 9,946 dG /
13,481 Tm over 27,406 experiments; MegaScale 604,920 ddG / 770,726 dG over 775,239 experiments;
Domainome 4,071,188 ddG-model + 591,671 fitness rows; COZYME 160 experiments. The plan's "~24k
variants" is NOT the v2.0 size: the curated slice is ~8k ddG rows and v2.0 also redistributes
MegaScale (tier 4) and Domainome. The dump also tags S2648/S3421-style benchmark sets, and its
ProTherm slice can overlap S669: de-duplicate before training on it and testing on S669.
"""
import os

from .common import fetch_file, record, sign_evidence, write_jsonl
from .fireprot_extract import DATASET_NAME, extract

ASSAY = "ddG"
DATASETS = ("1",)
TIER = "fireprotdb"
DECLARED = "high_is_destabilizing"   # set from sign_evidence.json (first guess low_is_destabilizing was WRONG for this slice); never silently flipped
SOURCES = [{"url": "https://loschmidt.chemi.muni.cz/static/fireprotdb/fireprotdb_dump_2025_09_22.zip",
            "filename": "fireprotdb_dump_2025_09_22.zip", "bytes": 406698842}]
ZIP = "fireprotdb_dump_2025_09_22.zip"


def fetch(dest):
    for s in SOURCES:
        fetch_file(s["url"], os.path.join(dest, "fireprotdb"), s["filename"], s["bytes"])


def inspect(dest):
    import zipfile
    z = zipfile.ZipFile(os.path.join(dest, "fireprotdb", ZIP))
    return {"members": [(i.filename, i.file_size) for i in z.infolist()]}


def normalize(dest, datasets=None):
    rows, dropped, n_meas = extract(os.path.join(dest, "fireprotdb", ZIP), datasets=datasets or DATASETS)
    normalize.stats = {"measurements": n_meas, "kept": len(rows), "dropped": dropped}
    for i, r in enumerate(rows):
        yield record(protein_id=r["uniprot"], uniprot=r["uniprot"], structure_source="af", structure=None,
                     numbering="fireprot_sequence", position=r["position"], wt=r["wt"], mut=r["mut"],
                     value=r["value"], assay=ASSAY, sign_convention="TBD:signcheck",
                     source=f"FireProtDB2/{DATASET_NAME[r['dataset']]}", confidence="experimental",
                     variant_id=f"{r['uniprot']} {r['wt']}{r['position']}{r['mut']} #{i}")


def build(dest, tier=None, datasets=None):
    tier = tier or TIER
    rows = list(normalize(dest, datasets))
    n = write_jsonl(os.path.join(dest, tier, "normalized.jsonl"), rows)
    ev = sign_evidence(rows, os.path.join(dest, tier), DECLARED)
    ev["extract_stats"] = normalize.stats
    return n, ev
