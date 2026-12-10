# Production Deployment & Home-Network Isolation Guide

This guide covers running **Prism Cleave** permanently on an Ubuntu home server behind a custom domain using a **Cloudflare Named Tunnel**, with zero router port-forwarding and strict isolation from your LAN.

## Security Architecture

- **Zero exposed router ports**: `cloudflared` opens an outbound-only encrypted tunnel to Cloudflare's edge. Your home router needs **no open incoming ports**.
- **Loopback-only Node process**: In production (`NODE_ENV=production`), Node binds exclusively to `127.0.0.1:8443` — it is not reachable from the internet or even directly over the LAN.
- **Strict Cloudflare ingress allowlist**: `cloudflared` only routes traffic for your exact hostname (e.g. `prism.yourdomain.com`) to `http://127.0.0.1:8443` and returns `404` for everything else.
- **SQLite (`node:sqlite`) in WAL mode**: Scores are persisted in `data/prism-cleave.db` with schema constraints, rank indexing, plausibility checks, and automated hot backups via `VACUUM INTO`.
- **HTTP & WebSocket hardening**:
  - `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, and `Strict-Transport-Security` (when behind HTTPS).
  - `/api/info` exposes only `{ ok, publicUrl }` (no LAN IPs, ports, or internal counters).
  - Sliding-window rate limiting on `/api/leaderboard/*`, `/api/info`, `/ws` upgrades, and per-socket message rates, plus strict `Origin` validation on WebSocket upgrades when `PUBLIC_URL` is set.
- **Systemd sandboxing & UFW firewall**: `prism-cleave.service` runs unprivileged with `ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp=true`, `PrivateDevices=true`, and write access restricted strictly to `data/`.

---

## 1. Configure `.env` on the Server

On your server (`<repo>/.env`):

```bash
cp .env.example .env
```

Edit `.env` and set your domain:

```env
NODE_ENV=production
HOST=127.0.0.1
PORT=8443
PUBLIC_URL=https://prism.yourdomain.com
DATA_DIR=/opt/prism-cleave/data
TRUST_PROXY=1
```

---

## 2. Set Up Cloudflare Named Tunnel (Free, Permanent Domain)

Run these commands once on your server:

```bash
# 1. Authenticate cloudflared with your Cloudflare account
cloudflared tunnel login

# 2. Create a persistent named tunnel
cloudflared tunnel create prism-cleave
# Note the Tunnel UUID printed (e.g. a1b2c3d4-...)

# 3. Link your custom subdomain DNS record to the tunnel
cloudflared tunnel route dns prism-cleave prism.yourdomain.com

# 4. Copy the config template and insert your UUID & hostname
sudo mkdir -p /etc/cloudflared
sudo cp ~/.cloudflared/<TUNNEL_UUID>.json /etc/cloudflared/
sudo cp <repo>/deploy/cloudflared-config.yml.example /etc/cloudflared/config.yml
sudo nano /etc/cloudflared/config.yml

# 5. Install and start cloudflared as a system service
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

---

## 3. Harden Ubuntu & Enable the Systemd Service

Review and run the included hardening script once with `sudo`:

```bash
cd /opt/prism-cleave
sudo ./deploy/harden-ubuntu.sh
```

What this script does:
1. Configures **UFW** (`default deny incoming`, `default allow outgoing`, allows SSH `22/tcp` **only** from `192.168.1.0/24` and `tailscale0`, keeps `8443` closed).
2. Enables **`unattended-upgrades`** for automatic OS security patches.
3. Installs and starts **`prism-cleave.service`** (`127.0.0.1:8443`, sandboxed systemd unit).
4. Installs a daily **`03:15` cron job** running `scripts/backup-db.mjs` (`VACUUM INTO`, keeping the 7 most recent snapshots in `data/backups/`).

---

## 4. Recommended Cloudflare Dashboard Settings

For your domain in the Cloudflare Dashboard:
1. **SSL/TLS → Overview**: Set mode to **Full** (or **Full (strict)**).
2. **SSL/TLS → Edge Certificates**: Enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
3. **Security → Bots**: Enable **Bot Fight Mode** (free).
4. **Security → WAF (Rate Limiting rule, optional)**: Limit `POST /api/leaderboard/*` at the edge (e.g. 10 requests per 10 minutes per IP).

---

## 5. Verification Checklist

Run on the server after setup:

```bash
# Node must listen ONLY on 127.0.0.1:8443 (never 0.0.0.0:8443)
ss -tlnp | grep 8443

# Healthcheck
curl -sS http://127.0.0.1:8443/api/health

# Info endpoint must NOT leak lanIp/port/roomsCount
curl -sS http://127.0.0.1:8443/api/info

# Security headers check on your public domain
curl -I https://prism.yourdomain.com

# Manual hot backup test
pnpm backup:db
```
