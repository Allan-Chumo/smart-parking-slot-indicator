# Public deployment

Runs the Node-RED flow on an internet server so anyone can open the dashboard:

```
Visitors --HTTPS--> Caddy (ports 80/443) --> Node-RED --> SQLite (/data/parking.db)
                                                ^
ESP32 (Wokwi) --MQTT--> broker.emqx.io ---------+
```

| Address | Who can use it |
|---|---|
| `https://<DOMAIN>/` | Everyone. Redirects to the dashboard (`/dashboard/page1`). |
| `https://<DOMAIN>/admin` | Node-RED editor and admin API. Needs the login from `.env`. |

What this setup does for you:

- Gets and renews a free HTTPS certificate automatically (Caddy + Let's Encrypt).
- Node-RED is not reachable directly. Only Caddy is exposed.
- The editor and admin API need a password, and Node-RED refuses to start without a strong one.
- Nobody can install extra Node-RED packages from the browser.
- Creates the database on first start (optionally with the sample data) and keeps it in a Docker volume.

## 1. Get a server

Any Linux server with a public IP works. Ubuntu 24.04 with 1 GB RAM is enough. For example:

- Oracle Cloud "Always Free" VM, or a DigitalOcean Droplet, Hetzner Cloud server or AWS Lightsail instance.
- In the provider's firewall / security group, allow inbound **TCP 22** (SSH), **TCP 80** and **TCP 443** (and optionally UDP 443). Do not open 1880.

Note the server's public IP, e.g. `203.0.113.5`.

**Domain name:** if you don't have one, use `sslip.io`. It needs no sign-up: `203-0-113-5.sslip.io` automatically points at `203.0.113.5`. If you do own a domain, add an `A` record pointing at the IP and use that name instead.

## 2. Install Docker and get the code

```sh
ssh <user>@203.0.113.5
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker

git clone https://github.com/Allan-Chumo/smart-parking-slot-indicator.git
cd smart-parking-slot-indicator/deploy
```

If the GitHub repository is private, clone with a personal access token or a deploy key.

## 3. Configure

```sh
cp .env.example .env
openssl rand -base64 18    # use as NODE_RED_ADMIN_PASSWORD
openssl rand -hex 32       # use as NODE_RED_CREDENTIAL_SECRET
nano .env
```

Set `DOMAIN` (e.g. `203-0-113-5.sslip.io`), the password and the secret. Keep `.env` private. It is in `.gitignore`.

## 4. Start

```sh
docker compose up -d --build
docker compose logs -f node-red    # Ctrl+C to stop following
```

Wait for `Connected to broker`, then open `https://<DOMAIN>/` from any device. Start the Wokwi simulation and the slot cards update live.

## Everyday tasks

| Task | Command (in `deploy/`) |
|---|---|
| Status / logs | `docker compose ps`, `docker compose logs --tail 100 node-red` |
| Restart | `docker compose restart` |
| Stop | `docker compose down` (data is kept) |
| Back up the database | `docker compose exec -T node-red sqlite3 /data/parking.db .dump > backup-$(date +%F).sql` |
| Query the database | `docker compose exec node-red sqlite3 /data/parking.db "SELECT * FROM parking_logs ORDER BY id DESC LIMIT 10;"` |
| Update code and images | `git pull && docker compose up -d --build` |

**Updating the flow:** the flow from `node-red/flows.json` is copied in only on first start, so changes made in the editor are kept. To replace it with the repository version (this discards editor changes):

```sh
docker compose exec node-red rm /data/.smartparking-flow-installed
docker compose restart node-red
```

**Start completely fresh** (deletes the database): `docker compose down -v && docker compose up -d --build`.

## Try it on your own computer first

Set these in `.env`, then open https://localhost:8443/ and accept the self-signed certificate warning:

```
DOMAIN=localhost
HTTP_PORT=8080
HTTPS_PORT=8443
```

## Limitations

- **The MQTT broker is still public.** `broker.emqx.io` has no login, so anyone can publish to the `smartparking/...` topics and their messages will show on your dashboard. The flow ignores messages that the broker replays on connect, which stops stale data from being logged, but it cannot tell a forged live message from a real one. For anything beyond a demo, run a private broker with a username and password and update the broker settings in `sketch/sketch.ino` and the flow.
- **The Refresh button is public.** Anyone viewing the dashboard can press it. It only asks the ESP32 to resend its status.
- The dashboard shows "No signal" whenever the Wokwi simulation is not running. The simulation runs in a browser tab on wokwi.com, not on this server.
