"""Stream the FireProtDB 2.0 pg_dump (plain COPY format) into normalized single-substitution ddG records.

No Postgres needed: the dump is parsed as text in one pass, keeping only rows reachable from
the wanted measurements. Table layout verified from the dump's own CREATE/COPY headers
(2025-09-20 dump):
  experiment(id, publication_id, dataset_id, ...)      dataset 1 = ProTherm-derived, 2 = MegaScale,
  measurement(id, experiment_id, mutant_id, sequence_id, type, num_value, ...)   3/4 = Domainome, 5 = COZYME
  mutant(id, source_id, target_id)   substitution(mutant_id, position, source_aa, target_aa)
  protein_sequence(protein_id, sequence_id)   protein_reference(protein_id, type, accession, "primary", ...)
Single substitution = exactly one substitution row and no insertion/deletion row for the mutant.
`position` is numbered along FireProtDB's sequence record (normally the UniProt entry); no
PDB residue link is made, so structures must come from AlphaFold/UniProt, not the PDB.
"""
import collections
import json
import sys
import zipfile

DATASET_NAME = {"1": "ProTherm-derived", "2": "MegaScale"}


def extract(zip_path, member="01_fireprotdb_2025-09-20.sql", types=("DDG",), datasets=("1", "2")):
    exp_ds, meas, needed_mut = {}, [], set()
    mut, seq_needed, prot_of_seq, uni_of_prot = {}, set(), {}, {}
    multi_ex, subs = set(), collections.defaultdict(list)
    mode = None
    with zipfile.ZipFile(zip_path).open(member) as raw:
        for b in raw:
            line = b.decode("utf-8", "replace")
            if line.startswith("COPY public."):
                name = line.split()[1][7:]
                mode = name if name in ("experiment", "measurement", "mutant", "protein_sequence",
                                        "protein_reference", "substitution", "insertion", "deletion") else None
                continue
            if line.startswith("\\."):
                mode = None
                continue
            if mode is None:
                continue
            f = line.rstrip("\n").split("\t")
            if mode == "experiment":
                exp_ds[f[0]] = f[2]
            elif mode == "measurement":
                if f[4] in types and exp_ds.get(f[1]) in datasets and f[5] != "\\N":
                    meas.append((f[1], f[2], f[4], float(f[5])))
                    needed_mut.add(f[2])
            elif mode in ("insertion", "deletion"):
                multi_ex.add(f[0])
            elif mode == "mutant":
                if f[0] in needed_mut:
                    mut[f[0]] = f[1]
                    seq_needed.add(f[1])
            elif mode == "protein_reference":
                if f[1] == "UNIPROTKB" and f[3] == "t":
                    uni_of_prot[f[0]] = f[2]
            elif mode == "protein_sequence":
                if f[1] in seq_needed:
                    prot_of_seq[f[1]] = f[0]
            elif mode == "substitution":
                if f[0] in needed_mut:
                    subs[f[0]].append((int(f[1]), f[2], f[3]))
    out, dropped = [], collections.Counter()
    for exp_id, mid, typ, val in meas:
        s = subs.get(mid, [])
        if len(s) != 1 or mid in multi_ex:
            dropped["not_single_substitution"] += 1
            continue
        uni = uni_of_prot.get(prot_of_seq.get(mut.get(mid)))
        if not uni:
            dropped["no_uniprot"] += 1
            continue
        pos, wt, mu = s[0]
        out.append({"dataset": exp_ds[exp_id], "uniprot": uni, "position": pos, "wt": wt, "mut": mu,
                    "value": val, "type": typ})
    return out, dict(dropped), len(meas)
