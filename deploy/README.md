# Public deployment

Runs Node-RED on an internet server so the dashboard can be opened from anywhere:

```
Visitors --HTTPS--> Caddy (ports 80/443) --> Node-RED --> SQLite (/data/parking.db)
                                                ^
ESP32 (Wokwi) --MQTT over TLS, signed--> broker.emqx.io
```

| Address | Who can use it |
|---|---|
| `https://<DOMAIN>/` | Redirects to the dashboard (`/dashboard/page1`). Public if `NR_DASHBOARD_PUBLIC=true`, otherwise needs the viewer login. |
| `https://<DOMAIN>/admin` | Node-RED editor and admin API. Always needs the admin login. |

What this setup does:

- Gets and renews a free HTTPS certificate automatically (Caddy and Let's Encrypt).
- Node-RED's port is not published. Caddy is the only way in.
- Uses the same `node-red/settings.js` and flow as a local install, so message signing, replay protection and the security log all work the same.
- Refuses to start if a secret or password is missing or too short.
- Creates the database on first start (optionally with the sample data) and keeps it in a Docker volume.

## 1. Get a server

Any Linux server with a public IP works. Ubuntu 24.04 with 1 GB RAM is enough. For example: an Oracle Cloud "Always Free" VM (the Ampere A1 ARM shape works), a DigitalOcean Droplet, a Hetzner Cloud server or an AWS Lightsail instance.

In the provider's firewall (security list or security group), allow inbound **TCP 22** (SSH), **TCP 80** and **TCP 443**. Do not open 1880.

On Oracle Cloud's Ubuntu image, also open the ports in the server's own firewall:

```sh
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

**Domain name:** without one, use `sslip.io`. It needs no sign-up: `203-0-113-5.sslip.io` points at `203.0.113.5`. If you own a domain, add an `A` record pointing at the server's IP and use that name instead.

## 2. Install Docker and get the code

```sh
curl -fsSL https://get.docker.com | sudo sh
git clone https://github.com/josefloso/smart-parking-slot-indicator.git
cd smart-parking-slot-indicator/deploy
```

## 3. Configure

```sh
cp .env.example .env
openssl rand -hex 32       # NR_CREDENTIAL_SECRET
openssl rand -base64 18    # NR_ADMIN_PASSWORD
nano .env
```

- `DOMAIN`: e.g. `203-0-113-5.sslip.io`.
- `SMARTPARKING_HMAC_SECRET`: the **same value** as `HMAC_SECRET` in the ESP32's `secrets.h`. If they differ, every message is rejected and shows under "Rejected messages".
- `NR_CREDENTIAL_SECRET` and `NR_ADMIN_PASSWORD`: the values generated above.
- `NR_DASHBOARD_PUBLIC`: `true` lets anyone with the link view the dashboard. Set it to `false` and fill in `NR_DASHBOARD_PASSWORD` to require a viewer login.

Keep `.env` private. It is in `.gitignore`.

## 4. Start

```sh
sudo docker compose up -d --build
sudo docker compose logs -f node-red    # Ctrl+C to stop following
```

Wait for `Connected to broker: mqtts://broker.emqx.io:8883`, then open `https://<DOMAIN>/`. Start the Wokwi simulation and the slot cards update live.

## Everyday tasks

Run these in `deploy/`, with `sudo` if your user is not in the `docker` group.

| Task | Command |
|---|---|
| Status and logs | `docker compose ps`, `docker compose logs --tail 100 node-red` |
| Restart | `docker compose restart` |
| Stop (data is kept) | `docker compose down` |
| Back up the database | `docker compose exec -T node-red sqlite3 /data/parking.db .dump > backup-$(date +%F).sql` |
| Recent rows | `docker compose exec node-red sqlite3 /data/parking.db "SELECT * FROM parking_logs ORDER BY id DESC LIMIT 10;"` |
| Update | `git pull && docker compose up -d --build` |

**Updating the flow:** `node-red/flows.json` is copied in only on first start, so changes made in the editor are kept. To replace it with the repository version (this discards editor changes):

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

## Notes

- The public broker still lets anyone **read** the messages and send fake ones. Fake messages are rejected by the signature check and counted on the dashboard, but they still reach Node-RED.
- When the dashboard is public, anyone can press **Refresh from sensors**. It only asks the ESP32 to re-send its status, and the firmware accepts at most one refresh every 5 seconds.
- The dashboard shows "No reading yet" or "No signal" whenever the ESP32 (or the Wokwi simulation) is not running.
- Oracle may reclaim Always Free servers that stay idle for a long time, so keep database backups.
