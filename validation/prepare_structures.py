"""Attach structures to normalized tiers so score.py can run on them.

Usage: python prepare_structures.py <ssym|fireprotdb|tsuboyama|proteingym> <data_dir> [--max-per-assay N]

ssym        downloads each PDB from files.rcsb.org (357 entries) into <data>/ssym/pdbs/.
others      resolve UniProt (ProteinGym entry names -> accessions via UniProt search), fetch the
            AlphaFold model (datasets/alphafold.py: providerId GDM only, cached, mean pLDDT kept),
            and rewrite positions onto the AlphaFold chain's numbering. FireProtDB positions are used
            as-is and any wild-type mismatch is left for score.py to record as a failure. ProteinGym
            positions index the assay construct, so the construct is located inside the AlphaFold
            sequence (exact match); assays whose construct is not found are dropped and counted.
Output: <data>/<tier>/scorable.jsonl and <data>/<tier>/prepare_report.json.
"""
import json
import os
import random
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from datasets import alphafold  # noqa: E402
from datasets.common import read_jsonl, write_jsonl  # noqa: E402
from datasets.tabular import read_table  # noqa: E402

UA = {"User-Agent": "validation-prepare"}


def get(url, timeout=60):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read()


def ssym(data):
    d = os.path.join(data, "ssym")
    os.makedirs(os.path.join(d, "pdbs"), exist_ok=True)
    rows = list(read_jsonl(os.path.join(d, "normalized.jsonl")))
    ids = sorted({r["structure"] for r in rows})

    def one(i):
        p = os.path.join(d, "pdbs", f"{i}.pdb")
        if os.path.exists(p) and os.path.getsize(p):
            return i, True
        try:
            open(p, "wb").write(get(f"https://files.rcsb.org/download/{i.upper()}.pdb"))
            return i, True
        except Exception:
            return i, False

    with ThreadPoolExecutor(8) as ex:
        ok = dict(ex.map(one, ids))
    out, miss = [], 0
    for r in rows:
        if not ok.get(r["structure"]):
            miss += 1
            continue
        r["structure"] = os.path.join(d, "pdbs", f"{r['structure']}.pdb")
        out.append(r)
    write_jsonl(os.path.join(d, "scorable.jsonl"), out)
    rep = {"structures": len(ids), "downloaded": sum(ok.values()), "records": len(out), "dropped_no_structure": miss}
    json.dump(rep, open(os.path.join(d, "prepare_report.json"), "w"), indent=1)
    print(rep)


def entry_to_accession(names):
    import time
    cache_p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "entry_accession_cache.json")
    cache = json.load(open(cache_p)) if os.path.exists(cache_p) else {}

    def one(n):
        if cache.get(n):
            return n, cache[n]
        for i in range(5):           # retry: a transient 429 must not be recorded as "no accession"
            try:
                j = json.loads(get(f"https://rest.uniprot.org/uniprotkb/search?query=id:{n}&fields=accession&format=json&size=1"))
                return n, (j["results"][0]["primaryAccession"] if j["results"] else None)
            except Exception:
                time.sleep(2 ** i)
        return n, None
    with ThreadPoolExecutor(2) as ex:
        res = dict(ex.map(one, names))
    json.dump({k: v for k, v in res.items() if v}, open(cache_p, "w"))
    return res


def af_tier(tier, data, cap):
    d = os.path.join(data, tier)
    rows = list(read_jsonl(os.path.join(d, "normalized.jsonl")))
    keys = sorted({r["uniprot"] for r in rows})
    acc = {k: k for k in keys}
    if tier == "proteingym":
        acc = entry_to_accession(keys)
    todo = sorted({a for a in acc.values() if a})
    with ThreadPoolExecutor(2) as ex:
        got = dict(zip(todo, ex.map(lambda a: alphafold.fetch_model(a, data), todo)))
    ref = {}
    if tier == "proteingym":
        ref = {a["DMS_id"]: a["target_seq"] for a in read_table(os.path.join(d, "DMS_substitutions.csv"))}
    afseq = {}
    for a, g in got.items():
        if g:
            seq = {}
            for line in open(g[0]):
                if line.startswith("ATOM") and line[12:16].strip() == "CA":
                    seq[int(line[22:26])] = line[17:20]
            afseq[a] = seq
    from datasets.ssym import ONE
    seqstr = {a: "".join(ONE.get(v, "X") for _, v in sorted(m.items())) for a, m in afseq.items()}
    nums = {a: sorted(m) for a, m in afseq.items()}
    rng = random.Random(0)
    by_assay, out = {}, []
    rep = {"entries": len(keys), "no_accession": 0, "no_af_model": 0, "construct_not_found": 0,
           "records_in": len(rows), "capped_to": cap or None, "mean_plddt": {}}
    for r in rows:
        a = acc.get(r["uniprot"])
        if not a:
            rep["no_accession"] += 1
            continue
        if not got.get(a):
            rep["no_af_model"] += 1
            continue
        off = 0
        if tier == "proteingym":
            idx = seqstr[a].find(ref[r["protein_id"]])
            if idx < 0:
                rep["construct_not_found"] += 1
                continue
            r["position"] = nums[a][idx + r["position"] - 1] if idx + r["position"] - 1 < len(nums[a]) else -1
        r.update(structure=got[a][0], chain="A", numbering="af_residue_number", structure_source="af",
                 uniprot=a, extra={"mean_plddt": got[a][1]})
        rep["mean_plddt"][a] = got[a][1]
        by_assay.setdefault(r["protein_id"], []).append(r)
    for k, rs in by_assay.items():
        if cap and len(rs) > cap:
            rs = rng.sample(rs, cap)
        out += rs
    write_jsonl(os.path.join(d, "scorable.jsonl"), out)
    rep["records_out"] = len(out)
    rep["mean_plddt"] = {"n": len(rep["mean_plddt"]), "min": min(rep["mean_plddt"].values(), default=None),
                         "max": max(rep["mean_plddt"].values(), default=None)}
    json.dump(rep, open(os.path.join(d, "prepare_report.json"), "w"), indent=1)
    print(rep)


if __name__ == "__main__":
    tier, data = sys.argv[1], sys.argv[2]
    cap = int(sys.argv[sys.argv.index("--max-per-assay") + 1]) if "--max-per-assay" in sys.argv else 0
    ssym(data) if tier == "ssym" else af_tier(tier, data, cap)
