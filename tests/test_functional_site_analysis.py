"""Offline: every structure here is a committed file under static/data/pdb, so the suite needs no network."""
import os

from Bio.PDB import PDBParser

from functional_site_analysis import (
    analyze_structure,
    assess_mutation,
    FunctionalSite,
    parse_ligands,
)

PDB_DIR = os.path.join(os.path.dirname(__file__), "..", "src", "main", "resources", "static", "data", "pdb")


def _fetch(pdb_id):
    return os.path.join(PDB_DIR, pdb_id + ".pdb")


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
    p = _fetch("4INS")
    struct = PDBParser(QUIET=True).get_structure("p", p)
    ligands, warnings = parse_ligands(struct)
    # no water
    for lg in ligands:
        assert lg.resname not in {"HOH", "WAT"}
    # 4INS has a zinc on each of chains B and D, and none on the chain a design run would name (A)
    assert sorted((lg.resname, lg.chain_id) for lg in ligands if lg.is_metal) == [("ZN", "B"), ("ZN", "D")]


def test_a_design_run_sees_ligands_on_every_chain_of_the_model():
    # A run names one chain, but a cofactor on its neighbour can sit in the same pocket: insulin's zincs are on B and D.
    struct = PDBParser(QUIET=True).get_structure("p", _fetch("4INS"))
    analysis = analyze_structure(struct, "A", "4INS", [])
    assert sorted((lg["resname"], lg["chain_id"]) for lg in analysis.ligands) == [("ZN", "B"), ("ZN", "D")]


def _myoglobin():
    struct = PDBParser(QUIET=True).get_structure("p", _fetch("1MBN"))
    return struct, parse_ligands(struct)[0]


def test_a_residue_touching_the_heme_is_flagged_for_review():
    # The heme is parsed as a ligand but used to be unfindable, so the check reported "no detected risk" for it.
    struct, ligands = _myoglobin()
    assert any(lg.resname == "HEM" for lg in ligands)
    assessment = assess_mutation(struct, "A", 93, "ALA", [], ligands)  # His93 coordinates the iron, 2.19 A
    assert assessment.decision == "REVIEW"
    assert any(f["type"] == "DIRECT_LIGAND_CONTACT" and f["ligand"]["resname"] == "HEM" for f in assessment.findings)
    assert abs(assessment.nearest_ligand_distance_A - 2.19) < 0.05, assessment.nearest_ligand_distance_A
    assert assessment.nearest_ligand["resname"] == "HEM"


def test_a_distant_residue_gets_a_real_distance_and_no_contact():
    struct, ligands = _myoglobin()
    assessment = assess_mutation(struct, "A", 121, "ALA", [], ligands)
    assert assessment.nearest_ligand_distance_A is not None and assessment.nearest_ligand_distance_A > 20
    assert not any(f["type"] == "DIRECT_LIGAND_CONTACT" for f in assessment.findings)
    assert assessment.decision == "NO_FLAG"


def test_a_ligand_is_never_confused_with_the_polymer_residue_sharing_its_number():
    # 1MBN's polymer residue 154 is a different molecule from its OH ligand numbered 154.
    struct, ligands = _myoglobin()
    hydroxide = next(lg for lg in ligands if lg.resname == "OH")
    assessment = assess_mutation(struct, "A", 121, "ALA", [], [hydroxide])
    assert assessment.nearest_ligand["resname"] == "OH"


if __name__ == "__main__":
    test_protected_site_direct_substitution_blocks()
    test_no_ligand_state()
    test_ligand_parse_excludes_water()
    test_a_design_run_sees_ligands_on_every_chain_of_the_model()
    test_a_residue_touching_the_heme_is_flagged_for_review()
    test_a_distant_residue_gets_a_real_distance_and_no_contact()
    test_a_ligand_is_never_confused_with_the_polymer_residue_sharing_its_number()
    print("all tests passed")
