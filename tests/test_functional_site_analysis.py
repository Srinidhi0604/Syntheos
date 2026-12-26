import math
import os
import tempfile
import urllib.request

from Bio.PDB import PDBParser

from functional_site_analysis import (
    analyze_structure,
    assess_mutation,
    FunctionalSite,
    parse_ligands,
)


def _fetch(pdb_id):
    tmp = tempfile.mkdtemp()
    p = os.path.join(tmp, pdb_id + ".pdb")
    urllib.request.urlretrieve("https://files.rcsb.org/download/%s.pdb" % pdb_id, p)
    return p


def test_protected_site_direct_substitution_blocks():
    p = _fetch("1UBQ")
    struct = PDBParser(QUIET=True).get_structure("p", p)
    analysis = analyze_structure(struct, "A", "1UBQ", [8, 44, 70])
    sites = [FunctionalSite(**s) for s in analysis.sites]
    asm = assess_mutation(struct, "A", 8, "ALA", sites, [])
    assert asm.decision == "BLOCK"
    assert any(f["type"] == "PROTECTED_SITE_MUTATION" for f in asm.findings)


def test_no_ligand_state():
    p = _fetch("1UBQ")
    struct = PDBParser(QUIET=True).get_structure("p", p)
    analysis = analyze_structure(struct, "A", "1UBQ", [])
    assert "NO_LIGAND_IN_STRUCTURE" in analysis.warnings
    assert analysis.ligands == []


def test_ligand_parse_excludes_water():
    p = _fetch("2CBA")
    struct = PDBParser(QUIET=True).get_structure("p", p)
    ligands, warnings = parse_ligands(struct, "A")
    # no water
    for lg in ligands:
        assert lg.resname not in {"HOH", "WAT"}
    # 2CBA has a zinc cofactor
    metals = [lg for lg in ligands if lg.is_metal]
    assert len(metals) >= 1, "expected a metal cofactor in 2CBA"


if __name__ == "__main__":
    test_protected_site_direct_substitution_blocks()
    test_no_ligand_state()
    test_ligand_parse_excludes_water()
    print("all tests passed")
