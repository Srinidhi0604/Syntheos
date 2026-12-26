"""Characterization tests for the stability scorecard arithmetic.

These pin what the code does today so that it cannot drift unnoticed. They do NOT say the numbers are
right: scored against 669 experimentally measured variants (S669), the ddG proxy reaches Spearman +0.01
and composite_score_100 reaches -0.06, which is chance, while published tools reach +0.25 to +0.46.
See validation/RESULTS.md. A green run here is a drift alarm, not evidence the scores mean anything.
When someone changes a weight on purpose, change the matching number here in the same commit and say why.
"""
import pytest

from benchmarks import COMPOSITE_BASE, charge_of, composite_score, delta_volume


def test_a_neutral_candidate_scores_70():
    # ddG 0, blosum62 0, dTm 0, no salt-bridge change, solubility 100, compatible structure: 60 + 100 * 0.1.
    metrics = {"ddG_kcal_mol": 0.0, "blosum62_score": 0, "predicted_dTm_C": 0.0, "salt_bridge_delta": 0,
               "solubility_score": 100, "secondary_structure_compatible": True}
    assert COMPOSITE_BASE == 60
    assert composite_score(metrics) == 70


def test_the_score_is_clamped_to_0_and_100():
    assert composite_score({"ddG_kcal_mol": -3.0, "blosum62_score": 11}) == 100  # 60 + 45 + 44 = 149
    assert composite_score({"ddG_kcal_mol": 3.0, "blosum62_score": -4, "solubility_score": 0}) == 0  # 60 - 45 - 16 = -1


def test_an_unmeasured_metric_is_skipped_not_treated_as_zero_or_a_crash():
    assert composite_score({}) == 60
    assert composite_score({"ddG_kcal_mol": None, "solubility_score": None}) == 60


def test_a_false_flag_costs_5_and_a_missing_one_costs_nothing():
    assert composite_score({"solubility_score": 100, "secondary_structure_compatible": False}) == 65
    assert composite_score({"solubility_score": 100, "secondary_structure_compatible": True}) == 70
    assert composite_score({"solubility_score": 100}) == 70


def test_metrics_with_weight_zero_never_move_the_score():
    assert composite_score({"active_site_clearance_A": 99.0, "esm_llr": 5.0}) == 60


def test_the_score_is_truncated_not_rounded():
    assert composite_score({"salt_bridge_delta": 1}) == 61  # 61.5


def test_delta_volume_is_mutant_minus_wild_type():
    assert delta_volume("GLY", "ALA") == pytest.approx(88.6 - 60.1)
    assert delta_volume("TRP", "GLY") == pytest.approx(60.1 - 227.8)


def test_an_unknown_residue_counts_as_140_instead_of_raising():
    assert delta_volume("GLY", "XXX") == pytest.approx(140.0 - 60.1)
    assert delta_volume("XXX", "XXX") == 0.0


def test_charge_of_follows_the_residue_sets():
    assert [charge_of(r) for r in ("LYS", "ARG", "HIS")] == [1, 1, 1]
    assert [charge_of(r) for r in ("ASP", "GLU")] == [-1, -1]
    assert charge_of("ALA") == 0 and charge_of("XXX") == 0
