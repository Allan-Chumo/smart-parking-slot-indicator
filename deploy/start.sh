#!/bin/bash
# Prepares /data on every start, then runs Node-RED.
set -euo pipefail
APP=/opt/smartparking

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
exec /usr/local/bin/node ${NODE_OPTIONS:-} node_modules/node-red/red.js --userDir /data --settings "$APP/settings.js" "$@"
