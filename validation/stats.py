"""Shared metrics: Spearman, Pearson, AUC and bootstrap intervals.

The ranking and correlation code is the same arithmetic combine.py and
nonlinear.py always used, moved here so every script reports the same numbers.
"""
import math

import numpy as np


def ranks(xs):
    """Average ranks, 1-based, ties share the mean rank (same values the old hand-rolled loop gave)."""
    try:
        from scipy.stats import rankdata
        return rankdata(np.asarray(xs, float), method="average")
    except ImportError:  # scipy is optional; slow path
        xs = list(xs)
        order = sorted(range(len(xs)), key=lambda i: xs[i])
        out = [0.0] * len(xs)
        i = 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
                j += 1
            for k in range(i, j + 1):
                out[order[k]] = (i + j) / 2.0 + 1.0
            i = j + 1
        return np.array(out)


def pearson(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    a, b = a - a.mean(), b - b.mean()
    d = math.sqrt((a**2).sum() * (b**2).sum())
    return float((a * b).sum() / d) if d else float("nan")


def spearman(a, b):
    return pearson(ranks(a), ranks(b))


def auc(scores, labels):
    """P(stabilizing outranks destabilizing); rank-sum form, ties count half."""
    scores, labels = np.asarray(scores, float), np.asarray(labels, bool)
    n_pos, n_neg = int(labels.sum()), int((~labels).sum())
    if not n_pos or not n_neg:
        return float("nan")
    r = ranks(scores)
    return float((r[labels].sum() - n_pos * (n_pos + 1) / 2) / (n_pos * n_neg))


def bootstrap_ci(metric, pred, truth, groups=None, n_boot=1000, seed=0, alpha=0.05):
    """(point, lo, hi, n). With `groups`, resamples whole groups (cluster bootstrap),
    which is the honest interval when variants within a protein are not independent."""
    pred, truth = np.asarray(pred, float), np.asarray(truth, float)
    n = len(pred)
    point = metric(pred, truth) if n > 2 else float("nan")
    if n < 5:
        return point, float("nan"), float("nan"), n
    rng = np.random.default_rng(seed)
    if groups is None:
        draws = (rng.integers(0, n, n) for _ in range(n_boot))
    else:
        groups = np.asarray(groups)
        members = {g: np.flatnonzero(groups == g) for g in np.unique(groups)}
        keys = list(members)
        draws = (np.concatenate([members[keys[k]] for k in rng.integers(0, len(keys), len(keys))])
                 for _ in range(n_boot))
    vals = []
    for idx in draws:
        v = metric(pred[idx], truth[idx])
        if not math.isnan(v):
            vals.append(v)
    if not vals:
        return point, float("nan"), float("nan"), n
    lo, hi = np.percentile(vals, [100 * alpha / 2, 100 * (1 - alpha / 2)])
    return point, float(lo), float(hi), n


def paired_bootstrap(a, b, truth, groups, n_boot=1000, seed=0, alpha=0.05):
    """(rho(a) - rho(b), lo, hi, n) on the same variants, resampling whole groups so both predictors see the same draw.
    The interval on a difference is what says whether two predictors can be told apart; two overlapping intervals
    on their separate rhos cannot say that."""
    a, b, truth, groups = (np.asarray(v) for v in (a, b, truth, groups))
    a, b, truth = a.astype(float), b.astype(float), truth.astype(float)
    n = len(truth)
    point = spearman(a, truth) - spearman(b, truth)
    members = [np.flatnonzero(groups == g) for g in np.unique(groups)]
    rng = np.random.default_rng(seed)
    diffs = []
    for _ in range(n_boot):
        idx = np.concatenate([members[k] for k in rng.integers(0, len(members), len(members))])
        d = spearman(a[idx], truth[idx]) - spearman(b[idx], truth[idx])
        if not math.isnan(d):
            diffs.append(d)
    lo, hi = np.percentile(diffs, [100 * alpha / 2, 100 * (1 - alpha / 2)])
    return float(point), float(lo), float(hi), n


def weighted_spearman(a, b, w):
    """Spearman with per-observation weights (weighted Pearson on ranks)."""
    ra, rb, w = ranks(a), ranks(b), np.asarray(w, float)
    w = w / w.sum()
    ma, mb = (w * ra).sum(), (w * rb).sum()
    cov = (w * (ra - ma) * (rb - mb)).sum()
    d = math.sqrt((w * (ra - ma) ** 2).sum() * (w * (rb - mb) ** 2).sum())
    return float(cov / d) if d else float("nan")
