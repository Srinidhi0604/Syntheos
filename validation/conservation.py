"""Per-site conservation from a local MMseqs2 search against UniRef50, cached per protein.

Usage:
  python conservation.py build <data_dir> [--threads N] [--db db_sub]   search every S669 and Tsuboyama protein, write the caches
  (library)  lookup(variant) -> dict of the five features at the mutated site

Database: UniRef50 under <data_dir>/uniref50/db (about 60-80 GB with its indices; see README.md). Queries are the
S669 chains from baseline/seqs.json and the Tsuboyama models' CA sequences. For each protein the hits become a
Henikoff-weighted column profile over the query positions. The query itself is NOT counted, so a protein with no
homologs gets the background (log-odds 0, neff 0) instead of a profile that just says "wild type".

Features at the mutated site (bits):
  cons_entropy   Shannon entropy of the smoothed column (4.32 = uninformative, 0 = fully conserved)
  cons_lo_wt     log2(f_wt / background)
  cons_lo_mut    log2(f_mut / background)
  cons_dlo       cons_lo_mut - cons_lo_wt   (negative: the substitution is rarer than wild type in homologs)
  cons_neff      Kish effective number of aligned sequences at that site (0 when nothing aligned)
"""
import json
import math
import os
import re
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
AA = "ACDEFGHIKLMNPQRSTVWY"
IDX = {a: i for i, a in enumerate(AA)}
# Robinson & Robinson background frequencies, in AA order.
BG = np.array([.07805, .01925, .05364, .06295, .03856, .07377, .02199, .05142, .05744, .09019,
               .02243, .04487, .05203, .04264, .05129, .07120, .05841, .06441, .01330, .03216])
BG = BG / BG.sum()
PSEUDO = 5.0          # pseudocount mass; a site with fewer effective sequences than this stays near background
MIN_QCOV = 0.5        # a hit must cover half the query
MAX_PIDENT = 95.0     # percent (mmseqs pident); at or above this a hit is the query itself (UniProt holds it), and would only say "wild type"
MAX_HITS = 300
SENSITIVITY = "4"     # mmseqs -s; 6 was ~5x slower on a laptop and these are only per-site column frequencies
DESIGN = re.compile(r"_rd\d")  # Tsuboyama de novo designs (HHH_rd1_..., EEHEE_rd3_...): no natural homologs, not searched
FEATURES = ["cons_entropy", "cons_lo_wt", "cons_lo_mut", "cons_dlo", "cons_neff"]
VARIANT = re.compile(r"^([A-Z])(-?\d+)([A-Z])$")
_cache = {}


def cache_dir(data_dir):
    return os.path.join(data_dir, "conservation")


def cache_path(data_dir, name):
    return os.path.join(cache_dir(data_dir), re.sub(r"[^A-Za-z0-9_.-]", "_", name) + ".json")


def profile(query_len, alignments):
    """alignments: iterable of (query_start0, qaln, taln). -> (freq[L,20] smoothed, neff[L]).
    Columns where the hit has a gap, or a non-standard residue, are skipped."""
    cols = np.full((len(alignments), query_len), -1, dtype=np.int8)
    for i, (start, qaln, taln) in enumerate(alignments):
        q = start
        for qc, tc in zip(qaln, taln):
            if qc == "-":
                continue
            if tc in IDX and q < query_len:
                cols[i, q] = IDX[tc]
            q += 1
    freq, neff = np.tile(BG, (query_len, 1)), np.zeros(query_len)
    if len(alignments) == 0:
        return freq, neff
    # Henikoff position-based weights: a sequence is weighted by how rare its residue is in each column it covers.
    w = np.zeros(len(alignments))
    for c in range(query_len):
        col = cols[:, c]
        have = col >= 0
        if not have.any():
            continue
        counts = np.bincount(col[have], minlength=20)
        w[have] += 1.0 / (np.count_nonzero(counts) * counts[col[have]])
    w = w / max(w.sum(), 1e-12) * len(alignments)
    for c in range(query_len):
        have = cols[:, c] >= 0
        if not have.any():
            continue
        wc = w[have]
        emp = np.bincount(cols[have, c], weights=wc, minlength=20)
        total = emp.sum()
        n_eff = total * total / (wc * wc).sum()
        freq[c] = (emp / total * n_eff + PSEUDO * BG) / (n_eff + PSEUDO)
        neff[c] = n_eff
    return freq, neff


def site_features(freq_row, neff, wt, mut):
    f = freq_row
    ent = float(-(f * np.log2(f)).sum())
    lo_wt, lo_mut = math.log2(f[IDX[wt]] / BG[IDX[wt]]), math.log2(f[IDX[mut]] / BG[IDX[mut]])
    return [ent, lo_wt, lo_mut, lo_mut - lo_wt, float(neff)]


def read_hits(tsv, lengths):
    """Stream mmseqs convertalis output (query,target,pident,qstart,qend,qcov,qaln,taln) -> {query: [(start0, qaln, taln)]}."""
    out = {q: [] for q in lengths}
    for line in open(tsv):
        q, _t, pid, qs, _qe, qcov, qaln, taln = line.rstrip("\n").split("\t")
        if float(qcov) >= MIN_QCOV and float(pid) < MAX_PIDENT and len(out[q]) < MAX_HITS:
            out[q].append((int(qs) - 1, qaln, taln))
    return out


def queries(data_dir):
    """{name: (seq, numbers)}; numbers[i] is the label the variant strings use for residue i."""
    from dedup import pdb_seq
    qs = {}
    s669 = json.load(open(os.path.join(data_dir, "baseline", "seqs.json")))["proteins"]
    for k, v in s669.items():
        qs[k] = (v["seq"], list(v["pdb_numbers"]))
    seen = {}
    for line in open(os.path.join(data_dir, "tsuboyama", "scorable.jsonl")):
        r = json.loads(line)
        seen.setdefault(r["protein_id"], r["structure"])
    for name, path in seen.items():
        seq = pdb_seq(path if os.path.isabs(path) else os.path.join(os.path.dirname(HERE), path))
        qs[name] = (seq, list(range(1, len(seq) + 1)))
    return qs


def write_cache(data_dir, n, seq, numbers, hits, searched, db_name="db"):
    freq, neff = profile(len(seq), hits)
    json.dump({"name": n, "seq": seq, "numbers": numbers, "n_hits": len(hits), "searched": searched,
               "freq": np.round(freq, 5).tolist(), "neff": np.round(neff, 3).tolist(), "db": "UniRef50",
               "sensitivity": SENSITIVITY, "target": db_name, "min_qcov": MIN_QCOV, "max_pident": MAX_PIDENT, "pseudo": PSEUDO},
              open(cache_path(data_dir, n), "w"), separators=(",", ":"))


def build(data_dir, threads=8, db_name="db"):
    sys.path.insert(0, HERE)
    qs = queries(data_dir)
    todo = {n: v for n, v in qs.items() if not os.path.isfile(cache_path(data_dir, n))}
    designs = {n: v for n, v in todo.items() if DESIGN.search(n)}
    todo = {n: v for n, v in todo.items() if n not in designs}
    print(f"{len(qs)} proteins, {len(todo)} to search, {len(designs)} de novo designs not searched")
    os.makedirs(cache_dir(data_dir), exist_ok=True)
    for n, (seq, numbers) in designs.items():
        write_cache(data_dir, n, seq, numbers, [], searched=False)
    if todo:
        db = os.path.join(data_dir, "uniref50", db_name)
        if not os.path.isfile(db + ".dbtype"):
            sys.exit(f"{db} is missing: run  mmseqs databases UniRef50 {db} <tmp>  (see validation/README.md)")
        work = os.path.join(data_dir, "uniref50", "work")
        os.makedirs(work, exist_ok=True)
        fasta = os.path.join(work, "queries.fasta")
        with open(fasta, "w") as fh:
            for n, (seq, _) in todo.items():
                fh.write(f">{n}\n{seq}\n")
        run = lambda *a: subprocess.run(["mmseqs", *a], check=True)  # noqa: E731
        run("createdb", fasta, os.path.join(work, "q"))
        run("search", os.path.join(work, "q"), db, os.path.join(work, "res"), os.path.join(work, "tmp"),
            "-s", SENSITIVITY, "--max-seqs", str(MAX_HITS), "-e", "1e-3", "-a", "--threads", str(threads))
        tsv = os.path.join(work, "hits.tsv")
        run("convertalis", os.path.join(work, "q"), db, os.path.join(work, "res"), tsv,
            "--format-output", "query,target,pident,qstart,qend,qcov,qaln,taln")
        hits = read_hits(tsv, {n: len(v[0]) for n, v in todo.items()})
        for n, (seq, numbers) in todo.items():
            write_cache(data_dir, n, seq, numbers, hits[n], searched=True, db_name=db_name)
    with_hits = sum(1 for n in qs if json.load(open(cache_path(data_dir, n)))["n_hits"] > 0)
    print(f"{with_hits} of {len(qs)} proteins have at least one homolog in UniRef50")


def data_dir():
    return os.environ.get("SYNTHEOS_VALIDATION_DATA", os.path.join(HERE, "data"))


def lookup(variant):
    """'1a0fA S11A' -> the five features. Raises KeyError when the protein has no cache, so a tier that was never
    searched fails loudly instead of getting zeros."""
    name, mutation = variant.split()
    if name not in _cache:
        path = cache_path(data_dir(), name)
        if not os.path.isfile(path):
            raise KeyError(f"no conservation cache for {name}: run python validation/conservation.py build <data_dir>")
        d = json.load(open(path))
        d["freq"] = np.array(d["freq"])
        _cache[name] = d
    d = _cache[name]
    m = VARIANT.match(mutation)
    wt, pos, mut = m.group(1), int(m.group(2)), m.group(3)
    i = d["numbers"].index(pos)
    if d["seq"][i] != wt:
        raise ValueError(f"{variant}: sequence has {d['seq'][i]} at {pos}")
    return dict(zip(FEATURES, site_features(d["freq"][i], d["neff"][i], wt, mut)))


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 2 or a[0] != "build":
        sys.exit(__doc__)
    build(a[1], int(a[a.index("--threads") + 1]) if "--threads" in a else 8,
          a[a.index("--db") + 1] if "--db" in a else "db")
