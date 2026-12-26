"""What the active-site gate claims must match what it checked. Run: python tools/check-site-gate.py

Biopython and FreeSASA are stubbed, so this needs only numpy and requests (what pipeline.py imports), not the full scientific stack; it exercises
the reporting functions and which sites `fetch_and_prepare` records as absent. Geometry
(LocalPhysicsEngine.evaluate) needs a real structure and is not covered here: run it inside the worker
image, which has every dependency.
"""
import sys
import tempfile
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
align = types.ModuleType("Bio.Align")
align.substitution_matrices = types.SimpleNamespace(load=lambda name: {})
pdb = types.ModuleType("Bio.PDB")
pdb.NeighborSearch = pdb.PDBParser = object
vectors = types.ModuleType("Bio.PDB.vectors")
vectors.Vector, vectors.calc_dihedral = object, lambda *a: 0.0
sys.modules.update({"freesasa": types.ModuleType("freesasa"), "Bio": types.ModuleType("Bio"),
                    "Bio.Align": align, "Bio.PDB": pdb, "Bio.PDB.vectors": vectors})

import pipeline  # noqa: E402
from pipeline import _has_protected_sites, _safety_rate, _site_protection_note  # noqa: E402


# Which sites are absent must be asked of the chain, the way the gate asks it. Bio.PDB reads
# `35 in chain` as `(" ", 35, " ")`, so residue 35A with no plain 35 reaches the residue map but
# never the gate: asking the map would claim protection the gate did not give.
class _Res:
    def __init__(self, rid):
        self.id = rid

    def get_resname(self):
        return "ALA"


class _Chain(list):
    id = "A"

    def __contains__(self, num):
        return (" ", num, " ") in {r.id for r in self}


_model = {"A": _Chain([_Res((" ", 35, "A")), _Res((" ", 52, " "))])}
pipeline.InputProcessor._fetch_pdb = staticmethod(lambda pdb_id, max_attempts=4: "")  # no network: the parser below is stubbed too
pipeline.PDBParser = lambda **k: types.SimpleNamespace(get_structure=lambda *a: [_model])
with tempfile.TemporaryDirectory() as cache:
    _ctx = pipeline.InputProcessor.fetch_and_prepare("1abc", "A", "goal", [35, 52], cache_dir=cache)
assert _ctx["sites_absent"] == [35], _ctx["sites_absent"]
assert _ctx["residue_map"] == {35: "ALA", 52: "ALA"}, _ctx["residue_map"]
assert "35 are not present" in _site_protection_note([35, 52], _ctx["sites_absent"], "A")

# A run that protected nothing says so, instead of reporting an absent distance as a clear one.
assert "protected nothing" in _site_protection_note([], [], "A")
assert _site_protection_note([35, 52], [], "A") == "Protected sites 35, 52 were enforced at 6.0 \u00c5 in chain A."
absent = _site_protection_note([35, 99], [99], "A")
assert absent.startswith("Protected sites 35 ") and "99 are not present in chain A" in absent, absent
assert _site_protection_note([99], [99], "A").startswith("Site(s) 99 are not present"), "no false claim of protection"

# The rate must not apply where there is nothing to protect, and must agree with the gate on interface contacts:
# a result the gate rejects for an interface contact can never count as safe.
clear = {"metrics": {"active_site_dist_A": 9.0}, "interface_contacts": 0}
touching = {"metrics": {"active_site_dist_A": 9.0}, "interface_contacts": 3}
unmeasured = {"metrics": {"active_site_dist_A": None}, "interface_contacts": 0}
assert _safety_rate([clear], False) is None, "no site present in the chain means no rate"
assert _safety_rate([], True) is None
assert _safety_rate([clear, touching], True) == 50.0
assert _safety_rate([clear, unmeasured], True) == 50.0, "unmeasured counts unsafe"
assert _safety_rate([{"metrics": {"active_site_dist_A": 6.0}, "interface_contacts": 0}], True) == 0.0, "6.0 is a breach"

# A list naming only residues the chain lacks protects nothing, so it must not earn a safety rate either.
assert not _has_protected_sites([], []), "no sites supplied"
assert not _has_protected_sites([99], [99]), "every site absent from the chain"
assert _has_protected_sites([35, 99], [99]), "one site present is enough to enforce the gate"
assert _has_protected_sites([35, 52], [])

# The clearance is one constant: the report's wording and the safety rate follow it, so changing the gate cannot leave
# the page saying 6.0 while the check used something else.
_clearance = pipeline.ACTIVE_SITE_CLEARANCE_A
assert _clearance == 6.0
pipeline.ACTIVE_SITE_CLEARANCE_A = 5.0
try:
    assert "at 5.0 \u00c5" in _site_protection_note([35], [], "A"), "the note follows the constant"
    assert "5.0 \u00c5" in _site_protection_note([], [], "A")
    assert _safety_rate([{"metrics": {"active_site_dist_A": 5.5}, "interface_contacts": 0}], True) == 100.0
    assert _safety_rate([{"metrics": {"active_site_dist_A": 5.0}, "interface_contacts": 0}], True) == 0.0
finally:
    pipeline.ACTIVE_SITE_CLEARANCE_A = _clearance

print("site gate reporting checks passed")
