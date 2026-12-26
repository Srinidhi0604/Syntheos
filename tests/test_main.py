"""Characterization tests for the design archive summary."""
from main import recorded_rounds


def test_only_rounds_present_in_the_archive_are_summarised_in_order():
    run = {"evaluated": [
        {"round": 3, "status": "PASSED"}, {"round": 1, "status": "rejected"}, {"round": 1, "status": "weird"},
        {"round": 3, "status": "REJECTED"}, {"round": 3},
    ]}
    assert recorded_rounds(run) == [
        {"round": 1, "total": 2, "passed": 0, "rejected": 1},
        {"round": 3, "total": 3, "passed": 1, "rejected": 1},
    ]  # round 2 is not inferred


def test_entries_without_a_real_round_number_are_skipped():
    # type(number) is not int is deliberate: True is an int in Python, and isinstance() would let it through.
    run = {"evaluated": ["x", None, {"round": True}, {"round": 0}, {"round": -1}, {"round": 2.0}, {"round": "1"}, {"round": 2, "status": "PASSED"}]}
    assert recorded_rounds(run) == [{"round": 2, "total": 1, "passed": 1, "rejected": 0}]


def test_a_run_with_nothing_evaluated_has_no_rounds():
    assert recorded_rounds({}) == []
    assert recorded_rounds({"evaluated": None}) == []
