#!/usr/bin/env bash
# Serves one shared Syntheos to the team over Tailscale. This machine owns the data: the
# workspace store allows a single writer (WorkspaceDatabase), so run this in one place only
# and let everyone else reach it through a browser.
#
#   tools/team-serve.sh            # build if needed, serve on the tailnet, print the URL
#   tools/team-serve.sh --check    # report keys, jar, Tailscale state; start nothing
#
# Teammates need Tailscale and the sign-in details, nothing else. See docs/team-access.md.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] && { set -a; . ./.env; set +a; } || echo "No .env: AI provider, Agnes judge and the fold step will report themselves unavailable." >&2

export SERVER_PORT="${SERVER_PORT:-8081}" PORT="${PORT:-18080}"
export CORE_URL="${CORE_URL:-http://127.0.0.1:$SERVER_PORT}" WORKER_URL="${WORKER_URL:-http://127.0.0.1:8000}"
export SYNTHEOS_BENCHMARK_API="${SYNTHEOS_BENCHMARK_API:-$WORKER_URL}"
JAR=target/literature-review-0.1.0.jar

TAILSCALE=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
tailnet_name(){ [ -x "$TAILSCALE" ] && "$TAILSCALE" status --json 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const n=JSON.parse(s).Self.DNSName;process.stdout.write(n?n.replace(/\.$/,""):"")}catch{}})'; }

HOST_NAME=$(tailnet_name || true)
# Both the gateway (platform/same-site.mjs) and Spring (web/SecurityHeaders.java) refuse browser
# writes addressed to a host they do not know, so the tailnet name has to be set before either
# starts. Ports are not part of the name.
[ -n "$HOST_NAME" ] && export SYNTHEOS_ALLOWED_HOSTS="$HOST_NAME${SYNTHEOS_ALLOWED_HOSTS:+,$SYNTHEOS_ALLOWED_HOSTS}"

for name in GEMINI_API_KEY AGNES_API_KEY BIOHUB_API_KEY; do
  [ -n "${!name:-}" ] && echo "$name: set" || echo "$name: not set"
done
[ -f "$JAR" ] && echo "jar: $JAR" || echo "jar: missing, will build"
[ -n "$HOST_NAME" ] && echo "tailnet: $HOST_NAME" || echo "tailnet: not signed in — see docs/team-access.md"
[ "${1:-}" = "--check" ] && exit 0

if [ -z "$HOST_NAME" ]; then
  echo "Tailscale is not running or not signed in, so teammates cannot reach this." >&2
  echo "Set it up first (docs/team-access.md), or run tools/start-stack.sh for a local-only stack." >&2
  exit 1
fi

: "${JAVA_HOME:=$(/usr/libexec/java_home 2>/dev/null || true)}"
[ -z "$JAVA_HOME" ] && [ -d /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ] &&
  JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export JAVA_HOME
PY=.venv/bin/python; [ -x "$PY" ] || PY=python3

[ -f "$JAR" ] || ./mvnw -q -B -DskipTests package

pids=()
cleanup(){ kill "${pids[@]}" 2>/dev/null || true; "$TAILSCALE" serve --bg --https=443 off 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# The gateway stays on its loopback default: Tailscale proxies to it from this machine, so the
# port is never open on whatever network this laptop is joined to.
"$JAVA_HOME/bin/java" -jar "$JAR" --server.address=127.0.0.1 --server.port="$SERVER_PORT" & pids+=($!)
"$PY" -m uvicorn main:app --port 8000 & pids+=($!)
for _ in $(seq 120); do curl -sf "$CORE_URL/app/workpad" >/dev/null 2>&1 && break; sleep 2; done
node --import ./platform/auth.mjs platform/server.mjs & pids+=($!)
for _ in $(seq 60); do curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 2; done

"$TAILSCALE" serve --bg --https=443 "http://127.0.0.1:$PORT" >/dev/null

echo
echo "Shared Syntheos is up for the team:  https://$HOST_NAME"
echo "Sign in with the details in DEMO_CREDENTIALS.local.md. Everyone sees the same library,"
echo "reports and dossiers. Leave this window open and this machine awake and plugged in."
# Holds sleep off while this runs. A closed lid on battery still sleeps.
caffeinate -is -w $$ &
wait
