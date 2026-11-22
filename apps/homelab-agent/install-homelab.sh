#!/bin/zsh
set -euo pipefail

HOST="${1:-homelab}"
SCRIPT_DIR="${0:A:h}"
TOKEN_FILE="$HOME/.config/homelab-agent/token"
LINUX_HOST_SRC="~/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-host.py"

if [[ ! -f "$TOKEN_FILE" ]]; then
  echo "Token file missing at $TOKEN_FILE" >&2
  exit 1
fi

# Pick the static musl build matching the remote CPU; fall back to server.py.
ARCH=$(ssh -o ConnectTimeout=10 "$HOST" uname -m) || { echo "cannot reach $HOST to detect its CPU; aborting" >&2; exit 1; }
case "$ARCH" in
  x86_64) RUST_TARGET=x86_64-unknown-linux-musl ;;
  aarch64|arm64) RUST_TARGET=aarch64-unknown-linux-musl ;;
  *) RUST_TARGET="" ;;
esac
if [[ -n "$RUST_TARGET" ]] && ! command -v cargo-zigbuild >/dev/null 2>&1; then
  echo "cargo-zigbuild missing; install it or the node falls back to server.py" >&2
  exit 1
fi
RUST_BIN=""
if [[ -n "$RUST_TARGET" ]] && command -v cargo-zigbuild >/dev/null 2>&1; then
  (cd "$SCRIPT_DIR/rust" && cargo zigbuild --release --locked -q --target "$RUST_TARGET")
  RUST_BIN="$SCRIPT_DIR/rust/target/$RUST_TARGET/release/homelab-agentd"
fi

ssh "$HOST" "mkdir -p ~/.local/share/homelab-agent ~/.config/homelab-agent ~/.config/systemd/user && chmod 700 ~/.config/homelab-agent"
scp -q "$SCRIPT_DIR/server.py" "$HOST:~/.local/share/homelab-agent/server.py"
scp -q "$LINUX_HOST_SRC" "$HOST:~/.local/share/homelab-agent/homelab-host.py"
scp -q "$TOKEN_FILE" "$HOST:~/.config/homelab-agent/token"
if [[ -n "$RUST_BIN" && -x "$RUST_BIN" ]]; then
  scp -q "$RUST_BIN" "$HOST:~/.local/share/homelab-agent/homelab-agentd.new"
  ssh "$HOST" "chmod +x ~/.local/share/homelab-agent/homelab-agentd.new && mv -f ~/.local/share/homelab-agent/homelab-agentd.new ~/.local/share/homelab-agent/homelab-agentd"
  EXEC_START="%h/.local/share/homelab-agent/homelab-agentd"
else
  EXEC_START="/usr/bin/python3 %h/.local/share/homelab-agent/server.py"
fi

ssh "$HOST" "EXEC_START='$EXEC_START' bash -s" <<'EOF'
set -euo pipefail
chmod 600 ~/.config/homelab-agent/token
chmod +x ~/.local/share/homelab-agent/server.py ~/.local/share/homelab-agent/homelab-host.py

cat > ~/.config/systemd/user/homelab-agent.service <<UNIT
[Unit]
Description=Home Lab Tailscale HTTP Agent
After=network-online.target

[Service]
Type=simple
ExecStart=$EXEC_START
Environment=HOMELAB_AGENT_PORT=7420
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable --now homelab-agent.service
systemctl --user restart homelab-agent.service

# Ensure service stays running even without active login session
sudo -n loginctl enable-linger "$USER" 2>/dev/null || true

# Allow port 7420 on tailscale0 if ufw is active
if command -v ufw >/dev/null 2>&1; then
  if sudo -n ufw status 2>/dev/null | grep -q "Status: active"; then
    sudo -n ufw allow in on tailscale0 to any port 7420 proto tcp comment 'Home Lab Agent (Tailscale)' >/dev/null 2>&1 || true
  fi
fi

systemctl --user is-active homelab-agent.service
EOF
echo "Installed and started homelab-agent.service on $HOST:7420 (${RUST_TARGET:-python})"
