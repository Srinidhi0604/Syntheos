import json
import os

import requests

AGNES_ENDPOINT = os.environ.get("AGNES_ENDPOINT_URL", "https://apihub.agnes-ai.com/v1/chat/completions")
PRIMARY_MODEL = os.environ.get("AGNES_JUDGE_MODEL", "agnes-3.0-pro")
FALLBACK_MODEL = os.environ.get("AGNES_JUDGE_FALLBACK_MODEL", "agnes-3.0-flash")

JUDGE_PROMPT = """You are Agnes AI, the biophysical judge for the Syntheos protein design workbench.
Task: rank_and_critique_stability
Target protein: {protein_id}
Engineering goal: {engineering_goal}

Every mutation below already passed the 3D geometry gate (active-site clearance, steric clash, disulfide protection).
Each candidate carries only measured inputs, none of them a predicted stability value:
- rsa: relative solvent accessibility of the site, 0 buried to 1 exposed.
- neighbor_count: residues in contact with the site; high means a packed core position.
- delta_vol_A3: side-chain volume change, mutant minus wild type, in cubic angstroms.
- secondary_structure: DSSP-style class at the site.
- esm_llr: ESM-2 log-likelihood ratio, mutant versus wild type; negative means the language model finds the mutant less likely.
- conservation (only when present): entropy and log-odds of wild type and mutant in homologs, and the effective number of aligned sequences.
- active_site_clearance_A: distance to the catalytic site, when one was given.

No composite score or predicted ddG is supplied, because none has been shown to rank variants. Reason from the measured inputs
and the engineering goal. Where the inputs disagree or are weak, say so and use a low composite_confidence; do not invent
numbers that were not given.

Candidates:
{candidates_json}

Return ONLY a JSON object with this exact schema:
{{
  "ranked_verdicts": [
    {{
      "rank": 1,
      "mutation": "GLU7->ASP",
      "tier": "GOLD_CANDIDATE",
      "composite_confidence": 92,
      "biophysical_summary": "One or two sentences of biophysical justification that cite the measured inputs.",
      "tradeoff_note": "One sentence on the trade-off versus the runner-up candidates."
    }}
  ],
  "executive_recommendation": "One sentence naming the mutation to prioritise first."
}}

Rules:
- Rank every candidate exactly once, best first, with contiguous ranks starting at 1.
- tier must be one of GOLD_CANDIDATE, SILVER_CANDIDATE, BRIDGE_CANDIDATE, REJECT.
- composite_confidence is an integer from 0 to 100.
"""

# The measured inputs the judge sees. Everything else on a scorecard (the hand-weighted composite and its parts) is left out.
MEASURED_DIAGNOSTICS = ("rsa", "neighbor_count", "delta_vol_A3", "secondary_structure")


def measured_inputs(card):
    """The measured features of one scorecard, with absent values left out rather than filled."""
    d, m = card.get("diagnostics") or {}, card.get("metrics") or {}
    out = {k: d[k] for k in MEASURED_DIAGNOSTICS if d.get(k) is not None}
    if m.get("esm_llr") is not None:
        out["esm_llr"] = m["esm_llr"]
    if m.get("active_site_clearance_A") is not None:
        out["active_site_clearance_A"] = m["active_site_clearance_A"]
    if card.get("conservation"):
        out["conservation"] = card["conservation"]
    return out


def build_judge_payload(protein_id, engineering_goal, candidates):
    return {
        "task": "rank_and_critique_stability",
        "protein_id": protein_id,
        "engineering_goal": engineering_goal,
        "candidates": [
            {"mutation": c["mutation"], "measured": measured_inputs(c)} for c in candidates
        ],
    }


def _chat_completion(prompt, model, api_key, temperature=0.2):
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "response_format": {"type": "json_object"},
        "temperature": temperature,
    }
    response = requests.post(AGNES_ENDPOINT, headers=headers, json=payload, timeout=180)  # the judge thinks first; 60 seconds sent it to the failover
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"]


def _parse_verdicts(raw_text):
    text = raw_text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
    data = json.loads(text)
    verdicts = data.get("ranked_verdicts")
    if not isinstance(verdicts, list) or not verdicts:
        raise ValueError("response is missing ranked_verdicts")
    for position, verdict in enumerate(verdicts, start=1):
        verdict.setdefault("rank", position)
        verdict.setdefault("mutation", "")
        # tier and composite_confidence are the model's own judgement: left out, they stay out, never a stand-in
        # number the page would show as if the model had said it. rank falls back to list order, which is the order
        # the model returned the verdicts in.
        verdict.setdefault("biophysical_summary", "")
        verdict.setdefault("tradeoff_note", "")
    data.setdefault("executive_recommendation", "")
    return data


def agnes_api_key(explicit=None):
    """The Agnes key. AGNES_API_KEY is canonical (it is what tools/start-agnes.ps1 and the Java
    side use); AGNES_AI_API_KEY is accepted for older local setups."""
    return explicit or os.environ.get("AGNES_API_KEY") or os.environ.get("AGNES_AI_API_KEY")


def evaluate_with_agnes_reasoning(protein_id, engineering_goal, candidates, api_key=None):
    if not candidates:
        return {"status": "skipped", "reason": "no passing candidates to judge"}
    api_key = agnes_api_key(api_key)
    if not api_key:
        raise ValueError("Set AGNES_API_KEY (or AGNES_AI_API_KEY) to use the Agnes judge")

    payload = build_judge_payload(protein_id, engineering_goal, candidates)
    prompt = JUDGE_PROMPT.format(
        protein_id=protein_id,
        engineering_goal=engineering_goal,
        candidates_json=json.dumps(payload, indent=2),
    )

    errors = []
    for model in (PRIMARY_MODEL, FALLBACK_MODEL):
        try:
            raw_text = _chat_completion(prompt, model, api_key)
            verdicts = _parse_verdicts(raw_text)
            verdicts["model"] = model
            verdicts["status"] = "ok"
            verdicts["ranked_candidates"] = payload["candidates"]
            return verdicts
        except Exception as exc:
            errors.append(f"{model}: {exc}")

    raise RuntimeError("; ".join(errors))
