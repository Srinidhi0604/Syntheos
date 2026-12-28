import json
import os
from typing import Annotated
import threading
import tempfile

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from pipeline import run_design, run_gate
from request_ids import CHAIN_ID_PATTERN, PDB_ID_PATTERN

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


Coordinate = Annotated[float, Field(ge=-9999, le=9999, allow_inf_nan=False)]
Point = tuple[Coordinate, Coordinate, Coordinate]


class SurfaceFit(BaseModel):
    # The browser supplies the already matched positions in display order.
    pairs: list[tuple[Point, Point]] = Field(min_length=3, max_length=6000)
    display_chains: tuple[list[str], list[str]] | None = None


def aligned_pdb(chains, rotation, translation):
    """Build an in-memory first-model display copy without persisting public downloads."""
    import numpy as np
    if not all(chains) or sum(map(len, chains)) > 99999:
        raise HTTPException(422, "Expected two chains with up to 99999 atoms total")
    records = ["REMARK   1 DISPLAY COPY A REFERENCE B ALIGNED. FIRST MODEL ATOM RECORDS ONLY"]
    serial = 0
    for label, lines in zip("AB", chains):
        for line in lines:
            if not (54 <= len(line) <= 80 and line.startswith("ATOM  ") and line.isascii() and line.isprintable()):
                raise HTTPException(422, "Invalid ATOM record")
            try:
                xyz = np.array([float(line[k:k+8]) for k in (30, 38, 46)])
            except ValueError:
                raise HTTPException(422, "Invalid coordinates")
            if label == "B":
                xyz = xyz @ rotation + translation
            fields = "".join(f"{v:8.3f}" for v in xyz)
            if not np.isfinite(xyz).all() or len(fields) != 24:
                raise HTTPException(422, "Coordinates exceed PDB format")
            serial += 1
            records.append(f"ATOM  {serial:5d}" + line[11:21] + label + line[22:30] + fields + line[54:])
        records.append("TER")
    return "\n".join(records) + "\nEND\n"


@app.post("/api/v1/superpose")
def superpose(request: SurfaceFit):
    """Rigidly fit paired C-alpha coordinates. No file writes or model calls."""
    import numpy as np
    from Bio.PDB import Superimposer
    from Bio.PDB.Atom import Atom

    fixed, moving = np.asarray(request.pairs, dtype=float).transpose(1, 0, 2)
    if any(np.linalg.matrix_rank(x - x.mean(axis=0)) < 2 for x in (fixed, moving)):
        raise HTTPException(422, "Non-collinear positions required")

    def atoms(points):
        return [Atom("CA", p, 0., 1., " ", " CA ", i, element="C") for i, p in enumerate(points, 1)]

    fit = Superimposer()
    fit.set_atoms(atoms(fixed), atoms(moving))
    rotation, translation = fit.rotran
    aligned = moving @ rotation + translation
    distances = np.linalg.norm(fixed - aligned, axis=1)
    return {"pdb": aligned_pdb(request.display_chains, rotation, translation) if request.display_chains else None,
            "rmsd": float(fit.rms), "distances": distances.tolist(),
            "aligned": aligned.tolist(), "rotation": rotation.tolist(),
            "translation": translation.tolist()}


class ReportedFailure(BaseModel):
    """A paper-verified mutation failure pin from MutationEvidence."""
    variant: str = Field(pattern=r"^[ACDEFGHIKLMNPQRSTVWY][1-9][0-9]{0,4}[ACDEFGHIKLMNPQRSTVWY]$")
    failure: str = Field(min_length=1, max_length=80)
    quote: str = Field(min_length=1, max_length=420)
    doi: str | None = Field(default=None, max_length=200)
    title: str | None = Field(default=None, max_length=300)


class DesignRequest(BaseModel):
    """What a caller may ask for. pdb_id becomes a file name and part of a download URL, so it is held to the shape of a real
    PDB ID, the same shape the page enforces (_run_path below does the same job for a run id). rounds is one model call each:
    the default is 3 and a run that has not found its candidates in 10 will not, so 10 is the ceiling. A value outside a limit
    is a 422 naming the field, not a silent clamp and not a 502."""
    pdb_id: str = Field(pattern=PDB_ID_PATTERN)
    chain_id: str = Field("A", pattern=CHAIN_ID_PATTERN)
    goal: str = Field("", max_length=2000)
    protected_sites: list[Annotated[int, Field(ge=0)]] = Field(default_factory=list, max_length=200)
    reported_failures: list[ReportedFailure] = Field(default_factory=list, max_length=200)
    uniprot_sequence: str | None = Field(default=None, pattern=r"^[A-Z]+$", max_length=100000)
    rounds: int = Field(3, ge=1, le=10)
    use_judge: bool = True


class GateRequest(BaseModel):
    """Variants the caller already chose, checked against one chain. The ids are held to the same shapes as DesignRequest, and the
    list is capped, so a request cannot become an unbounded number of structure evaluations."""
    pdb_id: str = Field(pattern=PDB_ID_PATTERN)
    chain_id: str = Field("A", pattern=CHAIN_ID_PATTERN)
    variants: list[Annotated[str, Field(min_length=3, max_length=10)]] = Field(min_length=1, max_length=10)
    protected_sites: list[Annotated[int, Field(ge=0)]] = Field(default_factory=list, max_length=200)


def _run_path(run_id):
    # The same job for a run id that DesignRequest does for a pdb_id: nothing from a request reaches a path unchecked.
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
        target = _run_path(run["run_id"])
        temporary = None
        try:
            with tempfile.NamedTemporaryFile("w", dir=RUNS_DIR, prefix=".run-", suffix=".tmp",
                                             encoding="utf-8", delete=False) as handle:
                temporary = handle.name
                json.dump(run, handle, indent=2, allow_nan=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, target)
        finally:
            if temporary and os.path.exists(temporary):
                os.unlink(temporary)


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
            reported_failures=[item.model_dump() for item in request.reported_failures],
            uniprot_sequence=request.uniprot_sequence,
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
        "analysis_schema_version": run.get("analysis_schema_version"),
        "structure_context": run.get("structure_context"),
        "candidate_analyses": run.get("candidate_analyses", []),
        "aggregate_metrics": run.get("aggregate_metrics"),
        "reported_failure_count": len(run.get("reported_failures", [])),
    }


@app.post("/api/v1/gate")
def check_gate(request: GateRequest):
    """Deterministic: no model, no API key. A bad chain or id is the caller's 422; an unreachable structure source is a 502."""
    try:
        return run_gate(request.pdb_id, request.chain_id, request.variants, request.protected_sites)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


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
        "analysis_schema_version": run.get("analysis_schema_version"),
        "policy_version": run.get("policy_version"),
        "structure_context": run.get("structure_context"),
        "functional_sites": run.get("functional_sites"),
        "candidate_analyses": run.get("candidate_analyses", []),
        "aggregate_metrics": run.get("aggregate_metrics"),
        "provider_status": run.get("provider_status"),
        "provenance": run.get("provenance"),
        "warnings": run.get("warnings", []),
        "reported_failures": run.get("reported_failures", []),
        "evaluated": run.get("evaluated", []),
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
