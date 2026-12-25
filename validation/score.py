"""Score a normalized variant file through StabilityBenchmarkEngine, in parallel, resumably.

Usage: python validation/score.py <normalized.jsonl> <repo> <out.jsonl> [--workers N] [--torch-threads N] [--limit-structures N]

Replaces score_s669.py (kept for the regression diff). Differences are plumbing only:
  * work unit = one structure; each worker builds that structure's engine once, scores
    all its variants, frees it. Engines (freesasa + secondary-structure map) are paid per
    structure, ESM log-probs are cached per sequence (esm_scorer._CACHE_LIMIT, now 4096).
  * output is JSONL (one record per line, never one big array), `<out>.failures.jsonl`
    holds per-variant failures as data, `<out>.done` lists finished structures so a restart
    skips them. Records are the legacy dict plus a `meta` key; compare_scored.py strips it.
  * no scoring constant or formula is touched: records come from engine.score() verbatim.
"""
import json
import multiprocessing as mp
import os
import sys
import time

THIS = os.path.dirname(os.path.abspath(__file__))


def _init(repo, torch_threads):
    sys.path.insert(0, repo)
    if torch_threads:
        # Off by default: torch's thread count changes float summation order, which moved
        # 3 of 669 esm_llr values by 0.001 against the legacy run. Use it for big runs
        # where throughput matters more than bit-parity with score_s669.py.
        import torch
        torch.set_num_threads(torch_threads)


def _score_structure(job):
    structure, recs = job
    from benchmarks import StabilityBenchmarkEngine, THREE_TO_ONE
    one_to_three = {v: k for k, v in THREE_TO_ONE.items()}
    results, failures = [], []
    engine = None
    for r in recs:
        vid = r["variant_id"]
        if r["position"] is None:
            failures.append({"variant": vid, "why": "unparsable position"})
            continue
        try:
            if engine is None:
                engine = StabilityBenchmarkEngine(structure)
            card = engine.score(r["chain"], r["position"], one_to_three[r["mut"]])
        except Exception as exc:  # structure/residue/SASA problems are data facts, not bugs
            failures.append({"variant": vid, "why": f"{type(exc).__name__}: {exc}".strip()[:120]})
            continue
        if card["wt_res3"] != one_to_three[r["wt"]]:
            failures.append({"variant": vid, "why": f"wt mismatch: structure has {card['wt_res3']}, "
                                                    f"csv says {one_to_three[r['wt']]}"})
            continue
        m = card["metrics"]
        results.append({
            "variant": vid,
            "experimental_ddg": r["value"],
            "syntheos_ddg_raw": m["ddG_kcal_mol"],
            "syntheos_ddg_flipped": -m["ddG_kcal_mol"],
            "syntheos_composite": card["composite_score_100"],
            "syntheos_dtm": m["predicted_dTm_C"],
            "rsa": card["diagnostics"]["rsa"],
            "metrics": m,
            "diagnostics": card["diagnostics"],
            "baselines": (r.get("extra") or {}).get("baselines", {}),
            "meta": {k: r[k] for k in ("protein_id", "uniprot", "structure_source", "assay",
                                       "sign_convention", "source", "confidence")},
        })
    return structure, results, failures


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    opt = lambda name, d: int(argv[argv.index(name) + 1]) if name in argv else d  # noqa: E731
    src, repo, out = pos[:3]
    workers = opt("--workers", max(1, (os.cpu_count() or 2) - 1))
    limit = opt("--limit-structures", 0)
    done_path, fail_path = out + ".done", out + ".failures.jsonl"
    done = set(open(done_path).read().split("\n")) if os.path.exists(done_path) else set()

    by_struct, order = {}, []
    for line in open(src):
        r = json.loads(line)
        k = r["structure"] or ""
        if k not in by_struct:
            by_struct[k] = []
            order.append(k)
        by_struct[k].append(r)
    todo = [(k, by_struct[k]) for k in order if k not in done]
    if limit:
        todo = todo[:limit]
    print(f"{len(order)} structures, {len(done)} already done, {len(todo)} to score, {workers} workers")

    n_ok = n_fail = 0
    t0 = time.time()
    with open(out, "a") as fo, open(fail_path, "a") as ff, open(done_path, "a") as fd, \
            mp.get_context("spawn").Pool(workers, _init, (repo, opt("--torch-threads", 0))) as pool:
        for structure, results, failures in pool.imap_unordered(_score_structure, todo):
            for r in results:
                fo.write(json.dumps(r) + "\n")
            for f in failures:
                ff.write(json.dumps(f) + "\n")
            fo.flush(); ff.flush()
            fd.write(structure + "\n"); fd.flush()   # last: only complete structures count as done
            n_ok += len(results); n_fail += len(failures)
    dt = max(time.time() - t0, 1e-9)
    print(f"scored {n_ok}, failed {n_fail} in {dt:.1f}s = {n_ok / dt:.1f} variants/s "
          f"({len(todo) / dt:.2f} structures/s, {workers} workers)")


if __name__ == "__main__":
    main(sys.argv[1:])
