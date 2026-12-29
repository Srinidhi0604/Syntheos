#!/usr/bin/env bash
set -eu

export BIND=0.0.0.0
export CORE_URL=http://127.0.0.1:8081
export SYNTHEOS_BENCHMARK_API=/
export SYNTHEOS_WORKSPACE_DB=true
if [[ -n ${RENDER_EXTERNAL_HOSTNAME:-} ]]; then
  export SYNTHEOS_ALLOWED_HOSTS="$RENDER_EXTERNAL_HOSTNAME${SYNTHEOS_ALLOWED_HOSTS:+,$SYNTHEOS_ALLOWED_HOSTS}"
fi

java -Xmx224m -XX:+UseSerialGC -jar app.jar --server.address=127.0.0.1 --server.port=8081 &
core=$!
node --max-old-space-size=96 --import ./platform/auth.mjs platform/server.mjs &
gateway=$!

stop() {
  kill "$core" "$gateway" 2>/dev/null || true
  wait "$core" "$gateway" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 0' TERM INT
wait -n "$core" "$gateway"
