"""Pull each S669 chain's sequence and check the Seq_Mut positions land on the right residue.

Usage: python extract_seqs.py <csv> <pdb_dir> <repo> <out_json>
"""
import csv
import json
import sys

from Bio.PDB import PDBParser

csv_path, pdb_dir, repo, out_path = sys.argv[1:5]
sys.path.insert(0, repo)
from benchmarks import THREE_TO_ONE  # noqa: E402

parser = PDBParser(QUIET=True)
rows = list(csv.DictReader(open(csv_path)))

proteins = {}
bad = []

for row in rows:
    key = row["Protein"].strip()
    if key not in proteins:
        structure = parser.get_structure(key, f"{pdb_dir}/{row['WT_PDB'].strip()}.pdb")
        chain = structure[0][row["Chain"].strip()]
        seq, numbers = [], []
        for res in chain:
            if res.id[0] == " " and res.get_resname() in THREE_TO_ONE:
                seq.append(THREE_TO_ONE[res.get_resname()])
                numbers.append(res.id[1])
        proteins[key] = {"seq": "".join(seq), "pdb_numbers": numbers, "variants": []}

    entry = proteins[key]
    # Seq_Mut indexes the full UniProt-style sequence, which disagrees with the
    # ATOM-record sequence wherever the structure has unresolved residues (52 of
    # 669 variants). PDB_Mut carries author numbering, so map that through the
    # residue numbers actually present instead.
    pdb_mut = row["PDB_Mut"].strip()
    wt, mut = pdb_mut[0], pdb_mut[-1]
    res_num = int(pdb_mut[1:-1])

    if res_num not in entry["pdb_numbers"]:
        bad.append({"variant": f"{key} {pdb_mut}", "expected": wt, "found": "residue absent", "pos": res_num})
        continue
    pos = entry["pdb_numbers"].index(res_num) + 1  # 1-based into entry["seq"]
    if entry["seq"][pos - 1] != wt:
        bad.append({"variant": f"{key} {pdb_mut}", "expected": wt, "found": entry["seq"][pos - 1], "pos": pos})
        continue

    entry["variants"].append({
        "variant": f"{key} {row['PDB_Mut'].strip()}",
        "pos": pos,
        "wt": wt,
        "mut": mut,
        "experimental_ddg": float(row["Experimental_DDG_dir"]),
    })

usable = sum(len(p["variants"]) for p in proteins.values())
print(f"{len(proteins)} chains, {usable} variants mapped, {len(bad)} position mismatches")
for b in bad[:10]:
    print("  ", b)

json.dump({"proteins": proteins, "mismatches": bad}, open(out_path, "w"))
