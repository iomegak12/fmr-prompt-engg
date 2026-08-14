#!/bin/sh
# =============================================================================
# Runtime configuration for the PortGate SPA (decision D-04).
#
# Dropped into /docker-entrypoint.d/, which the stock nginx image executes in
# filename order BEFORE starting NGINX. The 40- prefix places it after the
# image's own 10-/20-/30- scripts.
#
# Writes assets/config.json from the container environment, so ONE image serves
# every environment. Angular reads it during APP_INITIALIZER, before the first
# component renders.
# =============================================================================
set -eu

CONFIG_PATH="/usr/share/nginx/html/assets/config.json"

# Defaults match the Compose stack, so the image runs correctly with no
# environment set at all.
API_BASE_URL="${API_BASE_URL:-/api/v1}"
ENVIRONMENT_LABEL="${ENVIRONMENT_LABEL:-development}"
SERVICE_NAME="${SERVICE_NAME:-PortGate R1}"
IDLE_WARNING_SECONDS="${IDLE_WARNING_SECONDS:-30}"

mkdir -p "$(dirname "$CONFIG_PATH")"

# IDLE_WARNING_SECONDS is emitted UNQUOTED as a JSON number, so a non-numeric
# value would produce malformed JSON and a silent fall back to the built-in
# defaults. Fail loudly here instead — a misconfigured warning window is much
# easier to diagnose at startup than as a modal that never appears.
case "$IDLE_WARNING_SECONDS" in
  ''|*[!0-9]*)
    echo "[portgate] IDLE_WARNING_SECONDS must be a positive integer, got '$IDLE_WARNING_SECONDS'" >&2
    exit 1
    ;;
esac

cat > "$CONFIG_PATH" <<JSON
{
  "apiBaseUrl": "${API_BASE_URL}",
  "environmentLabel": "${ENVIRONMENT_LABEL}",
  "serviceName": "${SERVICE_NAME}",
  "idleWarningSeconds": ${IDLE_WARNING_SECONDS}
}
JSON

# Workers run as `nginx` and must be able to read what root just wrote.
chown nginx:nginx "$CONFIG_PATH" 2>/dev/null || true
chmod 0644 "$CONFIG_PATH"

echo "[portgate] runtime config written to ${CONFIG_PATH} (env=${ENVIRONMENT_LABEL}, api=${API_BASE_URL})"
