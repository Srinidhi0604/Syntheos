"""Agnes as a measured entrant: rank real variants from their features, score the ranking against experiment.

Usage: AGNES_API_KEY=... python agnes_rank.py <data_dir> <seqs.json> <out_dir> [--pilot N] [--tsuboyama-n 600] [--no-cons]

Each variant is one /v1/systemone request (the endpoint AgnesScreen.java uses) with two choice questions: direction
(destabilizing / neutral / stabilizing) and a magnitude band. The endpoint returns a probability per option, so the score is
  (P(stabilizing) - P(destabilizing)) * E[|ddG| band]      positive = stabilizing, the sign S669 and Tsuboyama use.
Six runs, each a different input to the same questions:
  old           the scorecard fields agnes_judge sent before this change (the composite's inputs)
  measured      rsa, neighbour count, volume change, ESM-2 log-ratio, secondary structure
  measured_cons the same plus the five conservation columns
  shuffled      measured_cons with the feature values permuted across variants: the control for "reading the
                features" versus "knowing something else about the residue pair"
  identity      only the wild-type and mutant residue
  recall        only the protein id and the variant string, as published: probes memorised values
Two test sets. S669 is a published benchmark with published ddG values an LLM may have seen, so every Agnes row there is
marked contaminated. The Tsuboyama sample (de-duplicated against S669, mega-scale values rarely in prose) is the test any
claim rests on. Every response is cached on disk by request hash, so a re-run costs nothing; if the key is missing or
quota runs out the script stops and writes nothing.
"""
import hashlib
import json
import os
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models import N_BASE, feature_row, fit_predict, load  # noqa: E402
from stats import auc, bootstrap_ci, paired_bootstrap, spearman  # noqa: E402

URL = "https://apihub.agnes-ai.com/v1/systemone"
MODEL = "agnes-sys1-1.0"
N_BOOT, SEED = 1000, 0
BAND = {"small": 0.25, "moderate": 1.0, "large": 2.0}  # midpoints of <0.5, 0.5-1.5, >1.5 kcal/mol
THREE = {"A": "alanine", "R": "arginine", "N": "asparagine", "D": "aspartate", "C": "cysteine", "Q": "glutamine",
         "E": "glutamate", "G": "glycine", "H": "histidine", "I": "isoleucine", "L": "leucine", "K": "lysine",
         "M": "methionine", "F": "phenylalanine", "P": "proline", "S": "serine", "T": "threonine", "W": "tryptophan",
         "Y": "tyrosine", "V": "valine"}
QUESTIONS = {
    "direction": {"type": "choice", "instructions": "Does this substitution make the folded protein less stable, about the same, "
                  "or more stable? Use only the information given.",
                  "criteria": {"destabilizing": "Folding free energy gets worse (protein less stable)",
                               "neutral": "No meaningful change in stability",
                               "stabilizing": "Folding free energy gets better (protein more stable)"}},
    "magnitude": {"type": "choice", "instructions": "How large is the change in folding free energy, whatever its sign?",
                  "criteria": {"small": "under 0.5 kcal/mol", "moderate": "0.5 to 1.5 kcal/mol", "large": "over 1.5 kcal/mol"}},
}
CONDITIONS = ["old", "measured", "measured_cons", "shuffled", "identity", "recall"]
LABEL = {"old": "Agnes, old scorecard inputs", "measured": "Agnes, measured inputs (geometry + ESM-2)",
         "measured_cons": "Agnes, measured inputs + conservation", "shuffled": "Agnes, measured + conservation, values shuffled (control)",
         "identity": "Agnes, residue pair only (control)", "recall": "Agnes, protein id + variant name only (recall probe)"}


class Stop(Exception):
    pass


def key():
    k = os.environ.get("AGNES_API_KEY")
    if not k:
        sys.exit("AGNES_API_KEY is not set: nothing measured, nothing written")
    return k


def mutation(r):
    wt, mut = r["variant"].split()[1][0], r["variant"].split()[1][-1]
    return wt, mut


def state(cond, r, cons, shuffled=None):
    wt, mut = mutation(r)
    head = f"Single amino-acid substitution in a folded protein: {THREE[wt]} to {THREE[mut]}."
    if cond == "identity":
        return head
    if cond == "recall":
        return f"Protein {r['variant'].split()[0]}, variant {r['variant'].split()[1]}. Single amino-acid substitution, {THREE[wt]} to {THREE[mut]}."
    m, d = r["metrics"], r["diagnostics"]
    if cond == "old":
        lines = [f"ddG_kcal_mol (hand-built proxy, negative is stabilizing): {m['ddG_kcal_mol']}",
                 f"predicted_dTm_C: {m['predicted_dTm_C']}", f"salt_bridge_delta: {m['salt_bridge_delta']}",
                 f"solubility_score (0-100): {m['solubility_score']}", f"blosum62_score: {m['blosum62_score']}",
                 f"secondary_structure_compatible: {m['secondary_structure_compatible']}"]
        return head + "\nScorecard:\n" + "\n".join(lines)
    src = shuffled if cond == "shuffled" else (r, cons)
    rr, cc = src
    lines = [f"relative solvent accessibility of the site (0 buried, 1 exposed): {rr['diagnostics']['rsa']}",
             f"residues within contact distance of the site: {rr['diagnostics']['neighbor_count']}",
             f"side-chain volume change (A^3, mutant minus wild type): {rr['diagnostics']['delta_vol_A3']}",
             f"secondary structure at the site: {rr['diagnostics']['secondary_structure']}",
             f"ESM-2 log-likelihood ratio, mutant versus wild type (negative: the language model finds the mutant less likely): {rr['metrics']['esm_llr']}"]
    if cond in ("measured_cons", "shuffled"):
        lines += [f"alignment of homologs (UniRef50) at the site: Shannon entropy {cc['cons_entropy']:.2f} bits (4.2 = unconserved, 0 = invariant)",
                  f"  log-odds of wild type {cc['cons_lo_wt']:+.2f} bits, of mutant {cc['cons_lo_mut']:+.2f} bits, difference {cc['cons_dlo']:+.2f}",
                  f"  effective number of aligned sequences at the site: {cc['cons_neff']:.1f} (0 means no homologs found)"]
    return head + "\nMeasured features:\n" + "\n".join(lines)


def ask(cache_dir, k, text, stop):
    body = {"model": MODEL, "state": text, "questions": QUESTIONS}
    h = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    path = os.path.join(cache_dir, h + ".json")
    if os.path.isfile(path):
        return json.load(open(path))
    last = ""
    for attempt in range(8):
        if stop:
            raise Stop()
        try:
            resp = requests.post(URL, headers={"Authorization": f"Bearer {k}"}, json=body, timeout=60)
        except requests.RequestException as exc:
            last = type(exc).__name__
            time.sleep(min(2 ** attempt, 30))
            continue
        if resp.status_code == 200:
            data = resp.json()
            json.dump(data, open(path, "w"))
            return data
        if "insufficient_user_quota" in resp.text:
            raise SystemExit("Agnes quota exhausted: stopping, nothing written")
        if resp.status_code in (401, 403):
            raise SystemExit(f"Agnes refused the key (HTTP {resp.status_code}): stopping, nothing written")
        if resp.status_code in (429, 500, 502, 503, 504):
            last = f"HTTP {resp.status_code}"
            time.sleep(min(2 ** attempt, 30))
            continue
        raise SystemExit(f"Agnes request failed (HTTP {resp.status_code}): stopping, nothing written")
    raise SystemExit(f"Agnes did not answer after eight attempts ({last}): stopping, nothing written")


def to_score(data):
    a = data["answers"]
    p = a["direction"]["probabilities"]
    pm = a["magnitude"]["probabilities"]
    return (p["stabilizing"] - p["destabilizing"]) * sum(pm[b] * w for b, w in BAND.items())


def run_condition(cache_dir, k, cond, rows, cons, shuffle_idx):
    stop = []
    texts = []
    for i, r in enumerate(rows):
        texts.append(state(cond, r, cons[i], (rows[shuffle_idx[i]], cons[shuffle_idx[i]])))
    tokens = 0

    def one(t):
        return ask(cache_dir, k, t, stop)
    out = []
    with ThreadPoolExecutor(4) as pool:
        try:
            for d in pool.map(one, texts):
                out.append(d)
        except BaseException:
            stop.append(1)
            raise
    tokens = sum(d.get("usage", {}).get("input_tokens", 0) for d in out)
    return np.array([to_score(d) for d in out]), tokens


def row(name, role, pred, y, group, note, contaminated=False):
    ok = ~np.isnan(pred)
    rho, lo, hi, _ = bootstrap_ci(spearman, pred[ok], y[ok], groups=group[ok], n_boot=N_BOOT, seed=SEED)
    return {"name": name, "kind": "agnes" if role.startswith("agnes") else "syntheos", "role": role, "n": int(ok.sum()),
            "complete": bool(ok.all()), "rho": round(float(rho), 6), "lo": round(float(lo), 6), "hi": round(float(hi), 6),
            "auc": round(float(auc(pred[ok], y[ok] > 0)), 6), "note": note, "contaminated": contaminated}


def pair(a, b, y, group):
    gap, lo, hi, n = paired_bootstrap(a, b, y, group, n_boot=N_BOOT, seed=SEED)
    v = "first_better" if lo > 0 else "second_better" if hi < 0 else "indistinguishable"
    return {"n": n, "gap": round(float(gap), 6), "lo": round(float(lo), 6), "hi": round(float(hi), 6), "verdict": v}


def tsuboyama_sample(data_dir, n, seed):
    dedup = json.load(open(os.path.join(data_dir, "dedup.json")))["tsuboyama"]
    homologous = set(dedup["homologous"])
    rows = [json.loads(l) for l in open(os.path.join(data_dir, "tsuboyama", "scored.jsonl")) if l.strip()]
    by = {}
    for r in rows:
        p = r["variant"].split()[0]
        if p not in homologous:
            by.setdefault(p, []).append(r)
    rng = random.Random(seed)
    pool = []
    for p in sorted(by):
        rs = sorted(by[p], key=lambda r: r["variant"])
        pool += rng.sample(rs, min(3, len(rs)))  # at most three per protein, so no protein dominates
    pool.sort(key=lambda r: r["variant"])
    rng.shuffle(pool)
    return sorted(pool[:n], key=lambda r: r["variant"]), len(by)


def evaluate(name, cache_dir, k, rows, y, cons, conditions):
    rng = np.random.default_rng(SEED)
    perm = rng.permutation(len(rows))
    preds, tokens = {}, 0
    for cond in conditions:
        preds[cond], t = run_condition(cache_dir, k, cond, rows, cons, perm)
        tokens += t
        print(f"  {name} {cond:14s} rho {spearman(preds[cond], y):+.3f}", flush=True)
    return preds, tokens


def main(data_dir, seqs_json, out_dir, pilot=0, n_ts=600, no_cons=False):
    k = key()
    cache_dir = os.path.join(data_dir, "agnes_cache")
    os.makedirs(cache_dir, exist_ok=True)

    s = load(os.path.join(data_dir, "S669", "scored.jsonl"), seqs_json, conservation=False)
    rows_s, y_s, g_s = s["rows"], s["y"], s["group"]
    ts, n_prot = tsuboyama_sample(data_dir, n_ts, SEED)
    y_t = np.array([r["experimental_ddg"] for r in ts], float)
    g_t = np.array([r["variant"].split()[0] for r in ts])
    if pilot:
        rows_s, y_s, g_s = rows_s[:pilot], y_s[:pilot], g_s[:pilot]
        ts, y_t, g_t = ts[:pilot], y_t[:pilot], g_t[:pilot]

    # --no-cons runs only the four conditions that need no alignment (fills the cache and checks quota); it writes nothing.
    conditions = [c for c in CONDITIONS if not (no_cons and c in ("measured_cons", "shuffled"))]
    if no_cons:
        cons_s, cons_t = [None] * len(rows_s), [None] * len(ts)
    else:
        from conservation import lookup
        cons_s = [lookup(r["variant"]) for r in rows_s]
        cons_t = [lookup(r["variant"]) for r in ts]
        # The linear model the Agnes rows are compared with: fit on S669 only, applied cold to the Tsuboyama sample.
        X_t = np.array([feature_row(r) for r in ts])
        full = load(os.path.join(data_dir, "S669", "scored.jsonl"), seqs_json)
        lin10 = fit_predict(full["X"][:, :N_BASE], full["y"], X_t[:, :N_BASE])
        lin15 = fit_predict(full["X"], full["y"], X_t)

    results = {}
    for name, rows, y, cons in (("S669", rows_s, y_s, cons_s), ("Tsuboyama", ts, y_t, cons_t)):
        print(name, len(rows), "variants")
        results[name] = evaluate(name, cache_dir, k, rows, y, cons, conditions)
    if pilot or no_cons:
        return

    contaminated = "S669 is a published benchmark: an LLM may have seen its ddG values, so this number may reflect recall. Not the number a claim rests on."
    out = {"model": MODEL, "scoring": "(P(stabilizing) - P(destabilizing)) * expected |ddG| band midpoint; positive = stabilizing",
           "questions": QUESTIONS, "n_boot": N_BOOT, "seed": SEED, "conditions": {c: LABEL[c] for c in CONDITIONS}}
    for name, rows, y, g, key_name in (("S669", rows_s, y_s, g_s, "s669"), ("Tsuboyama", ts, y_t, g_t, "tsuboyama")):
        preds, tokens = results[name]
        flag = name == "S669"
        table = [row(LABEL[c], "agnes_" + c, preds[c], y, g, contaminated if flag else "", flag) for c in CONDITIONS]
        block = {"title": f"{name}, {len(y)} variants", "n": int(len(y)), "input_tokens": int(tokens), "rows": table,
                 "contaminated": flag, "paired": {
                     "measured_vs_old": pair(preds["measured"], preds["old"], y, g),
                     "measured_cons_vs_measured": pair(preds["measured_cons"], preds["measured"], y, g),
                     "measured_cons_vs_shuffled": pair(preds["measured_cons"], preds["shuffled"], y, g),
                     "measured_vs_identity": pair(preds["measured"], preds["identity"], y, g),
                     "measured_cons_vs_identity": pair(preds["measured_cons"], preds["identity"], y, g),
                     "measured_cons_vs_recall": pair(preds["measured_cons"], preds["recall"], y, g)}}
        if name == "Tsuboyama":
            block["sample"] = {"from": f"{n_prot} Tsuboyama proteins not homologous (30%) to any S669 chain",
                               "per_protein_cap": 3, "seed": SEED, "variants": [r["variant"] for r in ts],
                               "proteins": int(len(set(g))),
                               "with_homologs": int(sum(c["cons_neff"] > 0 for c in cons_t)),
                               "group": "protein (Tsuboyama chains are not clustered here)"}
            block["rows"] += [row("Syntheos linear, ten features, fit on S669 (cold)", "lin10", lin10, y, g, "same sample, never saw Tsuboyama"),
                              row("Syntheos linear, ten features + conservation, fit on S669 (cold)", "lin15", lin15, y, g, "same sample")]
            block["paired"].update({
                "agnes_measured_vs_linear10": pair(preds["measured"], lin10, y, g),
                "agnes_measured_cons_vs_linear15": pair(preds["measured_cons"], lin15, y, g),
                "linear15_vs_linear10": pair(lin15, lin10, y, g)})
            block["claim_rests_on"] = True
        out[key_name] = block
    json.dump(out, open(os.path.join(out_dir, "agnes.json"), "w"), indent=1, sort_keys=True)
    for key_name in ("s669", "tsuboyama"):
        print(out[key_name]["title"])
        for r in out[key_name]["rows"]:
            print(f"  {r['rho']:+.3f} [{r['lo']:+.2f},{r['hi']:+.2f}] AUC {r['auc']:.3f}  {r['name']}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 3:
        sys.exit(__doc__)
    flag = lambda n, d: int(a[a.index(n) + 1]) if n in a else d  # noqa: E731
    main(a[0], a[1], a[2], flag("--pilot", 0), flag("--tsuboyama-n", 600), "--no-cons" in a)
