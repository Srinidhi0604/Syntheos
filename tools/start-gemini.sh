#!/usr/bin/env bash
# Start EvidenceLab on macOS using your Gemini API key from the Keychain.
# One-time setup (paste the key when prompted; it never touches a file):
#   security add-generic-password -s evidencelab-gemini -a "$USER" -w
# Optional overrides: GEMINI_MODEL, GEMINI_FALLBACK_MODEL, GEMINI_MAX_REQUESTS_PER_DAY,
#   GEMINI_MONTHLY_BUDGET_USD, GEMINI_PRICE_INPUT_PER_M, GEMINI_PRICE_OUTPUT_PER_M
set -euo pipefail
cd "$(dirname "$0")/.."

if ! GEMINI_API_KEY="$(security find-generic-password -s evidencelab-gemini -w 2>/dev/null)"; then
  echo "No Gemini key in Keychain. Run: security add-generic-password -s evidencelab-gemini -a \"\$USER\" -w" >&2
  exit 1
fi
export GEMINI_API_KEY
# Optional OpenAlex key (free): security add-generic-password -s evidencelab-openalex -a "$USER" -w
export OPENALEX_API_KEY="${OPENALEX_API_KEY:-$(security find-generic-password -s evidencelab-openalex -w 2>/dev/null || true)}"
export OPENALEX_API_KEY_FALLBACK="${OPENALEX_API_KEY_FALLBACK:-$(security find-generic-password -s evidencelab-openalex-fallback -w 2>/dev/null || true)}"
[ -n "$OPENALEX_API_KEY$OPENALEX_API_KEY_FALLBACK" ] || echo "No OpenAlex key; using the shared free allowance." >&2
# Optional free source keys. Save one with: security add-generic-password -s <item> -a "$USER" -w
for pair in S2_API_KEY:evidencelab-s2 NCBI_API_KEY:evidencelab-ncbi NCBI_EMAIL:evidencelab-ncbi-email; do
  var="${pair%%:*}"
  [ -n "${!var:-}" ] || export "$var=$(security find-generic-password -s "${pair#*:}" -w 2>/dev/null || true)"
done
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"

# Check the key and model first (a free metadata call). The key goes via stdin so it never shows in `ps`.
model="${GEMINI_MODEL:-gemini-3.1-flash-lite}"
code=$(printf 'x-goog-api-key: %s\n' "$GEMINI_API_KEY" | curl -s -o /dev/null -w '%{http_code}' -H @- \
  "https://generativelanguage.googleapis.com/v1beta/models/$model")
if [ "$code" != "200" ]; then
  echo "Gemini check failed (HTTP $code) for model '$model'. 400/401/403: key rejected or not a Gemini API key from aistudio.google.com. 404: set GEMINI_MODEL to a model your key can use." >&2
  exit 1
fi
echo "Gemini key OK, model $model. Starting EvidenceLab on http://localhost:8080"
exec mvn -q spring-boot:run
