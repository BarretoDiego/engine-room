# Home Lab Unified Tailscale HTTP Agent

The Rust `homelab-agentd` daemon exposes `homelab-mac.py` (macOS) and `homelab-host.py` (Linux) over authenticated HTTP (`:7420`) across the Tailscale mesh.

## Endpoints
- `GET /api/v1/health` — liveness check (`{ok, hostname, platform, version}`)
- `GET /api/v1/info` — node info (`Authorization: Bearer <token>`)
- `POST /api/v1/cmd/<command>` — execute any `homelab-host.py` / `homelab-mac.py` command with JSON params
- `POST /api/v1/proxy/<target>/cmd/<command>` — macOS SSH fallback proxy to `homelab`
- `POST /api/v1/shell` — run a quick shell command
- `GET /api/v1/file/download?path=<path>` — download a file (up to 50 MB)

## Install

macOS needs Cargo to build the daemon, or a native release binary supplied via
`HOMELAB_AGENT_BIN`. The Linux installer needs Cargo, cargo-zigbuild, Zig and the
Rust musl target matching the host (x86_64, aarch64 or armv7). Both installers
continue using the existing token and the Python 3 host helpers. They confirm
installation with an authenticated host probe.

For a fresh Raspberry Pi image, pass `--agent-binary` to
`scripts/rpi-provision/generate-cloudinit.py` with the daemon built for the
image's architecture: `aarch64-unknown-linux-musl` for 64-bit or
`armv7-unknown-linux-musleabihf` for 32-bit.

```zsh
chmod +x install-mac.sh install-homelab.sh
./install-mac.sh
./install-homelab.sh homelab
```
