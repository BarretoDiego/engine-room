//! Child-process execution: host-script commands, SSH proxy and quick shell.
//!
//! Every child is spawned with `kill_on_drop(true)`, so when a timeout fires the
//! future is dropped and the process is killed instead of lingering (the Python
//! agent left timed-out children running).

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::config::{Config, Platform};

/// Exit status plus captured, lossily decoded output of a finished child.
pub struct Captured {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

pub enum RunError {
    Timeout,
    Spawn(String),
}

/// Runs `program args…`, feeds `stdin`, and waits at most `timeout`.
pub async fn run(
    cfg: &Config,
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    stdin: Option<String>,
    timeout: Duration,
) -> Result<Captured, RunError> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .env("PATH", &cfg.path_env)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let mut child = cmd.spawn().map_err(|e| RunError::Spawn(e.to_string()))?;

    // Write stdin from a separate task so a child that fills its stdout pipe
    // before draining stdin cannot deadlock us.
    if let (Some(input), Some(mut pipe)) = (stdin, child.stdin.take()) {
        tokio::spawn(async move {
            // A child that exits early closes the pipe; that is not our error.
            let _ = pipe.write_all(input.as_bytes()).await;
        });
    }

    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Err(_) => Err(RunError::Timeout),
        Ok(Err(e)) => Err(RunError::Spawn(e.to_string())),
        Ok(Ok(out)) => Ok(Captured {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }),
    }
}

/// Last `n` characters of `s` (Python's `s[-n:]`).
pub fn tail_chars(s: &str, n: usize) -> &str {
    let count = s.chars().count();
    if count <= n {
        return s;
    }
    let skip = count - n;
    let idx = s.char_indices().nth(skip).map_or(s.len(), |(i, _)| i);
    &s[idx..]
}

/// Prepends the params preamble the host scripts expect on stdin.
fn script_payload(script: &str, params: &Value) -> String {
    let params = if is_falsy(params) { json!({}) } else { params.clone() };
    let encoded = base64::engine::general_purpose::STANDARD.encode(params.to_string());
    format!("HOMELAB_PARAMS = \"{encoded}\"\n{script}")
}

/// Python truthiness for JSON values (`params or {}`).
fn is_falsy(v: &Value) -> bool {
    match v {
        Value::Null => true,
        Value::Bool(b) => !b,
        Value::Number(n) => n.as_f64() == Some(0.0),
        Value::String(s) => s.is_empty(),
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
    }
}

pub async fn run_local_command(cfg: &Config, command: &str, params: &Value, timeout: u64) -> (u16, Value) {
    let Some(script) = cfg.host_script(cfg.platform) else {
        return (500, json!({"ok": false, "error": format!("host script not found for {}", cfg.platform.as_str())}));
    };
    let payload = script_payload(&script, params);
    let res = run(cfg, &cfg.python, &["-", command], None, Some(payload), Duration::from_secs(timeout)).await;
    match res {
        Err(RunError::Timeout) => (504, json!({"ok": false, "error": format!("command timed out after {timeout}s")})),
        Err(RunError::Spawn(e)) => (500, json!({"ok": false, "error": e})),
        Ok(c) => {
            let out = c.stdout.trim();
            if out.is_empty() {
                let err = c.stderr.trim();
                let err = if err.is_empty() { "empty response from host script" } else { err };
                return (500, json!({"ok": false, "error": tail_chars(err, 500)}));
            }
            match serde_json::from_str::<Value>(out) {
                Ok(v) => (200, v),
                Err(_) => (200, json!({"ok": c.code == 0, "output": out, "stderr": c.stderr.trim()})),
            }
        }
    }
}

/// SSH destinations tried in order for each proxy target.
pub fn proxy_destinations(target: &str) -> Option<&'static [&'static str]> {
    Some(match target {
        "homelab" => &["homelab", "homelab-mesh"],
        "homelab-mesh" => &["homelab-mesh", "homelab"],
        "rpi" | "rpi-ts" | "diego-rpi" => &["rpi-ts", "rpi"],
        _ => return None,
    })
}

pub async fn run_ssh_proxy_command(
    cfg: &Config,
    target: &str,
    command: &str,
    params: &Value,
    timeout: u64,
) -> (u16, Value) {
    let Some(dests) = proxy_destinations(target) else {
        return (400, json!({"ok": false, "error": "unsupported proxy target"}));
    };
    let Some(script) = cfg.host_script(Platform::Linux) else {
        return (500, json!({"ok": false, "error": "linux host script not found for proxy"}));
    };
    let payload = script_payload(&script, params);
    let remote = format!("python3 - {command}");
    let mut last_err = String::new();
    for dest in dests {
        let args = [
            "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=5",
            "-o", "ControlMaster=auto",
            "-o", "ControlPath=~/.ssh/cm-homelab-agent-%C",
            "-o", "ControlPersist=120",
            dest,
            remote.as_str(),
        ];
        match run(cfg, "/usr/bin/ssh", &args, None, Some(payload.clone()), Duration::from_secs(timeout)).await {
            Ok(c) => {
                let out = c.stdout.trim();
                if !out.is_empty()
                    && let Ok(v) = serde_json::from_str::<Value>(out)
                {
                    return (200, v);
                }
                let err = c.stderr.trim();
                last_err = if err.is_empty() { format!("ssh exit {}", c.code) } else { err.to_owned() };
            }
            Err(RunError::Timeout) => last_err = format!("Command timed out after {timeout} seconds"),
            Err(RunError::Spawn(e)) => last_err = e,
        }
    }
    (502, json!({"ok": false, "error": format!("SSH proxy failed: {}", tail_chars(&last_err, 300))}))
}

/// Cheap reachability check through the SSH proxy: `ssh <dest> hostname`.
pub async fn run_ssh_proxy_health(cfg: &Config, target: &str) -> (u16, Value) {
    let Some(dests) = proxy_destinations(target) else {
        return (400, json!({"ok": false, "error": "unsupported proxy target"}));
    };
    let mut last_err = String::new();
    for dest in dests {
        let args = [
            "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=4",
            "-o", "ControlMaster=auto",
            "-o", "ControlPath=~/.ssh/cm-homelab-agent-%C",
            "-o", "ControlPersist=120",
            dest,
            "hostname",
        ];
        match run(cfg, "/usr/bin/ssh", &args, None, None, Duration::from_secs(8)).await {
            Ok(c) if c.code == 0 && !c.stdout.trim().is_empty() => {
                return (
                    200,
                    json!({"ok": true, "hostname": c.stdout.trim(), "platform": "linux", "version": "proxy", "via": dest}),
                );
            }
            Ok(c) => last_err = c.stderr.trim().to_owned(),
            Err(RunError::Timeout) => last_err = "timeout".to_owned(),
            Err(RunError::Spawn(e)) => last_err = e,
        }
    }
    (502, json!({"ok": false, "error": format!("SSH proxy failed: {}", tail_chars(&last_err, 300))}))
}

pub async fn run_shell_command(cfg: &Config, command: &str, timeout: u64, cwd: Option<&str>) -> (u16, Value) {
    let preferred = if cfg.platform == Platform::Macos { "/bin/zsh" } else { "/bin/bash" };
    let shell = if Path::new(preferred).exists() { preferred } else { "/bin/sh" };
    let work_dir = cwd
        .map(|c| cfg.expand_home(c))
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| cfg.home.clone());
    let timeout = timeout.clamp(1, 180);
    match run(cfg, shell, &["-lc", command], Some(&work_dir), None, Duration::from_secs(timeout)).await {
        Err(RunError::Timeout) => (
            200,
            json!({"ok": false, "code": 124, "stdout": "", "stderr": "timeout", "output": format!("Tempo esgotado ({timeout}s)")}),
        ),
        Err(RunError::Spawn(e)) => (500, json!({"ok": false, "code": -1, "stdout": "", "stderr": e, "output": e})),
        Ok(c) => {
            let sep = if !c.stdout.is_empty() && !c.stderr.is_empty() { "\n" } else { "" };
            let combined = format!("{}{sep}{}", c.stdout, c.stderr);
            let combined = tail_chars(combined.trim(), 24_000);
            (
                200,
                json!({
                    "ok": c.code == 0,
                    "code": c.code,
                    "stdout": tail_chars(&c.stdout, 20_000),
                    "stderr": tail_chars(&c.stderr, 10_000),
                    "output": if combined.is_empty() { "(sem saída)" } else { combined },
                }),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_chars_should_keep_short_strings_intact() {
        assert_eq!(tail_chars("abc", 10), "abc");
    }

    #[test]
    fn tail_chars_should_respect_multibyte_boundaries() {
        assert_eq!(tail_chars("ãéíõú", 2), "õú");
    }

    #[test]
    fn payload_should_encode_empty_object_for_null_params() {
        let p = script_payload("print(1)", &Value::Null);
        assert!(p.starts_with("HOMELAB_PARAMS = \"e30=\"\n"));
    }

    #[test]
    fn proxy_destinations_should_reject_unknown_targets() {
        assert!(proxy_destinations("evil; rm -rf /").is_none());
    }

    #[test]
    fn proxy_destinations_should_map_rpi_aliases_to_tailscale_first() {
        assert_eq!(proxy_destinations("diego-rpi"), Some(&["rpi-ts", "rpi"][..]));
    }
}
