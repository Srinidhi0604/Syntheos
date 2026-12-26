"""Which model answered a behavioral stage, and what a double failure reports. Offline: requests.post is replaced."""
import json

import pytest

import compute_benchmark_pipeline as cbp


class _Reply:
    def __init__(self, content=None, fail=None):
        self._content, self._fail = content, fail

    def raise_for_status(self):
        if self._fail:
            raise RuntimeError(self._fail)

    def json(self):
        return {"choices": [{"message": {"content": self._content}}]}


def _pipeline(monkeypatch, replies):
    """A pipeline whose successive POSTs answer with `replies`, recording the model each one asked for."""
    asked = []

    def post(url, headers=None, json=None, timeout=None):
        asked.append(json["model"])
        reply = replies[len(asked) - 1]
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(cbp.requests, "post", post)
    pipe = cbp.ComputeBenchmarkPipeline.__new__(cbp.ComputeBenchmarkPipeline)
    pipe.api_key, pipe.url = "k", "http://agnes.invalid"
    return pipe, asked


def test_the_model_that_answered_is_recorded(monkeypatch):
    pipe, asked = _pipeline(monkeypatch, [_Reply(json.dumps({"mutation": "A1G"}))])
    assert pipe._call_agnes("agnes-2.5-pro", "p")["answered_by"] == "agnes-2.5-pro"
    assert asked == ["agnes-2.5-pro"]


@pytest.mark.parametrize("bad", [RuntimeError("503"), _Reply("not json at all")])
def test_a_fallback_answer_says_it_came_from_the_fallback(monkeypatch, bad):
    # A prompt that opens "You are Agnes 2.5 Pro" gets answered by the flash model on any failure, a parse error included.
    pipe, asked = _pipeline(monkeypatch, [bad, _Reply(json.dumps({"mutation": "A1G"}))])
    assert pipe._call_agnes("agnes-2.5-pro", "p")["answered_by"] == cbp.FALLBACK_MODEL
    assert asked == ["agnes-2.5-pro", cbp.FALLBACK_MODEL]


def test_when_both_models_fail_the_error_names_both(monkeypatch):
    pipe, _ = _pipeline(monkeypatch, [RuntimeError("primary down"), RuntimeError("fallback down")])
    with pytest.raises(RuntimeError) as caught:
        pipe._call_agnes("agnes-2.5-pro", "p")
    message = str(caught.value)
    assert "agnes-2.5-pro" in message and "primary down" in message
    assert cbp.FALLBACK_MODEL in message and "fallback down" in message
