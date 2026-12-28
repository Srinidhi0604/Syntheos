"""Optional ESM-2 zero-shot scoring for point mutations.

The score is the protein language model's log-likelihood ratio at the mutated
site, `log p(mut) - log p(wt)`, read off one forward pass over the wild-type
sequence. Positive means the model finds the mutant residue at least as
plausible as the wild type; negative means it does not.

Why this module exists: validated against 669 experimentally measured variants
(see validation/RESULTS.md), the hand-written benchmarks 4-8 correlate with
measured ddG at chance, while this score carries real signal on its own and more when combined with the geometry
features. The figures are in validation/out/scoreboard.json, not restated here. It is reported
alongside the scorecard; it is NOT folded into the composite, because the
composite's weights were never fit to data and adding a term to them would
not fix that. The ranking model that
replaces the composite (models/stability-linear.json, fit by validation/fit_model.py)
does use it, as one of ten fitted features.

Everything here is optional. `torch` and `fair-esm` are not in
requirements.txt, so `score_mutation` returns None when they are absent and
the rest of the engine is unaffected.

Model: `SYNTHEOS_ESM_MODEL`, default `esm2_t12_35M_UR50D` (~150 MB). The 650M
checkpoint scored +0.25 against the 35M's +0.24 on the same variants, so the
small one is the default; size buys almost nothing here.
"""
import os
import threading

DEFAULT_MODEL = "esm2_t12_35M_UR50D"
_LOCK = threading.Lock()
_STATE = {"tried": False, "model": None, "alphabet": None, "error": None}
_LOGPROB_CACHE = {}
# Per-process cache of per-sequence log-probs (~L x 33 floats each, ~40 KB at L=300).
# 32 was fine for one scorecard; a multi-protein validation worker re-ran the model
# whenever the working set exceeded it. Override with SYNTHEOS_ESM_CACHE.
_CACHE_LIMIT = int(os.environ.get("SYNTHEOS_ESM_CACHE", "4096"))


def model_name():
    return os.environ.get("SYNTHEOS_ESM_MODEL", DEFAULT_MODEL)


def _load():
    """Load the checkpoint once. Failures are remembered, not retried."""
    if _STATE["tried"]:
        return _STATE["model"] is not None
    with _LOCK:
        if _STATE["tried"]:
            return _STATE["model"] is not None
        _STATE["tried"] = True
        try:
            import torch  # noqa: F401
            import esm as fair_esm
        except ImportError as exc:
            _STATE["error"] = f"ESM-2 not installed ({exc}); pip install torch fair-esm"
            return False
        try:
            model, alphabet = getattr(fair_esm.pretrained, model_name())()
        except Exception as exc:  # unknown name, or the checkpoint could not be fetched
            _STATE["error"] = f"could not load {model_name()}: {type(exc).__name__}: {exc}"
            return False
        model.eval()
        _STATE["model"] = model
        _STATE["alphabet"] = alphabet
        return True


def unavailable_reason():
    """Why scoring returns None, or None when it works. Safe to call anytime."""
    _load()
    return _STATE["error"]


def _log_probs(sequence):
    """Per-position log-softmax over the alphabet, cached per sequence."""
    cached = _LOGPROB_CACHE.get(sequence)
    if cached is not None:
        return cached
    import torch

    model, alphabet = _STATE["model"], _STATE["alphabet"]
    _, _, tokens = alphabet.get_batch_converter()([("seq", sequence)])
    with torch.no_grad():
        out = torch.log_softmax(model(tokens)["logits"][0], dim=-1)
    if len(_LOGPROB_CACHE) >= _CACHE_LIMIT:
        _LOGPROB_CACHE.clear()
    _LOGPROB_CACHE[sequence] = out
    return out


def score_mutation(sequence, position, wt, mut):
    """log p(mut) - log p(wt) at `position` (1-based) in `sequence`.

    Returns None when ESM-2 is unavailable, the position is out of range, or
    the sequence does not carry `wt` there. One-letter codes.
    """
    if not sequence or not _load():
        return None
    if not (1 <= position <= len(sequence)) or sequence[position - 1] != wt:
        return None
    alphabet = _STATE["alphabet"]
    try:
        wt_idx, mut_idx = alphabet.get_idx(wt), alphabet.get_idx(mut)
    except KeyError:
        return None
    # Token layout is [cls] + residues + [eos], so residue `position` sits at
    # token index `position`.
    row = _log_probs(sequence)[position]
    return round(float(row[mut_idx] - row[wt_idx]), 3)
