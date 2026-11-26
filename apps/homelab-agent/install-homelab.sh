#!/bin/zsh
set -euo pipefail

HOST="${1:-homelab}"
SCRIPT_DIR="${0:A:h}"
TOKEN_FILE="$HOME/.config/homelab-agent/token"
LINUX_HOST_SRC="$HOME/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-host.py"

if [[ ! -f "$TOKEN_FILE" ]]; then
  echo "Token file missing at $TOKEN_FILE" >&2
  exit 1
fi

# Build the daemon before changing the service on the target.
ARCH=$(ssh -o ConnectTimeout=10 "$HOST" uname -m) || { echo "cannot reach $HOST to detect its CPU" >&2; exit 1; }
case "$ARCH" in
  x86_64) RUST_TARGET=x86_64-unknown-linux-musl ;;
  aarch64|arm64) RUST_TARGET=aarch64-unknown-linux-musl ;;
  armv7l) RUST_TARGET=armv7-unknown-linux-musleabihf ;;
  *) echo "Unsupported target architecture: $ARCH" >&2; exit 1 ;;
esac
if ! command -v cargo-zigbuild >/dev/null 2>&1; then
  echo "cargo-zigbuild is required to build for $RUST_TARGET" >&2
  exit 1
fi
[[ -r "$LINUX_HOST_SRC" ]] || { echo "Linux host helper script is missing" >&2; exit 1; }
(cd "$SCRIPT_DIR/rust" && cargo zigbuild --release --locked -q --target "$RUST_TARGET")
RUST_BIN="$SCRIPT_DIR/rust/target/$RUST_TARGET/release/homelab-agentd"
[[ -x "$RUST_BIN" ]] || { echo "Rust binary missing after build: $RUST_BIN" >&2; exit 1; }

ssh "$HOST" "mkdir -p ~/.local/share/homelab-agent ~/.config/homelab-agent ~/.config/systemd/user && chmod 700 ~/.config/homelab-agent"
scp -q "$LINUX_HOST_SRC" "$HOST:~/.local/share/homelab-agent/homelab-host.py"
scp -q "$RUST_BIN" "$HOST:~/.local/share/homelab-agent/homelab-agentd.new"
ssh "$HOST" 'umask 077; cat > ~/.config/homelab-agent/token.new' < "$TOKEN_FILE"
ssh "$HOST" bash -s <<'EOF'
set -euo pipefail
chmod +x ~/.local/share/homelab-agent/homelab-host.py
staged=~/.local/share/homelab-agent/homelab-agentd.new
chmod +x "$staged"
"$staged" --version
chmod 600 ~/.config/homelab-agent/token.new
mv -f ~/.config/homelab-agent/token.new ~/.config/homelab-agent/token
mv -f "$staged" ~/.local/share/homelab-agent/homelab-agentd

cat > ~/.config/systemd/user/homelab-agent.service <<UNIT
[Unit]
Description=Home Lab Tailscale HTTP Agent
After=network-online.target

[Service]
Type=simple
ExecStart=%h/.local/share/homelab-agent/homelab-agentd
Environment=HOMELAB_AGENT_PORT=7420
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable homelab-agent.service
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
for _ in {1..20}; do curl -fs -m1 http://127.0.0.1:7420/api/v1/health >/dev/null && break; sleep 0.25; done
printf 'Authorization: Bearer %s\n' "$(< ~/.config/homelab-agent/token)" |
  curl -H @- -fsS -m30 -H 'Content-Type: application/json' --data '{}' \
    http://127.0.0.1:7420/api/v1/cmd/probe |
  python3 -c 'import json, sys; data = json.load(sys.stdin); sys.exit(0 if data.get("hostname") else "Host helper probe failed")'
EOF
echo "Installed and started homelab-agent.service on $HOST:7420 ($RUST_TARGET)"
