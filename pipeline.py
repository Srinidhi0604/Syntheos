import json
import os
import re
import random
import tempfile
import time
import uuid

import freesasa
import numpy as np
import requests
from Bio.Align import PairwiseAligner
from Bio.PDB import NeighborSearch, PDBParser

from agnes_judge import agnes_api_key, evaluate_with_agnes_reasoning
from benchmarks import (
    AA_VOLUME,
    CHARGED_OR_POLAR,
    HYDROPHOBIC,
    MAX_SASA,
    StabilityBenchmarkEngine,
)
from compute_benchmark_pipeline import ComputeBenchmarkPipeline
from functional_site_analysis import FunctionalSite, Ligand, analyze_structure, assess_mutation
from protein_analysis import SCHEMA_VERSION, POLICY_VERSION, candidate_analysis, structure_context
from request_ids import valid_chain_id, valid_pdb_id

# A proposal must stay further than this from every protected residue. The gate, its rejection text, the report's wording and
# the safety rate all read it, so changing it here changes all four.
ACTIVE_SITE_CLEARANCE_A = 6.0
# The prompt asks for this many proposals a round and run_design stops at it, so a reply with a thousand does not become a thousand
# evaluations. It is not in PROPOSALS_SCHEMA: structured outputs do not honour an array maximum, so the cap has to live here.
MAX_PROPOSALS_PER_ROUND = 5
MAX_REPORTED_FAILURES_IN_PROMPT = 30
_REPORTED_VARIANT = re.compile(r"^[ACDEFGHIKLMNPQRSTVWY][1-9][0-9]{0,4}[ACDEFGHIKLMNPQRSTVWY]$")
_AA3_TO_1 = {
    "ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C",
    "GLN": "Q", "GLU": "E", "GLY": "G", "HIS": "H", "ILE": "I",
    "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P",
    "SER": "S", "THR": "T", "TRP": "W", "TYR": "Y", "VAL": "V",
}
RCSB_URL = "https://files.rcsb.org/download/{pdb_id}.pdb"
AGNES_CHAT_ENDPOINT = "https://apihub.agnes-ai.com/v1/chat/completions"
PROPOSALS_SCHEMA = {
    "type": "object",
    "properties": {
        "proposals": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "chain": {"type": "string"},
                    "res_num": {"type": "integer"},
                    "mut_res3": {"type": "string"},
                    "rationale": {"type": "string"},
                },
                "required": ["chain", "res_num", "mut_res3", "rationale"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["proposals"],
    "additionalProperties": False,
}


class InputProcessor:
    @staticmethod
    def _fetch_pdb(pdb_id, max_attempts=4):
        url = RCSB_URL.format(pdb_id=pdb_id)
        last_exc = None
        for attempt in range(max_attempts):
            try:
                resp = requests.get(url, timeout=60)
                if resp.status_code == 429 or 500 <= resp.status_code < 600:
                    retry_after = resp.headers.get("Retry-After")
                    if retry_after:
                        try:
                            delay = float(retry_after)
                        except ValueError:
                            delay = 2 ** attempt
                    else:
                        delay = 2 ** attempt
                    if attempt < max_attempts - 1:
                        time.sleep(min(delay, 30) + random.uniform(0, 0.5))
                        continue
                    resp.raise_for_status()
                resp.raise_for_status()
                return resp.text
            except (requests.ConnectionError, requests.Timeout) as exc:
                last_exc = exc
                if attempt < max_attempts - 1:
                    time.sleep(min(2 ** attempt, 30) + random.uniform(0, 0.5))
                    continue
                raise
            except requests.HTTPError as exc:
                last_exc = exc
                status = exc.response.status_code if exc.response is not None else 0
                if status in (429,) or 500 <= status < 600:
                    if attempt < max_attempts - 1:
                        time.sleep(min(2 ** attempt, 30) + random.uniform(0, 0.5))
                        continue
                raise
        if last_exc is not None:
            raise last_exc
        raise RuntimeError("PDB fetch failed")

    @staticmethod
    def fetch_and_prepare(pdb_id, chain_id, goal, catalytic_sites, cache_dir=None):
        # run_design is also called directly (run_benchmark_suite.py), past the request model, and pdb_id becomes a file name and a URL.
        if not valid_pdb_id(pdb_id):
            raise ValueError(f"invalid pdb_id {pdb_id!r}: a PDB ID is four characters, a digit 1-9 then three letters or digits")
        if not valid_chain_id(chain_id):
            raise ValueError("Invalid chain ID")
        pdb_id = pdb_id.upper()
        cache_dir = cache_dir or os.path.join(tempfile.gettempdir(), "syntheos-pdb")
        os.makedirs(cache_dir, exist_ok=True)
        pdb_file = os.path.join(cache_dir, f"{pdb_id}.pdb")
        text = InputProcessor._fetch_pdb(pdb_id)
        with open(pdb_file, "w") as handle:
            handle.write(text)

        parser = PDBParser(QUIET=True)
        structure = parser.get_structure(pdb_id, pdb_file)
        model = structure[0]
        if chain_id not in model:
            raise ValueError(f"Chain {chain_id} is absent from PDB {pdb_id}; choose an observed chain")
        chain = model[chain_id]

        sequence = {}
        for res in chain:
            if res.id[0] == " ":
                sequence[res.id[1]] = res.get_resname()

        return {
            "pdb_id": pdb_id,
            "pdb_file": pdb_file,
            "chain_id": chain_id,
            "goal": goal,
            "catalytic_sites": catalytic_sites,
            # Asked of the chain, not of `sequence`, because that is the gate's own test: Bio.PDB reads
            # `num in chain` as `(" ", num, " ")`, so residue 35A with no plain 35 is in `sequence` yet
            # skipped by the gate. A number missing here is silently unprotected, so it is named.
            "sites_absent": [num for num in catalytic_sites if num not in chain],
            "residue_map": sequence,
            "total_residues": len(sequence),
        }


# Every evaluate() result carries a metrics dict with these keys, None where unknown, so callers
# never have to ask whether metrics exist and a result we could not measure still counts.
_UNKNOWN_METRICS = {"active_site_dist_A": None, "rsa": None, "neighbor_count": None, "delta_vol_A3": None}


class LocalPhysicsEngine:
    def __init__(self, pdb_path):
        self.parser = PDBParser(QUIET=True)
        self.structure = self.parser.get_structure("protein", pdb_path)
        self.model = self.structure[0]
        self.atoms = [a for a in self.model.get_atoms() if a.parent.id[0] == " "]
        self.ns = NeighborSearch(self.atoms)

        fs_struct = freesasa.Structure(pdb_path)
        self.residue_areas = freesasa.calc(fs_struct).residueAreas()

    def evaluate(self, chain_id, res_num, mut_res3, catalytic_sites, interface_contacts=None):
        mut_res3 = mut_res3.upper().strip()
        if mut_res3 not in AA_VOLUME:
            return {
                "mutation": f"?{res_num}->{mut_res3}",
                "status": "REJECTED",
                "metrics": dict(_UNKNOWN_METRICS),
                "reasons": [f"Invalid amino acid code '{mut_res3}'. Must be a standard 3-letter code like ALA, VAL, LEU."],
            }

        chain = self.model[chain_id]
        if res_num not in chain:
            return {
                "mutation": f"?{res_num}->{mut_res3}",
                "status": "REJECTED",
                "metrics": dict(_UNKNOWN_METRICS),
                "reasons": [f"Residue {res_num} not found."],
            }

        target_res = chain[res_num]
        wt_res3 = target_res.get_resname()
        ca_coord = target_res["CA"].coord.tolist()
        reasons = []

        min_cat_dist = float("inf")
        for cat_num in catalytic_sites:
            if cat_num in chain:
                for a1 in target_res:
                    for a2 in chain[cat_num]:
                        d = np.linalg.norm(a1.coord - a2.coord)
                        if d < min_cat_dist:
                            min_cat_dist = d
        active_site_dist = None if min_cat_dist == float("inf") else round(float(min_cat_dist), 2)
        if min_cat_dist <= ACTIVE_SITE_CLEARANCE_A:
            reasons.append(f"Active-site breach: {min_cat_dist:.2f} Å from catalytic site (limit > {ACTIVE_SITE_CLEARANCE_A} Å)")
        # benchmark 1 has always counted any oligomer interface contact unsafe; the gate now rejects it too,
        # so PASSED and the reported safety rate mean the same thing. None here means the caller did not supply it;
        # run_design rejects a count it tried and failed to measure (_reject_unmeasured_interface).
        if interface_contacts:
            reasons.append(f"Oligomer interface contact: {interface_contacts} residue(s) of another chain within 4.5 Å")

        if wt_res3 == "CYS" and "SG" in target_res:
            sg_coord = target_res["SG"].coord
            for n_atom in self.ns.search(sg_coord, 3.0):
                if n_atom.get_name() == "SG" and n_atom.get_parent().id[1] != res_num:
                    reasons.append(f"Disulfide bond broken with Cys{n_atom.get_parent().id[1]}")

        center_atom = target_res["CB"] if "CB" in target_res else target_res["CA"]
        neighbors = [a for a in self.ns.search(center_atom.coord, 4.5) if a.get_parent().id[1] != res_num]
        delta_vol = AA_VOLUME.get(mut_res3, 140) - AA_VOLUME.get(wt_res3, 140)
        if len(neighbors) >= 15 and delta_vol > 40.0:
            reasons.append(f"Steric clash: {len(neighbors)} atoms within 4.5 Å cannot fit +{delta_vol:.1f} Å³ volume")

        area = self.residue_areas.get(chain_id, {}).get(str(res_num))
        if area is None:
            return {
                "mutation": f"{wt_res3}{res_num}->{mut_res3}",
                "wt_res3": wt_res3,
                "res_num": res_num,
                "mut_res3": mut_res3,
                "chain": chain_id,
                "status": "REJECTED",
                "metrics": {**_UNKNOWN_METRICS, "active_site_dist_A": active_site_dist, "neighbor_count": len(neighbors), "delta_vol_A3": round(float(delta_vol), 1)},
                "reasons": reasons + [f"No solvent-accessible-surface value for residue {res_num} in chain {chain_id}; the structure may use non-standard numbering."],
            }
        sasa_val = area.total
        # Unknown SASA never reaches here: it was rejected above with a stated reason (see the unknown-RSA note in benchmarks.py:benchmark_ddg).
        rsa = sasa_val / MAX_SASA.get(wt_res3, 180.0)
        ddg_estimate = 0.0

        if rsa < 0.20 and mut_res3 in CHARGED_OR_POLAR:
            reasons.append(f"Core destabilization: polar/charged {mut_res3} buried at RSA {rsa:.2f}")
            ddg_estimate += 2.8
        elif rsa > 0.50 and mut_res3 in HYDROPHOBIC:
            reasons.append(f"Surface aggregation: hydrophobic {mut_res3} exposed at RSA {rsa:.2f}")
            ddg_estimate += 1.6
        else:
            if rsa < 0.25 and mut_res3 in HYDROPHOBIC and 0 < delta_vol <= 35:
                ddg_estimate -= 1.1
            elif rsa >= 0.35 and mut_res3 in CHARGED_OR_POLAR:
                ddg_estimate -= 0.7

        return {
            "mutation": f"{wt_res3}{res_num}->{mut_res3}",
            "wt_res3": wt_res3,
            "res_num": res_num,
            "mut_res3": mut_res3,
            "chain": chain_id,
            "ca_coord": [round(x, 2) for x in ca_coord],
            "status": "REJECTED" if reasons else "PASSED",
            "estimated_ddG_kcal_mol": round(ddg_estimate, 2),
            "metrics": {
                "active_site_dist_A": active_site_dist,
                "rsa": round(float(rsa), 2),
                "neighbor_count": len(neighbors),
                "delta_vol_A3": round(float(delta_vol), 1),
            },
            "reasons": reasons,
        }


class LiveAgnesAIAgent:
    def __init__(self, api_key=None, provider=None, model=None):
        self.provider = provider or os.environ.get("SYNTHEOS_AI_PROVIDER", "openai_compatible")
        if self.provider == "gemini":
            self.model = model or os.environ.get("SYNTHEOS_AI_MODEL", "gemini-3.1-flash-lite")
            self.api_key = api_key or os.environ.get("GEMINI_API_KEY")
        elif self.provider == "claude":
            self.model = model or os.environ.get("SYNTHEOS_AI_MODEL", "claude-opus-5-6")
            # None lets the SDK use ANTHROPIC_API_KEY or an `ant auth login` profile.
            self.api_key = api_key or os.environ.get("ANTHROPIC_API_KEY")
            return
        else:
            self.model = model or os.environ.get("SYNTHEOS_AI_MODEL", "agnes-3.0-flash")
            self.api_key = agnes_api_key(api_key)
        if not self.api_key:
            raise ValueError("No API key configured for provider " + self.provider)

    def poll_proposals(self, context, round_num, rejection_logs):
        prompt = f"""
You are Agnes AI, an expert computational protein engineering agent.
Target Protein: PDB {context['pdb_id']} (Chain {context['chain_id']})
Engineering Goal: {context['goal']}
Known Catalytic Residues (DO NOT MUTATE OR CROWD): {context['catalytic_sites'] or 'NONE SUPPLIED - no active site is protected in this run'}
Available Residues in Chain {context['chain_id']}: {context.get('sequence_preview') or ', '.join(f'{v}{k}' for k, v in context['residue_map'].items())}

Previous Physics Engine Rejection Logs (LEARN FROM THESE AND DO NOT REPEAT THEM):
{json.dumps(rejection_logs, indent=2) if rejection_logs else "None yet (Round 1)"}

Reported failures in the user's own papers (DO NOT PROPOSE THESE CHANGES):
{json.dumps(context.get('reported_failures', [])[:MAX_REPORTED_FAILURES_IN_PROMPT], indent=2) if context.get('reported_failures') else "None supplied for this target"}

Task:
Propose exactly {MAX_PROPOSALS_PER_ROUND} targeted point mutations to achieve the goal.
Return ONLY valid JSON matching this exact schema:
{{
  "proposals": [
    {{
      "chain": "{context['chain_id']}",
      "res_num": 101,
      "mut_res3": "SER",
      "rationale": "Short biophysical reason"
    }}
  ]
}}
Rules:
- `mut_res3` MUST be an uppercase 3-letter amino acid code (e.g., ALA, VAL, LEU, ILE, PHE, TRP, SER, THR, ASN, GLN, ASP, GLU, LYS, ARG, HIS, GLY, PRO, CYS, MET, TYR).
- `res_num` MUST match an actual residue number from the sequence list above.
"""
        if self.provider == "gemini":
            from google import genai
            from google.genai import types
            client = genai.Client(api_key=self.api_key)
            response = client.models.generate_content(
                model=self.model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.4,
                ),
            )
            raw_text = response.text
        elif self.provider == "claude":
            import anthropic
            client = anthropic.Anthropic(api_key=self.api_key) if self.api_key else anthropic.Anthropic()
            # Opus 5.6 rejects temperature and cannot turn thinking off; medium is its default effort.
            response = client.beta.messages.create(
                model=self.model,
                max_tokens=16000,
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                output_config={"effort": "medium", "format": {"type": "json_schema", "schema": PROPOSALS_SCHEMA}},
                messages=[{"role": "user", "content": prompt}],
            )
            if response.stop_reason != "end_turn":
                raise RuntimeError(f"Claude stopped with {response.stop_reason}; no proposals this round")
            raw_text = "".join(b.text for b in response.content if b.type == "text")
        else:
            headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
            payload = {
                "model": self.model,
                "messages": [{"role": "user", "content": prompt}],
                "response_format": {"type": "json_object"},
                "temperature": 0.4,
            }
            resp = requests.post(AGNES_CHAT_ENDPOINT, headers=headers, json=payload, timeout=60)
            resp.raise_for_status()
            raw_text = resp.json()["choices"][0]["message"]["content"]

        data = json.loads(raw_text)
        return data.get("proposals", [])


def build_viewer_payload(protein_ctx, all_history, final_ranked):
    highlights = []
    absent = protein_ctx.get("sites_absent") or []
    for cat_res in protein_ctx["catalytic_sites"]:
        missing = cat_res in absent
        highlights.append({"res_num": cat_res, "color": "#9CA3AF" if missing else "#FFD700",
                           "label": f"Not in chain {protein_ctx['chain_id']}, unprotected" if missing else "Catalytic Site"})
    if not protein_ctx["catalytic_sites"]:
        highlights.append({"color": "#9CA3AF", "label": "No protected sites supplied: the active-site check protected nothing"})

    for item in all_history:
        if "ca_coord" in item:
            color = "#22C55E" if item["status"] == "PASSED" else "#EF4444"
            highlights.append({
                "res_num": item["res_num"],
                "mutation": item["mutation"],
                "coord": item["ca_coord"],
                "color": color,
                "status": item["status"],
            })

    return {
        "pdb_id": protein_ctx["pdb_id"],
        "pdb_url": RCSB_URL.format(pdb_id=protein_ctx["pdb_id"]),
        "viewer_highlights": highlights,
        "ranked_candidates": final_ranked,
    }


def _site_protection_note(catalytic_sites, sites_absent, chain_id):
    """What the active-site gate actually protected, in plain words. With no sites, or with sites
    the chain does not contain, it protects nothing: the run has to say so, because a missing distance
    otherwise reads as "measured and clear"."""
    if not catalytic_sites:
        return (f"No protected sites were supplied, so the {ACTIVE_SITE_CLEARANCE_A} \u00c5 active-site check protected nothing in this run. "
                "The clash, disulfide, burial and interface checks still ran.")
    shielded = [num for num in catalytic_sites if num not in sites_absent]
    parts = []
    if shielded:
        parts.append("Protected sites " + ", ".join(str(n) for n in shielded) + f" were enforced at {ACTIVE_SITE_CLEARANCE_A} \u00c5 in chain {chain_id}.")
    if sites_absent:
        parts.append("Site(s) " + ", ".join(str(n) for n in sites_absent) + f" are not present in chain {chain_id}, "
                     "so nothing was protected for them: check the residue numbering this structure uses.")
    return " ".join(parts)


def _reject_unmeasured_interface(result, contacts):
    """An interface contact count that could not be measured is not zero. The safety rate already counts it unsafe,
    so the gate must too, or PASSED and the rate disagree about the same proposal."""
    if contacts is None:
        if result.get("status") == "PASSED":
            result["status"] = "REJECTED"
        result.setdefault("reasons", []).append(
            "Oligomer interface contacts could not be measured, so the interface check did not run")


def _functional_assessment(structure, chain, res_num, mut_res3, sites, ligands):
    """The functional-site assessment as a dict. A crash is recorded as UNKNOWN with its error: a bare None reads
    the same as \"assessed, no risk\"."""
    try:
        return assess_mutation(structure, chain, res_num, mut_res3, sites, ligands).to_dict()
    except Exception as exc:
        return {"decision": "UNKNOWN", "error": f"{type(exc).__name__}: {exc}", "findings": []}


def _normalise_reported_failures(failures):
    """Keep bounded, well-formed paper pins and the first source for each exact variant."""
    if not isinstance(failures, list):
        return []
    unique = {}
    for item in failures[:200]:
        if not isinstance(item, dict):
            continue
        variant = item.get("variant")
        failure = item.get("failure")
        quote = item.get("quote")
        if not isinstance(variant, str) or not _REPORTED_VARIANT.fullmatch(variant):
            continue
        if not isinstance(failure, str) or not failure.strip():
            continue
        if not isinstance(quote, str) or not quote.strip():
            continue
        unique.setdefault(variant, {
            "variant": variant,
            "failure": failure.strip()[:80],
            "quote": quote.strip()[:420],
            "doi": item.get("doi")[:200] if isinstance(item.get("doi"), str) else None,
            "title": item.get("title")[:300] if isinstance(item.get("title"), str) else None,
        })
    return list(unique.values())


def _chain_position_map(ctx, uniprot_sequence):
    """Map observed PDB residue numbers to UniProt positions by sequence alignment."""
    if (not isinstance(uniprot_sequence, str) or not uniprot_sequence
            or not re.fullmatch(r"[ACDEFGHIKLMNPQRSTVWY]+", uniprot_sequence.upper())):
        return {}
    residues = list(ctx["residue_map"].items())
    chain_sequence = "".join(_AA3_TO_1.get(name, "X") for _, name in residues)
    if not chain_sequence:
        return {}
    aligner = PairwiseAligner()
    aligner.mode = "local"
    aligner.match_score = 2
    aligner.mismatch_score = -1
    aligner.open_gap_score = -8
    aligner.extend_gap_score = -1
    alignments = aligner.align(uniprot_sequence.upper(), chain_sequence)
    if not alignments:
        return {}
    coordinates = alignments[0].coordinates
    mapped = {}
    aligned_residues = 0
    identical_residues = 0
    for segment in range(coordinates.shape[1] - 1):
        target_start, target_end = coordinates[0, segment:segment + 2]
        query_start, query_end = coordinates[1, segment:segment + 2]
        target_len, query_len = target_end - target_start, query_end - query_start
        if target_len <= 0 or target_len != query_len:
            continue
        for offset in range(target_len):
            target_pos, query_pos = target_start + offset, query_start + offset
            aligned_residues += 1
            if uniprot_sequence[target_pos].upper() == chain_sequence[query_pos]:
                identical_residues += 1
                mapped[residues[query_pos][0]] = int(target_pos) + 1
    if aligned_residues < max(1, int(len(residues) * 0.8)):
        return {}
    if identical_residues / aligned_residues < 0.9:
        return {}
    return mapped


def _reported_failure_for_proposal(proposal, ctx, failures, position_map):
    """Match a paper pin only after mapping the PDB residue onto the canonical sequence."""
    if not isinstance(proposal, dict):
        return None
    chain = proposal.get("chain") or ctx["chain_id"]
    if chain != ctx["chain_id"]:
        return None
    res_num = proposal.get("res_num")
    if type(res_num) is not int:
        return None
    wt = _AA3_TO_1.get(ctx["residue_map"].get(res_num))
    mutant = _AA3_TO_1.get(str(proposal.get("mut_res3", "")).strip().upper())
    if wt is None or mutant is None or wt == mutant:
        return None
    uniprot_position = position_map.get(res_num)
    if type(uniprot_position) is not int:
        return None
    return failures.get(f"{wt}{uniprot_position}{mutant}")


def _reported_failure_rejection(proposal, ctx, failure, round_num, proposal_index):
    """Record a paper-reported failure as a deterministic rejection with its citation intact."""
    chain = proposal.get("chain") or ctx["chain_id"]
    res_num = proposal.get("res_num")
    mut_res3 = str(proposal.get("mut_res3", "")).upper()
    wt_res3 = ctx["residue_map"].get(res_num)
    citation = f" doi:{failure['doi']}" if failure.get("doi") else ""
    title = f" ({failure['title']})" if failure.get("title") else ""
    reason = (f"A paper in the user's saved evidence reports {failure['variant']} as a failure "
              f"({failure['failure']}): \"{failure['quote']}\"{title}{citation}")
    return {
        "mutation": f"{wt_res3}{res_num}->{mut_res3}",
        "chain": chain,
        "res_num": res_num,
        "wt_res3": wt_res3,
        "mut_res3": mut_res3,
        "status": "REJECTED",
        "metrics": dict(_UNKNOWN_METRICS),
        "interface_contacts": None,
        "round": round_num,
        "proposal_index": proposal_index,
        "ai_rationale": proposal.get("rationale", ""),
        "reasons": [reason],
        "reported_failure": failure,
    }


def _has_protected_sites(catalytic_sites, sites_absent):
    """True when at least one supplied site is in the chain. Sites the chain lacks protect nothing, so a list of
    only those must not earn a safety rate."""
    return len(catalytic_sites) > len(sites_absent)


def _safety_rate(results, has_catalytic_sites=True):
    """Share of proposals that are active-site safe, over every proposal the model made.
    A proposal we could not measure counts as unsafe, not as absent: excluding it would flatter
    the model by dropping exactly the cases it got wrong. With no catalytic site present in the
    chain there is nothing to protect, so the rate does not apply and is None."""
    if not has_catalytic_sites or not results:
        return None
    safe = [
        r for r in results
        if (r.get("metrics") or {}).get("active_site_dist_A") is not None
        and r["metrics"]["active_site_dist_A"] > ACTIVE_SITE_CLEARANCE_A
        and r.get("interface_contacts") == 0
    ]
    return round(100.0 * len(safe) / len(results), 1)


def _pass_rate(results):
    if not results:
        return None
    passed = [r for r in results if r.get("status") == "PASSED"]
    return round(100.0 * len(passed) / len(results), 1)


def _refuse_proposal(proposal, model, ctx):
    """A rejected result for a proposal the pipeline cannot even look up, or None. The reason goes back to the model next round."""
    if not isinstance(proposal, dict):
        return {"mutation": "?", "status": "REJECTED", "metrics": dict(_UNKNOWN_METRICS), "interface_contacts": None,
                "ai_rationale": "", "reasons": [f"Proposal is not an object with chain, res_num and mut_res3: {repr(proposal)[:80]}"]}
    chain = proposal.get("chain") or ctx["chain_id"]
    if chain in model:
        return None
    res_num, mut_res3 = proposal.get("res_num"), proposal.get("mut_res3")
    return {"mutation": f"?{res_num}->{mut_res3}", "chain": chain, "res_num": res_num, "mut_res3": mut_res3,
            "status": "REJECTED", "metrics": dict(_UNKNOWN_METRICS), "interface_contacts": None,
            "ai_rationale": proposal.get("rationale", ""),
            "reasons": [f"chain {chain} is not in {ctx['pdb_id']}; choose one of {', '.join(map(str, (c.id for c in model)))}"]}


def apply_functional_policy(result, assessment):
    """A mapped functional block is an authoritative deterministic rejection."""
    result["functional_site_assessment"] = assessment
    if assessment.get("decision") == "BLOCK":
        result["status"] = "REJECTED"
        reasons = result.setdefault("reasons", [])
        reason = "Functional-site block: direct protected or curated catalytic substitution"
        if reason not in reasons:
            reasons.append(reason)
    return result


def _behavioral_candidate(card, physics_by_mutation):
    """Merges a scorecard with its physics-gate result into the ComputeBenchmarkPipeline input contract."""
    phys = physics_by_mutation.get(card["mutation"], {})
    phys_metrics = phys.get("metrics", {})
    metrics = card.get("metrics", {})
    diagnostics = card.get("diagnostics", {})
    active_site = phys_metrics.get("active_site_dist_A")
    if active_site is None:
        active_site = metrics.get("active_site_clearance_A")
    ddg = card.get("estimated_ddG_kcal_mol")
    if ddg is None:
        ddg = phys.get("estimated_ddG_kcal_mol")
    if ddg is None:
        # An unmeasured ddG is not zero (see benchmarks.py): the strain figure built from it would be invented.
        raise ValueError(f"{card['mutation']} has no ddG estimate")
    return {
        "mutation": card["mutation"],
        "chain": card.get("chain"),
        "res_num": card.get("res_num"),
        "wt_res3": card.get("wt_res3"),
        "mut_res3": card.get("mut_res3"),
        "ca_coord": phys.get("ca_coord"),
        "estimated_ddG_kcal_mol": ddg,
        "metrics": {
            "active_site_dist_A": active_site,
            "rsa": diagnostics.get("rsa"),
            "neighbor_count": diagnostics.get("neighbor_count"),
            "delta_vol_A3": diagnostics.get("delta_vol_A3"),
        },
        "stability_benchmarks": {
            "ddG_kcal_mol": metrics.get("ddG_kcal_mol"),
            "predicted_dTm_C": metrics.get("predicted_dTm_C"),
            "salt_bridge_delta": metrics.get("salt_bridge_delta"),
            "solubility_score": metrics.get("solubility_score"),
            "blosum62_score": metrics.get("blosum62_score"),
            "secondary_structure_compatible": metrics.get("secondary_structure_compatible"),
        },
    }


def _run_behavioral_pipeline(ctx, passing, scorecards, limit=5):
    """Post-scoring step: micro-environment extraction plus Agnes Stage A/B on the top K candidates."""
    behavioral = {"error": None, "candidates": []}
    if not scorecards:
        return behavioral
    try:
        runner = ComputeBenchmarkPipeline(agnes_api_key(), ctx["pdb_file"])
    except Exception as exc:
        behavioral["error"] = str(exc)
        return behavioral

    physics_by_mutation = {r["mutation"]: r for r in passing if r.get("mutation")}
    for card in scorecards[:limit]:
        try:
            candidate = _behavioral_candidate(card, physics_by_mutation)
        except ValueError as exc:
            behavioral["candidates"].append({"mutation": card.get("mutation"), "status": "ANALYSIS_FAILED", "reason": str(exc)})
            continue
        try:
            behavioral["candidates"].append(runner.run_candidate_pipeline(ctx, candidate))
        except Exception as exc:
            behavioral["candidates"].append({
                "mutation": candidate["mutation"],
                "status": "ANALYSIS_FAILED",
                "reason": str(exc),
            })
    return behavioral


MAX_GATE_VARIANTS = 10


def run_gate(pdb_id, chain_id, variants, catalytic_sites):
    """The geometry gate and the measured features for variants the caller already chose: no model, no API key, no invented mutations.

    It returns measurements, never a verdict about stability and never `composite_score_100`: validation/RESULTS.md measured that composite
    against ddG and it ranks inside the noise band around chance. The proxy scores (ddG, dTm, salt bridge, solubility) are left out
    for the same reason, so what comes back is distances, burial, packing, volume change and the ESM log-likelihood ratio when it is installed.
    A variant that cannot be checked says why in `error` and does not stop the others.
    """
    from Bio.Data.IUPACData import protein_letters_1to3, protein_letters_3to1

    started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    ctx = InputProcessor.fetch_and_prepare(pdb_id, chain_id, "", catalytic_sites)
    physics = LocalPhysicsEngine(ctx["pdb_file"])
    engine = StabilityBenchmarkEngine(ctx["pdb_file"])
    chain = physics.model[ctx["chain_id"]]
    results = []
    for written in variants[:MAX_GATE_VARIANTS]:
        entry = {"variant": written, "status": "ERROR", "reasons": [], "gate": None, "measured": None, "error": None}
        results.append(entry)
        parts = re.fullmatch(r"([A-Za-z])(\d{1,5})([A-Za-z])", written.strip())
        if not parts:
            entry["error"] = "Write the change as one letter, a number and one letter, for example L99A."
            continue
        wild, number, mutant = parts.group(1).upper(), int(parts.group(2)), parts.group(3).upper()
        if wild not in protein_letters_1to3 or mutant not in protein_letters_1to3:
            entry["error"] = "Both letters must be standard amino acids."
            continue
        entry["variant"] = f"{wild}{number}{mutant}"
        if number not in chain:
            entry["error"] = f"Residue {number} is not observed in chain {ctx['chain_id']} of {ctx['pdb_id']}."
            continue
        found = protein_letters_3to1.get(chain[number].get_resname().title())
        if found != wild:
            # A numbering mismatch would check the wrong residue, so it is refused instead of evaluated.
            entry["error"] = f"Chain {ctx['chain_id']} has {found or chain[number].get_resname()} at {number} in {ctx['pdb_id']}, not {wild}."
            continue
        mut3 = protein_letters_1to3[mutant].upper()
        try:
            contacts = engine.interface_contacts(ctx["chain_id"], number)
        except Exception:
            contacts = None
        try:
            gate = physics.evaluate(ctx["chain_id"], number, mut3, ctx["catalytic_sites"], contacts)
            card = engine.score(ctx["chain_id"], number, mut3, gate["metrics"].get("active_site_dist_A"))
        except Exception as exc:
            entry["error"] = f"{type(exc).__name__}: {exc}"
            continue
        _reject_unmeasured_interface(gate, contacts)
        entry["status"] = gate["status"]
        entry["reasons"] = gate["reasons"]
        entry["gate"] = {**gate["metrics"], "interface_contacts": contacts}
        diagnostics = card["diagnostics"]
        entry["measured"] = {"rsa": diagnostics["rsa"], "neighbor_count": diagnostics["neighbor_count"],
                             "delta_vol_A3": diagnostics["delta_vol_A3"], "esm_llr": card["metrics"]["esm_llr"]}
    return {
        "pdb_id": ctx["pdb_id"], "chain_id": ctx["chain_id"], "protected_sites": ctx["catalytic_sites"],
        "sites_absent": ctx["sites_absent"], "clearance_A": ACTIVE_SITE_CLEARANCE_A,
        "source": {"url": RCSB_URL.format(pdb_id=ctx["pdb_id"]), "retrieved": started}, "results": results,
    }


def rank_scorecards(scorecards):
    """Sorts in place, best first, and says what it sorted by.

    The key is the fitted geometry + ESM-2 model's predicted ddG (higher = more stabilizing). How well that ranks, and how
    far off its values typically are, is measured on S669 and read from the model file, never typed here. A candidate with
    no prediction (ESM-2 not installed, or the weights file missing) goes after every predicted one, ordered by the
    composite among themselves, and the returned note says the composite was used so no one reads it as the model."""
    predicted = [c for c in scorecards if c.get("predicted_ddg_kcal_mol") is not None]
    if predicted:
        scorecards.sort(key=lambda c: (c.get("predicted_ddg_kcal_mol") is not None,
                                       c.get("predicted_ddg_kcal_mol") if c.get("predicted_ddg_kcal_mol") is not None else 0.0,
                                       c["composite_score_100"]), reverse=True)
    else:
        scorecards.sort(key=lambda c: c["composite_score_100"], reverse=True)
    model = predicted[0].get("prediction_model") if predicted else None
    if model:
        low, high = model["holdout_ci95"]
        accuracy = (f"Tested on S669 without having seen it, the model ranks variants at Spearman {model['holdout_spearman']:+.2f} "
                    f"(95% interval {low:+.2f} to {high:+.2f}). A predicted value is typically {model['typical_error_kcal']} kcal/mol "
                    f"from the measured one, where always guessing the average is off by {model['mean_guess_error_kcal']}: use it to "
                    f"order candidates, not to predict a value. The hand-weighted composite is reported but ranks at chance "
                    f"(Spearman {model['composite_spearman']:+.2f}).")
    if len(predicted) == len(scorecards) and predicted:
        return {"basis": "fitted_model", "model": model,
                "note": "Ranked by the fitted geometry + ESM-2 model's predicted ddG, best (most stabilizing) first. " + accuracy}
    if predicted:
        return {"basis": "mixed", "model": model,
                "note": "Some candidates have no ESM-2 score and are ranked after the rest by the hand-weighted composite, which ranks at chance. " + accuracy}
    return {"basis": "composite_fallback", "model": None,
            "note": "No fitted-model prediction was available (ESM-2 not installed or weights missing), so candidates are ordered by the hand-weighted composite, which ranks at chance on S669 (validation/RESULTS.md). Treat the order as unranked."}


def run_design(pdb_id, chain_id, goal, catalytic_sites, rounds=3, min_candidates=4, use_judge=True,
               reported_failures=None, uniprot_sequence=None):
    started = time.perf_counter()
    ctx = InputProcessor.fetch_and_prepare(pdb_id, chain_id, goal, catalytic_sites)
    physics = LocalPhysicsEngine(ctx["pdb_file"])
    engine = StabilityBenchmarkEngine(ctx["pdb_file"])
    functional_analysis = analyze_structure(
        physics.structure, ctx["chain_id"], ctx["pdb_id"], ctx["catalytic_sites"]
    )
    # assess_mutation takes objects; the analysis carries them as dicts, so rebuild them once per run, not per proposal.
    functional_sites = [FunctionalSite(**site) for site in functional_analysis.sites]
    functional_ligands = [Ligand(**ligand) for ligand in functional_analysis.ligands]
    reference = structure_context(ctx)
    normalised_failures = _normalise_reported_failures(reported_failures)
    if normalised_failures and (not isinstance(uniprot_sequence, str) or not uniprot_sequence):
        raise ValueError("A UniProt sequence is required to map paper-reported failures safely onto PDB residue numbers")
    failures_by_variant = {failure["variant"]: failure for failure in normalised_failures}
    chain_position_map = _chain_position_map(ctx, uniprot_sequence) if normalised_failures else {}
    if normalised_failures and not chain_position_map:
        raise ValueError("The PDB chain did not align closely enough to the UniProt sequence; paper-reported failures were not applied")
    ctx["reported_failures"] = normalised_failures

    evaluated = []
    rejection_logs = []
    passing = []
    seen = set()
    ai_error = None
    rounds_run = 0

    try:
        agent = LiveAgnesAIAgent()
    except ValueError as exc:
        agent = None
        ai_error = str(exc)

    if agent is not None:
        for round_num in range(1, rounds + 1):
            rounds_run = round_num
            try:
                proposals = agent.poll_proposals(ctx, round_num, rejection_logs)
            except Exception as exc:
                ai_error = f"Round {round_num} failed: {exc}"
                break
            if not isinstance(proposals, list):
                ai_error = f"Round {round_num} failed: proposals were not a list"
                break
            if not proposals:
                break

            for proposal_index, proposal in enumerate(proposals[:MAX_PROPOSALS_PER_ROUND], start=1):
                refusal = _refuse_proposal(proposal, physics.structure[0], ctx)
                if refusal is not None:
                    refusal.update(round=round_num, proposal_index=proposal_index)
                    evaluated.append(refusal)
                    rejection_logs.append({"mutation": refusal["mutation"], "reasons": refusal["reasons"]})
                    continue
                reported_failure = _reported_failure_for_proposal(proposal, ctx, failures_by_variant, chain_position_map)
                if reported_failure is not None:
                    refusal = _reported_failure_rejection(proposal, ctx, reported_failure, round_num, proposal_index)
                    evaluated.append(refusal)
                    rejection_logs.append({"mutation": refusal["mutation"], "reasons": refusal["reasons"]})
                    continue
                chain = proposal.get("chain") or ctx["chain_id"]
                res_num = proposal.get("res_num")
                mut_res3 = proposal.get("mut_res3")
                try:
                    contacts = engine.interface_contacts(chain, res_num)
                except Exception:
                    contacts = None
                try:
                    result = physics.evaluate(chain, res_num, mut_res3, ctx["catalytic_sites"], contacts)
                except Exception as exc:
                    result = {
                        "mutation": f"?{res_num}->{mut_res3}",
                        "status": "REJECTED",
                        "metrics": dict(_UNKNOWN_METRICS),
                        "reasons": [str(exc)],
                    }
                result["interface_contacts"] = contacts
                result.setdefault("chain", chain)
                result.setdefault("res_num", res_num)
                result.setdefault("mut_res3", mut_res3)
                result["round"] = round_num
                result["proposal_index"] = proposal_index
                result["ai_rationale"] = proposal.get("rationale", "")
                _reject_unmeasured_interface(result, contacts)
                assessment = _functional_assessment(
                    physics.structure, chain, res_num, mut_res3, functional_sites, functional_ligands)
                apply_functional_policy(result, assessment)
                evaluated.append(result)

                if result.get("status") == "PASSED":
                    candidate_key = (result.get("chain"), result.get("res_num"),
                                     result.get("insertion_code", ""), result.get("wt_res3"),
                                     result.get("mut_res3"))
                    if candidate_key not in seen:
                        seen.add(candidate_key)
                        passing.append(result)
                else:
                    rejection_logs.append({"mutation": result["mutation"], "reasons": result["reasons"]})

            if len(passing) >= min_candidates:
                break

    candidate_analyses = [candidate_analysis(result, physics.structure, functional_sites,
                                              functional_ligands, reference) for result in evaluated]
    unique_candidates = len({entry["candidate_id"] for entry in candidate_analyses})
    aggregate_metrics = {
        "proposals": len(evaluated), "unique_candidates": unique_candidates,
        "evaluated_candidates": len(evaluated), "eligible_candidates": len(passing),
        "functional_decisions": {name: sum(c["functional_decision"] == name for c in candidate_analyses)
                                 for name in ("BLOCK", "REVIEW", "NO_FLAG", "UNKNOWN")},
    }

    scorecards = []
    scoring_failures = []
    for candidate in passing:
        try:
            card = engine.score(
                candidate["chain"],
                candidate["res_num"],
                candidate["mut_res3"],
                candidate["metrics"]["active_site_dist_A"],
            )
        except Exception as exc:
            # A candidate that cannot be scored is not a candidate the run may forget: the run records which one and why.
            candidate["scoring_error"] = f"{type(exc).__name__}: {exc}"
            scoring_failures.append(f"{candidate['mutation']} could not be scored ({candidate['scoring_error']})")
            continue
        card["ai_rationale"] = candidate.get("ai_rationale", "")
        card["estimated_ddG_kcal_mol"] = candidate.get("estimated_ddG_kcal_mol")
        card["functional_site_assessment"] = candidate.get("functional_site_assessment")
        scorecards.append(card)

    ranking_basis = rank_scorecards(scorecards)

    verdicts = {"status": "unavailable", "reason": ai_error or "no passing candidates"}
    if use_judge and scorecards:
        try:
            verdicts = evaluate_with_agnes_reasoning(ctx["pdb_id"], ctx["goal"], scorecards)
        except Exception as exc:
            verdicts = {"status": "unavailable", "reason": str(exc)}

    round1 = [r for r in evaluated if r["round"] == 1]
    later = [r for r in evaluated if r["round"] > 1]
    latency = round(time.perf_counter() - started, 2)

    behavioral_started = time.perf_counter()
    behavioral_pipeline = _run_behavioral_pipeline(ctx, passing, scorecards)
    behavioral_pipeline["elapsed_s"] = round(time.perf_counter() - behavioral_started, 2)

    ddg_values = [c["metrics"]["ddG_kcal_mol"] for c in scorecards]
    tm_values = [c["metrics"]["predicted_dTm_C"] for c in scorecards]
    salt_values = [c["metrics"]["salt_bridge_delta"] for c in scorecards]
    sol_values = [c["metrics"]["solubility_score"] for c in scorecards]
    blosum_values = [c["metrics"]["blosum62_score"] for c in scorecards]

    # Sites the chain does not contain protect nothing, so they cannot earn a safety rate either.
    shielding = _has_protected_sites(ctx["catalytic_sites"], ctx["sites_absent"])
    benchmarks = {
        "benchmark_1_active_site_safety_rate": {
            "round_1_raw_llm_pct": _safety_rate(round1, shielding),
            "total_proposed": len(evaluated),
        },
        "benchmark_2_qc_pass_rate": {
            "round_1_pct": _pass_rate(round1),
            "round_2_plus_pct": _pass_rate(later),
            "rounds_with_proposals": sorted({r["round"] for r in evaluated}),
        },
        "benchmark_3_end_to_end_latency_s": {
            "seconds": latency,
            "target_seconds": 30,
            "rounds_run": rounds_run,
        },
        "benchmark_4_ddG_proxy": {
            "stabilizing_count": len([v for v in ddg_values if v <= 0.0]),
            "destabilizing_count": len([v for v in ddg_values if v > 0.0]),
            "mean_kcal_mol": round(sum(ddg_values) / len(ddg_values), 2) if ddg_values else None,
            "best_kcal_mol": min(ddg_values) if ddg_values else None,
        },
        "benchmark_5_delta_tm_C": {
            "mean": round(sum(tm_values) / len(tm_values), 2) if tm_values else None,
            "best": max(tm_values) if tm_values else None,
            "rigidification_count": len([v for v in tm_values if v > 0]),
        },
        "benchmark_6_salt_bridge_network": {
            "gains": len([v for v in salt_values if v > 0]),
            "losses": len([v for v in salt_values if v < 0]),
            "net_delta": sum(salt_values),
        },
        "benchmark_7_surface_solubility": {
            "mean_score": round(sum(sol_values) / len(sol_values), 1) if sol_values else None,
            "below_60_count": len([v for v in sol_values if v < 60]),
            "min_score": min(sol_values) if sol_values else None,
        },
        "benchmark_8_evolution_and_structure": {
            "conservative_count": len([c for c in scorecards if c["diagnostics"]["conservative_swap"]]),
            "caution_count": len([c for c in scorecards if c["diagnostics"]["caution_flag"]]),
            "secondary_structure_incompatible_count": len(
                [c for c in scorecards if not c["metrics"]["secondary_structure_compatible"]]
            ),
            "mean_blosum62": round(sum(blosum_values) / len(blosum_values), 2) if blosum_values else None,
        },
    }

    ranked_candidates = [
        {
            "rank": index,
            "mutation": card["mutation"],
            "composite_score_100": card["composite_score_100"],
            "predicted_ddg_kcal_mol": card.get("predicted_ddg_kcal_mol"),
            "metrics": card["metrics"],
        }
        for index, card in enumerate(scorecards, start=1)
    ]

    return {
        "run_id": uuid.uuid4().hex,
        "analysis_schema_version": SCHEMA_VERSION,
        "policy_version": POLICY_VERSION,
        "structure_context": reference,
        "functional_sites": functional_analysis.to_dict(),
        "candidate_analyses": candidate_analyses,
        "aggregate_metrics": aggregate_metrics,
        "provider_status": {"mutant_modeling": "not_configured", "stability_prediction": "not_configured"},
        "provenance": {"reference_sha256": reference["sha256"]},
        "warnings": list(functional_analysis.warnings) + scoring_failures,
        "reported_failures": normalised_failures,
        "protein": {
            "pdb_id": ctx["pdb_id"],
            "chain_id": ctx["chain_id"],
            "goal": ctx["goal"],
            "catalytic_sites": ctx["catalytic_sites"],
            "site_protection": _site_protection_note(ctx["catalytic_sites"], ctx["sites_absent"], ctx["chain_id"]),
            "total_residues": ctx["total_residues"],
        },
        "ai": {
            "provider": agent.provider if agent else None,
            "model": agent.model if agent else None,
            "rounds_run": rounds_run,
            "error": ai_error,
        },
        "benchmarks": benchmarks,
        "functional_site_analysis": functional_analysis.to_dict(),
        "behavioral_pipeline": behavioral_pipeline,
        "ranked_verdicts": verdicts.get("ranked_verdicts", []),
        "executive_recommendation": verdicts.get("executive_recommendation", ""),
        "judge": {k: v for k, v in verdicts.items() if k not in ("ranked_verdicts", "executive_recommendation", "ranked_candidates")},
        "scorecards": scorecards,
        "ranking": ranking_basis,
        "ranked_candidates": ranked_candidates,
        "viewer": build_viewer_payload(ctx, evaluated, ranked_candidates),
        "evaluated": evaluated,
        "latency_s": latency,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
