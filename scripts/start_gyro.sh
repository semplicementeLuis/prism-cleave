#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-8443}"
PUBLIC_HOST="${PUBLIC_HOST:-192.168.1.50}"
TUNNEL_FILE="$ROOT_DIR/.tunnel-url"
TUNNEL_LOG="$HOME/gyro-tunnel.log"

# Restart Node server
pkill -f 'dist/server/server/index.js' 2>/dev/null || true
sleep 0.4

export PORT
export PUBLIC_HOST
export NODE_ENV=production

nohup node "$ROOT_DIR/dist/server/server/index.js" </dev/null > "$HOME/gyro-server.log" 2>&1 &

# Reuse existing live tunnel if running AND URL file exists; otherwise restart cleanly with http2
NEED_NEW_TUNNEL=1
if pgrep -f "cloudflared.*http://127\.0\.0\.1:${PORT}" >/dev/null 2>&1 && [ -s "$TUNNEL_FILE" ]; then
  EXISTING_URL=$(cat "$TUNNEL_FILE" 2>/dev/null || true)
  if [ -n "$EXISTING_URL" ] && curl -fsS --max-time 4 "${EXISTING_URL}/api/info" >/dev/null 2>&1; then
    NEED_NEW_TUNNEL=0
  fi
fi

if [ "$NEED_NEW_TUNNEL" -eq 1 ]; then
  pkill -f "cloudflared.*http://127\.0\.0\.1:${PORT}" 2>/dev/null || true
  sleep 0.3
  rm -f "$TUNNEL_FILE" "$TUNNEL_LOG"
  if command -v cloudflared >/dev/null 2>&1; then
    nohup cloudflared tunnel --no-autoupdate --protocol http2 --url "http://127.0.0.1:${PORT}" </dev/null > "$TUNNEL_LOG" 2>&1 &
    for _ in $(seq 1 30); do
      URL=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" 2>/dev/null | head -n 1 || true)
      if [ -n "$URL" ]; then
        echo "$URL" > "$TUNNEL_FILE"
        break
      fi
      sleep 0.5
    done
  fi
fi

sleep 0.5
if [ -f "$TUNNEL_FILE" ]; then
  echo "[gyro] Live HTTPS (zero avvisi): $(cat "$TUNNEL_FILE")"
  echo "[gyro] Scorciatoia LAN fissa (redirect automatico): http://${PUBLIC_HOST}:${PORT}"
else
  echo "[gyro] Avviato su http://${PUBLIC_HOST}:${PORT} (tunnel HTTPS non disponibile)"
fi
