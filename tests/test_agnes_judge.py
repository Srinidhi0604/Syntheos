"""Characterization tests for turning a model's free text into the verdicts the page shows. Offline."""
import json

import pytest

from agnes_judge import _parse_verdicts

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
