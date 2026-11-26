#!/usr/bin/env bash
# verify-mesh.sh — verificação reexecutável (somente leitura) do Homelab e da malha SelfStream.
#
# Roda no Mac (ou em qualquer nó da tailnet com ssh para o Homelab) e confere:
#   1. Duplicidade: o mesmo app da suíte servido por mais de um executável, e units da suíte
#      em falha ou em loop de restart.
#   2. Portas: rotas `tailscale serve` apontando para portas sem listener, rotas fora do
#      registro (docs/ports-and-routes.md), portas do registro sem rota e serviços da suíte
#      escutando fora do loopback.
#   3. Saúde: GET /.well-known/suite-service.json e o healthPath de cada porta local registrada.
#   4. Malha: peers online, conexão direta ou via DERP, agente do Engine Room (:7420) em cada
#      nó e HTTPS da tailnet (certificado válido) para cada rota do Homelab.
#
# Não altera nada. Saída: uma linha por checagem com OK/WARN/FAIL; código de saída 1 se houver FAIL.
#
# Variáveis:
#   HOMELAB_SSH   destino ssh do Homelab (padrão: homelab)
#   SUITE_ROOT    raiz do workspace da suíte, para ler o registro de portas (padrão: ../.. deste repo)
#   AGENT_PORT    porta do agente do Engine Room (padrão: 7420)
#   SKIP_HTTPS=1  pula a checagem HTTPS da tailnet
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOMELAB_SSH="${HOMELAB_SSH:-homelab}"
SUITE_ROOT="${SUITE_ROOT:-$(cd "$here/../../.." && pwd)}"
AGENT_PORT="${AGENT_PORT:-7420}"
registry="$SUITE_ROOT/docs/ports-and-routes.md"
[ -f "$registry" ] || { echo "FAIL registro de portas não encontrado: $registry (defina SUITE_ROOT)"; exit 2; }
command -v tailscale >/dev/null || { echo "FAIL tailscale CLI ausente neste nó"; exit 2; }
command -v python3 >/dev/null || { echo "FAIL python3 ausente neste nó"; exit 2; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# --- Coleta no Homelab (uma única sessão ssh, só leitura) ---------------------------------
ssh -o ConnectTimeout=10 -o BatchMode=yes "$HOMELAB_SSH" 'python3 -' >"$tmp/homelab.json" <<'PY'
import json, re, subprocess, urllib.request, os

def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout

listen = {}
for line in sh("sudo -n ss -ltnpH 2>/dev/null || ss -ltnpH").splitlines():
    cols = line.split()
    if len(cols) < 4:
        continue
    addr = cols[3]
    port = int(addr.rsplit(":", 1)[1])
    bind = addr.rsplit(":", 1)[0]
    pids = [int(p) for p in re.findall(r"pid=(\d+)", line)]
    # Listeners do próprio `tailscale serve` (tailscaled na interface tailscale0) aparecem em
    # SERVE; aqui ficam só os serviços locais.
    if '"tailscaled"' in line or "%tailscale0" in bind:
        continue
    e = listen.setdefault(port, {"binds": [], "pids": []})
    e["binds"].append(bind)
    e["pids"] += [p for p in pids if p not in e["pids"]]

def exe(pid):
    try:
        cmd = open(f"/proc/{pid}/cmdline", "rb").read().split(b"\0")
        argv = [c.decode(errors="replace") for c in cmd if c]
    except OSError:
        return None
    if not argv:
        return None
    base = os.path.basename(argv[0])
    # Interpretadores: identifica pelo script, não pelo binário.
    if base.startswith(("node", "python", "bun", "deno")) and len(argv) > 1:
        cwd = ""
        try:
            cwd = os.readlink(f"/proc/{pid}/cwd")
        except OSError:
            pass
        return f"{base.split('.')[0]}:{cwd}/{argv[-1]}"
    return argv[0]

def unit(pid):
    try:
        cg = open(f"/proc/{pid}/cgroup").read()
    except OSError:
        return None
    m = re.findall(r"/([^/\n]+\.service)", cg)
    if m:
        return m[-1]
    m = re.search(r"docker[-/]([0-9a-f]{12})", cg)
    return f"docker:{m.group(1)}" if m else None

for port, e in listen.items():
    e["exes"] = sorted({x for x in (exe(p) for p in e["pids"]) if x})
    e["units"] = sorted({x for x in (unit(p) for p in e["pids"]) if x})

serve = {}
try:
    d = json.loads(sh("tailscale serve status --json") or "{}")
    for host, v in d.get("Web", {}).items():
        port = int(host.rsplit(":", 1)[1])
        for path, h in v.get("Handlers", {}).items():
            serve.setdefault(port, []).append({"path": path, "proxy": h.get("Proxy"), "kind": "proxy" if h.get("Proxy") else "other"})
except json.JSONDecodeError:
    pass

def get(url, timeout=4):
    try:
        r = urllib.request.urlopen(url, timeout=timeout)
        return r.status, r.read(65536)
    except urllib.error.HTTPError as err:
        return err.code, b""
    except Exception as err:
        return 0, type(err).__name__.encode()

manifests = {}
for port in sorted(listen):
    if not any(b in ("127.0.0.1", "0.0.0.0", "*", "[::]", "[::1]") for b in listen[port]["binds"]):
        continue
    st, body = get(f"http://127.0.0.1:{port}/.well-known/suite-service.json", 2)
    if st != 200:
        continue
    try:
        m = json.loads(body)
    except ValueError:
        continue
    if not isinstance(m, dict) or m.get("suite") not in ("selfstream", "barreto-suite") or not m.get("app"):
        continue
    hp = m.get("healthPath") or "/healthz"
    hst, _ = get(f"http://127.0.0.1:{port}{hp}", 3)
    manifests[port] = {"app": m.get("app"), "version": m.get("version"), "suite": m.get("suite"),
                       "pairing": (m.get("pairing") or {}).get("version"), "healthPath": hp, "health": hst}

# Units da suíte em falha ou reiniciando (sistema e usuário).
suite_re = r"selfstream|enxame|sarau|muro|lobby|nucleo|bau|arquivoteca|revela|fototeca|folio|hemeroteca|nota-bene|caderno|almanaque|agenda|matine|cinemateca|voice-relay|dita|vitrola|discoteca|homelab-music|biblioteca|lume|homelab-agent|network-console"
bad, active = [], []
for scope in ("", "--user"):
    out = sh(f"systemctl {scope} list-units --type=service --all --no-legend --no-pager --plain")
    for line in out.splitlines():
        cols = line.split(None, 4)
        if len(cols) < 4 or not re.search(suite_re, cols[0]):
            continue
        if cols[2] == "active":
            active.append(cols[0])
        if cols[2] == "failed" or cols[3] in ("auto-restart", "activating"):
            bad.append({"unit": cols[0], "scope": scope or "system", "active": cols[2], "sub": cols[3]})
        if "network-console" in cols[0] and cols[2] == "active":
            bad.append({"unit": cols[0], "scope": scope or "system", "active": "active", "sub": "descontinuado"})

containers = []
for line in sh("docker ps -a --format '{{.Names}}|{{.Status}}|{{.ID}}' 2>/dev/null").splitlines():
    n, s, i = line.split("|", 2)
    containers.append({"name": n, "status": s, "id": i[:12]})

print(json.dumps({"listen": listen, "serve": serve, "manifests": manifests, "badUnits": bad, "activeUnits": active,
                  "containers": containers, "tsStatus": json.loads(sh("tailscale status --json") or "{}")}))
PY

tailscale status --json >"$tmp/local-ts.json"
agent_token=""
[ -r "$HOME/.config/homelab-agent/token" ] && agent_token="$(tr -d '[:space:]' <"$HOME/.config/homelab-agent/token")"

# --- Análise ------------------------------------------------------------------------------
REGISTRY="$registry" AGENT_PORT="$AGENT_PORT" SKIP_HTTPS="${SKIP_HTTPS:-0}" AGENT_TOKEN="$agent_token" \
python3 - "$tmp/homelab.json" "$tmp/local-ts.json" <<'PY'
import json, os, re, sys, ssl, socket, subprocess, urllib.request

hl = json.load(open(sys.argv[1]))
local_ts = json.load(open(sys.argv[2]))
listen = {int(k): v for k, v in hl["listen"].items()}
serve = {int(k): v for k, v in hl["serve"].items()}
manifests = {int(k): v for k, v in hl["manifests"].items()}
fails = warns = 0

def out(level, msg):
    global fails, warns
    fails += level == "FAIL"
    warns += level == "WARN"
    print(f"{level:4} {msg}")

# Registro: linhas "| faixa | App | `8471` | `8686` | serviço | ..."
reg_ts, reg_local, app = {}, {}, None
third_party = set()  # software de terceiros (sem manifesto da suíte por natureza)
for line in open(os.environ["REGISTRY"], encoding="utf-8"):
    cols = [c.strip() for c in line.strip().strip("|").split("|")]
    if len(cols) < 5 or not re.search(r"\d", cols[2]):
        continue
    m = re.search(r"\*\*([^*]+)\*\*", cols[1])
    if m:
        app = m.group(1).strip()
    elif cols[1]:
        app = cols[1].strip("* ")  # ex.: *FieldPRO* (reserva fora da suíte)
    ts = re.findall(r"`?(\d{4,5})`?", cols[2])
    loc = re.findall(r"(\d{4,5})", cols[3])
    if len(ts) == 1 and "–" not in cols[2]:
        reg_ts[int(ts[0])] = (app, [int(x) for x in loc], cols[4][:60])
        if re.search(r"Navidrome|Lidarr|Beets|FileBrowser", cols[4]):
            third_party.update(int(x) for x in loc)
    elif ts:  # faixa reservada, ex.: 8642–8649
        lo, hi = int(ts[0]), int(ts[-1])
        for p in range(lo, hi + 1):
            reg_ts.setdefault(p, (app, [], "reservada"))
    for x in loc:
        reg_local[int(x)] = app

print("== Duplicidade")
by_app = {}
for port, m in manifests.items():
    by_app.setdefault(m["app"], {}).setdefault(tuple(listen[port]["exes"]) or ("?",), []).append(port)
for a, exes in sorted(by_app.items()):
    if len(exes) > 1:
        detail = "; ".join(f"{'/'.join(e)} em {sorted(p)}" for e, p in exes.items())
        out("FAIL", f"{a}: servido por {len(exes)} executáveis diferentes ({detail})")
    else:
        (e, p), = exes.items()
        out("OK", f"{a}: um executável ({os.path.basename(e[0])}) em {sorted(p)}")
for b in hl["badUnits"]:
    out("FAIL", f"unit {b['scope']} {b['unit']}: {b['active']}/{b['sub']}")
for port, e in sorted(listen.items()):
    if port in reg_local and len(e["units"]) > 1:
        out("FAIL", f"porta {port}: mais de uma unit/container no mesmo listener {e['units']}")
# Mesmo papel em duas units/containers ativos (ex.: relay Node e Rust lado a lado).
roles = {"dita relay": r"voice-relay|dita-relay|selfstream-dita\b", "lume-books": r"^biblioteca\.service|lume-books",
         "lobby": r"lobby|nucleo", "bau-drive": r"bau-drive|arquivoteca", "revela-photos": r"revela|fototeca",
         "matine": r"matine|cinemateca", "nota-bene": r"nota-bene|caderno", "folio": r"folio|hemeroteca",
         "almanaque": r"almanaque|agenda", "enxame controller": r"enxame-server", "sarau": r"sarau-server|selfstream-sarau",
         "muro": r"muro-server|selfstream-muro", "navidrome": r"^navidrome$"}
running = hl.get("activeUnits", []) + [c["name"] for c in hl["containers"] if c["status"].startswith("Up")]
for role, rx in roles.items():
    hits = [n for n in running if re.search(rx, n) and not re.search(r"tunnel|worker|redundancy|ocr|indexer|-db\b|postgres|redis", n)]
    if len(hits) > 1:
        out("FAIL", f"papel '{role}' ativo em {len(hits)} lugares: {hits}")
restarting = [c for c in hl["containers"] if c["status"].startswith("Restarting")]
for c in restarting:
    out("WARN", f"container {c['name']} em loop de restart ({c['status']})")
if not hl["badUnits"]:
    out("OK", "nenhuma unit da suíte em falha, reiniciando ou descontinuada (Network Console)")

print("== Portas e tailscale serve")
for port, handlers in sorted(serve.items()):
    for h in handlers:
        tgt = h.get("proxy") or ""
        m = re.match(r"https?://(?:127\.0\.0\.1|localhost):(\d+)", tgt)
        reg = reg_ts.get(port)
        label = f"{reg[0]} " if reg else ""
        if not m:
            out("WARN", f"serve :{port}{h['path']} -> {tgt or h['kind']} (alvo não local)")
            continue
        lp = int(m.group(1))
        if lp not in listen:
            level = "FAIL" if reg else "WARN"
            out(level, f"serve :{port} {label}-> 127.0.0.1:{lp} sem listener")
        elif reg and reg[1] and lp not in reg[1]:
            out("FAIL", f"serve :{port} -> {lp}, registro diz {reg[1]} ({reg[0]})")
        elif reg:
            out("OK", f"serve :{port} {label}-> {lp}")
        else:
            out("WARN", f"serve :{port} -> {lp} fora do registro de portas da suíte")
for port, (a, locs, svc) in sorted(reg_ts.items()):
    if svc == "reservada" or port in serve:
        continue
    live = [l for l in locs if l in listen]
    if live:
        out("WARN", f"{a} :{port} ({svc}) escuta em {live} mas não tem rota tailscale serve")
for port, a in sorted(reg_local.items()):
    if port in listen:
        exposed = [b for b in listen[port]["binds"] if b not in ("127.0.0.1", "[::1]")]
        if exposed:
            out("WARN", f"{a} porta local {port} escuta fora do loopback: {exposed}")

print("== Saúde (manifesto + healthPath)")
for port, a in sorted(reg_local.items()):
    if port not in listen:
        continue
    m = manifests.get(port)
    if not m and port in third_party:
        out("INFO", f"{a} 127.0.0.1:{port} é software de terceiros (sem manifesto da suíte)")
    elif not m:
        out("WARN", f"{a} 127.0.0.1:{port} sem /.well-known/suite-service.json")
    elif m["health"] != 200:
        out("FAIL", f"{a} 127.0.0.1:{port} {m['healthPath']} -> {m['health']}")
    else:
        extra = "" if m["suite"] == "selfstream" else f" (suite={m['suite']})"
        out("OK", f"{m['app']} {m['version']} 127.0.0.1:{port} {m['healthPath']} 200 pairing=v{m['pairing']}{extra}")
missing = sorted({a for a in reg_local.values()} - {reg_local[p] for p in reg_local if p in listen})
if missing:
    out("WARN", "apps do registro sem nenhum listener no Homelab: " + ", ".join(missing))

print("== Malha Tailscale")
suffix = (local_ts.get("MagicDNSSuffix") or "").strip(".")
peers = [local_ts["Self"]] + list((local_ts.get("Peer") or {}).values())
token = os.environ.get("AGENT_TOKEN", "")
for p in peers:
    name = (p.get("DNSName") or p.get("HostName") or "?").split(".")[0]
    ip = (p.get("TailscaleIPs") or ["?"])[0]
    is_self = p is local_ts["Self"]
    if not is_self:
        if not p.get("Online"):
            out("FAIL", f"{name} {ip} offline na tailnet")
            continue
        if p.get("CurAddr"):
            out("OK", f"{name} conexão direta {p['CurAddr']}")
        else:
            # Celular ocioso pode não ter caminho até haver tráfego: um ping estabelece.
            r = subprocess.run(["tailscale", "ping", "-c", "3", "--timeout", "5s", ip], capture_output=True, text=True)
            via = re.findall(r"via (\S+)", r.stdout)
            if via and not via[-1].startswith("DERP"):
                out("OK", f"{name} conexão direta {via[-1]} (após ping)")
            elif via:
                out("WARN", f"{name} só via relay {via[-1]}")
            else:
                out("FAIL", f"{name} sem resposta a tailscale ping")
    os_name = (p.get("OS") or "").lower()
    h, err, tries = None, None, 0
    for tries in (1, 2):  # uma nova tentativa separa soluço de rede de agente fora do ar
        try:
            r = urllib.request.urlopen(f"http://{ip}:{os.environ['AGENT_PORT']}/api/v1/health", timeout=5)
            h = json.loads(r.read())
            break
        except Exception as e:
            err = e
    if h is not None:
        retry = " (respondeu na 2ª tentativa)" if tries == 2 else ""
        out("OK" if h.get("ok") else "FAIL", f"{name} agente Engine Room {h.get('version')} ({h.get('platform')}){retry}")
    else:
        level = "WARN" if os_name in ("android", "ios") else "FAIL"
        note = " (Android é gerido via adb pelo agente do Mac)" if os_name == "android" else ""
        out(level, f"{name} agente Engine Room inacessível em :{os.environ['AGENT_PORT']}: {type(err).__name__}{note}")

hl_self = hl["tsStatus"].get("Self", {})
host = (hl_self.get("DNSName") or "").strip(".")
if os.environ.get("SKIP_HTTPS") != "1" and host:
    ctx = ssl.create_default_context()
    for port in sorted(serve):
        tgt = re.match(r"https?://(?:127\.0\.0\.1|localhost):(\d+)", serve[port][0].get("proxy") or "")
        if tgt and int(tgt.group(1)) not in listen:
            continue  # já reportado acima
        try:
            with socket.create_connection((host, port), timeout=6) as s, ctx.wrap_socket(s, server_hostname=host) as t:
                t.sendall(f"GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode())
                t.settimeout(8)
                line = t.recv(64).split(b"\r\n", 1)[0].decode(errors="replace")
            out("OK", f"https://{host.split('.')[0]}:{port} TLS válido, {line}")
        except ssl.SSLError as err:
            out("FAIL", f"https://{host.split('.')[0]}:{port} TLS inválido: {err.reason}")
        except Exception as err:
            out("WARN", f"https://{host.split('.')[0]}:{port} sem resposta: {type(err).__name__}")

print(f"== Resumo: {fails} FAIL, {warns} WARN")
sys.exit(1 if fails else 0)
PY
