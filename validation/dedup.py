"""Find tier proteins that are homologous (>= 30% identity) to any S669 chain, so they can be left out of training.

Usage: python dedup.py <data_dir> <seqs.json> <out.json>
Sequences: S669 from seqs.json (crystal chains); Tsuboyama from the CA residues of the paper's model files;
FireProtDB from the AlphaFold models. Identity as in folds.py (local BLOSUM62, over the shorter sequence).
Output: {tier: {"proteins": n, "homologous": [...], "max_identity": {protein: value}}}.
"""
import json
import multiprocessing as mp
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from folds import THRESHOLD, _aligner, identity  # noqa: E402

THREE = {"ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C", "GLN": "Q", "GLU": "E", "GLY": "G", "HIS": "H",
         "ILE": "I", "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P", "SER": "S", "THR": "T",
         "TRP": "W", "TYR": "Y", "VAL": "V"}


def pdb_seq(path):
    d = {}
    for line in open(path):
        if line.startswith("ATOM") and line[12:16].strip() == "CA":
            d[(line[21], int(line[22:26]))] = THREE.get(line[17:20], "X")
    return "".join(d[k] for k in sorted(d, key=lambda k: k[1]))


S669 = None


def _init(s):
    global S669, AL
    S669, AL = s, _aligner()


def _best(item):
    name, seq = item
    return name, max(identity(AL, seq, s) for s in S669.values())


def main(data, seqs_json, out):
    s669 = {k: v["seq"] for k, v in json.load(open(seqs_json))["proteins"].items()}
    tiers = {}
    tiers["tsuboyama"] = {}
    for l in open(os.path.join(data, "tsuboyama", "scorable.jsonl")):
        r = json.loads(l)
        tiers["tsuboyama"].setdefault(r["protein_id"], r["structure"])
    tiers["fireprotdb"] = {}
    for l in open(os.path.join(data, "fireprotdb", "scorable.jsonl")):
        r = json.loads(l)
        tiers["fireprotdb"].setdefault(r["protein_id"], r["structure"])
    res = {}
    with mp.get_context("spawn").Pool(8, _init, (s669,)) as pool:
        for t, prots in tiers.items():
            items = [(p, pdb_seq(f)) for p, f in prots.items()]
            best = dict(pool.map(_best, items, chunksize=8))
            hom = sorted(p for p, v in best.items() if v >= THRESHOLD)
            res[t] = {"proteins": len(best), "homologous": hom, "n_homologous": len(hom),
                      "max_identity": {p: round(v, 3) for p, v in best.items()}}
            print(f"{t}: {len(best)} proteins, {len(hom)} with >= {THRESHOLD:.0%} identity to an S669 chain")
    json.dump(res, open(out, "w"), indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
