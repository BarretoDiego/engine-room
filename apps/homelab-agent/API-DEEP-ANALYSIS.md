# Deep analysis API (homelab-agentd ≥ 2.1)

Served by the Rust agent on every node (`:7420`). All endpoints are `POST`, JSON in/out,
authenticated with `Authorization: Bearer <token>` (token in `~/.config/homelab-agent/token`).
Not available through the Mac SSH proxy (`/api/v1/proxy/...`): call each node directly
(Tailscale IPs: Mac 100.64.0.10, Home Lab 100.64.0.20, Raspberry Pi 100.64.0.30;
from the Mac itself use `http://127.0.0.1:7420`).

Every error is `{"ok": false, "error": "<message>"}` with a 4xx/5xx status.
Sizes are **bytes on disk** (allocated blocks), times are **unix seconds**.

`GET /api/v1/health` returns `"version": "2.1.0"` (or later) when these endpoints exist;
clients should hide the deep-analysis UI for older agents.

---

## 1. Volumes — `POST /api/v1/disk/volumes`
Body `{}`.
```json
{ "ok": true, "home": "/Users/diego",
  "volumes": [ { "mount": "/", "fs": "apfs", "totalBytes": 494000000000,
                 "usedBytes": 466000000000, "freeBytes": 28000000000 } ],
  "suggestedRoots": [ {"path": "/Users/diego", "label": "Pasta pessoal"}, {"path": "/", "label": "Disco inteiro"} ] }
```

## 2. Scan (background job) — `POST /api/v1/disk/scan`
Body `{ "path": "/Users/diego", "refresh": false }`.
Starts (or reuses) a scan of `path`. Results are cached ~15 min; `refresh: true` forces a new scan.
Stays on the same filesystem, never follows symlinks.
```json
{ "ok": true, "root": "/Users/diego", "status": "scanning" | "done" | "error",
  "progress": { "files": 120345, "dirs": 8812, "bytes": 51234567890, "errors": 3, "elapsedMs": 4120 },
  "finishedAt": 1795290348, "error": null }
```
Clients poll this same endpoint (with `refresh: false`) every ~1 s until `status` is `done`.

## 3. Tree / drill-down — `POST /api/v1/disk/tree`
Body `{ "root": "/Users/diego", "path": "/Users/diego/Library", "limit": 60 }`
(`path` defaults to `root`; must be inside a finished scan of `root`, otherwise 409 `{"error":"scan not ready"}`).
```json
{ "ok": true, "root": "/Users/diego", "path": "/Users/diego/Library", "parent": "/Users/diego",
  "sizeBytes": 30123456789, "files": 210000, "dirs": 15000, "modified": 1795290000,
  "children": [
    { "name": "Caches", "path": "/Users/diego/Library/Caches", "kind": "dir",
      "sizeBytes": 5000000000, "files": 40000, "dirs": 900, "modified": 1795280000, "share": 0.166 },
    { "name": "big.iso", "path": ".../big.iso", "kind": "file", "sizeBytes": 2000000000,
      "files": 1, "dirs": 0, "modified": 1790000000, "share": 0.066 },
    { "name": "(312 arquivos menores)", "path": null, "kind": "other",
      "sizeBytes": 12000000, "files": 312, "dirs": 0, "modified": null, "share": 0.0004 }
  ] }
```
Children sorted by `sizeBytes` desc, cut at `limit` (remaining ones folded into the `other` row).
`share` = fraction of the current `path` size. Files ≥ 1 MiB are listed individually; smaller ones are folded into `other`.

## 4. Large files — `POST /api/v1/disk/large-files`
Body `{ "root": "/Users/diego", "minBytes": 104857600, "limit": 200 }` (needs finished scan).
```json
{ "ok": true, "files": [ { "path": "...", "name": "...", "sizeBytes": 1, "modified": 1, "accessed": 1, "ext": "iso" } ] }
```

## 5. Old files — `POST /api/v1/disk/old-files`
Body `{ "root": "...", "olderThanDays": 180, "minBytes": 10485760, "limit": 200 }` — same row shape as large files,
filtered by last access/modification older than N days, sorted by size desc.

## 6. Duplicates — `POST /api/v1/disk/duplicates`
Body `{ "root": "...", "minBytes": 1048576, "limit": 100 }` (needs finished scan; may take seconds — use a 120 s client timeout).
```json
{ "ok": true, "wastedBytes": 123, "hashedFiles": 812, "elapsedMs": 2300,
  "groups": [ { "hash": "b3:…", "sizeBytes": 50000000, "count": 3, "wastedBytes": 100000000, "verified": true,
                "files": [ { "path": "...", "modified": 1 } ] } ] }
```
Groups sorted by `wastedBytes` desc. Content compared with blake3 (first 64 KiB, then full file).
Files > 64 MiB are confirmed by sampling (head/middle/tail 4 MiB + length) and come back with `"verified": false` —
UIs should show "provável duplicata" for those and not pre-select them for deletion.

## 7. Delete / trash — `POST /api/v1/fs/delete`
Body `{ "paths": ["/abs/a", "/abs/b"], "mode": "trash" | "delete" }` (default `trash`).
- `trash`: macOS → `~/.Trash`; Linux → freedesktop `~/.local/share/Trash` (restorable).
- Refuses protected paths (filesystem roots, system dirs, `$HOME` itself, `~/Library`, `/Applications` itself, mount points, anything not absolute).
```json
{ "ok": true, "freedBytes": 123, "results": [ { "path": "...", "ok": true, "sizeBytes": 1, "error": null } ] }
```
Scan caches that contain a deleted path are updated (sizes subtracted), so the tree stays correct without rescanning.

## 8. Apps (macOS only) — `POST /api/v1/apps/list`
Body `{}` → `{ "ok": true, "apps": [ { "name": "Slack", "path": "/Applications/Slack.app", "bundleId": "com.tinyspeck.slackmacgap",
  "version": "4.41", "sizeBytes": 1, "leftoverBytes": 1, "system": false,
  "leftovers": [ { "path": "~/Library/Caches/com.tinyspeck.slackmacgap", "sizeBytes": 1 } ] } ] }`
(`system: true` for Apple apps — UI must not offer uninstall). On Linux returns `{"ok": true, "apps": [], "unsupported": true}`.

## 9. Uninstall (macOS only) — `POST /api/v1/apps/uninstall`
Body `{ "path": "/Applications/Slack.app", "includeLeftovers": true }` → same shape as `fs/delete` (everything goes to the Trash).
Refuses `system` apps and running apps (`{"ok": false, "error": "app is running"}`).

---

# Jobs API (homelab-agentd ≥ 2.2) — long actions with live logs

Use for anything that may exceed a few seconds (package upgrades, cleanup-run, tool-install,
ai-agent install/update, docker-compose, system-action, memory-action). Replaces calling
`/api/v1/cmd/<command>` with a long HTTP timeout. `GET /api/v1/health` reports `"version": "2.2.0"`+.

## Start — `POST /api/v1/jobs/start`
Body `{ "command": "package-action", "params": { ... same params as /cmd ... }, "label": "Atualizar todos (Homebrew Casks)", "timeoutSec": 3600 }`
→ `{ "ok": true, "id": "j-1795290348-3" }`. Runs the host-script command in the background
(`timeoutSec` default 3600, max 7200). Host scripts stream subprocess output live into the job log.

## Status — `POST /api/v1/jobs/status`
Body `{ "id": "j-…", "offset": 0 }` — `offset` = number of log bytes already received (send back the `offset` you got).
```json
{ "ok": true, "id": "j-…", "label": "…", "command": "package-action",
  "status": "running" | "succeeded" | "failed" | "timeout" | "cancelled",
  "startedAt": 1795290348, "endedAt": null, "elapsedMs": 4210,
  "log": "==> Upgrading calibre\n…new text since offset…", "offset": 18234,
  "exitCode": null,
  "result": { …final JSON printed by the host script, when finished… },
  "reason": null | "Falha de rede ao baixar (verifique a conexão)" }
```
Poll every ~1 s while `status == "running"`; append `log` to the console view.
`reason` is a short Portuguese explanation derived from the result/log when the job did not succeed
(e.g. "Precisa de senha de administrador (sudo)", "Outro processo do Homebrew está em execução",
"Falha de rede ao baixar", "Sem espaço em disco", "Permissão negada", "Tempo esgotado após 3600s").
A job is `failed` when the process exits non-zero **or** the final JSON has `"ok": false`.

## List — `POST /api/v1/jobs/list` → `{ "ok": true, "jobs": [ {id,label,command,status,startedAt,endedAt,elapsedMs,reason} ] }` (last 50, newest first)
## Cancel — `POST /api/v1/jobs/cancel` `{ "id": "j-…" }` → `{ "ok": true }` (kills the process group)

---

# Android via adb (Mac agent only, ≥ 2.2) — deep cleaning for phones connected to the Mac

Works for any device in `adb devices` on the Mac (USB, or Wi-Fi after `adb tcpip`). Other nodes return `{"ok":true,"devices":[],"unsupported":true}`.

- `POST /api/v1/android/devices` → `{ "ok": true, "devices": [ { "serial": "RQCY404Q2QH", "state": "device", "model": "SM-S926B",
  "transport": "usb" | "tcp", "dataTotalBytes": 1, "dataFreeBytes": 1 } ] }`
- `POST /api/v1/android/trim-caches` `{ "serial": "RQCY404Q2QH" }` → `{ "ok": true, "freedBytes": 123, "freeBefore": 1, "freeAfter": 1 }`
  (clears the cache of **all** apps via `pm trim-caches`; safe — caches only). Takes ~45 s on the S24 (freed 13 GB in testing) — use a 240 s client timeout.
- `POST /api/v1/android/clear-app-cache` `{ "serial": "…", "package": "com.foo" }` → `{ "ok": true, "freedBytes": 123, "scope": "external", "note": "…" }`
  (empties `/sdcard/Android/data/<pkg>/cache`; `pm clear --cache-only` hangs on Samsung Android 17, so the app's internal cache is only cleared by `trim-caches`).
- `POST /api/v1/android/enable-wifi` `{ "serial": "…" }` → `{ "ok": true, "address": "100.x.y.z:5555" }`
  (`adb tcpip 5555` + `adb connect <device Tailscale/Wi-Fi IP>:5555`, so the Mac keeps reaching the phone without the cable until it reboots).
