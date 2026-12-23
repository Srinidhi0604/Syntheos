"""Score the S669 experimental ddG set through the Syntheos benchmark engine.

Usage: python score_s669.py <csv> <pdb_dir> <repo> <out_json>

Sign conventions
  S669 Experimental_DDG_dir : negative = destabilizing (verified empirically:
      499/669 negative; bulky->Ala/Gly cavity mutations mean -2.09).
  Syntheos metrics.ddG_kcal_mol : positive = destabilizing (+2.8 buried polar).
  So syntheos_ddg_flipped = -ddG_kcal_mol puts both on the S669 convention.
"""
import csv
import json
import sys
import traceback

csv_path, pdb_dir, repo, out_path = sys.argv[1:5]
sys.path.insert(0, repo)
from benchmarks import StabilityBenchmarkEngine, THREE_TO_ONE  # noqa: E402

ONE_TO_THREE = {v: k for k, v in THREE_TO_ONE.items()}

rows = list(csv.DictReader(open(csv_path)))
engines = {}
results = []
failures = []

for row in rows:
    mut = row["PDB_Mut"].strip()
    wt1, mut1 = mut[0], mut[-1]
    try:
        res_num = int(mut[1:-1])
    except ValueError:
        failures.append({"variant": row["Protein"] + " " + mut, "why": "unparsable position"})
        continue
    pdb_file = f"{pdb_dir}/{row['WT_PDB'].strip()}.pdb"
    chain = row["Chain"].strip()
    try:
        if pdb_file not in engines:
            engines[pdb_file] = StabilityBenchmarkEngine(pdb_file)
        engine = engines[pdb_file]
        card = engine.score(chain, res_num, ONE_TO_THREE[mut1])
    except Exception as exc:  # structure/residue/SASA problems are data facts, not bugs
        failures.append({
            "variant": row["Protein"] + " " + mut,
            "why": f"{type(exc).__name__}: {exc}".strip()[:120],
        })
        continue

    if card["wt_res3"] != ONE_TO_THREE[wt1]:
        failures.append({
            "variant": row["Protein"] + " " + mut,
            "why": f"wt mismatch: structure has {card['wt_res3']}, csv says {ONE_TO_THREE[wt1]}",
        })
        continue

    m = card["metrics"]
    results.append({
        "variant": row["Protein"] + " " + mut,
        "experimental_ddg": float(row["Experimental_DDG_dir"]),
        "syntheos_ddg_raw": m["ddG_kcal_mol"],
        "syntheos_ddg_flipped": -m["ddG_kcal_mol"],
        "syntheos_composite": card["composite_score_100"],
        "syntheos_dtm": m["predicted_dTm_C"],
        "rsa": card["diagnostics"]["rsa"],
        "metrics": m,
        "diagnostics": card["diagnostics"],
        "baselines": {
            k[:-4]: (None if row[k] in ("", "NA") else float(row[k]))
            for k in row
            if k.endswith("_dir") and k not in ("Experimental_DDG_dir",)
        },
    })

json.dump(
    {"scored": results, "failures": failures, "n_rows": len(rows)},
    open(out_path, "w"),
    indent=1,
)
print(f"scored {len(results)} of {len(rows)}; {len(failures)} failed")
