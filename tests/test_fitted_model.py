"""The fitted geometry + ESM-2 model that ranks candidates in place of the composite."""
import os
import sys

import numpy as np
import pytest

import benchmarks
from pipeline import rank_scorecards

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "validation"))
from models import feature_row  # noqa: E402

SHIPPED = benchmarks.STABILITY_MODEL_PATH


@pytest.fixture(autouse=True)
def fresh_model():
    """Each test loads the model from scratch, and the real path is restored afterwards."""
    benchmarks._MODEL.update(tried=False, model=None, error=None)
    yield
    benchmarks.STABILITY_MODEL_PATH = SHIPPED
    benchmarks._MODEL.update(tried=False, model=None, error=None)


def metrics(**over):
    m = {"ddG_kcal_mol": 1.2, "predicted_dTm_C": 0.4, "salt_bridge_delta": 0, "solubility_score": 100,
         "blosum62_score": -1, "secondary_structure_compatible": True, "active_site_clearance_A": None, "esm_llr": -3.1}
    m.update(over)
    return m


DIAG = {"rsa": 0.31, "neighbor_count": 7, "delta_vol_A3": -40.2}


def test_the_shipped_weights_carry_their_own_out_of_sample_numbers():
    m = benchmarks.stability_model()
    assert m is not None, benchmarks._MODEL["error"]
    assert m["feature_names"][-1] == "esm_llr" and len(m["beta"]) == len(m["mu"]) == len(m["sd"]) == 10
    lo, hi = m["cv_ci95_cluster_folds"]
    assert lo < m["cv_spearman_cluster_folds"] < hi
    # The reason this model exists: it must clear the chance band the composite sits inside (about +-0.07).
    assert m["cv_spearman_cluster_folds"] > 0.2 and lo > 0.07
    assert "S669" in m["dataset"] and "optimistic" in m["caveat"]


def test_runtime_features_match_the_validation_loader_exactly():
    """benchmarks.fitted_prediction rebuilds the row itself; it must be the row validation/models.py fitted on."""
    m = benchmarks.stability_model()
    mt, dg = metrics(), dict(DIAG)
    row = np.array(feature_row({"metrics": mt, "diagnostics": dg}))
    expected = round(float(((row - np.array(m["mu"])) / np.array(m["sd"])) @ np.array(m["beta"]) + m["intercept"]), 2)
    assert benchmarks.fitted_prediction(mt, dg) == expected


def test_no_esm_score_means_no_prediction_not_a_zero_filled_one():
    assert benchmarks.fitted_prediction(metrics(esm_llr=None), DIAG) is None


def test_a_more_plausible_substitution_scores_higher():
    """Sign convention: S669 ddG is negative for destabilizing, and a higher ESM-2 llr (less negative) is better."""
    worse = benchmarks.fitted_prediction(metrics(esm_llr=-8.0), DIAG)
    better = benchmarks.fitted_prediction(metrics(esm_llr=-1.0), DIAG)
    assert better > worse


@pytest.mark.parametrize("body", ["not json", "{}", '{"feature_names":["a"],"mu":[0,1],"sd":[1],"beta":[1],"intercept":0}'])
def test_a_malformed_weights_file_is_refused_and_says_why(tmp_path, body):
    bad = tmp_path / "m.json"
    bad.write_text(body)
    benchmarks.STABILITY_MODEL_PATH = str(bad)
    assert benchmarks.stability_model() is None
    assert "stability model unavailable" in benchmarks._MODEL["error"]
    assert benchmarks.fitted_prediction(metrics(), DIAG) is None


def test_a_missing_weights_file_is_not_a_crash(tmp_path):
    benchmarks.STABILITY_MODEL_PATH = str(tmp_path / "absent.json")
    assert benchmarks.fitted_prediction(metrics(), DIAG) is None
    assert benchmarks.prediction_model_info() is None


def card(name, composite, predicted):
    return {"mutation": name, "composite_score_100": composite, "predicted_ddg_kcal_mol": predicted,
            "prediction_model": {"name": "m"} if predicted is not None else None}


def test_ranking_follows_the_model_not_the_composite():
    cards = [card("high-composite", 90, -2.0), card("best-model", 40, 0.5), card("middle", 70, -0.4)]
    note = rank_scorecards(cards)
    assert [c["mutation"] for c in cards] == ["best-model", "middle", "high-composite"]
    assert note["basis"] == "fitted_model"


def test_without_predictions_the_fallback_is_named_as_chance_level():
    cards = [card("a", 50, None), card("b", 80, None)]
    note = rank_scorecards(cards)
    assert [c["mutation"] for c in cards] == ["b", "a"]
    assert note["basis"] == "composite_fallback" and "-0.058" in note["note"] and "unranked" in note["note"]


def test_a_candidate_with_no_prediction_never_outranks_one_with():
    cards = [card("no-esm", 99, None), card("esm", 10, -3.0)]
    note = rank_scorecards(cards)
    assert [c["mutation"] for c in cards] == ["esm", "no-esm"]
    assert note["basis"] == "mixed"


def test_score_carries_both_numbers_and_never_drops_the_composite():
    """The composite stays in the payload for saved runs and the Chance Line, beside the model's prediction."""
    src = open(benchmarks.__file__).read()
    assert '"composite_score_100": composite_score(metrics)' in src and '"predicted_ddg_kcal_mol": predicted' in src
