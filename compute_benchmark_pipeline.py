"""Post-screening biophysical benchmark & behavioral analysis pipeline.

Runs after LocalPhysicsEngine's 3D geometry gate and StabilityBenchmarkEngine's
8-metric scoring. Deterministic structural compute (Bio.PDB + numpy) extracts the
exact local micro-environment first, then two Agnes AI stages run in order:

  Stage A - Site Feasibility & Stress Triage   (agnes-sys1-1.0, temp 0.1)
  Stage B - Mechanistic & Behavioral Synthesis (agnes-3.0-pro,   temp 0.2)

Both stages post to the OpenAI-compatible gateway in JSON mode and fail over to
agnes-3.0-flash when their own model tier is unavailable.
"""

import json
import os

import numpy as np
import requests
from Bio.PDB import NeighborSearch, PDBParser

from agnes_judge import agnes_api_key

AGNES_ENDPOINT = os.environ.get("AGNES_ENDPOINT_URL", "https://apihub.agnes-ai.com/v1/chat/completions")
STAGE_A_MODEL = os.environ.get("AGNES_DECISION_MODEL", "agnes-sys1-1.0")
STAGE_B_MODEL = os.environ.get("AGNES_BEHAVIORAL_MODEL", "agnes-3.0-pro")
FALLBACK_MODEL = os.environ.get("AGNES_PIPELINE_FALLBACK_MODEL", "agnes-3.0-flash")

NEGATIVE_RESIDUES = {"ASP", "GLU"}
POSITIVE_RESIDUES = {"LYS", "ARG", "HIS"}
HYDROPHOBIC_RESIDUES = {"VAL", "ILE", "LEU", "MET", "PHE", "TYR", "TRP"}


# Brandes' algorithm below is pure Python, O(residues x contacts). Past this many residues the percentile is not computed and is
# reported as unavailable (None), never as 0.0: Stage A reads a number as a claim about the site.
MAX_CENTRALITY_RESIDUES = 2000


class ComputeBenchmarkPipeline:
    def __init__(self, api_key, pdb_path):
        self.api_key = agnes_api_key(api_key) or ""
        self.url = AGNES_ENDPOINT
        self.parser = PDBParser(QUIET=True)
        self.structure = self.parser.get_structure("target", pdb_path)
        self.model = self.structure[0]
        self._centrality_cache = {}

    def _call_agnes(self, model, prompt, temperature=0.2, fallback_model=FALLBACK_MODEL):
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": temperature,
            "response_format": {"type": "json_object"},
        }
        def ask(name):
            payload["model"] = name
            # A reasoning model thinks before it answers: 35 seconds sent most Stage B calls to the failover. Only the decision model is quick.
            resp = requests.post(self.url, headers=headers, json=payload, timeout=35 if "sys1" in name else 150)
            resp.raise_for_status()
            data = json.loads(resp.json()["choices"][0]["message"]["content"])
            # Recorded, because the prompt tells the model it is the named tier whichever one answers.
            if isinstance(data, dict):
                data["answered_by"] = name
            return data

        try:
            return ask(model)
        except Exception as exc:
            if not fallback_model or fallback_model == model:
                raise
            try:
                return ask(fallback_model)
            except Exception as fallback_exc:
                raise RuntimeError(f"{model}: {exc}; {fallback_model}: {fallback_exc}") from fallback_exc

    def extract_local_microenvironment(self, chain_id, candidate):
        """Exact 10 A neighbor chemistry and +-15 residue B-factors, plus two estimates: a strain formula and a contact-graph betweenness rank."""
        chain = self.model[chain_id]
        res_num = candidate["res_num"]
        center_ca = chain[res_num]["CA"].coord

        neighbors = {"negative": [], "positive": [], "hydrophobic": [], "polar_neutral": []}
        for res in chain:
            if res.id[0] != " " or "CA" not in res:
                continue
            r_num = res.id[1]
            if r_num == res_num:
                continue
            r_name = res.get_resname()
            dist = float(np.linalg.norm(res["CA"].coord - center_ca))
            if dist <= 10.0:
                entry = {"residue": f"{r_name}{r_num}", "dist_A": round(dist, 2)}
                if r_name in NEGATIVE_RESIDUES:
                    neighbors["negative"].append(entry)
                elif r_name in POSITIVE_RESIDUES:
                    neighbors["positive"].append(entry)
                elif r_name in HYDROPHOBIC_RESIDUES:
                    neighbors["hydrophobic"].append(entry)
                else:
                    neighbors["polar_neutral"].append(entry)

        neighbor_block = {key: sorted(value, key=lambda item: item["dist_A"]) for key, value in neighbors.items()}
        neighbor_block["counts"] = {key: len(value) for key, value in neighbors.items()}

        # +-15 Residue Crystallographic B-Factor & Estimated Local Strain
        seq_nums, wt_bfactors = [], []
        for r_idx in range(res_num - 15, res_num + 16):
            if r_idx in chain and chain[r_idx].id[0] == " ":
                b_vals = [a.get_bfactor() for a in chain[r_idx]]
                seq_nums.append(r_idx)
                wt_bfactors.append(float(np.mean(b_vals)))

        seq_arr = np.array(seq_nums, dtype=int)
        wt_arr = np.array(wt_bfactors, dtype=float)
        delta_v = candidate["metrics"]["delta_vol_A3"]
        ddg = candidate["estimated_ddG_kcal_mol"]
        strain_amp = (delta_v / 10.0) - (ddg * 4.0)
        delta_b_arr = strain_amp * np.exp(-((seq_arr - res_num) ** 2) / (2 * (2.5 ** 2)))

        site_mask = seq_arr == res_num
        adj_mask = np.abs(seq_arr - res_num) == 3

        return {
            "radius_10A_neighbors": neighbor_block,
            "wt_local_bfactor_mean_A2": round(float(np.mean(wt_arr)), 2) if wt_arr.size else None,
            "site_wt_bfactor_A2": round(float(wt_arr[site_mask][0]), 2) if np.any(site_mask) else None,
            "predicted_strain_delta_A2": round(float(strain_amp), 2),
            "adjacent_strain_propagation": bool(np.any(np.abs(delta_b_arr[adj_mask]) > 2.5)),
            "allosteric_centrality_percentile": self._hinge_centrality_percentile(chain, res_num),
        }

    @staticmethod
    def _betweenness_centrality(adjacency):
        """Brandes' algorithm for unweighted graphs (all-pairs shortest-path betweenness)."""
        n = len(adjacency)
        centrality = np.zeros(n, dtype=float)
        for source in range(n):
            stack = []
            predecessors = [[] for _ in range(n)]
            sigma = np.zeros(n, dtype=float)
            sigma[source] = 1.0
            distance = np.full(n, -1, dtype=int)
            distance[source] = 0
            queue = [source]
            head = 0
            while head < len(queue):
                vertex = queue[head]
                head += 1
                stack.append(vertex)
                for neighbor in adjacency[vertex]:
                    if distance[neighbor] < 0:
                        distance[neighbor] = distance[vertex] + 1
                        queue.append(neighbor)
                    if distance[neighbor] == distance[vertex] + 1:
                        sigma[neighbor] += sigma[vertex]
                        predecessors[neighbor].append(vertex)
            delta = np.zeros(n, dtype=float)
            while stack:
                vertex = stack.pop()
                for pred in predecessors[vertex]:
                    delta[pred] += sigma[pred] / sigma[vertex] * (1.0 + delta[vertex])
                if vertex != source:
                    centrality[vertex] += delta[vertex]
        return centrality

    def _hinge_centrality_percentile(self, chain, res_num):
        """Betweenness centrality of res_num on an unweighted C-alpha contact graph, as a 0-100 percentile. Not an elastic-network or
        normal-mode analysis (no spring constants or modes); the > 85 cut-off Stage A acts on is hand-picked and not validated."""
        residues = [r for r in chain if r.id[0] == " " and "CA" in r]
        n = len(residues)
        if n < 3:
            return None
        # 52 and 52A are two residues: key by (number, insertion code) and read the one chain[res_num] returns, the one with none.
        numbers = [r.id[1] for r in residues]
        keys = [(r.id[1], r.id[2].strip()) for r in residues]
        if (res_num, "") not in keys:
            return None
        if n > MAX_CENTRALITY_RESIDUES:
            return None
        cache = self._centrality_cache
        if chain.id not in cache:
            cache[chain.id] = self._chain_centrality(residues, numbers)
        centrality = cache[chain.id]
        target = centrality[keys.index((res_num, ""))]
        below = int(np.sum(centrality < target))
        return round(100.0 * below / n, 1)

    def _chain_centrality(self, residues, numbers):
        """Betweenness of every residue on the contact graph. It does not depend on which residue is asked about, so it is built once."""
        n = len(residues)
        ns = NeighborSearch([r["CA"] for r in residues])
        index_by_id = {res.id: index for index, res in enumerate(residues)}
        adjacency = [[] for _ in range(n)]
        for index, res in enumerate(residues):
            for atom in ns.search(res["CA"].coord, 8.0):
                other = atom.get_parent()
                other_index = index_by_id.get(other.id)
                if other_index is None or other_index == index:
                    continue
                if abs(numbers[index] - numbers[other_index]) > 2 and other_index not in adjacency[index]:
                    adjacency[index].append(other_index)

        return self._betweenness_centrality(adjacency)

    def stage_a_decision_triage(self, protein_ctx, candidate, micro_env):
        """Stage A: agnes-sys1-1.0 decides feasibility and assigns a stress scenario."""
        triage_prompt = (
            f"You are Agnes sys1 1.0, a computational protein engineering decision engine.\n"
            f"Protein: {protein_ctx['pdb_id']} | Goal: {protein_ctx['goal']}\n"
            f"Candidate Metrics: {json.dumps(candidate)}\n"
            f"Local 3D Micro-Environment: {json.dumps(micro_env)}\n"
            f"Reject with proceed_to_behavioral_analysis=false when the evolutionary penalty is severe "
            f"(blosum62_score <= -3), the site is a critical dynamic hinge "
            f"(allosteric_centrality_percentile > 85), or surface aggregation risk is high "
            f"(low solubility_score on an exposed hydrophobic mutation).\n"
            f"Otherwise decide that this site merits deep behavioral stress analysis, assign the primary "
            f"stress_scenario (THERMAL_LOAD_65C for buried core or flexible loop residues, "
            f"ACIDIC_PH_SHIFT_4_5 for surface ionizable residues, or OXIDATIVE_SOLVENT_STRESS for "
            f"solvent-exposed MET/TRP/TYR), and define mechanistic_focus. "
            f"Return strict JSON with keys: mutation, proceed_to_behavioral_analysis, triage_reason, "
            f"stress_scenario, target_stress_temp_C, mechanistic_focus."
        )
        return self._call_agnes(STAGE_A_MODEL, triage_prompt, temperature=0.1)

    def stage_b_behavioral_synthesis(self, protein_ctx, candidate, micro_env, triage_res):
        """Stage B: the reasoning model turns the numbers into an operating behavior profile."""
        synthesis_prompt = (
            f"You are a computational biophysicist.\n"
            f"Synthesize the quantitative benchmark metrics, exact 3D micro-environment descriptors, and Stage A stress scenario "
            f"into a mechanistic operating behavior profile.\n"
            f"Candidate Metrics: {json.dumps(candidate)}\n"
            f"Local 3D Micro-Environment: {json.dumps(micro_env)}\n"
            f"Stage A Decision: {json.dumps(triage_res)}\n"
            f"Return strict JSON with keys: mutation, final_disposition, behavioral_confidence_100, "
            f"operating_behavior_profile (with thermal_unfolding_behavior, ph_and_ionic_sensitivity, allosteric_and_catalytic_impact), "
            f"key_risk_caveat, synthesized_summary."
        )
        return self._call_agnes(STAGE_B_MODEL, synthesis_prompt, temperature=0.2)

    def run_candidate_pipeline(self, protein_ctx, candidate):
        """Deterministic micro-environment extraction, then Stage A and (if approved) Stage B."""
        micro_env = self.extract_local_microenvironment(protein_ctx["chain_id"], candidate)

        stability_benchmarks = dict(candidate.get("stability_benchmarks") or {})
        if stability_benchmarks.get("allosteric_centrality_percentile") is None:
            stability_benchmarks["allosteric_centrality_percentile"] = micro_env["allosteric_centrality_percentile"]
        candidate = dict(candidate)
        candidate["stability_benchmarks"] = stability_benchmarks

        result = {
            "mutation": candidate["mutation"],
            "micro_environment": micro_env,
        }

        if not self.api_key:
            result["status"] = "SKIPPED_NO_API_KEY"
            return result

        try:
            triage_res = self.stage_a_decision_triage(protein_ctx, candidate, micro_env)
        except Exception as exc:
            result["status"] = "STAGE_A_FAILED"
            result["reason"] = str(exc)
            return result

        proceed = triage_res.get("proceed_to_behavioral_analysis", False)
        if isinstance(proceed, str):
            proceed = proceed.strip().lower() in ("true", "yes", "1")
        if not proceed:
            result["status"] = "SKIPPED_AT_DECISION_GATE"
            result["stage_a_triage"] = triage_res
            return result

        try:
            synthesis_res = self.stage_b_behavioral_synthesis(protein_ctx, candidate, micro_env, triage_res)
        except Exception as exc:
            result["status"] = "STAGE_B_FAILED"
            result["stage_a_triage"] = triage_res
            result["reason"] = str(exc)
            return result

        result["status"] = "ANALYZED"
        result["stage_a_triage"] = triage_res
        result["stage_b_behavioral_profile"] = synthesis_res
        return result
