#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

PORT="${PORT:-8443}"
HOST="${HOST:-127.0.0.1}"
NODE_ENV="${NODE_ENV:-production}"
TRUST_PROXY="${TRUST_PROXY:-1}"
TUNNEL_FILE="$ROOT_DIR/.tunnel-url"
TUNNEL_LOG="$HOME/gyro-tunnel.log"

export PORT HOST NODE_ENV TRUST_PROXY
if [ -n "${PUBLIC_URL:-}" ]; then export PUBLIC_URL; fi
if [ -n "${DATA_DIR:-}" ]; then export DATA_DIR; fi

# Stop existing Node server cleanly
pkill -f 'dist/server/server/index.js' 2>/dev/null || true
for _ in $(seq 1 20); do
  if ! pgrep -f 'dist/server/server/index.js' >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

nohup node "$ROOT_DIR/dist/server/server/index.js" </dev/null > "$HOME/gyro-server.log" 2>&1 &

# Wait for local health endpoint before inspecting tunnel
HEALTH_OK=0
for _ in $(seq 1 40); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 0.25
done

if [ "$HEALTH_OK" -ne 1 ]; then
  echo "[gyro] ERROR: Server failed healthcheck on http://127.0.0.1:${PORT}/api/health"
  tail -n 20 "$HOME/gyro-server.log" 2>/dev/null || true
  exit 1
fi

# Named Tunnel mode (PUBLIC_URL configured): skip ephemeral trycloudflare quick tunnel
if [ -n "${PUBLIC_URL:-}" ]; then
  rm -f "$TUNNEL_FILE"
  echo "[gyro] Bound locally to http://${HOST}:${PORT}"
  echo "[gyro] Public Named Tunnel URL: ${PUBLIC_URL}"
  exit 0
fi

# Fallback: reuse live quick tunnel if healthy, otherwise start a fresh one
NEED_NEW_TUNNEL=1
if pgrep -f "cloudflared.*http://127\.0\.0\.1:${PORT}" >/dev/null 2>&1 && [ -s "$TUNNEL_FILE" ]; then
  EXISTING_URL=$(cat "$TUNNEL_FILE" 2>/dev/null || true)
  if [ -n "$EXISTING_URL" ] && curl -fsS --max-time 4 "${EXISTING_URL}/api/health" >/dev/null 2>&1; then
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

if [ -f "$TUNNEL_FILE" ]; then
  echo "[gyro] Live HTTPS (quick tunnel): $(cat "$TUNNEL_FILE")"
else
  echo "[gyro] Server listening on http://${HOST}:${PORT}"
fi
