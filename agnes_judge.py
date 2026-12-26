import json
import os

import requests

AGNES_ENDPOINT = os.environ.get("AGNES_ENDPOINT_URL", "https://apihub.agnes-ai.com/v1/chat/completions")
PRIMARY_MODEL = os.environ.get("AGNES_JUDGE_MODEL", "agnes-2.5-pro")
FALLBACK_MODEL = os.environ.get("AGNES_JUDGE_FALLBACK_MODEL", "agnes-3.0-flash")

JUDGE_PROMPT = """You are Agnes AI, the multi-criteria biophysical judge for the Syntheos protein design workbench.
Task: rank_and_critique_stability
Target protein: {protein_id}
Engineering goal: {engineering_goal}

Scorecard of every mutation that already passed the 3D geometry gate (active-site clearance, steric clash, disulfide protection):
{candidates_json}

Judge the multi-objective trade-offs directly against the engineering goal: thermodynamic folding free energy (ddG_kcal_mol, negative is stabilizing),
thermal stability (predicted_dTm_C), salt-bridge network integrity (salt_bridge_delta), surface solubility (solubility_score, 0-100),
evolutionary tolerance (blosum62_score), secondary-structure compatibility, and active-site clearance (active_site_clearance_A).

Return ONLY a JSON object with this exact schema:
{{
  "ranked_verdicts": [
    {{
      "rank": 1,
      "mutation": "GLU7->ASP",
      "tier": "GOLD_CANDIDATE",
      "composite_confidence": 92,
      "biophysical_summary": "One or two sentences of biophysical justification.",
      "tradeoff_note": "One sentence on the trade-off versus the runner-up candidates."
    }}
  ],
  "executive_recommendation": "One sentence naming the mutation to prioritise first."
}}

Rules:
- Rank every candidate exactly once, best first, with contiguous ranks starting at 1.
- tier must be one of GOLD_CANDIDATE, SILVER_CANDIDATE, BRIDGE_CANDIDATE, REJECT.
- composite_confidence is an integer from 0 to 100.
- Prefer candidates with ddG_kcal_mol <= 0, high solubility_score, and wide active-site clearance.
"""


def build_judge_payload(protein_id, engineering_goal, candidates):
    return {
        "task": "rank_and_critique_stability",
        "protein_id": protein_id,
        "engineering_goal": engineering_goal,
        "candidates": [
            {"mutation": c["mutation"], "metrics": c["metrics"]} for c in candidates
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
    response = requests.post(AGNES_ENDPOINT, headers=headers, json=payload, timeout=60)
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
