# Home Lab Unified Tailscale HTTP Agent

Lightweight zero-dependency Python 3 daemon exposing `homelab-mac.py` (macOS) and `homelab-host.py` (Linux) over authenticated HTTP (`:7420`) across the Tailscale mesh.

## Endpoints
- `GET /api/v1/health` — liveness check (`{ok, hostname, platform, version}`)
- `GET /api/v1/info` — node info (`Authorization: Bearer <token>`)
- `POST /api/v1/cmd/<command>` — execute any `homelab-host.py` / `homelab-mac.py` command with JSON params
- `POST /api/v1/proxy/<target>/cmd/<command>` — macOS SSH fallback proxy to `homelab`
- `POST /api/v1/shell` — run a quick shell command
- `GET /api/v1/file/download?path=<path>` — download a file (up to 50 MB)

## Install
```zsh
chmod +x install-mac.sh install-homelab.sh
./install-mac.sh
./install-homelab.sh homelab
```
