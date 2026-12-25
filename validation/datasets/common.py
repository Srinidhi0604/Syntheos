"""Shared plumbing: normalized records, resumable download, checksums, sign evidence."""
import hashlib
import json
import os
import urllib.request
from datetime import date

from . import SCHEMA

CAVITY_WT = set("LIMFWYV")   # large hydrophobics ...
SMALL_MUT = set("AG")        # ... to Ala/Gly: the classic destabilizing cavity


def record(**kw):
    r = {k: None for k in SCHEMA}
    r["extra"] = {}
    unknown = set(kw) - set(SCHEMA)
    if unknown:
        raise KeyError(f"not in schema: {unknown}")
    r.update(kw)
    return r


def write_jsonl(path, rows):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    n = 0
    with open(path, "w") as fh:
        for r in rows:
            fh.write(json.dumps(r, separators=(",", ":")) + "\n")
            n += 1
    return n


def read_jsonl(path):
    with open(path) as fh:
        for line in fh:
            if line.strip():
                yield json.loads(line)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch_file(url, dest_dir, filename, expected_size=None):
    """Resumable (HTTP Range) download. Records checksum + date in sources.json. Returns path."""
    os.makedirs(dest_dir, exist_ok=True)
    path = os.path.join(dest_dir, filename)
    have = os.path.getsize(path) if os.path.exists(path) else 0
    if expected_size and have == expected_size:
        pass
    else:
        req = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
        try:
            resp = urllib.request.urlopen(req)
        except urllib.error.HTTPError as exc:
            if exc.code == 416:   # already complete
                resp = None
            else:
                raise
        if resp is not None:
            mode = "ab" if have and resp.status == 206 else "wb"
            with open(path, mode) as fh:
                while chunk := resp.read(1 << 20):
                    fh.write(chunk)
    size = os.path.getsize(path)
    if expected_size and size != expected_size:
        raise RuntimeError(f"{filename}: got {size} bytes, source advertises {expected_size}")
    manifest = os.path.join(dest_dir, "sources.json")
    m = json.load(open(manifest)) if os.path.exists(manifest) else {}
    m[filename] = {"url": url, "bytes": size, "sha256": sha256(path),
                   "retrieved": date.today().isoformat()}
    json.dump(m, open(manifest, "w"), indent=1)
    return path


def sign_evidence(records, tier_dir, declared, per_group=None):
    """Empirical orientation check, written to <tier_dir>/sign_evidence.json.

    Cavity mutations (large hydrophobic -> Ala/Gly, wt != mut) are destabilizing
    in any assay where such a swap matters, so their mean value relative to the
    all-variant mean says which direction 'destabilizing' points in the data.
    `declared` is 'low_is_destabilizing' or 'high_is_destabilizing'; mismatch is
    reported loudly, never silently flipped.
    """
    import numpy as np

    if per_group:
        return _per_group_evidence(records, tier_dir, declared, per_group)
    vals = np.array([r["value"] for r in records if r["value"] is not None], float)
    cav = np.array([r["value"] for r in records if r["value"] is not None
                    and r["wt"] in CAVITY_WT and r["mut"] in SMALL_MUT], float)
    if len(cav) < 20:
        ev = {"ok": None, "why": f"only {len(cav)} cavity variants; cannot check orientation"}
    else:
        inferred = "low_is_destabilizing" if cav.mean() < vals.mean() else "high_is_destabilizing"
        ev = {"ok": inferred == declared, "declared": declared, "inferred": inferred,
              "n_cavity": int(len(cav)), "mean_cavity": float(cav.mean()),
              "mean_all": float(vals.mean()), "n_all": int(len(vals)),
              "frac_negative": float((vals < 0).mean())}
    os.makedirs(tier_dir, exist_ok=True)
    json.dump(ev, open(os.path.join(tier_dir, "sign_evidence.json"), "w"), indent=1)
    return ev


def _per_group_evidence(records, tier_dir, declared, key):
    """Orientation per group (e.g. per DMS assay): raw scores are on assay-specific scales, so
    pooling them would be meaningless. Reports how many groups agree with `declared`."""
    import numpy as np
    from collections import defaultdict
    g = defaultdict(list)
    for r in records:
        g[r[key]].append(r)
    agree = disagree = skipped = 0
    for rs in g.values():
        v = np.array([r["value"] for r in rs], float)
        cav = np.array([r["value"] for r in rs if r["wt"] in CAVITY_WT and r["mut"] in SMALL_MUT], float)
        if len(cav) < 20:
            skipped += 1
            continue
        inferred = "low_is_destabilizing" if cav.mean() < v.mean() else "high_is_destabilizing"
        agree += inferred == declared
        disagree += inferred != declared
    ev = {"ok": disagree == 0 and agree > 0, "declared": declared, "groups": len(g),
          "agree": agree, "disagree": disagree, "skipped_lt20_cavity": skipped}
    os.makedirs(tier_dir, exist_ok=True)
    json.dump(ev, open(os.path.join(tier_dir, "sign_evidence.json"), "w"), indent=1)
    return ev
