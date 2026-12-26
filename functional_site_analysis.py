"""Functional-site intelligence for the Syntheos stability benchmark.

Phase 1 (Benchmark Phase 1): evidence-traceable catalytic-site / ligand-binding
site annotation, heavy-atom contact geometry, and an independent functional-risk
assessment per candidate. No docking, affinity prediction, or mutant modeling.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

# Water / common crystallization & buffer artifacts. Metals are deliberately NOT
# excluded (they may be cofactors).
WATER_RESIDUES = {"HOH", "WAT", "H2O", "DOD"}
BUFFER_RESIDUES = {
    "GOL", "EDO", "PEG", "PGE", "TRS", "TRIS", "ACE", "ACT", "FMT", "FOR",
    "SO4", "PO4", "NO3", "CL", "NA", "K", "CA",  # note: CA as ion, not residue
    "MG", "ZN", "MN", "FE", "CU", "NI", "CO",  # metals kept separately below
}
# Metals are treated as potential cofactors, never auto-excluded.
METAL_RESIDUES = {
    "ZN", "MG", "MN", "FE", "CU", "NI", "CO", "CA", "NA", "K", "CL",
    "CD", "HG", "PB", "SR", "BA",
}

DEFAULT_LIGAND_CONTACT_CUTOFF_A = 4.0
DEFAULT_PROXIMITY_WARNING_CUTOFF_A = 6.0
DEFAULT_FUNCTIONAL_SITE_PROXIMITY_A = 6.0


@dataclass
class FunctionalSite:
    residue_number: int
    chain_id: str
    insertion_code: str = ""
    resname: str = ""
    source: str = "user"          # user | curated | predicted
    evidence_level: str = "USER_DEFINED"  # CURATED | OBSERVED_STRUCTURE | PREDICTED | USER_DEFINED | UNAVAILABLE
    annotation_type: str = "protected"    # catalytic | binding | pocket | protected
    reference: Optional[str] = None
    url: Optional[str] = None
    retrieved_at: Optional[str] = None

    def key(self) -> Tuple[str, int, str]:
        return (self.chain_id, self.residue_number, self.insertion_code)


@dataclass
class Ligand:
    resname: str
    chain_id: str
    residue_number: int
    insertion_code: str = ""
    is_metal: bool = False
    category: str = "unknown_ligand"  # metal | unknown_ligand (cofactor/substrate/inhibitor are not told apart)
    atom_count: int = 0

    def key(self) -> Tuple[str, int, str]:
        return (self.chain_id, self.residue_number, self.insertion_code)


@dataclass
class FunctionalSiteAnalysis:
    schema_version: str = "1.0"
    structure: Dict[str, Any] = field(default_factory=dict)
    sites: List[Dict[str, Any]] = field(default_factory=list)
    ligands: List[Dict[str, Any]] = field(default_factory=list)
    pockets: List[Dict[str, Any]] = field(default_factory=list)
    status: str = "COMPLETE"
    warnings: List[str] = field(default_factory=list)
    methods: Dict[str, Any] = field(default_factory=lambda: {
        "geometry": "heavy_atom_min_distance",
        "distance_unit": "angstrom",
    })

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class FunctionalSiteAssessment:
    decision: str = "NO_FLAG"  # BLOCK | REVIEW | NO_FLAG | UNKNOWN
    findings: List[Dict[str, Any]] = field(default_factory=list)
    nearest_functional_site_distance_A: Optional[float] = None
    nearest_ligand_distance_A: Optional[float] = None
    nearest_functional_site: Optional[Dict[str, Any]] = None
    nearest_ligand: Optional[Dict[str, Any]] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def _safe_float(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def build_protected_sites(protected_residue_numbers, chain_id) -> List[FunctionalSite]:
    """Wrap researcher-supplied protected residues as USER_DEFINED sites."""
    out = []
    for rn in protected_residue_numbers or []:
        try:
            num = int(rn)
        except (TypeError, ValueError):
            continue
        out.append(FunctionalSite(
            residue_number=num,
            chain_id=chain_id,
            source="user",
            evidence_level="USER_DEFINED",
            annotation_type="protected",
            reference="researcher-supplied protected site",
        ))
    return out


def parse_ligands(structure, water_residues=WATER_RESIDUES,
                  buffer_residues=BUFFER_RESIDUES) -> Tuple[List[Ligand], List[str]]:
    """Parse non-polymer HETATM ligands from every chain of a BioPython structure.

    Returns (ligands, warnings). Metals are retained (potential cofactors).
    Water and common buffer/crystallization artifacts are excluded. Every chain is read because a cofactor
    on a neighbouring chain can sit in the pocket of the chain a run names; each ligand keeps its own chain_id.
    """
    warnings = []
    ligands = []
    seen = set()
    try:
        model = structure[0]
    except Exception:
        warnings.append("structure has no models")
        return ligands, warnings

    for chain in model:
        cid = chain.id
        for residue in chain:
            hetflag = residue.id[0]
            if hetflag == " ":
                continue  # polymer residue
            resname = residue.get_resname().strip().upper()
            if resname in water_residues:
                continue
            if resname in buffer_residues and resname not in METAL_RESIDUES:
                # exclude buffers but keep metals
                continue
            key = (cid, residue.id[1], residue.id[2] if len(residue.id) > 2 else "")
            if key in seen:
                continue
            seen.add(key)
            is_metal = resname in METAL_RESIDUES
            category = "metal" if is_metal else "unknown_ligand"
            atom_count = len([a for a in residue])
            ligands.append(Ligand(
                resname=resname,
                chain_id=cid,
                residue_number=residue.id[1],
                insertion_code=(residue.id[2].strip() if len(residue.id) > 2 else ""),
                is_metal=is_metal,
                category=category,
                atom_count=atom_count,
            ))
    if not ligands:
        warnings.append("NO_LIGAND_IN_STRUCTURE")
    return ligands, warnings


def heavy_atoms(residue):
    return [a for a in residue if a.element != "H" and a.get_name() not in ("H",)]


def min_heavy_atom_distance(residue_a, residue_b) -> Optional[float]:
    atoms_a = heavy_atoms(residue_a)
    atoms_b = heavy_atoms(residue_b)
    if not atoms_a or not atoms_b:
        return None
    best = None
    for a in atoms_a:
        for b in atoms_b:
            diff = a.coord - b.coord
            d = math.sqrt(float(diff[0] ** 2 + diff[1] ** 2 + diff[2] ** 2))
            if best is None or d < best:
                best = d
    return _safe_float(best)


def contact_count(residue_a, residue_b_or_atoms, cutoff=4.0) -> int:
    """Count distinct atom pairs within cutoff between two residues."""
    atoms_a = heavy_atoms(residue_a) if hasattr(residue_a, "get_atoms") else list(residue_a)
    atoms_b = heavy_atoms(residue_b_or_atoms) if hasattr(residue_b_or_atoms, "get_atoms") else list(residue_b_or_atoms)
    n = 0
    for a in atoms_a:
        for b in atoms_b:
            diff = a.coord - b.coord
            d = math.sqrt(float(diff[0] ** 2 + diff[1] ** 2 + diff[2] ** 2))
            if d <= cutoff:
                n += 1
    return n


def find_ligand_residue(structure, ligand):
    """The HETATM residue a Ligand was parsed from. find_residue is for polymer residues only (hetflag " "), so it
    can never return one: it must not be used for a ligand, or the ligand is silently never measured."""
    try:
        for residue in structure[0][ligand.chain_id]:
            if (residue.id[0] != " " and residue.id[1] == ligand.residue_number
                    and residue.id[2].strip() == (ligand.insertion_code or "").strip()
                    and residue.get_resname().strip().upper() == ligand.resname):
                return residue
    except Exception:
        pass
    return None


def find_residue(structure, chain_id, res_num, insertion_code=""):
    try:
        model = structure[0]
        chain = model[chain_id]
        for residue in chain:
            if residue.id[0] != " ":
                continue
            if residue.id[1] == res_num:
                ic = residue.id[2].strip() if len(residue.id) > 2 else ""
                if ic == (insertion_code or "").strip():
                    return residue
        return None
    except Exception:
        return None


def find_ligand(structure, ligand):
    """Find a HETATM by full chain, number, insertion code and chemical ID."""
    try:
        chain = structure[0][ligand.chain_id]
        for residue in chain:
            if (residue.id[0] != " " and residue.id[1] == ligand.residue_number
                    and residue.id[2].strip() == ligand.insertion_code.strip()
                    and residue.get_resname().strip().upper() == ligand.resname):
                return residue
    except (KeyError, IndexError):
        pass
    return None


def assess_mutation(
    structure,
    chain_id: str,
    res_num: int,
    mut_res3: str,
    sites: List[FunctionalSite],
    ligands: List[Ligand],
    insertion_code: str = "",
    proximity_cutoff: float = DEFAULT_FUNCTIONAL_SITE_PROXIMITY_A,
    ligand_contact_cutoff: float = DEFAULT_LIGAND_CONTACT_CUTOFF_A,
) -> FunctionalSiteAssessment:
    """Independent functional-risk assessment for one mutation."""
    assessment = FunctionalSiteAssessment()
    target = find_residue(structure, chain_id, res_num, insertion_code)
    if target is None:
        assessment.decision = "UNKNOWN"
        assessment.findings.append({
            "type": "INSUFFICIENT_EVIDENCE",
            "reason": f"residue {res_num} not found in chain {chain_id}",
            "evidence_level": "UNAVAILABLE",
            "decision": "UNKNOWN",
        })
        return assessment

    wt_resname = target.get_resname().strip().upper()
    # nearest functional site
    nearest_site_dist = None
    nearest_site = None
    for site in sites:
        if site.chain_id != chain_id:
            continue
        site_res = find_residue(structure, site.chain_id, site.residue_number, site.insertion_code)
        if site_res is None:
            continue
        d = min_heavy_atom_distance(target, site_res)
        if d is None:
            continue
        if nearest_site_dist is None or d < nearest_site_dist:
            nearest_site_dist = d
            nearest_site = site
    assessment.nearest_functional_site_distance_A = _safe_float(nearest_site_dist)
    if nearest_site is not None:
        assessment.nearest_functional_site = {
            "chain_id": nearest_site.chain_id,
            "residue_number": nearest_site.residue_number,
            "insertion_code": nearest_site.insertion_code,
            "source": nearest_site.source,
            "evidence_level": nearest_site.evidence_level,
        }

    # direct substitution of a protected/curated site?
    is_protected_direct = any(
        s.source != "predicted" and s.annotation_type in ("protected", "catalytic")
        and s.chain_id == chain_id and s.residue_number == res_num
        and (s.insertion_code or "").strip() == (insertion_code or "").strip()
        for s in sites
    )
    if is_protected_direct:
        site = next(s for s in sites if s.source != "predicted" and s.annotation_type in ("protected", "catalytic")
                    and s.chain_id == chain_id and s.residue_number == res_num
                    and (s.insertion_code or "").strip() == (insertion_code or "").strip())
        assessment.findings.append({
            "type": "PROTECTED_SITE_MUTATION",
            "reason": f"direct substitution of {site.annotation_type} residue {wt_resname}{res_num}",
            "evidence_level": site.evidence_level,
            "decision": "BLOCK",
            "source": site.source,
        })
        assessment.decision = "BLOCK"

    # ligand contacts
    nearest_ligand_dist = None
    nearest_ligand = None
    for lig in ligands:
        lig_res = find_ligand_residue(structure, lig)
        if lig_res is None:
            continue
        d = min_heavy_atom_distance(target, lig_res)
        if d is None:
            continue
        if nearest_ligand_dist is None or d < nearest_ligand_dist:
            nearest_ligand_dist = d
            nearest_ligand = lig
        if d <= ligand_contact_cutoff:
            assessment.findings.append({
                "type": "DIRECT_LIGAND_CONTACT",
                "reason": f"target residue contacts {lig.resname} {lig.residue_number} ({lig.category}) at {round(d, 2)} A",
                "evidence_level": "OBSERVED_STRUCTURE",
                "decision": "REVIEW",
                "ligand": {"resname": lig.resname, "chain_id": lig.chain_id,
                           "residue_number": lig.residue_number, "category": lig.category},
                "distance_A": _safe_float(d),
            })
    assessment.nearest_ligand_distance_A = _safe_float(nearest_ligand_dist)
    if nearest_ligand is not None:
        assessment.nearest_ligand = {
            "resname": nearest_ligand.resname,
            "chain_id": nearest_ligand.chain_id,
            "residue_number": nearest_ligand.residue_number,
            "category": nearest_ligand.category,
        }

    # proximity to functional site (non-direct)
    if (not is_protected_direct) and nearest_site_dist is not None and nearest_site_dist <= proximity_cutoff:
        assessment.findings.append({
            "type": "NEAR_FUNCTIONAL_SITE",
            "reason": f"within {round(nearest_site_dist, 2)} A of {nearest_site.annotation_type} residue "
                      f"{nearest_site.residue_number} (source={nearest_site.source})",
            "evidence_level": nearest_site.evidence_level,
            "decision": "REVIEW",
            "distance_A": _safe_float(nearest_site_dist),
        })

    # if no findings at all
    if not assessment.findings:
        if not sites and not ligands:
            assessment.findings.append({
                "type": "INSUFFICIENT_EVIDENCE",
                "reason": "no functional sites or ligands identified in structure",
                "evidence_level": "UNAVAILABLE",
                "decision": "UNKNOWN",
            })
            assessment.decision = "UNKNOWN"
        else:
            assessment.findings.append({
                "type": "NO_DETECTED_FUNCTIONAL_RISK",
                "reason": "no identified risk within available evidence",
                "evidence_level": "OBSERVED_STRUCTURE" if ligands else "UNAVAILABLE",
                "decision": "NO_FLAG",
            })
            if assessment.decision not in ("BLOCK",):
                assessment.decision = "NO_FLAG"

    # reconcile decision precedence: BLOCK > REVIEW > NO_FLAG > UNKNOWN
    decisions = [f.get("decision") for f in assessment.findings]
    if "BLOCK" in decisions:
        assessment.decision = "BLOCK"
    elif "REVIEW" in decisions:
        assessment.decision = "REVIEW"
    elif "UNKNOWN" in decisions and not any(d in ("NO_FLAG",) for d in decisions):
        assessment.decision = "UNKNOWN"
    elif "NO_FLAG" in decisions:
        assessment.decision = "NO_FLAG"
    return assessment


def analyze_structure(
    structure,
    chain_id: str,
    pdb_id: Optional[str] = None,
    protected_sites: Optional[Sequence[int]] = None,
    curated_sites: Optional[Sequence[FunctionalSite]] = None,
) -> FunctionalSiteAnalysis:
    """Top-level per-structure analysis: sites + ligands, run once per protein."""
    analysis = FunctionalSiteAnalysis()
    analysis.structure = {
        "pdb_id": pdb_id,
        "chain_id": chain_id,
        "source": "RCSB_PDB",
    }
    analysis.structure["model_number"] = getattr(structure[0], "serial_num", 0)
    sites: List[FunctionalSite] = []
    sites.extend(build_protected_sites(protected_sites or [], chain_id))
    if curated_sites:
        sites.extend(list(curated_sites))

    ligands, lwarnings = parse_ligands(structure)
    analysis.warnings.extend(lwarnings)

    # dedupe sites by key
    seen = set()
    uniq_sites = []
    for s in sites:
        if s.key() in seen:
            continue
        seen.add(s.key())
        uniq_sites.append(s)
    sites = uniq_sites

    analysis.sites = [asdict(s) for s in sites]
    analysis.ligands = [asdict(l) for l in ligands]
    analysis.pockets = []
    if not sites and not ligands:
        analysis.warnings.append("NO_ANNOTATED_FUNCTIONAL_SITES")
    return analysis
