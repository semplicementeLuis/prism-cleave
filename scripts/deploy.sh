#!/usr/bin/env bash
set -euo pipefail

REMOTE="${1:-luis@192.168.1.50}"
REMOTE_DIR="${2:-~/gyro}"
PORT="${PORT:-8443}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[deploy] Sincronizzo $ROOT_DIR -> ${REMOTE}:${REMOTE_DIR}"
rsync -az --delete \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude 'certs' \
  --exclude 'data' \
  --exclude '.env' \
  --exclude '.tunnel-url' \
  --exclude '.git' \
  --exclude '.claude' \
  --exclude '*.db' \
  --exclude '*.db-wal' \
  --exclude '*.db-shm' \
  --exclude '*.log' \
  "$ROOT_DIR/" "${REMOTE}:${REMOTE_DIR}/"

echo "[deploy] Compilo e riavvio su ${REMOTE}..."
ssh "$REMOTE" "bash -lc '
  set -euo pipefail
  export PATH=\"\$HOME/.local/bin:\$PATH\"
  cd ${REMOTE_DIR}
  chmod +x scripts/start_gyro.sh scripts/backup-db.mjs deploy/harden-ubuntu.sh
  pnpm install --frozen-lockfile || pnpm install
  pnpm build

  if systemctl is-enabled --quiet prism-cleave.service 2>/dev/null; then
    if sudo -n systemctl restart prism-cleave.service 2>/dev/null; then
      echo \"[deploy] Riavviato servizio systemd prism-cleave.service\"
      sleep 1
    else
      echo \"[deploy] prism-cleave.service è gestito da systemd; attendo auto-avvio o esegui: sudo systemctl restart prism-cleave.service\"
      for _ in \$(seq 1 20); do
        if curl -fsS --max-time 2 \"http://127.0.0.1:${PORT}/api/health\" >/dev/null 2>&1; then
          break
        fi
        sleep 0.3
      done
    fi
  else
    PORT=${PORT} ./scripts/start_gyro.sh
  fi

  echo \"[deploy] Healthcheck:\"
  curl -fsS --max-time 5 \"http://127.0.0.1:${PORT}/api/health\"
  echo \"\"
'"