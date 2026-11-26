#!/bin/zsh
set -euo pipefail

AGENT_DIR="$HOME/.local/share/homelab-agent"
PLIST="$HOME/Library/LaunchAgents/com.homelab.agent.plist"
TOKEN_FILE="$HOME/.config/homelab-agent/token"
SCRIPT_DIR="${0:A:h}"
MAC_HOST_SRC="$HOME/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-mac.py"
LINUX_HOST_SRC="$HOME/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-host.py"

RUST_BIN="${HOMELAB_AGENT_BIN:-$SCRIPT_DIR/rust/target/release/homelab-agentd}"
if [[ -z "${HOMELAB_AGENT_BIN:-}" ]] && command -v cargo >/dev/null 2>&1; then
  (cd "$SCRIPT_DIR/rust" && cargo build --release --locked -q)
fi
if [[ ! -x "$RUST_BIN" ]] || ! "$RUST_BIN" --version; then
  echo "A native Rust homelab-agentd build is required. Install Cargo or set HOMELAB_AGENT_BIN." >&2
  exit 1
fi
[[ -r "$MAC_HOST_SRC" && -r "$LINUX_HOST_SRC" ]] || { echo "Host helper scripts are missing" >&2; exit 1; }

mkdir -p "$AGENT_DIR" "$HOME/.config/homelab-agent" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
chmod 700 "$HOME/.config/homelab-agent"

if [[ ! -f "$TOKEN_FILE" ]]; then
  openssl rand -hex 32 > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi

cp "$RUST_BIN" "$AGENT_DIR/homelab-agentd.new"
codesign --force -s - "$AGENT_DIR/homelab-agentd.new"
mv -f "$AGENT_DIR/homelab-agentd.new" "$AGENT_DIR/homelab-agentd"
cp "$MAC_HOST_SRC" "$AGENT_DIR/homelab-mac.py"
cp "$LINUX_HOST_SRC" "$AGENT_DIR/homelab-host.py"
chmod +x "$AGENT_DIR/homelab-mac.py"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.homelab.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>$AGENT_DIR/homelab-agentd</string>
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
printf 'Authorization: Bearer %s\n' "$(cat "$TOKEN_FILE")" |
  curl -H @- -fsS -m30 -H 'Content-Type: application/json' --data '{}' \
    http://127.0.0.1:7420/api/v1/cmd/probe |
  python3 -c 'import json, sys; data = json.load(sys.stdin); sys.exit(0 if data.get("hostname") else "Host helper probe failed")'
echo "Installed and started com.homelab.agent on port 7420 (Rust)"
