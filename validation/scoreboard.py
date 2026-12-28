"""Turn the tables in RESULTS.md into the JSON the Chance Line page renders.

RESULTS.md stays the only place a number is written down. `--check` rewrites nothing and exits 1 when the
committed JSON no longer matches it, so the page cannot drift from what was measured.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "RESULTS.md"
OUT = ROOT.parent / "src/main/resources/static/data/chance-line.json"

# key -> (title, header-row prefix that finds the table). Each is its own benchmark; none is ever pooled.
TABLES = {
    "s669": ("S669, 669 experimentally measured variants", "| Predictor | rho | AUC |"),
    "ssym": ("Ssym antisymmetry, 342 pairs", "| Score | Signs oppose |"),
    "tsuboyama": ("Tsuboyama mega-scale, 655,336 variants", "| Predictor | all (655,336) |"),
    "af_vs_crystal": ("S669 re-scored on AlphaFold models, crystal / AlphaFold", "| Score | all (526) |"),
    "training": ("Trained on the other tiers, tested on S669", "| Training set | Variants (proteins) |"),
    "folds": ("Fold grouping: PDB ID vs sequence cluster", "| Model (grouped 5-fold CV) |"),
    "strata": ("Where it works and where it fails, by stratum", "| Stratum | n | rho |"),
}
# Paragraphs quoted verbatim, found by their bold lead-in.
NOTES = {
    "verdict": "**The scorecard does not predict stability.**",
    "gate": "**Benchmark 1 is circular.**",
    "more_data": "**More data does not help this model.**",
    "strata": "The model ranks destabilizing variants",
    "power": "- Variants within a protein are not independent.",
}
STRATUM_RHO = re.compile(r"([+-]\d\.\d+)(?: \[([+-]\d\.\d+), ([+-]\d\.\d+)\])?(?: \(MAESTRO ([+-]\d\.\d+)\))?")


def cells(line):
    return [c.strip().replace("**", "") for c in line.strip().strip("|").split("|")]


def table(lines, prefix):
    start = next((i for i, l in enumerate(lines) if l.startswith(prefix)), None)
    if start is None:
        raise SystemExit(f"RESULTS.md has no table starting {prefix!r}")
    header = cells(lines[start])
    rows = []
    for line in lines[start + 2:]:  # skip the |---| separator
        if not line.startswith("|"):
            break
        rows.append({"cells": cells(line), "ours": line.split("|")[1].strip().startswith("**")})
    if not rows or any(len(r["cells"]) != len(header) for r in rows):
        raise SystemExit(f"table {prefix!r} is empty or ragged")
    return {"header": header, "rows": rows}


def paragraph(lines, lead):
    start = next((i for i, l in enumerate(lines) if l.startswith(lead)), None)
    if start is None:
        raise SystemExit(f"RESULTS.md has no paragraph starting {lead!r}")
    end = start
    while end < len(lines) and lines[end].strip():
        end += 1
    joined = " ".join(re.sub(r"^- ", "", l) for l in lines[start:end])
    return re.sub(r"\s+", " ", joined).replace("*", "").replace("`", "")


def stratum(row):
    m = STRATUM_RHO.fullmatch(row["cells"][2])
    if not m:
        raise SystemExit(f"strata cell {row['cells'][2]!r} is not 'rho [lo, hi] (MAESTRO x)'")
    rho, lo, hi, ref = m.groups()
    row.update(n=int(row["cells"][1]), rho=float(rho), ci=[float(lo), float(hi)] if lo else None,
               reference=float(ref) if ref else None)


def curve(text):
    m = re.search(r"training clusters k:\n(.*?) \(95%", text, re.S)
    points = [(int(k), float(r)) for k, r in re.findall(r"(\d+): ([+-]\d\.\d+)", m.group(1))] if m else []
    if len(points) < 2:
        raise SystemExit("RESULTS.md generalization curve not found")
    return [{"k": k, "rho": r} for k, r in points]


def build():
    text = RESULTS.read_text(encoding="utf-8")
    lines = text.splitlines()
    first = re.search(r"^Run on (\d{4}-\d\d-\d\d)", text, re.M)
    second = re.search(r"^## Scale programme.*\((\d{4}-\d\d-\d\d)\)", text, re.M)
    if not first or not second:
        raise SystemExit("RESULTS.md run dates not found")
    tables = {}
    for key, (title, prefix) in TABLES.items():
        t = table(lines, prefix)
        t["title"] = title
        tables[key] = t
    for row in tables["s669"]["rows"]:  # numbers the bar chart needs, parsed once here
        row["rho"], row["auc"] = float(row["cells"][1]), float(row["cells"][2])
    for row in tables["strata"]["rows"]:
        stratum(row)
    return {
        "source": "validation/RESULTS.md",
        "measured": [first.group(1), second.group(1)],
        "notes": {k: paragraph(lines, lead) for k, lead in NOTES.items()},
        "tables": tables,
        "curve": curve(text),
    }


if __name__ == "__main__":
    rendered = json.dumps(build(), indent=2, ensure_ascii=False) + "\n"
    if "--check" in sys.argv:
        if not OUT.is_file() or OUT.read_text(encoding="utf-8") != rendered:
            sys.exit("chance-line.json is out of date with RESULTS.md: run python3 -I validation/scoreboard.py")
        print("chance-line.json matches RESULTS.md")
    else:
        OUT.write_text(rendered, encoding="utf-8")
        print(f"wrote {OUT.relative_to(ROOT.parent)}")
