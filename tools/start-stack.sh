#!/usr/bin/env bash
# Starts the three local processes with .env loaded, so GEMINI_API_KEY, AGNES_API_KEY and
# BIOHUB_API_KEY reach every one of them. Started any other way, the AI provider, the Agnes
# judge and the ESMFold2 fold step go missing without saying why. Compose already passes these
# through (compose.yaml); this is the same wiring for a local run.
#
#   tools/start-stack.sh          # gateway 18080, Spring 8081, worker 8000
#   PORT=8080 tools/start-stack.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] && { set -a; . ./.env; set +a; } || echo "No .env: AI provider, Agnes judge and the fold step will report themselves unavailable." >&2

export SERVER_PORT="${SERVER_PORT:-8081}" PORT="${PORT:-18080}"
export CORE_URL="${CORE_URL:-http://127.0.0.1:$SERVER_PORT}" WORKER_URL="${WORKER_URL:-http://127.0.0.1:8000}"
export SYNTHEOS_BENCHMARK_API="${SYNTHEOS_BENCHMARK_API:-$WORKER_URL}"
for name in GEMINI_API_KEY AGNES_API_KEY BIOHUB_API_KEY; do
  [ -n "${!name:-}" ] && echo "$name: set" || echo "$name: not set"
done
# --check answers "would the keys reach the services?" without starting anything.
[ "${1:-}" = "--check" ] && exit 0

: "${JAVA_HOME:=$(/usr/libexec/java_home 2>/dev/null || true)}"
[ -n "$JAVA_HOME" ] && export JAVA_HOME
PY=.venv/bin/python; [ -x "$PY" ] || PY=python3

pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT INT TERM
./mvnw -q -o spring-boot:run & pids+=($!)
"$PY" -m uvicorn main:app --port 8000 & pids+=($!)

# The gateway proxies to both, so it starts once the Spring service answers. Poll the page the
# gateway's own health check reads (platform/server.mjs): Spring serves no /healthz, so polling
# that waited out the whole loop on every start.
for _ in $(seq 120); do curl -sf "$CORE_URL/app/workpad" >/dev/null 2>&1 && break; sleep 2; done
node --import ./platform/auth.mjs platform/server.mjs & pids+=($!)

echo "Open http://localhost:$PORT  (sign-in lives here, not on $SERVER_PORT)"
wait
