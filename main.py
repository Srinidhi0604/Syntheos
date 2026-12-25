import json
import os
import threading

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from pipeline import run_design

RUNS_DIR = os.path.join("data", "design-runs")
_RUNS_LOCK = threading.RLock()

_DEFAULT_ORIGINS = "http://localhost:8080,http://127.0.0.1:8080"
app = FastAPI(title="Syntheos Stability Benchmarking & Agnes AI Reasoning")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("SYNTHEOS_BENCHMARK_ORIGINS", _DEFAULT_ORIGINS).split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class DesignRequest(BaseModel):
    pdb_id: str
    chain_id: str = "A"
    goal: str = ""
    protected_sites: list[int] = Field(default_factory=list)
    rounds: int = 3
    use_judge: bool = True


def _run_path(run_id):
    if not run_id or any(sep in run_id for sep in ("..", "/", "\\")):
        raise HTTPException(status_code=400, detail="invalid run_id")
    return os.path.join(RUNS_DIR, f"{run_id}.json")


def _load(run_id):
    path = _run_path(run_id)
    with _RUNS_LOCK:
        if not os.path.exists(path):
            raise HTTPException(status_code=404, detail=f"design run {run_id} not found")
        with open(path) as handle:
            return json.load(handle)


def _save(run):
    os.makedirs(RUNS_DIR, exist_ok=True)
    with _RUNS_LOCK:
        with open(os.path.join(RUNS_DIR, f"{run['run_id']}.json"), "w") as handle:
            json.dump(run, handle, indent=2, allow_nan=False)


@app.post("/api/v1/design")
def create_design(request: DesignRequest):
    try:
        run = run_design(
            pdb_id=request.pdb_id,
            chain_id=request.chain_id,
            goal=request.goal,
            catalytic_sites=request.protected_sites,
            rounds=request.rounds,
            use_judge=request.use_judge,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    _save(run)
    return {
        "run_id": run["run_id"],
        "pdb_id": run["protein"]["pdb_id"],
        "chain_id": run["protein"]["chain_id"],
        "candidate_count": len(run["scorecards"]),
        "ranked_verdicts": run["ranked_verdicts"],
        "executive_recommendation": run["executive_recommendation"],
        "benchmarks": run["benchmarks"],
        "behavioral_pipeline": run.get("behavioral_pipeline") or {"error": None, "candidates": []},
        "viewer": run["viewer"],
    }


def recorded_rounds(run):
    """Summarize only rows present in the archive, without inferring later rounds."""
    groups = {}
    for entry in run.get("evaluated") or []:
        if not isinstance(entry, dict):
            continue
        number = entry.get("round")
        if type(number) is not int or number < 1:
            continue
        group = groups.setdefault(number, {"round": number, "total": 0, "passed": 0, "rejected": 0})
        group["total"] += 1
        status = str(entry.get("status", "")).lower()
        if status in ("passed", "rejected"):
            group[status] += 1
    return [groups[key] for key in sorted(groups)]


@app.get("/api/v1/design/{run_id}")
def get_design(run_id: str):
    run = _load(run_id)
    return {
        "run_id": run["run_id"],
        "protein": run["protein"],
        "ai": run["ai"],
        "recorded_rounds": recorded_rounds(run),
        "benchmarks": run["benchmarks"],
        "ranked_verdicts": run["ranked_verdicts"],
        "executive_recommendation": run["executive_recommendation"],
        "judge": run["judge"],
        "scorecards": run["scorecards"],
        "ranked_candidates": run["ranked_candidates"],
        "behavioral_pipeline": run.get("behavioral_pipeline") or {"error": None, "candidates": []},
        "viewer": run["viewer"],
        "latency_s": run["latency_s"],
        "generated_at": run["generated_at"],
    }


@app.get("/api/v1/design")
def list_designs():
    with _RUNS_LOCK:
        if not os.path.isdir(RUNS_DIR):
            return {"runs": []}
        runs = [
            os.path.splitext(name)[0]
            for name in sorted(os.listdir(RUNS_DIR))
            if name.endswith(".json")
        ]
    return {"runs": runs}


@app.get("/healthz")
def health():
    return {"status": "ready"}
