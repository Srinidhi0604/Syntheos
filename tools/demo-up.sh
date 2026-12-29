#!/usr/bin/env bash
# Start the hosted demo. First run seeds deploy/demo-data from deploy/demo-seed and writes
# deploy/demo.env with a fresh demo password (printed once; keep it out of git).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d deploy/demo-seed ] || python3 tools/build-demo-seed.py
if [ ! -d deploy/demo-data ]; then
  mkdir -p deploy/demo-data/{gateway,core,runs}
  cp -R deploy/demo-seed/core/. deploy/demo-data/core/
  mkdir -p deploy/demo-data/core/protein-projects
  cp -R deploy/demo-seed/projects/. deploy/demo-data/core/protein-projects/
  cp -R deploy/demo-seed/runs/. deploy/demo-data/runs/
fi
if [ ! -f deploy/demo.env ]; then
  umask 077
  pw="Demo-$(openssl rand -hex 8)-2026"; orgpw="Org-$(openssl rand -hex 8)-2026"
  printf 'SYNTHEOS_DEMO_OWNER_EMAIL=demo@syntheos.example\nSYNTHEOS_DEMO_OWNER_PASSWORD=%s\nSYNTHEOS_DEMO_ORG_PASSWORD=%s\n' "$pw" "$orgpw" > deploy/demo.env
  echo "Demo login: demo@syntheos.example / $pw   (also in deploy/demo.env)"
fi
profile=(); [ "${1:-}" = tls ] && profile=(--profile tls)
# Provider keys are optional: add GEMINI_API_KEY / AGNES_API_KEY / BIOHUB_API_KEY to deploy/demo.env
# to enable live AI, folds and benchmarks. Without them saved reports still open.
docker compose -f compose.yaml -f compose.demo.yaml --env-file deploy/demo.env ${profile[@]+"${profile[@]}"} up -d --build
