"""The conservation profile: what a site looks like with homologs, with none, and with a gap."""
import importlib.util
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("conservation", ROOT / "validation/conservation.py")
cons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cons)


def test_a_protein_with_no_homologs_gets_the_background_and_a_zero_neff():
    freq, neff = cons.profile(3, [])
    f = cons.site_features(freq[1], neff[1], "A", "G")
    assert f[3] == 0.0 and f[4] == 0.0 and abs(f[0] - 4.19) < 0.05  # difference 0, no sequences, near-maximal entropy


def test_a_conserved_site_has_low_entropy_and_the_mutant_is_rarer_than_wild_type():
    hits = [(0, "MKL", "MKL"), (0, "MKL", "MKL"), (0, "MKL", "MRL"), (0, "MKL", "MKL")] * 10
    freq, neff = cons.profile(3, hits)
    ent, lo_wt, lo_mut, dlo, n = cons.site_features(freq[1], neff[1], "K", "W")
    assert lo_wt > 0 > lo_mut and dlo < 0 and ent < 3.5 and n > 1


def test_a_gap_in_the_hit_is_not_counted_as_a_residue():
    freq, neff = cons.profile(3, [(0, "MKL", "M-L")] * 5)
    assert neff[1] == 0 and np.allclose(freq[1], cons.BG)
    assert neff[0] > 0


def test_a_hit_that_starts_inside_the_query_lands_on_the_right_columns():
    freq, neff = cons.profile(4, [(2, "KL", "KL")] * 5)
    assert neff[0] == 0 and neff[2] > 0 and neff[3] > 0
