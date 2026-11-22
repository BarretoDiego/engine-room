//! Android devices reachable through `adb` on this host (the Mac mini).
//!
//! adb's shell user can do what a normal app cannot: trim every app's cache
//! (`pm trim-caches`) and clear one app's cache (`pm clear --cache-only`).

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};

use crate::config::Config;
use crate::exec;

const ADB_TIMEOUT: Duration = Duration::from_secs(60);
/// `pm trim-caches` took ~45 s on a Galaxy S24 freeing 13 GB.
const TRIM_TIMEOUT: Duration = Duration::from_secs(240);

async fn adb(cfg: &Config, adb_bin: &str, args: &[&str]) -> Result<String, String> {
    adb_t(cfg, adb_bin, args, ADB_TIMEOUT).await
}

async fn adb_t(cfg: &Config, adb_bin: &str, args: &[&str], timeout: Duration) -> Result<String, String> {
    match exec::run(cfg, adb_bin, args, None, None, timeout).await {
        Ok(c) if c.code == 0 => Ok(c.stdout),
        Ok(c) => Err(format!("{}{}", c.stdout.trim(), c.stderr.trim())),
        Err(exec::RunError::Timeout) => Err("adb timed out".into()),
        Err(exec::RunError::Spawn(e)) => Err(e),
    }
}

fn valid_serial(s: &str) -> bool {
    !s.is_empty() && s.len() < 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || ".:-_".contains(c))
}

fn valid_package(s: &str) -> bool {
    !s.is_empty() && s.len() < 256 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

/// (total, free) bytes of /data from `df -k /data`.
async fn data_space(cfg: &Config, bin: &str, serial: &str) -> Option<(u64, u64)> {
    let out = adb(cfg, bin, &["-s", serial, "shell", "df", "-k", "/data"]).await.ok()?;
    let cols: Vec<&str> = out.lines().nth(1)?.split_whitespace().collect();
    let k = |i: usize| cols.get(i).and_then(|v| v.parse::<u64>().ok()).map(|v| v * 1024);
    Some((k(1)?, k(3)?))
}

pub async fn handle(cfg: &Arc<Config>, path: &str, body: &Value) -> Option<(u16, Value)> {
    if !path.starts_with("/api/v1/android/") {
        return None;
    }
    let Some(bin) = cfg.which("adb") else {
        return Some((200, json!({"ok": true, "devices": [], "unsupported": true, "error": "adb not installed on this node"})));
    };
    let serial = body.get("serial").and_then(Value::as_str).unwrap_or("");
    if path != "/api/v1/android/devices" && !valid_serial(serial) {
        return Some((400, json!({"ok": false, "error": "invalid serial"})));
    }
    Some(match path {
        "/api/v1/android/devices" => match adb(cfg, &bin, &["devices", "-l"]).await {
            Err(e) => (502, json!({"ok": false, "error": e})),
            Ok(out) => {
                let mut devices = Vec::new();
                for line in out.lines().skip(1).filter(|l| !l.trim().is_empty()) {
                    let mut parts = line.split_whitespace();
                    let (Some(s), Some(state)) = (parts.next(), parts.next()) else { continue };
                    let model = line
                        .split_whitespace()
                        .find_map(|p| p.strip_prefix("model:"))
                        .unwrap_or("")
                        .replace('_', "-");
                    let space = if state == "device" { data_space(cfg, &bin, s).await } else { None };
                    devices.push(json!({
                        "serial": s, "state": state, "model": model,
                        "transport": if s.contains(':') { "tcp" } else { "usb" },
                        "dataTotalBytes": space.map(|x| x.0), "dataFreeBytes": space.map(|x| x.1),
                    }));
                }
                (200, json!({"ok": true, "devices": devices}))
            }
        },
        "/api/v1/android/trim-caches" => {
            let before = data_space(cfg, &bin, serial).await;
            // Asking for an absurd amount makes Android trim every cache it can.
            match adb_t(cfg, &bin, &["-s", serial, "shell", "pm", "trim-caches", "9999G"], TRIM_TIMEOUT).await {
                Err(e) => (502, json!({"ok": false, "error": e})),
                Ok(_) => {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    let after = data_space(cfg, &bin, serial).await;
                    let (fb, fa) = (before.map(|x| x.1), after.map(|x| x.1));
                    let freed = match (fb, fa) {
                        (Some(b), Some(a)) => a.saturating_sub(b),
                        _ => 0,
                    };
                    (200, json!({"ok": true, "freedBytes": freed, "freeBefore": fb, "freeAfter": fa}))
                }
            }
        }
        "/api/v1/android/clear-app-cache" => {
            let pkg = body.get("package").and_then(Value::as_str).unwrap_or("");
            if !valid_package(pkg) {
                return Some((400, json!({"ok": false, "error": "invalid package"})));
            }
            // `pm clear --cache-only` hangs on Samsung/Android 17, so clear the
            // external cache dir (reachable by adb's shell user); internal caches
            // are covered by trim-caches.
            let dir = format!("/sdcard/Android/data/{pkg}/cache");
            let size_kb = |out: String| out.split_whitespace().next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            let before = adb(cfg, &bin, &["-s", serial, "shell", "du", "-sk", &dir]).await.map(size_kb).unwrap_or(0);
            let script = format!("rm -rf {dir}/* {dir}/.[!.]* 2>/dev/null; true");
            match adb(cfg, &bin, &["-s", serial, "shell", &script]).await {
                Ok(_) => {
                    let after = adb(cfg, &bin, &["-s", serial, "shell", "du", "-sk", &dir]).await.map(size_kb).unwrap_or(0);
                    (200, json!({"ok": true, "freedBytes": before.saturating_sub(after) * 1024, "scope": "external",
                                 "note": "cache interno é limpo pelo trim-caches (todos os apps)"}))
                }
                Err(e) => (502, json!({"ok": false, "error": e})),
            }
        }
        "/api/v1/android/enable-wifi" => {
            if serial.contains(':') {
                return Some((200, json!({"ok": true, "address": serial})));
            }
            // Prefer the phone's Tailscale address (works off-LAN), then Wi-Fi.
            let mut ip = None;
            for iface in ["tun0", "wlan0"] {
                if let Ok(out) = adb(cfg, &bin, &["-s", serial, "shell", "ip", "-4", "-o", "addr", "show", iface]).await
                    && let Some(addr) = out.split_whitespace().skip_while(|w| *w != "inet").nth(1)
                {
                    ip = addr.split('/').next().map(str::to_owned);
                    break;
                }
            }
            let Some(ip) = ip else {
                return Some((502, json!({"ok": false, "error": "could not find the phone's Wi-Fi/Tailscale IP"})));
            };
            if let Err(e) = adb(cfg, &bin, &["-s", serial, "tcpip", "5555"]).await {
                return Some((502, json!({"ok": false, "error": e})));
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
            let address = format!("{ip}:5555");
            match adb(cfg, &bin, &["connect", &address]).await {
                Ok(out) if out.contains("connected") => (200, json!({"ok": true, "address": address})),
                Ok(out) => (502, json!({"ok": false, "error": out.trim()})),
                Err(e) => (502, json!({"ok": false, "error": e})),
            }
        }
        _ => (404, json!({"ok": false, "error": "not found"})),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_validation_should_reject_shell_metacharacters() {
        assert!(!valid_package("com.foo;reboot"));
    }

    #[test]
    fn serial_validation_should_accept_tcp_addresses() {
        assert!(valid_serial("100.64.1.2:5555"));
    }
}
