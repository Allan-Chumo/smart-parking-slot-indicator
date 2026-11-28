# Node-RED with the dashboard, SQLite nodes, this project's flow, settings and database schema.
# Built by deploy/docker-compose.yml with the repository root as the build context.
FROM nodered/node-red:4.0.9

RUN npm install --no-audit --no-fund \
    @flowfuse/node-red-dashboard@1.37.0 \
    node-red-node-sqlite@2.0.1

USER root
RUN apk add --no-cache sqlite tzdata
COPY node-red/flows.json /opt/smartparking/flows.json
COPY database/schema.sql database/seed.sql deploy/start.sh /opt/smartparking/
# settings.js needs bcryptjs, which Node-RED installs in /usr/src/node-red/node_modules.
COPY node-red/settings.js /usr/src/node-red/settings.js
# Keep the database in the persistent /data volume.
RUN sed -i 's#"db": "parking.db"#"db": "/data/parking.db"#' /opt/smartparking/flows.json \
    && grep -q '"db": "/data/parking.db"' /opt/smartparking/flows.json \
    && chmod +x /opt/smartparking/start.sh
USER node-red

ENTRYPOINT ["/opt/smartparking/start.sh"]
