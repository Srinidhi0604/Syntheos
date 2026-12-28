"""Regenerate every measurement, then the JSON the benchmarks page renders.

Usage: python validation/measure_all.py <data_dir> [seqs.json]

Run from the repo root with the validation venv (numpy, scikit-learn). Only the first step needs the dataset; every step
after it reads validation/out/s669_table.json, so CI can re-run them without the 566 MB download. Outputs are seeded
and written with sorted keys, so a second run leaves the files byte-identical.
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")


def run(script, *args):
    print(f"\n== {script} {' '.join(os.path.basename(a) for a in args)}", flush=True)
    subprocess.run([sys.executable, os.path.join(HERE, script), *args], check=True)


def main(data_dir, seqs_json):
    run("cold_model.py", data_dir, seqs_json, OUT)  # the only step that reads the dataset
    for script in ("baselines.py", "paired.py", "calibration.py", "ablation.py", "per_protein.py"):
        run(script, OUT)
    run("scoreboard.py")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    data = sys.argv[1]
    main(data, sys.argv[2] if len(sys.argv) == 3 else os.path.join(data, "baseline", "seqs.json"))
