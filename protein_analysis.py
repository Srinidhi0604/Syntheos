"""Versioned, reference-only evidence for design runs.

Legacy benchmark values are deliberately kept outside this contract.
"""
import hashlib
import json
from pathlib import Path

from functional_site_analysis import assess_mutation, find_residue

SCHEMA_VERSION = "2.0"
POLICY_VERSION = "reference-gate-1"


def metric(value, unit, method, structure_ref, *, status=None, evidence_type="reference_geometry", limitations=None):
    return {
        "status": status or ("ok" if value is not None else "unavailable"),
        "value": value, "unit": unit, "method": method, "method_version": "1",
        "parameters": {}, "structure_ref": structure_ref,
        "evidence_type": evidence_type, "limitations": limitations or [],
        "source_refs": [], "residue_refs": [],
    }


def structure_context(ctx):
    path = Path(ctx["pdb_file"])
    return {
        "source": "RCSB_PDB", "pdb_id": ctx["pdb_id"], "chain_id": ctx["chain_id"],
        "coordinate_unit": "angstrom", "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "model_number": 0, "assembly": "asymmetric_unit", "assembly_verified": False,
        "limitations": ["Chain contacts in the asymmetric unit are not verified biological interfaces."],
    }


def candidate_analysis(result, structure, sites, ligands, ref):
    chain, number = result.get("chain"), result.get("res_num")
    identity = {"chain_id": chain, "author_residue_number": number,
                "insertion_code": result.get("insertion_code", ""),
                "wild_type": result.get("wt_res3"), "mutant": result.get("mut_res3")}
    candidate_id = ("invalid:%s:%s" % (result.get("round"), result.get("proposal_index"))
                    if identity["chain_id"] is None or identity["author_residue_number"] is None
                    or identity["mutant"] is None else
                    json.dumps(identity, sort_keys=True, separators=(",", ":")))
    target = find_residue(structure, chain, number, identity["insertion_code"]) if chain and isinstance(number, int) else None
    assessment = result.get("functional_site_assessment") or (assess_mutation(structure, chain, number, identity["mutant"], sites, ligands,
                                  identity["insertion_code"]).to_dict() if target is not None else
                  {"decision": "UNKNOWN", "findings": [{"type": "UNRESOLVED_RESIDUE", "decision": "UNKNOWN"}]})
    distance = assessment.get("nearest_ligand_distance_A")
    return {
        "candidate_id": candidate_id, "mutation_identity": identity,
        "functional_decision": assessment["decision"], "functional_findings": assessment["findings"],
        "interface_decision": "UNKNOWN",
        "interface_findings": [{"type": "ASSEMBLY_UNVERIFIED", "decision": "UNKNOWN",
                                "reason": "Cross-chain contacts are from an unverified asymmetric unit."}],
        "decision": "BLOCK" if result.get("status") == "REJECTED" else assessment["decision"],
        "reason_codes": result.get("reasons", []),
        "metrics": {
            "ligand_distance": metric(distance, "angstrom", "reference_heavy_atom_distance", ref,
                                      limitations=[] if distance is not None else ["No observed ligand distance available."]),
            "active_site_distance": metric(result.get("metrics", {}).get("active_site_dist_A"),
                                           "angstrom", "legacy_reference_site_distance", ref),
            "reference_rsa": metric(result.get("metrics", {}).get("rsa"), "fraction", "freesasa", ref),
            "interface_contacts": metric(result.get("interface_contacts"), "residue contacts",
                                          "asymmetric_unit_cross_chain_4.5A", ref,
                                          status="not_applicable" if result.get("interface_contacts") is None else None,
                                          limitations=["Assembly not verified; contacts may be crystallographic." ]),
        },
        "modeled_findings": [], "provider_status": "not_configured",
    }
