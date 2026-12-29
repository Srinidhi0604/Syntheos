"""Characterization tests for turning a model's free text into the verdicts the page shows. Offline."""
import json

import pytest

from agnes_judge import JUDGE_PROMPT, _parse_verdicts, build_judge_payload

TEXT_DEFAULTS = {"biophysical_summary": "", "tradeoff_note": ""}


def test_a_markdown_fence_around_the_json_is_stripped():
    fenced = "```json\n" + json.dumps({"ranked_verdicts": [{"mutation": "GLU7->ASP"}]}) + "\n```"
    assert _parse_verdicts(fenced)["ranked_verdicts"][0]["mutation"] == "GLU7->ASP"


def test_a_field_the_model_left_out_is_left_out_not_filled_with_a_number_that_looks_like_its_answer():
    # A missing confidence used to become 50 and a missing tier "silver", indistinguishable from a model that said so.
    verdict = _parse_verdicts(json.dumps({"ranked_verdicts": [{"mutation": "A"}, {"mutation": "B"}]}))["ranked_verdicts"][0]
    assert "composite_confidence" not in verdict
    assert "tier" not in verdict
    assert verdict == {"rank": 1, "mutation": "A", **TEXT_DEFAULTS}


def test_the_list_order_is_the_rank_when_the_model_gave_none():
    data = _parse_verdicts(json.dumps({"ranked_verdicts": [{"mutation": "A"}, {"mutation": "B"}]}))
    assert [v["rank"] for v in data["ranked_verdicts"]] == [1, 2]
    assert data["executive_recommendation"] == ""


def test_what_the_model_did_say_is_kept():
    kept = {"rank": 7, "mutation": "A", "tier": "GOLD_CANDIDATE", "composite_confidence": 92}
    assert _parse_verdicts(json.dumps({"ranked_verdicts": [kept], "executive_recommendation": "Try A."}))["ranked_verdicts"][0] == {**TEXT_DEFAULTS, **kept}


@pytest.mark.parametrize("body", [{}, {"ranked_verdicts": []}, {"ranked_verdicts": "none"}])
def test_an_answer_without_a_list_of_verdicts_is_an_error(body):
    with pytest.raises(ValueError):
        _parse_verdicts(json.dumps(body))


CARD = {"mutation": "GLU7->ASP", "composite_score_100": 61,
        "metrics": {"ddG_kcal_mol": 1.2, "predicted_dTm_C": -0.4, "salt_bridge_delta": -1, "solubility_score": 80,
                    "blosum62_score": 2, "secondary_structure_compatible": True, "active_site_clearance_A": 11.5, "esm_llr": -0.8},
        "diagnostics": {"rsa": 0.64, "neighbor_count": 7, "delta_vol_A3": -14.1, "secondary_structure": "H", "conservative_swap": True}}
UNFITTED = ("ddG_kcal_mol", "predicted_dTm_C", "salt_bridge_delta", "solubility_score", "blosum62_score", "composite_score_100")


def test_the_judge_gets_the_measured_features_and_none_of_the_unfitted_composite():
    candidate = build_judge_payload("1ABC", "stabilise", [CARD])["candidates"][0]
    assert candidate == {"mutation": "GLU7->ASP", "measured": {
        "rsa": 0.64, "neighbor_count": 7, "delta_vol_A3": -14.1, "secondary_structure": "H", "esm_llr": -0.8,
        "active_site_clearance_A": 11.5}}


def test_a_feature_that_was_not_measured_is_left_out_not_zeroed():
    card = {"mutation": "A1->G", "metrics": {"esm_llr": None}, "diagnostics": {"rsa": None, "neighbor_count": 3}}
    assert build_judge_payload("1ABC", "g", [card])["candidates"][0]["measured"] == {"neighbor_count": 3}


def test_the_prompt_no_longer_asks_the_model_to_weigh_the_unfitted_scores():
    for name in UNFITTED:
        assert name not in JUDGE_PROMPT, name
    assert "delta_vol_A3" in JUDGE_PROMPT and "esm_llr" in JUDGE_PROMPT and "rsa" in JUDGE_PROMPT
