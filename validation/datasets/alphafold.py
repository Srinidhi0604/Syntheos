"""Tier 7: AlphaFold DB structures, per UniProt accession, cached on disk, mean pLDDT recorded.

Uses https://alphafold.ebi.ac.uk/api/prediction/<acc> (shape verified 2026-12-25 on P00698:
providerId, pdbUrl, globalMetricValue = mean pLDDT). Mirrors the app: only providerId == "GDM",
models over MAX_MODEL_CHARS (30,000,000 chars) rejected, never re-downloaded.
Bulk proteome archives (Meltome organisms) are a separate, larger download: ask first.
"""
import json
import os
import urllib.request

MAX_MODEL_CHARS = 30_000_000


def _open(url, tries=5):
    """urlopen with backoff on 429/5xx; AlphaFold DB rate-limits parallel clients."""
    import time
    for i in range(tries):
        try:
            return urllib.request.urlopen(url, timeout=60)
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 500, 502, 503) or i == tries - 1:
                raise
            time.sleep(2 ** i)


def fetch_model(acc, dest):
    """-> (pdb_path, mean_plddt) or None. Idempotent."""
    d = os.path.join(dest, "alphafold")
    os.makedirs(d, exist_ok=True)
    pdb, meta = os.path.join(d, f"AF-{acc}.pdb"), os.path.join(d, f"AF-{acc}.json")
    if os.path.exists(pdb) and os.path.exists(meta):
        return pdb, json.load(open(meta))["plddt"]
    try:
        api = json.load(_open(f"https://alphafold.ebi.ac.uk/api/prediction/{acc}"))
    except Exception:
        return None
    m = next((x for x in api if x.get("uniprotAccession") == acc and x.get("providerId") == "GDM"), None)
    if not m:
        return None
    try:
        body = _open(m["pdbUrl"]).read().decode()
    except Exception:
        return None
    if len(body) > MAX_MODEL_CHARS:
        return None
    open(pdb, "w").write(body)
    json.dump({"plddt": m["globalMetricValue"], "entry": m["entryId"]}, open(meta, "w"))
    return pdb, m["globalMetricValue"]


def per_residue_plddt(pdb_path):
    """pLDDT lives in the B-factor column; CA atoms give one value per residue."""
    out = {}
    for line in open(pdb_path):
        if line.startswith("ATOM") and line[12:16].strip() == "CA":
            out[int(line[22:26])] = float(line[60:66])
    return out
