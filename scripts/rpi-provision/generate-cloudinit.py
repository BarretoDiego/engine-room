#!/usr/bin/env python3
"""Generates cloud-init user-data and network-config for Diego's Raspberry Pi 3B (DiegoRPi).

Reads secrets at runtime from local files (never hardcoded in the repository):
  - ~/.config/homelab-agent/token
  - ~/.ssh/id_ed25519.pub
  - optional Tailscale auth key file passed via --tailscale-key-file
"""
import argparse
import base64
import gzip
import os
from pathlib import Path

def b64file(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")

def b64text(text):
    return base64.b64encode(text.encode("utf-8")).decode("ascii")

def encode_agent_binary(path):
    binary = path.read_bytes()
    # ELF machine 40 is ARM and 183 is AArch64. Raspberry Pi images use
    # little-endian executables, with class 1 for ARM and 2 for AArch64.
    elf_class = {(40, 1), (183, 2)}
    if (len(binary) < 64 or binary[:4] != b"\x7fELF" or binary[5] != 1
            or int.from_bytes(binary[16:18], "little") not in (2, 3)
            or (int.from_bytes(binary[18:20], "little"), binary[4]) not in elf_class):
        raise ValueError("expected a Linux ARM or AArch64 ELF executable")
    return base64.b64encode(gzip.compress(binary, mtime=0)).decode("ascii")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--hostname", default="DiegoRPi")
    ap.add_argument("--ts-hostname", default="diego-rpi")
    ap.add_argument("--user", default="diego-barreto")
    ap.add_argument("--ssh-pubkey", default=os.path.expanduser("~/.ssh/id_ed25519.pub"))
    ap.add_argument("--token-file", default=os.path.expanduser("~/.config/homelab-agent/token"))
    ap.add_argument("--agent-binary", type=Path, required=True,
                    help="Prebuilt homelab-agentd Linux ELF matching the Raspberry Pi OS image (ARM or AArch64)")
    ap.add_argument("--host-script", default="~/Library/Application Support/Home Lab RDP/HomeLabApp/host/homelab-host.py")
    ap.add_argument("--tailscale-key-file", default="")
    ap.add_argument("--wifi-ssids", default="GET,POST,DELETE,PUT")
    ap.add_argument("--wifi-password", default=os.environ.get("HOMELAB_WIFI_PASSWORD", ""),
                    help="Wi-Fi PSK (defaults to $HOMELAB_WIFI_PASSWORD; never hardcode it here)")
    ap.add_argument("--homelab-mac", default="18:c0:4d:f1:a2:e4")
    ap.add_argument("--subnet", default="192.168.1.0/24")
    args = ap.parse_args()
    if not args.wifi_password:
        ap.error("--wifi-password or HOMELAB_WIFI_PASSWORD is required")
    try:
        agent_b64 = encode_agent_binary(args.agent_binary)
    except (OSError, ValueError) as error:
        ap.error(f"--agent-binary: {error}")

    os.makedirs(args.out_dir, mode=0o700, exist_ok=True)
    ssh_pub = open(args.ssh_pubkey, "r", encoding="utf-8").read().strip()
    token_b64 = b64file(args.token_file)
    host_b64 = b64file(args.host_script)

    ts_key = ""
    if args.tailscale_key_file and os.path.isfile(args.tailscale_key_file):
        ts_key = open(args.tailscale_key_file, "r", encoding="utf-8").read().strip()

    ssids = [s.strip() for s in args.wifi_ssids.split(",") if s.strip()]

    # 1. network-config (Netplan v2 for Raspberry Pi OS Trixie cloud-init)
    ap_lines = []
    for ssid in ssids:
        ap_lines.append(f'      "{ssid}":\n        password: "{args.wifi_password}"')
    network_config = (
        "version: 2\n"
        "ethernets:\n"
        "  eth0:\n"
        "    dhcp4: true\n"
        "    optional: true\n"
        "wifis:\n"
        "  wlan0:\n"
        "    dhcp4: true\n"
        "    optional: true\n"
        "    regulatory-domain: \"BR\"\n"
        "    access-points:\n"
        + "\n".join(ap_lines)
        + "\n"
    )

    service_unit = f"""[Unit]
Description=Home Lab Tailscale HTTP Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User={args.user}
Group={args.user}
Environment=HOME=/home/{args.user}
Environment=USER={args.user}
Environment=HOMELAB_AGENT_PORT=7420
ExecStart=/home/{args.user}/.local/share/homelab-agent/homelab-agentd
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
"""

    mac_list = [m.strip() for m in args.homelab_mac.split(",") if m.strip()]
    default_mac = mac_list[0] if mac_list else "18:c0:4d:f1:a2:e4"
    wake_script = f"""#!/usr/bin/env bash
set -euo pipefail

MAC="${{1:-{default_mac}}}"
BCAST="${{2:-192.168.1.255}}"

echo "Enviando Wake-on-LAN para ${{MAC}} via ${{BCAST}}..."
for i in 1 2 3; do
  wakeonlan -i "${{BCAST}}" "${{MAC}}"
  if [ "$i" -lt 3 ]; then
    sleep 0.25
  fi
done
"""

    join_ts_script = f"""#!/usr/bin/env bash
set -euo pipefail
sudo tailscale up --hostname="{args.ts_hostname}" --advertise-routes="{args.subnet}" --advertise-exit-node --ssh "$@"
"""

    bootstrap_script = f"""#!/usr/bin/env bash
set -euo pipefail
exec > >(tee -a /var/log/rpi-bootstrap.log) 2>&1
echo "=== DiegoRPi Bootstrap started at $(date) ==="

USER_NAME="{args.user}"
HOME_DIR="/home/$USER_NAME"

# Ownership for Home Lab agent files
chown -R "$USER_NAME:$USER_NAME" "$HOME_DIR/.local" "$HOME_DIR/.config"
chmod 700 "$HOME_DIR/.config/homelab-agent"
chmod 600 "$HOME_DIR/.config/homelab-agent/token"
chmod +x "$HOME_DIR/.local/share/homelab-agent/homelab-agentd" "$HOME_DIR/.local/share/homelab-agent/homelab-host.py"

# Enable IP forwarding for Tailscale Subnet Router + Exit Node
sysctl --system || true

# Start Home Lab HTTP Agent right away
systemctl daemon-reload
systemctl enable --now homelab-agent.service

# Wait for internet connectivity (up to 120s)
for i in $(seq 1 40); do
  if curl -fsS --max-time 3 https://pkgs.tailscale.com >/dev/null 2>&1 || ping -c1 -W2 1.1.1.1 >/dev/null 2>&1; then
    break
  fi
  echo "Aguardando rede ($i/40)..."
  sleep 3
done

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \\
  avahi-daemon avahi-utils arp-scan curl git htop ca-certificates gnupg \\
  wakeonlan smartmontools lm-sensors ufw zram-tools python3

# Optimize zram for Pi 3B (1 GB RAM)
cat > /etc/default/zramswap <<'ZRAM'
ALGO=zstd
PERCENT=50
PRIORITY=100
ZRAM
systemctl restart zramswap || true

# Configure NetworkManager backup profiles for all 4 Wi-Fi SSIDs (if nmcli exists)
if command -v nmcli >/dev/null 2>&1; then
  for SSID in GET POST DELETE PUT; do
    if ! nmcli -t -f NAME connection show | grep -qx "$SSID"; then
      nmcli connection add type wifi ifname wlan0 con-name "$SSID" ssid "$SSID" \\
        wifi-sec.key-mgmt wpa-psk wifi-sec.psk "{args.wifi_password}" \\
        connection.autoconnect yes || true
    fi
  done
fi

# Install Tailscale
if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
systemctl enable --now tailscaled

# Auto-join Tailscale if auth key was provisioned
if [[ -s /etc/homelab-tailscale-authkey ]]; then
  TS_KEY=$(tr -d '\\r\\n' < /etc/homelab-tailscale-authkey)
  tailscale up --authkey="$TS_KEY" --hostname="{args.ts_hostname}" \\
    --advertise-routes="{args.subnet}" --advertise-exit-node --ssh || true
  shred -u /etc/homelab-tailscale-authkey 2>/dev/null || rm -f /etc/homelab-tailscale-authkey
fi

# Configure UFW safely (never lock out SSH or Tailscale)
ufw --force reset || true
ufw default deny incoming || true
ufw default allow outgoing || true
ufw allow 22/tcp comment 'SSH' || true
ufw allow 5353/udp comment 'mDNS' || true
ufw allow in on tailscale0 to any port 7420 proto tcp comment 'Home Lab Agent (Tailscale)' || true
ufw allow from {args.subnet} to any port 7420 proto tcp comment 'Home Lab Agent (LAN)' || true
ufw allow in on tailscale0 comment 'Tailscale mesh' || true
ufw --force enable || true

# Install Docker (lightweight with log rotation already in /etc/docker/daemon.json)
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh || true
  usermod -aG docker "$USER_NAME" || true
  systemctl enable --now docker || true
fi

# Enable systemd user linger for diego-barreto
loginctl enable-linger "$USER_NAME" || true

# Restart agent so it picks up Docker & Tailscale state
systemctl restart homelab-agent.service || true

touch /var/lib/rpi-bootstrap.done
echo "=== DiegoRPi Bootstrap finished at $(date) ==="
"""

    write_files = [
        {
            "path": "/etc/sysctl.d/99-tailscale-router.conf",
            "permissions": "0644",
            "content": "net.ipv4.ip_forward = 1\nnet.ipv6.conf.all.forwarding = 1\n",
        },
        {
            "path": "/etc/systemd/journald.conf.d/size.conf",
            "permissions": "0644",
            "content": "[Journal]\nSystemMaxUse=50M\nRuntimeMaxUse=30M\n",
        },
        {
            "path": "/etc/docker/daemon.json",
            "permissions": "0644",
            "content": '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}\n',
        },
        {
            "path": f"/home/{args.user}/.local/share/homelab-agent/homelab-agentd",
            "permissions": "0755",
            "encoding": "gz+b64",
            "content": agent_b64,
        },
        {
            "path": f"/home/{args.user}/.local/share/homelab-agent/homelab-host.py",
            "permissions": "0755",
            "encoding": "b64",
            "content": host_b64,
        },
        {
            "path": f"/home/{args.user}/.config/homelab-agent/token",
            "permissions": "0600",
            "encoding": "b64",
            "content": token_b64,
        },
        {
            "path": "/etc/systemd/system/homelab-agent.service",
            "permissions": "0644",
            "encoding": "b64",
            "content": b64text(service_unit),
        },
        {
            "path": "/usr/local/bin/wake-homelab",
            "permissions": "0755",
            "encoding": "b64",
            "content": b64text(wake_script),
        },
        {
            "path": "/usr/local/bin/join-tailscale",
            "permissions": "0755",
            "encoding": "b64",
            "content": b64text(join_ts_script),
        },
        {
            "path": "/usr/local/bin/rpi-bootstrap.sh",
            "permissions": "0755",
            "encoding": "b64",
            "content": b64text(bootstrap_script),
        },
    ]

    if ts_key:
        write_files.append({
            "path": "/etc/homelab-tailscale-authkey",
            "permissions": "0600",
            "encoding": "b64",
            "content": b64text(ts_key + "\n"),
        })

    # Emit clean YAML without external PyYAML dependency
    lines = [
        "#cloud-config",
        f"hostname: {args.hostname}",
        "manage_etc_hosts: true",
        "timezone: America/Sao_Paulo",
        "enable_ssh: true",
        "ssh_pwauth: false",
        "users:",
        f"  - name: {args.user}",
        "    groups: [adm, dialout, cdrom, sudo, audio, video, plugdev, games, users, input, render, netdev, gpio, i2c, spi]",
        "    shell: /bin/bash",
        "    sudo: ALL=(ALL) NOPASSWD:ALL",
        "    lock_passwd: true",
        "    ssh_authorized_keys:",
        f'      - "{ssh_pub}"',
        "write_files:",
    ]
    for wf in write_files:
        lines.append(f'  - path: {wf["path"]}')
        lines.append(f'    permissions: "{wf["permissions"]}"')
        if wf.get("encoding"):
            lines.append(f'    encoding: {wf["encoding"]}')
            lines.append(f'    content: {wf["content"]}')
        else:
            lines.append("    content: |")
            for cl in wf["content"].splitlines():
                lines.append("      " + cl)

    lines += [
        "runcmd:",
        "  - [/usr/local/bin/rpi-bootstrap.sh]",
        "",
    ]

    user_data_path = os.path.join(args.out_dir, "user-data")
    net_cfg_path = os.path.join(args.out_dir, "network-config")
    with open(user_data_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    with open(net_cfg_path, "w", encoding="utf-8") as f:
        f.write(network_config)
    os.chmod(user_data_path, 0o600)
    os.chmod(net_cfg_path, 0o600)
    print(f"Generated:\n  {user_data_path}\n  {net_cfg_path}")


if __name__ == "__main__":
    main()
