#!/usr/bin/env python3
"""Home Lab Unified Tailscale HTTP Agent.

Lightweight, zero-dependency Python 3 ThreadingHTTPServer that exposes the exact
homelab-mac.py (on macOS) or homelab-host.py (on Linux) JSON command protocol
over authenticated HTTP so Diego's Galaxy S24 Expo app (and other clients on the
Tailscale mesh) can monitor and control both the Mac mini and the Ubuntu Home Lab
from anywhere.

Endpoints:
  GET  /api/v1/health                        (unauthenticated liveness + platform)
  GET  /api/v1/info                          (authenticated node info)
  POST /api/v1/cmd/<command>                 (authenticated host script command)
  POST /api/v1/proxy/<target>/cmd/<command>  (authenticated SSH fallback proxy on macOS)
  POST /api/v1/shell                         (authenticated quick shell command)
  GET  /api/v1/file/download?path=<path>     (authenticated file download, max 50MB)
"""
import base64
import hmac
import json
import mimetypes
import os
import platform
import shutil
import subprocess
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.0.0"
IS_MAC = platform.system() == "Darwin"
PLATFORM = "macos" if IS_MAC else "linux"
PORT = int(os.environ.get("HOMELAB_AGENT_PORT", "7420"))
BIND = os.environ.get("HOMELAB_AGENT_BIND", "0.0.0.0")
TOKEN_PATH = os.path.expanduser(os.environ.get("HOMELAB_TOKEN_FILE", "~/.config/homelab-agent/token"))
MAX_BODY_BYTES = 2 * 1024 * 1024
MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024

EXTRA_PATHS = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    os.path.expanduser("~/.orbstack/bin"),
    "/Applications/Tailscale.app/Contents/MacOS",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
]
os.environ["PATH"] = ":".join(
    dict.fromkeys(EXTRA_PATHS + os.environ.get("PATH", "").split(":"))
)


def load_token():
    env_tok = os.environ.get("HOMELAB_AGENT_TOKEN", "").strip()
    if env_tok:
        return env_tok
    if os.path.isfile(TOKEN_PATH):
        with open(TOKEN_PATH, "r", encoding="utf-8") as f:
            return f.read().strip()
    return ""


def find_host_script(target_platform=PLATFORM):
    script_name = "homelab-mac.py" if target_platform == "macos" else "homelab-host.py"
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.environ.get("HOMELAB_SCRIPT_PATH", ""),
        os.path.join(here, script_name),
        os.path.expanduser("~/.local/share/homelab-agent/" + script_name),
        "~/Library/Application Support/Home Lab RDP/HomeLabApp/host/" + script_name,
        "/Applications/Home Lab.app/Contents/Resources/" + script_name,
        "/usr/bin/homelab-host" if target_platform == "linux" else "",
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def read_script_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def run_local_command(command, params, timeout=90):
    script_path = find_host_script(PLATFORM)
    if not script_path:
        return 500, {"ok": False, "error": "host script not found for " + PLATFORM}
    script_text = read_script_text(script_path)
    encoded = base64.b64encode(json.dumps(params or {}).encode("utf-8")).decode("ascii")
    payload = ('HOMELAB_PARAMS = "%s"\n' % encoded) + script_text
    py = sys.executable or shutil.which("python3") or "/usr/bin/python3"
    try:
        r = subprocess.run(
            [py, "-", command],
            input=payload,
            capture_output=True,
            text=True,
            timeout=timeout,
            errors="replace",
        )
        out = r.stdout.strip()
        if out:
            try:
                return 200, json.loads(out)
            except ValueError:
                return 200, {"ok": r.returncode == 0, "output": out, "stderr": r.stderr.strip()}
        return 500, {"ok": False, "error": (r.stderr.strip() or "empty response from host script")[-500:]}
    except subprocess.TimeoutExpired:
        return 504, {"ok": False, "error": "command timed out after %ds" % timeout}
    except Exception as e:
        return 500, {"ok": False, "error": str(e)}


def run_ssh_proxy_command(target, command, params, timeout=90):
    proxy_groups = {
        "homelab": ["homelab", "homelab"],
        "homelab": ["homelab", "homelab"],
        "rpi": ["rpi-ts", "rpi"],
        "rpi-ts": ["rpi-ts", "rpi"],
        "diego-rpi": ["rpi-ts", "rpi"],
    }
    if target not in proxy_groups:
        return 400, {"ok": False, "error": "unsupported proxy target"}
    script_path = find_host_script("linux")
    if not script_path:
        return 500, {"ok": False, "error": "linux host script not found for proxy"}
    script_text = read_script_text(script_path)
    encoded = base64.b64encode(json.dumps(params or {}).encode("utf-8")).decode("ascii")
    payload = ('HOMELAB_PARAMS = "%s"\n' % encoded) + script_text
    ssh_opts = [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=5",
        "-o", "ControlMaster=auto",
        "-o", "ControlPath=~/.ssh/cm-homelab-agent-%C",
        "-o", "ControlPersist=120",
    ]
    targets = proxy_groups[target]
    last_err = ""
    for dest in targets:
        try:
            r = subprocess.run(
                ["/usr/bin/ssh"] + ssh_opts + [dest, "python3 - " + command],
                input=payload,
                capture_output=True,
                text=True,
                timeout=timeout,
                errors="replace",
            )
            out = r.stdout.strip()
            if out:
                try:
                    return 200, json.loads(out)
                except ValueError:
                    pass
            last_err = r.stderr.strip() or ("ssh exit %d" % r.returncode)
        except Exception as e:
            last_err = str(e)
    return 502, {"ok": False, "error": "SSH proxy failed: " + last_err[-300:]}


def run_shell_command(command, timeout=30, cwd=None):
    shell = "/bin/zsh" if IS_MAC else "/bin/bash"
    if not os.path.exists(shell):
        shell = "/bin/sh"
    work_dir = os.path.expanduser(cwd or "~")
    if not os.path.isdir(work_dir):
        work_dir = os.path.expanduser("~")
    try:
        r = subprocess.run(
            [shell, "-lc", command],
            cwd=work_dir,
            capture_output=True,
            text=True,
            timeout=max(1, min(int(timeout), 180)),
            errors="replace",
        )
        combined = (r.stdout + ("\n" if r.stdout and r.stderr else "") + r.stderr).strip()
        return 200, {
            "ok": r.returncode == 0,
            "code": r.returncode,
            "stdout": r.stdout[-20000:],
            "stderr": r.stderr[-10000:],
            "output": combined[-24000:] or "(sem saída)",
        }
    except subprocess.TimeoutExpired:
        return 200, {"ok": False, "code": 124, "stdout": "", "stderr": "timeout", "output": "Tempo esgotado (%ds)" % timeout}
    except Exception as e:
        return 500, {"ok": False, "code": -1, "stdout": "", "stderr": str(e), "output": str(e)}


def quick_node_info():
    lan_ip = ""
    ts_ip = ""
    try:
        ts_bin = shutil.which("tailscale") or (
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale" if IS_MAC else None
        )
        if ts_bin and os.path.exists(ts_bin):
            r = subprocess.run([ts_bin, "ip", "-4"], capture_output=True, text=True, timeout=3)
            if r.returncode == 0 and r.stdout.strip():
                ts_ip = r.stdout.strip().splitlines()[0]
    except Exception:
        pass
    try:
        if IS_MAC:
            for iface in ("en0", "en1"):
                r = subprocess.run(["ipconfig", "getifaddr", iface], capture_output=True, text=True, timeout=2)
                if r.returncode == 0 and r.stdout.strip():
                    lan_ip = r.stdout.strip()
                    break
        else:
            r = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=2)
            for ip in r.stdout.split():
                if not ip.startswith(("100.", "127.", "172.")):
                    lan_ip = ip
                    break
    except Exception:
        pass
    return {
        "id": "mac-mini" if IS_MAC else "homelab",
        "name": "Mac mini" if IS_MAC else "Home Lab",
        "platform": PLATFORM,
        "hostname": platform.node(),
        "lanIP": lan_ip,
        "tailscaleIP": ts_ip,
        "agentVersion": VERSION,
        "proxyTargets": ["homelab", "rpi"] if IS_MAC else [],
    }


COMMAND_TIMEOUTS = {
    "hardware": 120,
    "tool-install": 600,
    "docker-compose": 600,
    "system-action": 300,
    "memory-action": 300,
    "sudo": 300,
}


class AgentHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[homelab-agent] %s - %s\n" % (self.address_string(), fmt % args))

    def _cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Homelab-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _send_json(self, status, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self):
        expected = load_token()
        if not expected:
            self._send_json(503, {"ok": False, "error": "agent token not configured"})
            return False
        auth = self.headers.get("Authorization", "")
        token = ""
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
        elif self.headers.get("X-Homelab-Token"):
            token = self.headers.get("X-Homelab-Token", "").strip()
        if not token or not hmac.compare_digest(token, expected):
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return False
        return True

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length > MAX_BODY_BYTES:
            return None
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/")

        if path == "/api/v1/health":
            self._send_json(200, {
                "ok": True,
                "hostname": platform.node(),
                "platform": PLATFORM,
                "version": VERSION,
            })
            return

        if not self._check_auth():
            return

        if path == "/api/v1/info":
            self._send_json(200, quick_node_info())
            return

        if path == "/api/v1/file/download":
            qs = urllib.parse.parse_qs(parsed.query)
            file_path = os.path.abspath(os.path.expanduser((qs.get("path") or [""])[0]))
            if not file_path or not os.path.isfile(file_path):
                self._send_json(404, {"ok": False, "error": "file not found"})
                return
            size = os.path.getsize(file_path)
            if size > MAX_DOWNLOAD_BYTES:
                self._send_json(413, {"ok": False, "error": "file exceeds 50MB limit"})
                return
            mime = mimetypes.guess_type(file_path)[0] or "application/octet-stream"
            try:
                with open(file_path, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self._cors_headers()
                self.send_header("Content-Type", mime)
                self.send_header("Content-Disposition", 'attachment; filename="%s"' % os.path.basename(file_path).replace('"', ""))
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except OSError as e:
                self._send_json(403, {"ok": False, "error": str(e)})
            return

        self._send_json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if not self._check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/")
        body = self._read_json_body()
        if body is None:
            self._send_json(413, {"ok": False, "error": "payload too large"})
            return

        if path.startswith("/api/v1/cmd/"):
            command = path[len("/api/v1/cmd/"):]
            if not command or "/" in command:
                self._send_json(400, {"ok": False, "error": "invalid command"})
                return
            timeout = COMMAND_TIMEOUTS.get(command, 60)
            status, result = run_local_command(command, body, timeout=timeout)
            self._send_json(status, result)
            return

        if path.startswith("/api/v1/proxy/"):
            rest = path[len("/api/v1/proxy/"):]
            parts = rest.split("/")
            if len(parts) == 3 and parts[1] == "cmd":
                target, command = parts[0], parts[2]
                timeout = COMMAND_TIMEOUTS.get(command, 60)
                status, result = run_ssh_proxy_command(target, command, body, timeout=timeout)
                self._send_json(status, result)
                return
            self._send_json(400, {"ok": False, "error": "invalid proxy path"})
            return

        if path == "/api/v1/shell":
            cmd = str(body.get("command", "")).strip()
            if not cmd:
                self._send_json(400, {"ok": False, "error": "empty command"})
                return
            status, result = run_shell_command(cmd, timeout=body.get("timeout", 30), cwd=body.get("cwd"))
            self._send_json(status, result)
            return

        self._send_json(404, {"ok": False, "error": "not found"})


def main():
    if not load_token():
        sys.stderr.write("[homelab-agent] WARNING: token file missing at %s\n" % TOKEN_PATH)
    server = ThreadingHTTPServer((BIND, PORT), AgentHandler)
    sys.stderr.write("[homelab-agent] listening on http://%s:%d (%s)\n" % (BIND, PORT, PLATFORM))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
