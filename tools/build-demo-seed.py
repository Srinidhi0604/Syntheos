#!/usr/bin/env python3
"""Copy only the protein demo records from data/ into deploy/demo-seed/ for a hosted instance.

No accounts, auth secrets, API keys, usage logs or unrelated sessions are copied. The hosted
gateway seeds its own demo owner from SYNTHEOS_DEMO_OWNER_* so the password is never reused.
"""
import json, shutil, sqlite3, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
data, out = root / "data", root / "deploy" / "demo-seed"
KEEP_SESSIONS = {  # lysozyme / ubiquitin / protein thermostability sessions only
    "d3a1056f-bd29-484a-8d7f-fe0bbdd91071", "a001db18-222b-416b-bfa9-5197deba848d",
    "09d1ef56-148f-4b5f-ba8a-a748d46d5e89", "44edcf60-1520-4b8f-948a-4d1ada17837e",
    "a5681a0d-307d-4cb1-a045-8b0e792726a2"}

if out.exists():
    shutil.rmtree(out)
core, runs, projects = out / "core", out / "runs", out / "projects"
for d in (core, runs, projects):
    d.mkdir(parents=True)

# Workspace store: keep protein sessions and every library record, drop search history.
src = sqlite3.connect(f"file:{data/'workspace.json.sqlite'}?mode=ro", uri=True)
dst = sqlite3.connect(core / "workspace.json.sqlite")
for sql, in src.execute("select sql from sqlite_master where sql is not null"):
    dst.execute(sql)
for tbl in [r[0] for r in src.execute("select name from sqlite_master where type='table'")]:
    if tbl != "workspace_records":
        dst.executemany(f"insert into {tbl} values ({','.join('?'*len(src.execute(f'select * from {tbl}').description))})",
                        src.execute(f"select * from {tbl}").fetchall())
manifest = {}
for key, body in src.execute("select key, body from workspace_records"):
    if key == "@manifest":
        manifest = json.loads(body); continue
    if key.startswith("searchHistory/"):
        continue
    if key.startswith("sessions/") and key.split("/", 1)[1] not in KEEP_SESSIONS:
        continue
    dst.execute("insert into workspace_records values (?,?)", (key, body))
kept_text = "".join(b for k, b in dst.execute("select key, body from workspace_records where key like 'sessions/%'"))
manifest["sessions"] = [s for s in manifest.get("sessions", []) if s.split("/", 1)[1] in KEEP_SESSIONS]
manifest["searchHistory"] = []
dst.execute("insert into workspace_records values ('@manifest', ?)", (json.dumps(manifest, separators=(",", ":")),))
dst.commit(); dst.close()

for sid in KEEP_SESSIONS:
    if (data / "agent-runs" / sid).is_dir():
        shutil.copytree(data / "agent-runs" / sid, core / "agent-runs" / sid)
shutil.copytree(data / "dossiers", core / "dossiers")
shutil.copytree(data / "pdfs", core / "pdfs")
if (data / "structure-cache").is_dir():
    shutil.copytree(data / "structure-cache", core / "structure-cache")

(core / "visuals").mkdir()  # generated figures and films the kept sessions point at
for v in (data / "visuals").iterdir():
    if v.stem in kept_text:
        shutil.copytree(v, core / "visuals" / v.name) if v.is_dir() else shutil.copy(v, core / "visuals" / v.name)

(runs / "design-runs").mkdir()
for f in (data / "design-runs").glob("*.json"):
    if f.stem != "r1":  # r1 is a test stub
        shutil.copy(f, runs / "design-runs" / f.name)

for p in (data / "protein-projects").iterdir():
    if p.name.startswith("f2f77d36"):  # stray test project
        continue
    shutil.copytree(p, projects / p.name) if p.is_dir() else shutil.copy(p, projects / p.name)

print(f"wrote {out}")
