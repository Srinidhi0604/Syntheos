import json
import os
import threading

import numpy as np
import freesasa
from Bio.Align import substitution_matrices
from Bio.PDB import NeighborSearch, PDBParser
from Bio.PDB.vectors import calc_dihedral

import esm_scorer

BLOSUM62 = substitution_matrices.load("BLOSUM62")

AA_VOLUME = {
    "GLY": 60.1, "ALA": 88.6, "SER": 89.0, "CYS": 108.5, "ASP": 111.1,
    "PRO": 112.7, "ASN": 114.1, "THR": 116.1, "GLU": 138.4, "VAL": 140.0,
    "GLN": 143.8, "HIS": 153.2, "MET": 162.9, "ILE": 166.7, "LEU": 166.7,
    "LYS": 168.6, "ARG": 173.4, "PHE": 189.9, "TYR": 193.6, "TRP": 227.8,
}
THREE_TO_ONE = {
    "ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C",
    "GLN": "Q", "GLU": "E", "GLY": "G", "HIS": "H", "ILE": "I",
    "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P",
    "SER": "S", "THR": "T", "TRP": "W", "TYR": "Y", "VAL": "V",
}
CHARGED_OR_POLAR = {"ASP", "GLU", "LYS", "ARG", "HIS", "ASN", "GLN"}
HYDROPHOBIC = {"VAL", "ILE", "LEU", "MET", "PHE", "TRP", "TYR"}
POSITIVE_RESIDUES = {"LYS", "ARG", "HIS"}
NEGATIVE_RESIDUES = {"ASP", "GLU"}
HELIX_BREAKERS = {"PRO", "GLY"}
BETA_BRANCHED = {"VAL", "ILE", "THR"}
MAX_SASA = {
    "ALA": 129.0, "ARG": 274.0, "ASN": 195.0, "ASP": 193.0, "CYS": 167.0,
    "GLN": 225.0, "GLU": 223.0, "GLY": 104.0, "HIS": 224.0, "ILE": 197.0,
    "LEU": 201.0, "LYS": 236.0, "MET": 224.0, "PHE": 240.0, "PRO": 159.0,
    "SER": 155.0, "THR": 172.0, "TRP": 285.0, "TYR": 263.0, "VAL": 174.0,
}
KYTE_DOOLITTLE = {
    "ALA": 1.8, "ARG": -4.5, "ASN": -3.5, "ASP": -3.5, "CYS": 2.5,
    "GLN": -3.5, "GLU": -3.5, "GLY": -0.4, "HIS": -3.2, "ILE": 4.5,
    "LEU": 3.8, "LYS": -3.9, "MET": 1.9, "PHE": 2.8, "PRO": -1.6,
    "SER": -0.8, "THR": -0.7, "TRP": -0.9, "TYR": -1.3, "VAL": 4.2,
}


def delta_volume(wt_res3, mut_res3):
    return AA_VOLUME.get(mut_res3, 140.0) - AA_VOLUME.get(wt_res3, 140.0)


def charge_of(res3):
    if res3 in POSITIVE_RESIDUES:
        return 1
    if res3 in NEGATIVE_RESIDUES:
        return -1
    return 0


# Weights for composite_score_100. A metric at 0.0 is computed and reported but does NOT affect the composite (the ranking uses fitted_prediction below).
# Ranges the engine can produce: ddG about -3..+3 kcal/mol, blosum62 -4..+11, predicted_dTm_C -1.5..+3.3,
# salt_bridge_delta -1/0/+1, solubility_score 0..100 (usually 100, lower only when a hydrophobic residue is exposed).
# COMPOSITE_BASE is set so a neutral candidate (ddG 0, blosum62 0, dTm 0, no salt-bridge change, solubility 100,
# compatible secondary structure) scores 70, as it did before dTm, salt bridges and solubility were weighted.
# active_site_clearance_A is deliberately 0.0: it is a gate (PASSED/REJECTED in pipeline.py), not a score.
COMPOSITE_BASE = 60
COMPOSITE_WEIGHTS = {
    "ddG_kcal_mol": -15.0,
    "blosum62_score": 4.0,
    "predicted_dTm_C": 2.0,
    "salt_bridge_delta": 1.5,
    "solubility_score": 0.1,
    "active_site_clearance_A": 0.0,
    # esm_llr is reported, never scored. It is the one metric here with measured
    # predictive power (against 669 experimental ddG values; see validation/out/scoreboard.json),
    # where every weighted metric below scores at chance, but these weights were picked
    # by hand and never fit, so a weight for it would be invented too. See
    # validation/RESULTS.md before changing any number in this table.
    "esm_llr": 0.0,
}
# Flat deductions for a False boolean metric.
COMPOSITE_PENALTIES = {"secondary_structure_compatible": 5.0}


def composite_score(metrics):
    value = COMPOSITE_BASE
    for name, weight in COMPOSITE_WEIGHTS.items():
        if weight == 0.0:
            continue
        measured = metrics.get(name)
        if measured is None:
            continue
        value += float(measured) * weight
    for name, penalty in COMPOSITE_PENALTIES.items():
        if metrics.get(name) is False:
            value -= penalty
    return int(min(100, max(0, value)))


# The ranking model: linear on the nine geometry features plus ESM-2, fit on de-duplicated Tsuboyama by
# validation/fit_model.py. It replaces composite_score as the ranking key because the composite ranks at chance. How well
# each does, measured on S669, is in the model file and in validation/out: do not restate a figure here.
STABILITY_MODEL_PATH = os.environ.get(
    "SYNTHEOS_STABILITY_MODEL",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "stability-linear.json"),
)
_MODEL_LOCK = threading.Lock()
_MODEL = {"tried": False, "model": None, "error": None}


def stability_model():
    """The fitted weights, loaded once; None (with the reason in _MODEL["error"]) when the file is missing or malformed."""
    if _MODEL["tried"]:
        return _MODEL["model"]
    with _MODEL_LOCK:
        if _MODEL["tried"]:
            return _MODEL["model"]
        _MODEL["tried"] = True
        try:
            m = json.load(open(STABILITY_MODEL_PATH))
            n = len(m["feature_names"])
            for key in ("mu", "sd", "beta"):
                if len(m[key]) != n:
                    raise ValueError(f"{key} has {len(m[key])} values for {n} features")
            float(m["intercept"])
            float(m["recalibration"]["slope"]), float(m["recalibration"]["intercept"])
            for key in ("holdout_spearman", "holdout_ci95", "dataset", "evaluated_on", "typical_error_kcal",
                        "mean_guess_error_kcal", "composite_spearman", "weights_id"):
                m[key]
            _MODEL["model"] = m
        except (OSError, ValueError, KeyError, TypeError) as exc:
            _MODEL["error"] = f"stability model unavailable ({type(exc).__name__}: {exc})"
    return _MODEL["model"]


def fitted_prediction(metrics, diagnostics):
    """Predicted ddG in kcal/mol, on S669's scale (negative = destabilizing, higher = more stabilizing), or None.

    The linear fit is recalibrated by the two numbers in the model file so the value is in S669's units. That keeps the
    order and fixes the scale; it is still only as good as the typical error the file reports beside it.

    None, never a guess, when the model file is missing or when ESM-2 gave no score: the model was fit with that
    feature present, so filling it with zero would be an invented number."""
    model = stability_model()
    if model is None or metrics.get("esm_llr") is None:
        return None
    row = {
        "ddG_kcal_mol": metrics["ddG_kcal_mol"], "predicted_dTm_C": metrics["predicted_dTm_C"],
        "salt_bridge_delta": metrics["salt_bridge_delta"], "solubility_score": metrics["solubility_score"],
        "blosum62_score": metrics["blosum62_score"],
        "ss_compatible": 1.0 if metrics["secondary_structure_compatible"] else 0.0,
        "rsa": diagnostics["rsa"] or 0.0, "neighbor_count": diagnostics["neighbor_count"],
        "delta_vol_A3": diagnostics["delta_vol_A3"], "esm_llr": metrics["esm_llr"],
    }
    x = np.array([float(row[name]) for name in model["feature_names"]])
    z = (x - np.array(model["mu"])) / np.array(model["sd"])
    raw = float(z @ np.array(model["beta"]) + model["intercept"])
    return round(model["recalibration"]["slope"] * raw + model["recalibration"]["intercept"], 2)


def prediction_model_info():
    """What a reader needs to judge a predicted ddG: how it was made and how well it did out of sample."""
    m = stability_model()
    if m is None:
        return None
    return {
        "name": "linear geometry + ESM-2",
        "dataset": m["dataset"],
        "evaluated_on": m["evaluated_on"],
        "weights_id": m["weights_id"],  # a saved report records which weights ranked it
        "holdout_spearman": m["holdout_spearman"],
        "holdout_ci95": m["holdout_ci95"],
        "typical_error_kcal": m["typical_error_kcal"],
        "mean_guess_error_kcal": m["mean_guess_error_kcal"],
        "composite_spearman": m["composite_spearman"],
        "n_variants": m["n_variants"],
        "convention": "negative = destabilizing; higher = more stabilizing",
    }


class StabilityBenchmarkEngine:
    def __init__(self, pdb_path):
        self.parser = PDBParser(QUIET=True)
        self.structure = self.parser.get_structure("protein", pdb_path)
        self.model = self.structure[0]
        self.atoms = [a for a in self.model.get_atoms() if a.parent.id[0] == " "]
        self.ns = NeighborSearch(self.atoms)
        fs_struct = freesasa.Structure(pdb_path)
        self.residue_areas = freesasa.calc(fs_struct).residueAreas()
        self._ss_map = self._build_secondary_structure_map()
        self._chain_sequences = {}

    def _build_secondary_structure_map(self):
        ss_map = {}
        for chain in self.model:
            residues = [r for r in chain if r.id[0] == " " and {"N", "CA", "C"} <= {a.get_name() for a in r}]
            for index, residue in enumerate(residues):
                phi, psi = None, None
                if index > 0:
                    previous = residues[index - 1]
                    if "C" in previous:
                        phi = float(np.degrees(calc_dihedral(
                            previous["C"].get_vector(),
                            residue["N"].get_vector(),
                            residue["CA"].get_vector(),
                            residue["C"].get_vector(),
                        )))
                if index + 1 < len(residues):
                    following = residues[index + 1]
                    if "N" in following:
                        psi = float(np.degrees(calc_dihedral(
                            residue["N"].get_vector(),
                            residue["CA"].get_vector(),
                            residue["C"].get_vector(),
                            following["N"].get_vector(),
                        )))
                ss_map[(chain.id, residue.id[1])] = (phi, psi, self._classify(phi, psi))
        return ss_map

    @staticmethod
    def _classify(phi, psi):
        if phi is None or psi is None:
            return "C"
        if -90 <= phi <= -30 and -70 <= psi <= -10:
            return "H"
        if -180 <= phi <= -90 and 60 <= psi <= 180:
            return "E"
        return "C"

    def chain_sequence(self, chain_id):
        """(one-letter sequence, residue keys) for the residues present in a chain.

        Built from ATOM records, so unresolved residues are simply absent and the
        sequence index of a residue is its position in this list, not its PDB
        number. A key is (PDB number, insertion code), because 52 and 52A are two
        residues; callers map through the keys, and address a residue by (number, "")
        as chain[number] does.
        """
        if chain_id not in self._chain_sequences:
            letters, numbers = [], []
            for residue in self.model[chain_id]:
                if residue.id[0] == " " and residue.get_resname() in THREE_TO_ONE:
                    letters.append(THREE_TO_ONE[residue.get_resname()])
                    numbers.append((residue.id[1], residue.id[2].strip()))
            self._chain_sequences[chain_id] = ("".join(letters), numbers)
        return self._chain_sequences[chain_id]

    def benchmark_esm(self, chain_id, res_num, wt_res3, mut_res3):
        """ESM-2 log-likelihood ratio at the site, or None when unavailable."""
        if wt_res3 not in THREE_TO_ONE or mut_res3 not in THREE_TO_ONE:
            return None
        sequence, keys = self.chain_sequence(chain_id)
        if (res_num, "") not in keys:
            return None
        return esm_scorer.score_mutation(
            sequence,
            keys.index((res_num, "")) + 1,
            THREE_TO_ONE[wt_res3],
            THREE_TO_ONE[mut_res3],
        )

    def residue(self, chain_id, res_num):
        return self.model[chain_id][res_num]

    def rsa(self, chain_id, res_num, res3):
        chain_areas = self.residue_areas.get(chain_id)
        if not chain_areas:
            return None
        area = chain_areas.get(str(res_num))
        if area is None:
            return None
        return area.total / MAX_SASA.get(res3, 180.0)

    def neighbor_count(self, residue, radius=4.5):
        center = residue["CB"] if "CB" in residue else residue["CA"]
        return len([a for a in self.ns.search(center.coord, radius) if a.get_parent() is not residue])

    def side_chain_centroid(self, residue):
        coords = [a.coord for a in residue if a.get_name() not in ("N", "CA", "C", "O")]
        if not coords:
            coords = [residue["CA"].coord]
        return np.mean(coords, axis=0)

    def interface_contacts(self, chain_id, res_num, radius=4.5):
        residue = self.model[chain_id][res_num]
        contacts = set()
        for atom in residue:
            for other in self.ns.search(atom.coord, radius):
                parent = other.get_parent()
                if parent is residue:
                    continue
                other_chain = parent.get_parent()
                if other_chain.id != chain_id:
                    contacts.add((other_chain.id, parent.id[1]))
        return len(contacts)

    def benchmark_ddg(self, residue, rsa, mut_res3):
        wt_res3 = residue.get_resname()
        dv = delta_volume(wt_res3, mut_res3)
        # Unknown solvent exposure. Two conventions coexist on purpose, so published benchmark numbers do not move:
        #  - ddG here returns 0.0 (no evidence, so no predicted change);
        #  - the Tm / aggregation / stability scores below treat unknown RSA as 0.0 (fully buried), the cautious assumption for a destabilising change.
        #  - pipeline.py (the design loop) does neither: it rejects the proposal with a stated reason, because a design must not be scored on a guess.
        # If you change one, change the others and re-run the benchmarks before publishing numbers.
        if rsa is None:
            return 0.0
        if rsa < 0.25:
            if mut_res3 in HYDROPHOBIC and 0 < dv <= 35:
                return -1.1
            if mut_res3 in CHARGED_OR_POLAR:
                return 2.8
            return 0.0
        if rsa >= 0.35 and mut_res3 in CHARGED_OR_POLAR:
            return -0.7
        return 0.0

    def benchmark_tm(self, residue, rsa, mut_res3):
        wt_res3 = residue.get_resname()
        dv = delta_volume(wt_res3, mut_res3)
        rsa = rsa if rsa is not None else 0.0
        neighbors = self.neighbor_count(residue)
        delta_tm = 0.0
        if wt_res3 == "GLY" and rsa > 0.35 and mut_res3 in {"ALA", "PRO"}:
            delta_tm += 1.8
        if mut_res3 in HYDROPHOBIC and rsa < 0.35 and 0 < dv <= 35:
            density = min(1.0, neighbors / 12.0)
            packing = 0.5 + density * (dv / 35.0)
            delta_tm += min(1.5, max(0.5, packing))
        if 12 <= neighbors < 15 and dv > 35:
            delta_tm -= 1.5
        return round(delta_tm, 2)

    def benchmark_salt_bridge(self, residue, rsa, mut_res3):
        wt_res3 = residue.get_resname()
        wt_charge = charge_of(wt_res3)
        mut_charge = charge_of(mut_res3)
        rsa = rsa if rsa is not None else 0.0
        centroid = self.side_chain_centroid(residue)

        def charged_neighbors(radius, target_charge):
            found = set()
            for atom in self.ns.search(centroid, radius):
                parent = atom.get_parent()
                if parent is residue or parent.id[0] != " ":
                    continue
                if charge_of(parent.get_resname()) == target_charge:
                    found.add((parent.get_parent().id, parent.id[1]))
            return found

        if wt_charge == 0 and mut_charge != 0 and rsa > 0.25:
            if charged_neighbors(4.5, -mut_charge):
                return 1
            return 0

        if wt_charge != 0 and mut_charge != wt_charge and charged_neighbors(4.0, -wt_charge):
            return -1
        return 0

    def benchmark_solubility(self, residue, rsa, mut_res3):
        wt_res3 = residue.get_resname()
        rsa = rsa if rsa is not None else 0.0
        hydrophobic_shift = KYTE_DOOLITTLE.get(mut_res3, 0.0) - KYTE_DOOLITTLE.get(wt_res3, 0.0)
        risk = max(0.0, rsa * hydrophobic_shift)
        score = 100.0 - risk * 50.0
        return int(round(min(100.0, max(0.0, score))))

    def benchmark_evolution(self, residue, mut_res3):
        wt_res3 = residue.get_resname()
        wt_1 = THREE_TO_ONE.get(wt_res3, "X")
        mut_1 = THREE_TO_ONE.get(mut_res3, "X")
        blosum62_score = int(BLOSUM62[wt_1][mut_1])
        phi, psi, ss_type = self._ss_map.get((residue.get_parent().id, residue.id[1]), (None, None, "C"))
        compatible = not (ss_type == "H" and mut_res3 in HELIX_BREAKERS)
        return {
            "blosum62_score": blosum62_score,
            "secondary_structure": ss_type,
            "secondary_structure_compatible": bool(compatible),
            "conservative_swap": blosum62_score >= 0,
            "caution_flag": blosum62_score <= -2,
            "beta_sheet_reward": ss_type == "E" and mut_res3 in BETA_BRANCHED,
            "phi_deg": None if phi is None else round(phi, 1),
            "psi_deg": None if psi is None else round(psi, 1),
        }

    def score(self, chain_id, res_num, mut_res3, active_site_dist_A=None):
        residue = self.residue(chain_id, res_num)
        wt_res3 = residue.get_resname()
        rsa = self.rsa(chain_id, res_num, wt_res3)
        ddg = self.benchmark_ddg(residue, rsa, mut_res3)
        delta_tm = self.benchmark_tm(residue, rsa, mut_res3)
        salt_bridge = self.benchmark_salt_bridge(residue, rsa, mut_res3)
        solubility = self.benchmark_solubility(residue, rsa, mut_res3)
        evolution = self.benchmark_evolution(residue, mut_res3)
        neighbors = self.neighbor_count(residue)
        dv = delta_volume(wt_res3, mut_res3)
        metrics = {
            "ddG_kcal_mol": round(ddg, 2),
            "predicted_dTm_C": delta_tm,
            "salt_bridge_delta": int(salt_bridge),
            "solubility_score": solubility,
            "blosum62_score": evolution["blosum62_score"],
            "secondary_structure_compatible": evolution["secondary_structure_compatible"],
            "active_site_clearance_A": None if active_site_dist_A is None else round(float(active_site_dist_A), 1),
            "esm_llr": self.benchmark_esm(chain_id, res_num, wt_res3, mut_res3),
        }
        diagnostics = {
            "rsa": None if rsa is None else round(rsa, 2),
            "neighbor_count": neighbors,
            "delta_vol_A3": round(dv, 1),
            "secondary_structure": evolution["secondary_structure"],
            "conservative_swap": evolution["conservative_swap"],
            "caution_flag": evolution["caution_flag"],
            "beta_sheet_reward": evolution["beta_sheet_reward"],
            "phi_deg": evolution["phi_deg"],
            "psi_deg": evolution["psi_deg"],
        }
        predicted = fitted_prediction(metrics, diagnostics)
        return {
            "mutation": f"{wt_res3}{res_num}->{mut_res3}",
            "chain": chain_id,
            "res_num": res_num,
            "wt_res3": wt_res3,
            "mut_res3": mut_res3,
            "metrics": metrics,
            # Kept for saved runs and the Chance Line, which shows it is at chance. The ranking uses predicted_ddg_kcal_mol.
            "composite_score_100": composite_score(metrics),
            "predicted_ddg_kcal_mol": predicted,
            "prediction_model": None if predicted is None else prediction_model_info(),
            "diagnostics": diagnostics,
        }
