"""Sequence-cluster fold assignment (~30% identity), balanced by variant count.

The old folds split on the 4-letter PDB ID, so homologues (lysozyme variants,
different entries of one family) landed in both train and test. Here proteins
are clustered by sequence identity and whole clusters go to one fold.

Identity = identical aligned residues / length of the shorter sequence, from a
local BLOSUM62 alignment (Biopython PairwiseAligner, gap open -11 / extend -1),
so it needs both identity and coverage. (A first attempt with free mismatches
and cheap gaps put all 94 S669 chains in one cluster.) That is an approximation of MMseqs2 `--min-seq-id 0.3`; when `mmseqs`
is on PATH and SYNTHEOS_CLUSTER=mmseqs is set, `cluster_mmseqs` is used instead. Clusters are single-linkage.
"""
import os
import shutil
import subprocess
import tempfile

import numpy as np

THRESHOLD = 0.30


def _aligner():
    from Bio import Align
    from Bio.Align import substitution_matrices

    a = Align.PairwiseAligner()
    a.mode = "local"
    a.substitution_matrix = substitution_matrices.load("BLOSUM62")
    a.open_gap_score, a.extend_gap_score = -11.0, -1.0
    return a


def identity(aligner, s1, s2):
    aln = aligner.align(s1, s2)[0]
    matches = 0
    for (a0, a1), (b0, b1) in zip(*aln.aligned):
        matches += sum(1 for x, y in zip(s1[a0:a1], s2[b0:b1]) if x == y)
    return matches / max(1, min(len(s1), len(s2)))


def cluster_allvsall(seqs, threshold=THRESHOLD, max_n=3000):
    """seqs: {id: sequence} -> {id: cluster_id}. O(n^2); fine for S669 (94 chains)."""
    ids = sorted(seqs)
    if len(ids) > max_n:
        raise RuntimeError(f"{len(ids)} sequences: install mmseqs2 instead of all-vs-all")
    parent = {i: i for i in ids}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    al = _aligner()
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if find(a) != find(b) and identity(al, seqs[a], seqs[b]) >= threshold:
                parent[find(a)] = find(b)
    roots = {r: k for k, r in enumerate(sorted({find(i) for i in ids}))}
    return {i: roots[find(i)] for i in ids}


def cluster_mmseqs(seqs, threshold=THRESHOLD):
    with tempfile.TemporaryDirectory() as d:
        fa = os.path.join(d, "in.fa")
        with open(fa, "w") as fh:
            for k, s in seqs.items():
                fh.write(f">{k}\n{s}\n")
        subprocess.run(["mmseqs", "easy-cluster", fa, os.path.join(d, "out"), os.path.join(d, "tmp"),
                        "--min-seq-id", str(threshold), "-c", "0.8", "--cov-mode", "1"],
                       check=True, capture_output=True)
        rep_of = {}
        for line in open(os.path.join(d, "out_cluster.tsv")):
            rep, mem = line.rstrip("\n").split("\t")
            rep_of[mem] = rep
    reps = {r: k for k, r in enumerate(sorted(set(rep_of.values())))}
    return {m: reps[r] for m, r in rep_of.items()}


def cluster(seqs, threshold=THRESHOLD):
    # The committed numbers were measured with the all-vs-all aligner. mmseqs is on PATH for conservation.py, and letting it
    # silently change the clusters would change every interval and fold, so it is opt-in.
    if os.environ.get("SYNTHEOS_CLUSTER") == "mmseqs" and shutil.which("mmseqs"):
        return cluster_mmseqs(seqs, threshold)
    return cluster_allvsall(seqs, threshold)


def assign_folds(group_of_row, k=5):
    """Greedy balanced assignment of whole groups to folds by variant count.
    group_of_row: sequence of group labels, one per variant -> int fold per variant."""
    labels = np.asarray(group_of_row)
    uniq, counts = np.unique(labels, return_counts=True)
    load = [0] * k
    fold_of_group = {}
    for g, c in sorted(zip(uniq, counts), key=lambda t: (-t[1], str(t[0]))):
        f = int(np.argmin(load))
        fold_of_group[g] = f
        load[f] += int(c)
    return np.array([fold_of_group[g] for g in labels])


def pdb_id_folds(variant_names, k=5):
    """The ORIGINAL grouping, kept for the old-vs-new comparison: 4-char PDB ID, i % 5."""
    groups = np.array([v.split()[0][:4] for v in variant_names])
    uniq = sorted(set(groups))
    idx = {p: i % k for i, p in enumerate(uniq)}
    return np.array([idx[g] for g in groups]), groups


def cluster_folds(variant_names, seqs_by_protein, k=5):
    """Cluster-grouped, variant-balanced folds. Returns (folds, cluster label per row)."""
    prot = [v.split()[0] for v in variant_names]
    cl = cluster({p: seqs_by_protein[p] for p in set(prot)})
    groups = np.array([cl[p] for p in prot])
    return assign_folds(groups, k), groups
