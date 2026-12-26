"""Characterization tests for the rates the benchmark page reports. Offline: nothing here makes a request."""
from pipeline import _pass_rate, _safety_rate


def _result(distance, contacts=0):
    return {"metrics": {"active_site_dist_A": distance}, "interface_contacts": contacts}


def test_no_catalytic_sites_means_the_rate_does_not_apply():
    assert _safety_rate([_result(9.0)], has_catalytic_sites=False) is None


def test_no_proposals_means_no_rate_not_zero():
    assert _safety_rate([]) is None


def test_a_proposal_that_could_not_be_measured_counts_as_unsafe_not_absent():
    # Dropping the unmeasured one would give 100.0 and flatter the model by hiding exactly the case it got wrong.
    assert _safety_rate([_result(8.0), _result(None)]) == 50.0


def test_safe_means_more_than_6_angstroms_and_no_interface_contacts():
    results = [_result(8.0), _result(6.0), _result(8.0, contacts=None)]
    assert _safety_rate(results) == 33.3  # exactly 6.0 is not clear of the site, and unknown contacts are not zero


def test_a_result_with_no_metrics_at_all_is_unsafe():
    assert _safety_rate([{"interface_contacts": 0}, _result(8.0)]) == 50.0


def test_the_pass_rate_is_none_for_no_proposals_and_zero_when_all_are_rejected():
    assert _pass_rate([]) is None
    assert _pass_rate([{"status": "REJECTED"}]) == 0.0


def test_the_pass_rate_counts_passed_over_every_proposal():
    assert _pass_rate([{"status": "PASSED"}, {"status": "REJECTED"}, {"status": "REJECTED"}]) == 33.3
