# Node-RED with the dashboard, SQLite nodes, this project's flow and database schema.
# Build from the repository root: docker compose -f deploy/docker-compose.yml build
FROM nodered/node-red:4.0.9

RUN npm install --no-audit --no-fund \
    @flowfuse/node-red-dashboard@1.37.0 \
    node-red-node-sqlite@2.0.1

USER root
RUN apk add --no-cache sqlite tzdata
COPY node-red/flows.json /opt/smartparking/flows.json
COPY database/schema.sql database/seed.sql /opt/smartparking/
COPY deploy/settings.js deploy/start.sh /opt/smartparking/
# Store the database in the persistent /data volume, not the container's working directory.
RUN sed -i 's#"db": "parking.db"#"db": "/data/parking.db"#' /opt/smartparking/flows.json \
    && grep -q '"db": "/data/parking.db"' /opt/smartparking/flows.json \
    && chmod +x /opt/smartparking/start.sh
USER node-red

ENTRYPOINT ["/opt/smartparking/start.sh"]
