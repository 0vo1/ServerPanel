#!/usr/bin/env bash
# ServerPanel uninstaller. Keeps nothing except Xray-core binary.
# Set KEEP_DATA=1 to keep /opt/serverpanel/data (state, links, keep-alive config).
set -euo pipefail

INSTALL_DIR="${SP_DIR:-/opt/serverpanel}"
ENV_DIR="/etc/serverpanel"
SERVICE_NAME="serverpanel"

[ "$(id -u)" = "0" ] || { echo "Run as root." >&2; exit 1; }

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl disable --now "${SERVICE_NAME}.service" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
  systemctl daemon-reload || true
fi

# stop panel-managed child processes (xray + keep-alive agent)
if [ -f "$INSTALL_DIR/serverpanel.pid" ]; then
  kill "$(cat "$INSTALL_DIR/serverpanel.pid")" 2>/dev/null || true
fi
if [ -f "$INSTALL_DIR/data/keepalive.pid" ]; then
  kill "$(cat "$INSTALL_DIR/data/keepalive.pid")" 2>/dev/null || true
fi
pkill -f "$INSTALL_DIR/data/keep.py" 2>/dev/null || true
pkill -f "serverpanel.server" 2>/dev/null || true

if [ "${KEEP_DATA:-0}" = "1" ]; then
  find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
  echo "ServerPanel removed. Data kept in $INSTALL_DIR/data"
else
  rm -rf "$INSTALL_DIR"
  echo "ServerPanel removed completely."
fi
rm -rf "$ENV_DIR"
echo "Done. (Xray-core at /usr/local/bin/xray was left in place.)"
