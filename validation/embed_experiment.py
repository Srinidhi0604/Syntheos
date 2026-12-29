"""New-features experiment: give the model ESM-2 per-site information instead of one number.

Usage: python embed_experiment.py <data_dir> <seqs.json> <out.json> [--max-per-protein N]
Per variant, from ONE forward pass over the wild-type sequence (ESM-2 35M, layer 12):
  emb  : the 480-d hidden state at the mutated site          (what the model knows about the position)
  lp   : its 20 amino-acid log-probs minus the wild-type one (the full predicted substitution profile,
         where esm_llr is just one entry of it)
  wt/mut one-hots (40), plus the original 10 features.
Train on de-duplicated Tsuboyama (capped per protein), test on all 669 S669 variants, versus the
10-feature baseline. Same dedup list, same S669 cluster bootstrap as scale_fit.py. Run from the repo root.
"""
import json
import os
import sys

import numpy as np
import torch
import esm as fair_esm
from sklearn.ensemble import HistGradientBoostingRegressor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models import feature_row, fit_predict, load  # noqa: E402
from stats import auc, bootstrap_ci, spearman  # noqa: E402

AA = "ACDEFGHIKLMNPQRSTVWY"
THREE = {"ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C", "GLN": "Q", "GLU": "E", "GLY": "G", "HIS": "H",
         "ILE": "I", "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P", "SER": "S", "THR": "T",
         "TRP": "W", "TYR": "Y", "VAL": "V"}
data, seqs_json, out = sys.argv[1:4]
cap = int(sys.argv[sys.argv.index("--max-per-protein") + 1]) if "--max-per-protein" in sys.argv else 300

torch.set_num_threads(8)
model, alphabet = fair_esm.pretrained.esm2_t12_35M_UR50D()
model.eval()
conv = alphabet.get_batch_converter()
aa_idx = [alphabet.get_idx(a) for a in AA]
_cache = {}


def site_features(seq):
    """-> (emb[L,480], lp[L,20]) for a sequence, cached."""
    if seq not in _cache:
        _, _, tok = conv([("s", seq)])
        with torch.no_grad():
            o = model(tok, repr_layers=[12])
        emb = o["representations"][12][0, 1:len(seq) + 1].numpy()
        lp = torch.log_softmax(o["logits"][0, 1:len(seq) + 1], dim=-1)[:, aa_idx].numpy()
        _cache[seq] = (emb, lp)
    return _cache[seq]


def extend(base_rows, seq_of, index_of):
    """Feature matrix for scored rows; rows whose site cannot be located are dropped (returned mask)."""
    X, keep = [], []
    for r in base_rows:
        seq, i = seq_of(r), index_of(r)
        if seq is None or i is None or len(seq) > 1022 or seq[i] != r["_wt"]:
            keep.append(False)
            continue
        emb, lp = site_features(seq)
        wt, mu = AA.index(r["_wt"]), AA.index(r["_mut"])
        oh = np.zeros(40, np.float32)
        oh[wt], oh[20 + mu] = 1, 1
        X.append(np.concatenate([emb[i], lp[i] - lp[i, wt], oh, feature_row(r, conservation=False)]))
        keep.append(True)
    return np.array(X, np.float32), np.array(keep)


def pdb_index(path):
    seq, num = [], {}
    for line in open(path):
        if line.startswith("ATOM") and line[12:16].strip() == "CA":
            num[int(line[22:26])] = len(seq)
            seq.append(THREE.get(line[17:20], "X"))
    return "".join(seq), num


# --- S669 test set
test = load(os.path.join(data, "s669", "scored.jsonl"), seqs_json, conservation=False)
sj = json.load(open(seqs_json))["proteins"]
pos_of = {v["variant"]: v["pos"] - 1 for p in sj.values() for v in p["variants"]}
for r in test["rows"]:
    m = r["variant"].split()[1]
    r["_wt"], r["_mut"] = m[0], m[-1]
Xt, kt = extend(test["rows"], lambda r: sj[r["variant"].split()[0]]["seq"], lambda r: pos_of.get(r["variant"]))
yt, gt = test["y"][kt], test["group"][kt]
print(f"S669 test: {int(kt.sum())} of {len(kt)} variants with a located site")

# --- Tsuboyama training set, de-duplicated, capped per protein
dd = set(json.load(open(os.path.join(data, "dedup.json")))["tsuboyama"]["homologous"])
scorable = {}
for l in open(os.path.join(data, "tsuboyama", "scorable.jsonl")):
    r = json.loads(l)
    scorable[r["variant_id"]] = r
rng = np.random.default_rng(0)
by = {}
for l in open(os.path.join(data, "tsuboyama", "scored.jsonl")):
    r = json.loads(l)
    p = r["variant"].split()[0]
    if p not in dd:
        by.setdefault(p, []).append(r)
rows = []
for p, rs in by.items():
    rows += [rs[i] for i in rng.permutation(len(rs))[:cap]]
structs = {}
for r in rows:
    s = scorable[r["variant"]]
    r["_wt"], r["_mut"], r["_pos"], r["_path"] = s["wt"], s["mut"], s["position"], s["structure"]
    if r["_path"] not in structs:
        structs[r["_path"]] = pdb_index(r["_path"])
Xr, kr = extend(rows, lambda r: structs[r["_path"]][0], lambda r: structs[r["_path"]][1].get(r["_pos"]))
yr = np.array([r["experimental_ddg"] for r, k in zip(rows, kr) if k], float)
print(f"Tsuboyama train: {len(yr)} variants, {len(by)} proteins (cap {cap}/protein)")

D0 = 100  # emb(480)+lp(20)+oh(40) = 540 new columns; last 10 are the old features
old = slice(540, 550)
feature_sets = {"10 old features": old,
                "old + 20-d substitution profile + one-hots": np.r_[480:540, 540:550],
                "old + site embedding (480) + profile + one-hots": slice(0, 550)}
res = {"n_train": int(len(yr)), "n_test": int(kt.sum()), "sets": {}}


def evaluate(pred):
    pt, lo, hi, _ = bootstrap_ci(spearman, pred, yt, groups=gt, n_boot=300)
    return {"rho": pt, "lo": lo, "hi": hi, "auc": auc(pred, yt > 0)}


for name, cols in feature_sets.items():
    A, B = Xr[:, cols], Xt[:, cols]
    lin = evaluate(fit_predict(A, yr, B))
    gb = evaluate(HistGradientBoostingRegressor(max_iter=300, random_state=0).fit(A, yr).predict(B))
    res["sets"][name] = {"n_features": int(A.shape[1]), "linear": lin, "gbm": gb}
    print(f"{name:52s} d={A.shape[1]:4d}  linear {lin['rho']:+.3f} [{lin['lo']:+.2f},{lin['hi']:+.2f}]  "
          f"GBM {gb['rho']:+.3f} [{gb['lo']:+.2f},{gb['hi']:+.2f}] AUC {gb['auc']:.3f}")
# In-distribution check: the same feature sets with S669-only cluster-grouped 5-fold CV.
from folds import assign_folds  # noqa: E402
folds = assign_folds(gt, 5)
res["s669_cv"] = {}
print("S669-only cluster-grouped 5-fold CV, same feature sets:")
for name, cols in feature_sets.items():
    A = Xt[:, cols]
    for mname, mk in (("linear", None), ("gbm", 1)):
        pred = np.zeros(len(yt))
        for f in range(5):
            tr, te = folds != f, folds == f
            if mk is None:
                q = fit_predict(A[tr], yt[tr], A[te])
            else:
                q = HistGradientBoostingRegressor(max_iter=300, random_state=0).fit(A[tr], yt[tr]).predict(A[te])
            pred[te] = (q - q.mean()) / (q.std() or 1)
        res["s669_cv"][f"{name} / {mname}"] = evaluate(pred)
        print(f"  {name:52s} {mname:6s} rho {res['s669_cv'][f'{name} / {mname}']['rho']:+.3f}")
json.dump(res, open(out, "w"), indent=1, default=float)
