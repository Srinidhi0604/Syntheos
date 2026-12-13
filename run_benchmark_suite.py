import argparse
import json
import os
import time

from pipeline import run_design

BENCHMARK_PROTEINS = [
    {
        "pdb_id": "1LYZ",
        "chain_id": "A",
        "catalytic_sites": [35, 52],
        "goal": "Increase thermostability without losing catalytic activity",
    },
    {
        "pdb_id": "2LZM",
        "chain_id": "A",
        "catalytic_sites": [11, 20],
        "goal": "Improve thermal melting temperature (Tm)",
    },
    {
        "pdb_id": "1BNI",
        "chain_id": "A",
        "catalytic_sites": [73, 102],
        "goal": "Stabilize hydrophobic core packing",
    },
    {
        "pdb_id": "1PGA",
        "chain_id": "B",
        "catalytic_sites": [27, 31, 43],
        "goal": "Enhance structural rigidity",
    },
    {
        "pdb_id": "1UBQ",
        "chain_id": "A",
        "catalytic_sites": [8, 44, 70],
        "goal": "Increase thermal stability while preserving surface recognition patch",
    },
]


def _average(values):
    values = [v for v in values if v is not None]
    if not values:
        return None
    return round(sum(values) / len(values), 1)


def summarize(proteins):
    return {
        "proteins_run": len(proteins),
        "mean_round_1_safety_rate_pct": _average(
            [p["benchmarks"]["benchmark_1_active_site_safety_rate"]["round_1_raw_llm_pct"] for p in proteins]
        ),
        "mean_final_safety_rate_pct": _average(
            [p["benchmarks"]["benchmark_1_active_site_safety_rate"]["final_syntheos_pct"] for p in proteins]
        ),
        "mean_round_1_qc_pass_rate_pct": _average(
            [p["benchmarks"]["benchmark_2_qc_pass_rate"]["round_1_pct"] for p in proteins]
        ),
        "mean_round_2_plus_qc_pass_rate_pct": _average(
            [p["benchmarks"]["benchmark_2_qc_pass_rate"]["round_2_plus_pct"] for p in proteins]
        ),
        "mean_latency_s": _average([p["benchmarks"]["benchmark_3_end_to_end_latency_s"]["seconds"] for p in proteins]),
        "mean_delta_tm_C": _average(
            [p["benchmarks"]["benchmark_5_delta_tm_C"]["mean"] for p in proteins]
        ),
        "total_candidates": sum(len(p["scorecards"]) for p in proteins),
        "proteins_with_ranked_verdicts": len([p for p in proteins if p["ranked_verdicts"]]),
    }


def run_suite(proteins=None, output_path="benchmark_summary_report.json", use_judge=True):
    proteins = proteins or BENCHMARK_PROTEINS
    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "plan": "BENCHMARKS.md",
        "proteins": [],
    }

    for spec in proteins:
        print(f"[suite] {spec['pdb_id']} chain {spec['chain_id']} ...")
        try:
            run = run_design(
                pdb_id=spec["pdb_id"],
                chain_id=spec["chain_id"],
                goal=spec["goal"],
                catalytic_sites=spec["catalytic_sites"],
                use_judge=use_judge,
            )
        except Exception as exc:
            print(f"[suite] {spec['pdb_id']} failed: {exc}")
            report["proteins"].append({
                "pdb_id": spec["pdb_id"],
                "status": "failed",
                "error": str(exc),
            })
            _write(report, output_path)
            continue

        entry = {
            "pdb_id": run["protein"]["pdb_id"],
            "chain_id": run["protein"]["chain_id"],
            "goal": run["protein"]["goal"],
            "protected_sites": run["protein"]["catalytic_sites"],
            "status": "ok",
            "latency_s": run["latency_s"],
            "benchmarks": run["benchmarks"],
            "scorecards": run["scorecards"],
            "behavioral_pipeline": run.get("behavioral_pipeline"),
            "ranked_candidates": run["ranked_candidates"],
            "ranked_verdicts": run["ranked_verdicts"],
            "executive_recommendation": run["executive_recommendation"],
            "judge": run["judge"],
            "ai": run["ai"],
            "viewer": run["viewer"],
        }
        report["proteins"].append(entry)
        print(
            f"[suite] {entry['pdb_id']}: {len(run['scorecards'])} candidates, "
            f"{run['latency_s']}s, verdicts={len(run['ranked_verdicts'])}"
        )
        _write(report, output_path)

    report["summary"] = summarize([p for p in report["proteins"] if p.get("status") == "ok"])
    _write(report, output_path)
    print(f"[suite] wrote {output_path}")
    return report


def _write(report, output_path):
    directory = os.path.dirname(os.path.abspath(output_path))
    os.makedirs(directory, exist_ok=True)
    with open(output_path, "w") as handle:
        json.dump(report, handle, indent=2)


def main():
    parser = argparse.ArgumentParser(description="Run the 5-protein Syntheos benchmark suite")
    parser.add_argument("--output", default="benchmark_summary_report.json")
    parser.add_argument("--skip-judge", action="store_true")
    args = parser.parse_args()
    run_suite(output_path=args.output, use_judge=not args.skip_judge)


if __name__ == "__main__":
    main()
