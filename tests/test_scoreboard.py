"""The Chance Line page and RESULTS.md must show exactly what the measurement scripts wrote to validation/out."""
import importlib.util
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("scoreboard", ROOT / "validation/scoreboard.py")
scoreboard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scoreboard)


def test_committed_json_and_results_md_match_their_sources():
    assert scoreboard.problems() == []


def test_every_published_tool_is_listed_with_the_n_it_predicted():
    built = scoreboard.build()["scoreboard"]
    published = [r for r in built["rows"] if r["kind"] == "published"]
    assert len(published) == built["published"]["total"] == 19
    assert built["published"]["complete"] == sum(r["complete"] for r in published) == 11
    assert all(r["complete"] == (r["n"] == built["n_variants"]) for r in published)  # the flag can only mean "predicted all"
    rows = {r["name"]: r for r in built["rows"]}
    shown = lambda r: (round(r["rho"], 3), round(r["auc"], 3))  # noqa: E731  the page prints three places
    assert shown(rows["MAESTRO"]) == (0.463, 0.685)
    assert shown(rows["Syntheos composite score"]) == (-0.058, 0.439)
    assert rows["DDGun"]["n"] == 642 and not rows["DDGun"]["complete"]


def test_the_comparison_is_paired_and_the_direction_is_stated():
    paired = scoreboard.build()["paired"]
    tally = paired["tally"]
    assert tally == {"syntheos_better": 1, "indistinguishable": 18, "syntheos_worse": 0}
    assert sum(tally.values()) == len(paired["tools"]) == 19
    for t in paired["tools"]:
        want = "syntheos_better" if t["lo"] > 0 else "syntheos_worse" if t["hi"] < 0 else "indistinguishable"
        assert t["verdict"] == want, t["tool"]


def test_the_cold_model_never_saw_s669():
    cold = scoreboard.build()["cold"]
    assert abs(cold["cold"]["rho"] - 0.3914) < 1e-4
    assert cold["trained_on"]["removed_proteins"] > 0  # homologs of S669 were taken out before fitting


def test_strata_cells_are_parsed_into_numbers():
    rows = {r["cells"][0]: r for r in scoreboard.build()["tables"]["strata"]["rows"]}
    exposed = rows["exposed (rsa >= 0.5)"]
    assert (exposed["n"], exposed["rho"], exposed["ci"], exposed["reference"]) == (123, 0.11, [-0.14, 0.39], 0.30)
    buried = rows["buried (rsa < 0.2)"]
    assert buried["ci"] is None and buried["reference"] == 0.55  # no interval in RESULTS.md, so none is invented
    assert rows["stabilizing (168)"]["reference"] is None


def test_curve_and_notes_are_read():
    built = scoreboard.build()
    assert [p["k"] for p in built["curve"]] == [1, 2, 4, 8, 16, 32, 60]
    assert built["curve"][-1]["rho"] == 0.33
    assert built["notes"]["strata"].startswith("The model ranks destabilizing variants")
    assert "*" not in built["notes"]["power"] and "  " not in built["notes"]["power"]


def _copy_out(tmp_path, monkeypatch):
    shutil.copytree(scoreboard.OUT_DIR, tmp_path / "out")
    monkeypatch.setattr(scoreboard, "OUT_DIR", tmp_path / "out")
    return tmp_path / "out"


def test_a_hand_edited_script_output_is_caught(tmp_path, monkeypatch):
    out = _copy_out(tmp_path, monkeypatch)
    sb = json.loads((out / "scoreboard.json").read_text(encoding="utf-8"))
    sb["rows"][0]["rho"] += 0.001
    (out / "scoreboard.json").write_text(json.dumps(sb), encoding="utf-8")
    assert scoreboard.problems()  # both the page JSON and the RESULTS.md table now disagree with their source


def test_a_changed_digit_in_results_md_prose_still_matters(tmp_path, monkeypatch):
    edited = tmp_path / "RESULTS.md"
    edited.write_text(scoreboard.RESULTS.read_text(encoding="utf-8").replace("| 123 | +0.11 [-0.14", "| 123 | +0.12 [-0.14"),
                      encoding="utf-8")
    monkeypatch.setattr(scoreboard, "RESULTS", edited)
    assert scoreboard.problems()


def test_script_outputs_regenerate_byte_for_byte_from_the_committed_table(tmp_path):
    """A script edited without re-running it leaves stale numbers behind. baselines.py and paired.py read only
    out/s669_table.json, so CI can rebuild them without the dataset and compare."""
    import sys
    sys.path.insert(0, str(ROOT / "validation"))
    import baselines
    import paired
    for name in ("s669_table.json", "agnes.json"):  # baselines.py folds the stored Agnes rows into the scoreboard
        if (scoreboard.OUT_DIR / name).is_file():
            shutil.copy(scoreboard.OUT_DIR / name, tmp_path / name)
    import ablation
    import calibration
    import per_protein
    for module in (baselines, paired, calibration, ablation, per_protein):
        module.main(str(tmp_path))
    for name in ("scoreboard.json", "paired.json", "calibration.json", "ablation.json", "per_protein.json"):
        assert (tmp_path / name).read_bytes() == (scoreboard.OUT_DIR / name).read_bytes(), f"{name} is stale: re-run it"


def test_calibration_of_a_perfect_predictor_is_the_identity():
    """Self-check: feed the measurements in as the predictions and the slope must be exactly 1, the intercept 0, the error 0."""
    import sys
    import numpy as np
    sys.path.insert(0, str(ROOT / "validation"))
    import calibration
    y = np.sin(np.arange(60) * 1.7) * 2 - 0.5
    m = calibration.measure(y.copy(), y, np.array([f"c{i // 6}" for i in range(60)]))
    assert (round(m["slope"], 9), round(m["intercept"], 9), m["as_is"]["mae"]) == (1.0, 0.0, 0.0)


def test_per_protein_never_scores_a_chain_too_small_to_mean_anything():
    import json
    d = json.loads((scoreboard.OUT_DIR / "per_protein.json").read_text())
    assert all(c["n"] >= d["min_variants"] for c in d["chains"])
    assert d["chains_shown"] == len(d["chains"]) < d["chains_total"] and d["variants_shown"] < d["variants_total"]


def test_ablation_lists_every_feature_once():
    import json
    a = json.loads((scoreboard.OUT_DIR / "ablation.json").read_text())
    names = json.loads((scoreboard.OUT_DIR / "s669_table.json").read_text())["features"]
    assert sorted(f["feature"] for f in a["features"]) == sorted(names)
