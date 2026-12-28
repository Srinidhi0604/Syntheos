"""The Chance Line page must show exactly what validation/RESULTS.md says."""
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("scoreboard", ROOT / "validation/scoreboard.py")
scoreboard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scoreboard)


def rendered():
    return json.dumps(scoreboard.build(), indent=2, ensure_ascii=False) + "\n"


def test_committed_json_matches_results_md():
    assert scoreboard.OUT.read_text(encoding="utf-8") == rendered(), "run python3 -I validation/scoreboard.py"


def test_the_composite_and_the_best_published_tool_are_read_correctly():
    rows = {r["cells"][0]: r for r in scoreboard.build()["tables"]["s669"]["rows"]}
    assert (rows["MAESTRO"]["rho"], rows["MAESTRO"]["auc"], rows["MAESTRO"]["ours"]) == (0.463, 0.685, False)
    composite = rows["Syntheos composite score"]
    assert (composite["rho"], composite["auc"], composite["ours"]) == (-0.058, 0.439, True)


def test_a_changed_digit_in_results_md_is_caught(tmp_path, monkeypatch):
    edited = tmp_path / "RESULTS.md"
    edited.write_text(scoreboard.RESULTS.read_text(encoding="utf-8").replace("| MAESTRO | +0.463 |", "| MAESTRO | +0.464 |"),
                      encoding="utf-8")
    monkeypatch.setattr(scoreboard, "RESULTS", edited)
    assert rendered() != scoreboard.OUT.read_text(encoding="utf-8")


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


def test_a_changed_strata_digit_is_caught(tmp_path, monkeypatch):
    edited = tmp_path / "RESULTS.md"
    edited.write_text(scoreboard.RESULTS.read_text(encoding="utf-8").replace("| 123 | +0.11 [-0.14", "| 123 | +0.12 [-0.14"),
                      encoding="utf-8")
    monkeypatch.setattr(scoreboard, "RESULTS", edited)
    assert rendered() != scoreboard.OUT.read_text(encoding="utf-8")
