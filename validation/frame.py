"""Declare the frame (Swiss-Prot reviewed, grouped by Pfam / CATH via Gene3D) and measure coverage.

Usage:
  python frame.py touched <scored.jsonl> <seqs.json> <out_dir> [--label before]
      Map each benchmark chain PDB -> UniProt (PDBe SIFTS API) -> Pfam/CATH (UniProt REST),
      one small request per entry, cached in <out_dir>/frame_cache.json. Writes
      <out_dir>/coverage.json[label] and coverage.svg.
  python frame.py fetch-frame <out_dir>
      Streams ALL reviewed Swiss-Prot entries (accession, length, xref_pfam, xref_gene3d) to
      <out_dir>/swissprot_frame.tsv.gz. Large download: run only after the user approves it.
      With it, coverage.json gains families touched / total, share of Swiss-Prot sequences in
      a touched family, and the largest families with zero representation.
Same UniProt fields the app requests (WebProteinSources.UNIPROT_FIELDS, now incl. xref_pfam,xref_gene3d).
"""
import gzip
import json
import os
import sys
import urllib.request

import numpy as np

UNIPROT = "https://rest.uniprot.org/uniprotkb"


def _get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "validation-frame"}),
                                  timeout=60).read().decode()


def pdb_to_uniprot(pdb, chain, cache):
    key = f"{pdb}{chain}"
    if key in cache["sifts"]:
        return cache["sifts"][key]
    acc = None
    try:
        m = json.loads(_get(f"https://www.ebi.ac.uk/pdbe/api/mappings/uniprot/{pdb.lower()}"))[pdb.lower()]["UniProt"]
        for a, v in m.items():
            if any(x["chain_id"] == chain for x in v["mappings"]):
                acc = a
                break
    except Exception:
        return None          # transient failure: do not cache
    cache["sifts"][key] = acc
    return acc


def families(acc, cache):
    if acc in cache["fam"]:
        return cache["fam"][acc]
    try:
        tsv = _get(f"{UNIPROT}/{acc}?fields=accession,reviewed,xref_pfam,xref_gene3d&format=tsv").splitlines()[1].split("\t")
        val = {"reviewed": tsv[1].startswith("reviewed"),
               "pfam": [x for x in tsv[2].split(";") if x], "cath": [x for x in tsv[3].split(";") if x]}
    except Exception:
        return None          # transient failure: do not cache
    cache["fam"][acc] = val
    return val


def touched(argv):
    scored, seqs_json, out = argv[:3]
    label = argv[argv.index("--label") + 1] if "--label" in argv else "current"
    os.makedirs(out, exist_ok=True)
    cpath = os.path.join(out, "frame_cache.json")
    cache = json.load(open(cpath)) if os.path.exists(cpath) else {"sifts": {}, "fam": {}}
    prots = sorted({json.loads(l)["variant"].split()[0] for l in open(scored)})
    mapped, pfam, cath, unmapped = {}, set(), set(), []
    for p in prots:                      # S669 'Protein' is <pdb4><chain>, e.g. 1a0fA
        acc = pdb_to_uniprot(p[:4], p[4:], cache)
        f = families(acc, cache) if acc else None
        if not f:
            unmapped.append(p)
            continue
        mapped[p] = {"uniprot": acc, **f}
        pfam.update(f["pfam"]); cath.update(f["cath"])
    json.dump(cache, open(cpath, "w"))
    cov = {"n_proteins": len(prots), "n_mapped": len(mapped), "unmapped": unmapped,
           "touched_pfam": sorted(pfam), "touched_cath": sorted(cath),
           "n_touched_pfam": len(pfam), "n_touched_cath": len(cath),
           "no_pfam_annotation": sorted(p for p, v in mapped.items() if not v["pfam"])}
    frame = os.path.join(out, "swissprot_frame.tsv.gz")
    if os.path.exists(frame):
        fam_size, cath_size, total, in_touched, in_touched_c = {}, {}, 0, 0, 0
        for line in gzip.open(frame, "rt").read().splitlines()[1:]:
            acc, length, pf, ca = (line.split("\t") + ["", "", "", ""])[:4]
            fs = [x for x in pf.split(";") if x]
            cs = [x for x in ca.split(";") if x]
            total += 1
            in_touched += bool(set(fs) & pfam)
            in_touched_c += bool(set(cs) & cath)
            for x in fs:
                fam_size[x] = fam_size.get(x, 0) + 1
            for x in cs:
                cath_size[x] = cath_size.get(x, 0) + 1
        zero = sorted(((n, f) for f, n in fam_size.items() if f not in pfam), reverse=True)[:20]
        zero_c = sorted(((n, f) for f, n in cath_size.items() if f not in cath), reverse=True)[:20]
        cov["frame"] = {"swissprot_entries": total, "pfam_families_total": len(fam_size),
                        "pfam_touched": len(pfam & set(fam_size)),
                        "families_touched_fraction": len(pfam & set(fam_size)) / max(1, len(fam_size)),
                        "entries_in_touched_family": in_touched, "share_entries_in_touched": in_touched / max(1, total),
                        "largest_untouched": [{"pfam": f, "entries": n} for n, f in zero],
                        "cath_superfamilies_total": len(cath_size), "cath_touched": len(cath & set(cath_size)),
                        "cath_touched_fraction": len(cath & set(cath_size)) / max(1, len(cath_size)),
                        "share_entries_in_touched_cath": in_touched_c / max(1, total),
                        "largest_untouched_cath": [{"cath": f, "entries": n} for n, f in zero_c]}
    else:
        cov["frame"] = None
        cov["frame_note"] = "swissprot_frame.tsv.gz not fetched: totals/shares not computed (run fetch-frame after approval)"
    cj = os.path.join(out, "coverage.json")
    all_ = json.load(open(cj)) if os.path.exists(cj) else {}
    all_[label] = cov
    json.dump(all_, open(cj, "w"), indent=1)
    svg(all_, os.path.join(out, "coverage.svg"))
    print(json.dumps({k: v for k, v in cov.items() if k not in ("touched_pfam", "touched_cath", "unmapped", "no_pfam_annotation")}, indent=1))
    print(f"unmapped chains: {len(unmapped)}; mapped without Pfam: {len(cov['no_pfam_annotation'])}")


def svg(all_, path):
    items = [(k, v["n_touched_pfam"], v["n_touched_cath"]) for k, v in all_.items()]
    w = 60 + 140 * len(items)
    mx = max([max(a, b) for _, a, b in items] + [1])
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="220" font-family="sans-serif" font-size="11">',
             '<text x="10" y="16">Distinct families touched by the benchmark (frame totals in coverage.json)</text>']
    for i, (k, a, b) in enumerate(items):
        x = 40 + 140 * i
        for j, (nm, v, c) in enumerate((("Pfam", a, "#3b6fb6"), ("CATH", b, "#b6783b"))):
            h = 140 * v / mx
            parts.append(f'<rect x="{x + 50 * j}" y="{185 - h}" width="40" height="{h}" fill="{c}"/>'
                         f'<text x="{x + 50 * j}" y="{180 - h}">{v}</text><text x="{x + 50 * j}" y="198">{nm}</text>')
        parts.append(f'<text x="{x}" y="213">{k}</text>')
    open(path, "w").write("".join(parts) + "</svg>")


def fetch_frame(out):
    os.makedirs(out, exist_ok=True)
    url = f"{UNIPROT}/stream?query=reviewed:true&fields=accession,length,xref_pfam,xref_gene3d&format=tsv&compressed=true"
    path = os.path.join(out, "swissprot_frame.tsv.gz")
    urllib.request.urlretrieve(url, path)
    print("wrote", path, os.path.getsize(path), "bytes")


if __name__ == "__main__":
    cmd, rest = sys.argv[1], sys.argv[2:]
    {"touched": touched, "fetch-frame": lambda a: fetch_frame(a[0])}[cmd](rest)
