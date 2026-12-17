#!/usr/bin/env bash
# =============================================================================
#  ServerPanel 1.01 — one-command Linux installer (instabox.sh friendly)
#
#  Quick install:
#    bash <(curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh)
#
#  With InstaBox keep-alive enabled from the first boot:
#    INSTABOX_API_KEY="ibk_xxx" BOX_NAME="my-box" \
#      bash <(curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh)
#
#  Optional environment variables:
#    PANEL_PORT=2083        web port of the panel
#    PANEL_PASSWORD=...     admin password (random if empty)
#    PANEL_HOST=...         public IP / domain written into client configs
#    PANEL_SUB_BASE=...     public base URL of the panel for subscription links
#    REALITY_DEST=...       Reality camouflage (default www.cloudflare.com:443)
#    INSTABOX_API_KEY=...   InstaBox API key (keep-alive agent)
#    BOX_NAME=...           InstaBox machine name (keep-alive agent)
#    KEEP_INTERVAL=60       keep-alive interval in seconds
#    SP_DIR=/opt/serverpanel  install directory
#    SKIP_XRAY=1            do not install Xray-core (panel-only mode)
#    SKIP_FIREWALL=1        do not touch the firewall
#    SP_SRC_DIR=/path       install from a local checkout instead of GitHub
# =============================================================================
set -euo pipefail

REPO="${SP_REPO:-0vo1/ServerPanel}"
BRANCH="${SP_BRANCH:-main}"
INSTALL_DIR="${SP_DIR:-/opt/serverpanel}"
ENV_DIR="${SP_ENV_DIR:-/etc/serverpanel}"
ENV_FILE="$ENV_DIR/panel.env"
SERVICE_NAME="serverpanel"
PORT="${PANEL_PORT:-${PORT:-2083}}"
XRAY_RELEASE_URL="${XRAY_RELEASE_URL:-}"

RED=$'\033[1;31m'; GRN=$'\033[1;32m'; YLW=$'\033[1;33m'; CYN=$'\033[1;36m'; NC=$'\033[0m'
say()  { printf '%s\n' "${CYN}==>${NC} $*"; }
ok()   { printf '%s\n' "${GRN}  ok${NC} $*"; }
warn() { printf '%s\n' "${YLW}  !!${NC} $*"; }
die()  { printf '%s\n' "${RED}  xx${NC} $*" >&2; exit 1; }

# ----------------------------------------------------------------- preflight
[ "$(id -u)" = "0" ] || die "Run as root (sudo bash install.sh)."

TOTAL_STEPS=9
STEP=0
step() { STEP=$((STEP + 1)); say "[$STEP/$TOTAL_STEPS] $*"; }

command -v python3 >/dev/null 2>&1 && PY="$(command -v python3)" || PY=""
OS_ID="unknown"; PKG=""
if [ -r /etc/os-release ]; then . /etc/os-release; OS_ID="${ID:-unknown}"; fi
for c in apt-get dnf yum apk pacman; do
  if command -v "$c" >/dev/null 2>&1; then PKG="$c"; break; fi
done
[ -n "$PY" ] || true

pkg_install() {
  # shellcheck disable=SC2086
  case "$PKG" in
    apt-get) DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $* ;;
    dnf)     dnf install -y -q $* ;;
    yum)     yum install -y -q $* ;;
    apk)     apk add --no-cache -q $* ;;
    pacman)  pacman -Sy --noconfirm --needed $* ;;
    *) return 1 ;;
  esac
}

# ------------------------------------------------------------- 1. dependencies
step "Installing base dependencies (${OS_ID} / ${PKG:-none})"
NEED=""
command -v python3 >/dev/null 2>&1 || NEED="$NEED python3"
command -v curl >/dev/null 2>&1 || NEED="$NEED curl"
command -v openssl >/dev/null 2>&1 || NEED="$NEED openssl"
command -v tar >/dev/null 2>&1 || NEED="$NEED tar"
if [ "$PKG" = "apk" ]; then
  echo "$NEED" | grep -q python3 && NEED="$NEED py3-pip"
  NEED="$NEED ca-certificates"
else
  echo "$NEED" | grep -q python3 && NEED="$NEED python3-pip ca-certificates"
fi
if [ -n "${NEED// /}" ]; then
  pkg_install $NEED || warn "could not install:$NEED (continuing if already present)"
fi
command -v python3 >/dev/null 2>&1 || die "python3 is required."
PY="$(command -v python3)"
command -v openssl >/dev/null 2>&1 || warn "openssl not found — TLS certificate will not be generated."
ok "python $($PY --version 2>&1 | awk '{print $2}') at $PY"

# ---------------------------------------------------------- 2. prepare options
PANEL_PASSWORD="${PANEL_PASSWORD:-}"; PANEL_HOST="${PANEL_HOST:-}"; PANEL_SUB_BASE="${PANEL_SUB_BASE:-}"
REALITY_DEST="${REALITY_DEST:-}"; INSTABOX_API_KEY="${INSTABOX_API_KEY:-}"; BOX_NAME="${BOX_NAME:-}"
KEEP_INTERVAL="${KEEP_INTERVAL:-}"
if [ -r "$ENV_FILE" ]; then
  # keep values from earlier installs unless explicitly overridden
  old_val() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
  PANEL_PASSWORD="${PANEL_PASSWORD:-$(old_val PANEL_PASSWORD)}"
  PANEL_HOST="${PANEL_HOST:-$(old_val PANEL_HOST)}"
  PANEL_SUB_BASE="${PANEL_SUB_BASE:-$(old_val PANEL_SUB_BASE)}"
  REALITY_DEST="${REALITY_DEST:-$(old_val REALITY_DEST)}"
  INSTABOX_API_KEY="${INSTABOX_API_KEY:-$(old_val INSTABOX_API_KEY)}"
  BOX_NAME="${BOX_NAME:-$(old_val BOX_NAME)}"
  KEEP_INTERVAL="${KEEP_INTERVAL:-$(old_val KEEP_INTERVAL)}"
fi
PANEL_PASSWORD="${PANEL_PASSWORD:-$($PY -c 'import secrets,string;a=string.ascii_letters+string.digits;print("".join(secrets.choice(a) for _ in range(16)))')}"
PANEL_HOST="${PANEL_HOST:-auto}"
PANEL_SUB_BASE="${PANEL_SUB_BASE:-}"
REALITY_DEST="${REALITY_DEST:-www.cloudflare.com:443}"
KEEP_INTERVAL="${KEEP_INTERVAL:-60}"
[ -n "$INSTABOX_API_KEY" ] && [ -n "$BOX_NAME" ] && KEEP_ENABLED=1 || KEEP_ENABLED=0

# --------------------------------------------------------------- 3. fetch code
step "Fetching ServerPanel source"
SRC_DIR=""
case "${SP_SRC_DIR:-}" in
  "") if [ -f "$(dirname "$0")/serverpanel/server.py" ]; then SRC_DIR="$(cd "$(dirname "$0")" && pwd)"; fi ;;
  *)  SRC_DIR="$SP_SRC_DIR" ;;
esac
if [ -z "$SRC_DIR" ]; then
  TMP="$(mktemp -d)"
  TARBALL="$TMP/src.tar.gz"
  URL="https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}"
  say "Downloading $URL"
  curl -fsSL --retry 3 --connect-timeout 15 "$URL" -o "$TARBALL" || die "Download failed. Check network or use SP_SRC_DIR=/path/to/repo."
  tar -xzf "$TARBALL" -C "$TMP"
  SRC_DIR="$(find "$TMP" -maxdepth 1 -type d -name '*ServerPanel*' -o -maxdepth 1 -type d -name 'ServerPanel-*' | head -n1)"
  [ -n "$SRC_DIR" ] && [ -f "$SRC_DIR/serverpanel/server.py" ] || SRC_DIR="$(find "$TMP" -maxdepth 2 -name server.py -path '*/serverpanel/*' | head -n1 | xargs -r dirname | xargs -r dirname)"
  [ -n "$SRC_DIR" ] && [ -f "$SRC_DIR/serverpanel/server.py" ] || die "Downloaded archive does not contain ServerPanel."
fi
[ -f "$SRC_DIR/serverpanel/server.py" ] || die "serverpanel/server.py not found in $SRC_DIR"
ok "source: $SRC_DIR"

# ------------------------------------------------------------- 4. install files
step "Installing files to $INSTALL_DIR"
mkdir -p "$INSTALL_DIR" "$INSTALL_DIR/data/tls" "$ENV_DIR"
rm -rf "$INSTALL_DIR/serverpanel" "$INSTALL_DIR/web"
cp -r "$SRC_DIR/serverpanel" "$INSTALL_DIR/serverpanel"
cp -r "$SRC_DIR/web" "$INSTALL_DIR/web"
cp -f "$SRC_DIR/install.sh" "$INSTALL_DIR/install.sh" 2>/dev/null || true
cp -f "$SRC_DIR/uninstall.sh" "$INSTALL_DIR/uninstall.sh" 2>/dev/null || true
chmod +x "$INSTALL_DIR/install.sh" "$INSTALL_DIR/uninstall.sh" 2>/dev/null || true
find "$INSTALL_DIR/serverpanel" -name '__pycache__' -type d -exec rm -rf {} + 2>/dev/null || true
ok "files copied"

# --------------------------------------------------------- 5. Xray-core binary
step "Installing Xray-core"
XRAY_BIN=""
if [ "${SKIP_XRAY:-0}" = "1" ]; then
  warn "SKIP_XRAY=1 — panel-only mode"
elif command -v xray >/dev/null 2>&1; then
  XRAY_BIN="$(command -v xray)"
  ok "using existing $XRAY_BIN ($("$XRAY_BIN" version 2>/dev/null | head -n1 || echo xray))"
else
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64|amd64)   ASSET="Xray-linux-64.zip" ;;
    aarch64|arm64)  ASSET="Xray-linux-arm64-v8a.zip" ;;
    armv7l|armv7)   ASSET="Xray-linux-arm32-v7a.zip" ;;
    *)              ASSET="" ;;
  esac
  URL="${XRAY_RELEASE_URL:-https://github.com/XTLS/Xray-core/releases/latest/download/${ASSET}}"
  if [ -n "$ASSET" ]; then
    TMPX="$(mktemp -d)"
    say "Downloading $URL"
    if curl -fsSL --retry 3 --connect-timeout 20 "$URL" -o "$TMPX/xray.zip"; then
      "$PY" -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$TMPX/xray.zip" "$TMPX/out" \
        && install -m 0755 "$TMPX/out/xray" /usr/local/bin/xray \
        && XRAY_BIN="/usr/local/bin/xray" \
        && ok "Xray-core installed: $(/usr/local/bin/xray version 2>/dev/null | head -n1 || echo ok)" \
        || warn "could not extract Xray-core archive"
    else
      warn "Xray-core download failed — panel-only mode (re-run installer later)"
    fi
    rm -rf "$TMPX"
  else
    warn "unsupported CPU architecture $ARCH — panel-only mode"
  fi
fi

# ------------------------------------------------- 6. certificate + env file
step "Generating TLS certificate and panel configuration"
CERT="$INSTALL_DIR/data/tls/cert.pem"
KEY="$INSTALL_DIR/data/tls/key.pem"
if [ -f "$CERT" ] && [ -f "$KEY" ]; then
  ok "TLS certificate already exists"
elif command -v openssl >/dev/null 2>&1; then
  CN="${PANEL_HOST}"
  [ "$CN" = "auto" ] && CN="$(hostname -f 2>/dev/null || hostname 2>/dev/null || echo serverpanel)"
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
    -subj "/CN=${CN}" -addext "subjectAltName=DNS:${CN}" \
    -keyout "$KEY" -out "$CERT" >/dev/null 2>&1 \
    && chmod 600 "$KEY" && ok "self-signed TLS certificate created (CN=${CN})" \
    || warn "openssl failed — TLS inbounds need a certificate"
else
  warn "openssl missing — skipping certificate"
fi

umask 077
cat > "$ENV_FILE" <<EOF
PANEL_PORT=${PORT}
PANEL_PASSWORD=${PANEL_PASSWORD}
PANEL_HOST=${PANEL_HOST}
PANEL_SUB_BASE=${PANEL_SUB_BASE}
REALITY_DEST=${REALITY_DEST}
SP_DATA_DIR=${INSTALL_DIR}/data
SP_TLS_CERT=${CERT}
SP_TLS_KEY=${KEY}
INSTABOX_API_KEY=${INSTABOX_API_KEY}
BOX_NAME=${BOX_NAME}
KEEP_INTERVAL=${KEEP_INTERVAL}
EOF
chmod 600 "$ENV_FILE"
umask 022
ok "configuration saved to $ENV_FILE (mode 600)"

# --------------------------------------------------------- 7. InstaBox keep-alive
step "Configuring InstaBox keep-alive"
if [ "$KEEP_ENABLED" = "1" ]; then
  cat > "$INSTALL_DIR/data/keepalive.env" <<EOF
INSTABOX_API_KEY="${INSTABOX_API_KEY}"
BOX_NAME="${BOX_NAME}"
KEEP_INTERVAL="${KEEP_INTERVAL}"
EOF
  chmod 600 "$INSTALL_DIR/data/keepalive.env"
  echo "1" > "$INSTALL_DIR/data/keepalive.enabled"
  # make the SDK available right away; the agent also self-installs it on start
  "$PY" -m pip install -q instabox-sdk >/dev/null 2>&1 \
    || "$PY" -m pip install -q --break-system-packages instabox-sdk >/dev/null 2>&1 \
    || warn "instabox-sdk not installed yet — the keep-alive agent will install it on first start"
  ok "keep-alive enabled for box '${BOX_NAME}' every ${KEEP_INTERVAL}s (panel starts it on boot)"
else
  warn "no INSTABOX_API_KEY/BOX_NAME given — set them later in KEEP.EXE inside the panel"
fi

# -------------------------------------------------------------- 8. systemd unit
step "Installing service"
if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=ServerPanel — Full Protocol VPN Admin Panel
Documentation=https://github.com/${REPO}
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${PY} -m serverpanel.server
Restart=always
RestartSec=3
LimitNOFILE=1048576
KillMode=mixed

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "${SERVICE_NAME}.service" >/dev/null 2>&1 || true
  systemctl restart "${SERVICE_NAME}.service"
  sleep 2
  systemctl is-active --quiet "${SERVICE_NAME}.service" || die "service failed — check: journalctl -u ${SERVICE_NAME} -n 50"
  ok "systemd service '${SERVICE_NAME}' is running"
else
  warn "systemd not available — starting panel in background (nohup)"
  if [ -f "$INSTALL_DIR/serverpanel.pid" ]; then
    kill "$(cat "$INSTALL_DIR/serverpanel.pid")" 2>/dev/null || true
    sleep 1
  fi
  ( set -a; . "$ENV_FILE"; set +a; cd "$INSTALL_DIR" && if command -v setsid >/dev/null 2>&1; then setsid nohup "$PY" -m serverpanel.server </dev/null >> "$INSTALL_DIR/data/panel.log" 2>&1 & else nohup "$PY" -m serverpanel.server </dev/null >> "$INSTALL_DIR/data/panel.log" 2>&1 & fi; echo $! > "$INSTALL_DIR/serverpanel.pid" )
  sleep 2
  ok "panel started (pid $(cat "$INSTALL_DIR/serverpanel.pid" 2>/dev/null || echo '?'))"
fi

# ----------------------------------------------------------------- 9. firewall
step "Opening firewall ports"
if [ "${SKIP_FIREWALL:-0}" = "1" ]; then
  warn "SKIP_FIREWALL=1"
else
  OPENED=0
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow "${PORT}/tcp" >/dev/null 2>&1 || true
    ufw allow 21000:23000/tcp >/dev/null 2>&1 || true
    ufw allow 21000:23000/udp >/dev/null 2>&1 || true
    ufw allow 30000:30100/tcp >/dev/null 2>&1 || true
    ufw allow 30000:30100/udp >/dev/null 2>&1 || true
    OPENED=1; ok "ufw rules added (panel ${PORT}, configs 21000-23000 & 30000-30100)"
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd --permanent --add-port="${PORT}/tcp" >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-port=21000-23000/tcp >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-port=21000-23000/udp >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-port=30000-30100/tcp >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-port=30000-30100/udp >/dev/null 2>&1 || true
    firewall-cmd --reload >/dev/null 2>&1 || true
    OPENED=1; ok "firewalld rules added"
  fi
  if [ "$OPENED" = "0" ]; then
    warn "no active ufw/firewalld detected — open port ${PORT} and 21000-23000 (tcp/udp) in your cloud firewall / security group"
  fi
fi

# ------------------------------------------------------------- final summary
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP" ] || IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || echo 'YOUR_SERVER_IP')"
if [ -n "$XRAY_BIN" ] || command -v xray >/dev/null 2>&1; then XRAY_LINE="installed ($(command -v xray || echo "$XRAY_BIN"))"; else XRAY_LINE="NOT installed — panel-only mode"; fi
if [ "$KEEP_ENABLED" = "1" ]; then KEEP_LINE="enabled for box '${BOX_NAME}' every ${KEEP_INTERVAL}s"; else KEEP_LINE="not configured yet (open KEEP.EXE in the panel)"; fi

cat <<EOF

${GRN}+--------------------------------------------------------------------+${NC}
${GRN}|              SERVERPANEL 1.01 — INSTALL COMPLETE                    |${NC}
${GRN}+--------------------------------------------------------------------+${NC}
  Panel URL      : ${CYN}http://${IP}:${PORT}${NC}
  Username       : admin
  Password       : ${CYN}${PANEL_PASSWORD}${NC}
  Config file    : ${ENV_FILE}
  Data directory : ${INSTALL_DIR}/data
  Xray-core      : ${XRAY_LINE}
  Keep-alive     : ${KEEP_LINE}
  Default configs: auto-generated for every protocol in every location

  Useful commands:
    systemctl status ${SERVICE_NAME}        service state
    journalctl -u ${SERVICE_NAME} -f        live logs
    bash ${INSTALL_DIR}/uninstall.sh        remove the panel

  Next steps:
    1. Open the panel URL and log in with the password above.
    2. Log in, open CONTROL.EXE and set the public host (IP or domain)
       if the server has a domain, then Apply.
    3. Open CONFIGS.EXE: 300 default configs are ready to copy/export.
    4. Make sure port ${PORT} and config ports 21000-23000 are allowed
       in your provider firewall / security group.

  Note: if the panel was accessed via a CDN/proxy, set Panel host in
  CONTROL.EXE (for example vpn.example.com) so links use that host.
EOF
