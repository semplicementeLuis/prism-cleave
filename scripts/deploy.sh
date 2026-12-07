#!/usr/bin/env bash
set -euo pipefail

REMOTE="${1:-luis@192.168.1.50}"
REMOTE_DIR="${2:-~/gyro}"
PUBLIC_HOST="${PUBLIC_HOST:-192.168.1.50}"
PORT="${PORT:-8443}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[deploy] Sincronizzo $ROOT_DIR -> ${REMOTE}:${REMOTE_DIR}"
rsync -az --delete \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude 'certs' \
  --exclude 'data' \
  --exclude '.tunnel-url' \
  --exclude '.git' \
  --exclude '*.log' \
  "$ROOT_DIR/" "${REMOTE}:${REMOTE_DIR}/"

echo "[deploy] Compilo e avvio su ${REMOTE}..."
ssh "$REMOTE" "bash -lc '
  set -euo pipefail
  export PATH=\"\$HOME/.local/bin:\$PATH\"
  cd ${REMOTE_DIR}
  chmod +x scripts/start_gyro.sh
  pnpm install --frozen-lockfile || pnpm install
  pnpm build
  PUBLIC_HOST=${PUBLIC_HOST} PORT=${PORT} ./scripts/start_gyro.sh
  sleep 1
  tail -n 10 ~/gyro-server.log
'"
