#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo $0"
  exit 1
fi

APP_USER="${APP_USER:-${SUDO_USER:-prism}}"
APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
LAN_CIDR="${LAN_CIDR:-192.168.1.0/24}"
NODE_BIN="$(command -v node || echo /usr/bin/node)"

echo "[harden] 1. Configuring UFW firewall (default deny incoming, SSH on LAN + Tailscale only)..."
if command -v ufw >/dev/null 2>&1; then
  ufw --force default deny incoming
  ufw --force default allow outgoing
  ufw allow from "$LAN_CIDR" to any port 22 proto tcp comment 'SSH from LAN only'
  ufw allow in on tailscale0 to any port 22 proto tcp comment 'SSH from Tailscale'
  # Remove any broad 22/tcp or 8443/tcp rules if previously open
  ufw delete allow 8443/tcp 2>/dev/null || true
  ufw delete allow 8443 2>/dev/null || true
  ufw --force enable
  ufw status verbose
else
  echo "[harden] WARNING: ufw not found, skipping firewall setup."
fi

echo "[harden] 2. Enabling unattended security updates..."
if command -v apt-get >/dev/null 2>&1; then
  if dpkg -s unattended-upgrades >/dev/null 2>&1; then
    dpkg-reconfigure -f noninteractive unattended-upgrades || true
  else
    DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unattended-upgrades || \
      echo "[harden] WARNING: skipping unattended-upgrades install (check APT PPAs)"
    dpkg-reconfigure -f noninteractive unattended-upgrades 2>/dev/null || true
  fi
fi

echo "[harden] 3. Ensuring data directory permissions..."
mkdir -p "${APP_DIR}/data/backups"
chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/data"
chmod 700 "${APP_DIR}/data" "${APP_DIR}/data/backups"

echo "[harden] 4. Installing hardened systemd service (prism-cleave.service)..."
if [ ! -f "${APP_DIR}/deploy/prism-cleave.service" ]; then
  echo "[harden] ERROR: missing ${APP_DIR}/deploy/prism-cleave.service"
  exit 1
fi

sed \
  -e "s|User=prism|User=${APP_USER}|g" \
  -e "s|Group=prism|Group=${APP_USER}|g" \
  -e "s|/opt/prism-cleave|${APP_DIR}|g" \
  -e "s|/usr/bin/node|${NODE_BIN}|g" \
  "${APP_DIR}/deploy/prism-cleave.service" > /etc/systemd/system/prism-cleave.service
chmod 644 /etc/systemd/system/prism-cleave.service

# Stop any leftover ad-hoc nohup process started manually before systemd
pkill -u "$APP_USER" -f 'dist/server/server/index.js' 2>/dev/null || true
sleep 0.4

systemctl daemon-reload
systemctl enable prism-cleave.service
systemctl restart prism-cleave.service
systemctl --no-pager status prism-cleave.service | head -n 15

echo "[harden] 5. Installing daily SQLite hot-backup cron job..."
cat > /etc/cron.d/prism-cleave-backup <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 3 * * * ${APP_USER} cd ${APP_DIR} && DATA_DIR=${APP_DIR}/data ${NODE_BIN} ${APP_DIR}/scripts/backup-db.mjs >> /home/${APP_USER}/gyro-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/prism-cleave-backup

USER_CF_DIR="/home/${APP_USER}/.cloudflared"
CLOUDFLARED_BIN="$(command -v cloudflared || echo "/home/${APP_USER}/.local/bin/cloudflared")"
if [ -f "${USER_CF_DIR}/config.yml" ] && [ -x "$CLOUDFLARED_BIN" ]; then
  echo "[harden] 6. Installing Cloudflare Named Tunnel system service (cloudflared.service)..."
  if [[ "$CLOUDFLARED_BIN" == /home/* ]]; then
    install -m 755 "$CLOUDFLARED_BIN" /usr/local/bin/cloudflared
    CLOUDFLARED_BIN="/usr/local/bin/cloudflared"
  fi
  mkdir -p /etc/cloudflared
  chmod 755 /etc/cloudflared
  for cred in "${USER_CF_DIR}"/*.json; do
    [ -f "$cred" ] || continue
    install -m 600 "$cred" "/etc/cloudflared/$(basename "$cred")"
  done
  sed "s|${USER_CF_DIR}/|/etc/cloudflared/|g" "${USER_CF_DIR}/config.yml" > /etc/cloudflared/config.yml
  chmod 600 /etc/cloudflared/config.yml

  pkill -u "$APP_USER" -x cloudflared 2>/dev/null || true
  sleep 0.3

  if [ ! -f /etc/systemd/system/cloudflared.service ]; then
    "$CLOUDFLARED_BIN" service install
  fi
  systemctl daemon-reload
  systemctl enable --now cloudflared.service
  systemctl restart cloudflared.service
  systemctl --no-pager status cloudflared.service | head -n 12
fi

echo "[harden] Done! Port 8443 is bound to 127.0.0.1 only and unreachable from LAN/WAN."
