"""Characterization tests for turning a model's free text into the verdicts the page shows. Offline."""
import json

import pytest

from agnes_judge import _parse_verdicts

DEFAULTS = {"tier": "SILVER_CANDIDATE", "composite_confidence": 50, "biophysical_summary": "", "tradeoff_note": ""}


def test_a_markdown_fence_around_the_json_is_stripped():
    fenced = "```json\n" + json.dumps({"ranked_verdicts": [{"mutation": "GLU7->ASP"}]}) + "\n```"
    assert _parse_verdicts(fenced)["ranked_verdicts"][0]["mutation"] == "GLU7->ASP"


def test_missing_fields_get_their_defaults_and_a_rank_by_position():
    data = _parse_verdicts(json.dumps({"ranked_verdicts": [{"mutation": "A"}, {"mutation": "B"}]}))
    assert data["ranked_verdicts"][0] == {"rank": 1, "mutation": "A", **DEFAULTS}
    assert data["ranked_verdicts"][1]["rank"] == 2
    assert data["executive_recommendation"] == ""


def test_what_the_model_did_say_is_kept():
    kept = {"rank": 7, "mutation": "A", "tier": "GOLD_CANDIDATE", "composite_confidence": 92}
    assert _parse_verdicts(json.dumps({"ranked_verdicts": [kept], "executive_recommendation": "Try A."}))["ranked_verdicts"][0] == {**DEFAULTS, **kept}


@pytest.mark.parametrize("body", [{}, {"ranked_verdicts": []}, {"ranked_verdicts": "none"}])
def test_an_answer_without_a_list_of_verdicts_is_an_error(body):
    with pytest.raises(ValueError):
        _parse_verdicts(json.dumps(body))
