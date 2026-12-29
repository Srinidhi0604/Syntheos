"""Tier 7 experiment: re-score the SAME S669 variants on AlphaFold models instead of crystal structures.

Usage: python af_vs_crystal.py <data_dir> <repo> <seqs.json>
Steps: chain -> UniProt (cached SIFTS in s669/frame/frame_cache.json), PDB author residue number ->
UniProt position (PDBe SIFTS segments, linear within a segment, insertion codes ignored), AlphaFold
model by accession (providerId GDM, cached), score.py on the model, then paired comparison on the
variants that scored on both. Variants whose mapped residue is not the expected wild type are recorded
as failures by score.py and excluded from both sides. Models are the current AlphaFold DB version
(not the version contemporary with the S669 chains); mean pLDDT is the whole-chain value.
"""
import json
import os
import subprocess
import sys
import urllib.request

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from datasets import alphafold  # noqa: E402
from datasets.common import read_jsonl, write_jsonl  # noqa: E402
from folds import assign_folds  # noqa: E402
from models import feature_row, fit_predict, load  # noqa: E402
from stats import bootstrap_ci, spearman  # noqa: E402

data, repo, seqs_json = sys.argv[1:4]
cache = json.load(open(os.path.join(data, "s669", "frame", "frame_cache.json")))["sifts"]
rows = list(read_jsonl(os.path.join(data, "s669", "normalized.jsonl")))
segs = {}


def segments(pdb, chain):
    key = (pdb, chain)
    if key not in segs:
        try:
            j = json.load(urllib.request.urlopen(f"https://www.ebi.ac.uk/pdbe/api/mappings/uniprot/{pdb}", timeout=60))[pdb]["UniProt"]
            segs[key] = {a: [(m["start"]["author_residue_number"], m["end"]["author_residue_number"], m["unp_start"], m["unp_end"])
                             for m in v["mappings"] if m["chain_id"] == chain] for a, v in j.items()}
        except Exception:
            segs[key] = {}
    return segs[key]


out = os.path.join(data, "s669_af")
os.makedirs(out, exist_ok=True)
models, recs, dropped = {}, [], {"no_uniprot": 0, "no_model": 0, "unmapped_residue": 0}
for r in rows:
    pdb, chain = r["protein_id"][:4], r["protein_id"][4:]
    if r["position"] is None:
        dropped["unparsable_position"] = dropped.get("unparsable_position", 0) + 1
        continue
    acc = cache.get(pdb + chain)
    if not acc:
        dropped["no_uniprot"] += 1
        continue
    if acc not in models:
        models[acc] = alphafold.fetch_model(acc, data)
    if not models[acc]:
        dropped["no_model"] += 1
        continue
    pos = None
    for s, e, u, ue in segments(pdb, chain).get(acc, []):
        # Anchor on whichever end SIFTS gives an author number for (unobserved ends are null).
        if s is not None and (e is None or r["position"] <= e) and r["position"] >= s:
            pos = u + (r["position"] - s)
        elif s is None and e is not None and r["position"] <= e:
            pos = ue - (e - r["position"])
    if pos is None:
        dropped["unmapped_residue"] += 1
        continue
    r.update(structure=models[acc][0], chain="A", position=pos, structure_source="af", numbering="af_residue_number",
             extra={**r["extra"], "mean_plddt": models[acc][1]})
    recs.append(r)
write_jsonl(os.path.join(out, "scorable.jsonl"), recs)
sc = os.path.join(out, "scored.jsonl")
for f in (sc, sc + ".done", sc + ".failures.jsonl"):
    if os.path.exists(f):
        os.remove(f)
subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "score.py"),
                os.path.join(out, "scorable.jsonl"), repo, sc], check=True)
af = {json.loads(l)["variant"]: json.loads(l) for l in open(sc)}
pl = {r["variant_id"]: r["extra"]["mean_plddt"] for r in recs}
d = load(os.path.join(data, "s669", "scored.jsonl"), seqs_json, conservation=False)
keep = np.array([r["variant"] in af for r in d["rows"]])
rowsK = [r for r, k in zip(d["rows"], keep) if k]
y, g = d["y"][keep], d["group"][keep]
Xc = d["X"][keep]
Xa = np.array([feature_row(af[r["variant"]], conservation=False) for r in rowsK])
plv = np.array([pl[r["variant"]] for r in rowsK])
folds = assign_folds(g, 5)


def cv(X):
    p = np.zeros(len(y))
    for f in range(5):
        tr, te = folds != f, folds == f
        q = fit_predict(X[tr], y[tr], X[te])
        p[te] = (q - q.mean()) / (q.std() or 1)
    return p


def preds(rs, X):
    return {"Syntheos ddG proxy": np.array([-r["metrics"]["ddG_kcal_mol"] for r in rs], float),
            "Syntheos composite": np.array([r["syntheos_composite"] for r in rs], float),
            "ESM-2 35M llr": np.array([r["metrics"]["esm_llr"] for r in rs], float),
            "linear geometry+ESM (cluster-CV)": cv(X)}


Pc, Pa = preds(rowsK, Xc), preds([af[r["variant"]] for r in rowsK], Xa)
res = {"n_s669": len(d["rows"]), "n_paired": int(keep.sum()), "dropped": dropped, "bands": {}}
print(f"paired variants {int(keep.sum())} of {len(d['rows'])}; dropped {dropped}")
for lab, m in (("all", np.ones(len(y), bool)), ("pLDDT >= 90", plv >= 90), ("70-90", (plv >= 70) & (plv < 90)), ("< 70", plv < 70)):
    if m.sum() < 30:
        continue
    row = {"n": int(m.sum()), "proteins": int(len(np.unique(g[m])))}
    print(f"-- {lab}: n={int(m.sum())}")
    for k in Pc:
        c = bootstrap_ci(spearman, Pc[k][m], y[m], groups=g[m], n_boot=300)
        a = bootstrap_ci(spearman, Pa[k][m], y[m], groups=g[m], n_boot=300)
        row[k] = {"crystal": c[:3], "alphafold": a[:3], "delta": a[0] - c[0]}
        print(f"   {k:34s} crystal {c[0]:+.3f} [{c[1]:+.2f},{c[2]:+.2f}]  AF {a[0]:+.3f} [{a[1]:+.2f},{a[2]:+.2f}]  delta {a[0] - c[0]:+.3f}")
    res["bands"][lab] = row
json.dump(res, open(os.path.join(out, "report.json"), "w"), indent=1, default=float)
