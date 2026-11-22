#!/bin/zsh
set -euo pipefail

AGENT_DIR="$HOME/.local/share/homelab-agent"
PLIST="$HOME/Library/LaunchAgents/com.homelab.agent.plist"
TOKEN_FILE="$HOME/.config/homelab-agent/token"
SCRIPT_DIR="${0:A:h}"
MAC_HOST_SRC="~/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-mac.py"
LINUX_HOST_SRC="~/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-host.py"

mkdir -p "$AGENT_DIR" "$HOME/.config/homelab-agent" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
chmod 700 "$HOME/.config/homelab-agent"

if [[ ! -f "$TOKEN_FILE" ]]; then
  openssl rand -hex 32 > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi

cp "$SCRIPT_DIR/server.py" "$AGENT_DIR/server.py"

# Prefer the Rust daemon (≈2 MB RSS vs ≈26 MB); fall back to server.py without cargo.
RUST_BIN="$SCRIPT_DIR/rust/target/release/homelab-agentd"
if command -v cargo >/dev/null 2>&1; then
  (cd "$SCRIPT_DIR/rust" && cargo build --release --locked -q)
fi
if [[ -x "$RUST_BIN" ]]; then
  cp "$RUST_BIN" "$AGENT_DIR/homelab-agentd.new" && mv -f "$AGENT_DIR/homelab-agentd.new" "$AGENT_DIR/homelab-agentd"
  codesign --force -s - "$AGENT_DIR/homelab-agentd" 2>/dev/null || true
  PROGRAM_ARGS="    <string>$AGENT_DIR/homelab-agentd</string>"
else
  PROGRAM_ARGS="    <string>$(which python3)</string>
    <string>$AGENT_DIR/server.py</string>"
fi
cp "$MAC_HOST_SRC" "$AGENT_DIR/homelab-mac.py"
cp "$LINUX_HOST_SRC" "$AGENT_DIR/homelab-host.py"
chmod +x "$AGENT_DIR/server.py" "$AGENT_DIR/homelab-mac.py"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.homelab.agent</string>
  <key>ProgramArguments</key>
  <array>
$PROGRAM_ARGS
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOMELAB_AGENT_PORT</key>
    <string>7420</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:$HOME/.orbstack/bin:/Applications/Tailscale.app/Contents/MacOS:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/homelab-agent.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/homelab-agent.err.log</string>
</dict>
</plist>
EOF

UID_NUM=$(id -u)
launchctl bootout "gui/$UID_NUM/com.homelab.agent" 2>/dev/null || true
# bootout is asynchronous: wait for the old instance to go away before bootstrapping.
for _ in {1..20}; do
  launchctl print "gui/$UID_NUM/com.homelab.agent" >/dev/null 2>&1 || break
  sleep 0.25
done
for attempt in 1 2 3; do
  launchctl bootstrap "gui/$UID_NUM" "$PLIST" 2>/dev/null && break
  [[ $attempt == 3 ]] && { echo "launchctl bootstrap failed" >&2; exit 1; }
  sleep 1
done
launchctl kickstart -k "gui/$UID_NUM/com.homelab.agent"
for _ in {1..20}; do curl -fs -m1 http://127.0.0.1:7420/api/v1/health >/dev/null && break; sleep 0.25; done
curl -fs -m2 http://127.0.0.1:7420/api/v1/health >/dev/null || { echo "agent did not come up; see ~/Library/Logs/homelab-agent.err.log" >&2; exit 1; }
echo "Installed and started com.homelab.agent on port 7420 ($([[ -x "$AGENT_DIR/homelab-agentd" ]] && echo rust || echo python))"
