#!/bin/bash
# Checks the configuration, prepares /data, then runs Node-RED.
set -euo pipefail
APP=/opt/smartparking

fail() { echo "deploy/.env: $1" >&2; exit 1; }
min_length() { [ "${#2}" -ge "$3" ] || fail "set $1 (at least $3 characters)"; }

# Refuse to start with missing or weak secrets rather than expose the editor.
min_length SMARTPARKING_HMAC_SECRET "${SMARTPARKING_HMAC_SECRET:-}" 32
min_length NR_CREDENTIAL_SECRET "${NR_CREDENTIAL_SECRET:-}" 16
min_length NR_ADMIN_PASSWORD "${NR_ADMIN_PASSWORD:-}" 12
if [ "${NR_DASHBOARD_PUBLIC:-false}" != "true" ]; then
    min_length NR_DASHBOARD_PASSWORD "${NR_DASHBOARD_PASSWORD:-}" 8
fi

# First start only: install the flow. Later edits made in the editor are kept.
# (The base image ships a placeholder flows.json, so track installation with a marker.)
MARKER=/data/.smartparking-flow-installed
if [ ! -f "$MARKER" ]; then
    rm -f /data/flows.json
    cp "$APP/flows.json" /data/flows.json
    touch "$MARKER"
    echo "Installed flow from the repository"
fi

# Safe to run every time: the schema only creates what is missing.
sqlite3 /data/parking.db < "$APP/schema.sql"

if [ "${LOAD_SAMPLE_DATA:-false}" = "true" ] && [ "$(sqlite3 /data/parking.db 'SELECT COUNT(*) FROM parking_logs;')" = "0" ]; then
    sqlite3 /data/parking.db < "$APP/seed.sql"
    echo "Loaded sample data"
fi

cd /usr/src/node-red
exec /usr/local/bin/node ${NODE_OPTIONS:-} node_modules/node-red/red.js \
    --userDir /data --settings /usr/src/node-red/settings.js "$@"
