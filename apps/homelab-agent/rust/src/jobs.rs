//! Background jobs: long host-script commands with live logs and readable failure reasons.
//!
//! The host script runs with `HOMELAB_STREAM=1`, which makes it echo every
//! subprocess line to stderr as it happens; stderr becomes the job log and the
//! final stdout JSON becomes `result`.

use std::collections::VecDeque;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::config::Config;
use crate::disk::now_secs;

const MAX_LOG: usize = 2 * 1024 * 1024;
const KEEP_JOBS: usize = 50;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Running,
    Succeeded,
    Failed,
    Timeout,
    Cancelled,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Timeout => "timeout",
            Self::Cancelled => "cancelled",
        }
    }
}

struct Job {
    id: String,
    label: String,
    command: String,
    status: Status,
    started_at: i64,
    started: Instant,
    ended_at: Option<i64>,
    elapsed: Option<Duration>,
    /// Log bytes; `dropped` bytes were discarded from the front.
    log: Vec<u8>,
    dropped: usize,
    exit_code: Option<i32>,
    result: Option<Value>,
    reason: Option<String>,
    pgid: Option<i32>,
    timeout: u64,
}

impl Job {
    fn append(&mut self, bytes: &[u8]) {
        self.log.extend_from_slice(bytes);
        if self.log.len() > MAX_LOG {
            let cut = self.log.len() - MAX_LOG;
            self.log.drain(..cut);
            self.dropped += cut;
        }
    }

    fn summary(&self) -> Value {
        json!({
            "id": self.id, "label": self.label, "command": self.command, "status": self.status.as_str(),
            "startedAt": self.started_at, "endedAt": self.ended_at,
            "elapsedMs": self.elapsed.unwrap_or_else(|| self.started.elapsed()).as_millis() as u64,
            "reason": self.reason,
        })
    }
}

type JobRef = Arc<Mutex<Job>>;

fn store() -> &'static Mutex<VecDeque<JobRef>> {
    static S: OnceLock<Mutex<VecDeque<JobRef>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn find(id: &str) -> Option<JobRef> {
    let s = store().lock().ok()?;
    s.iter().find(|j| j.lock().is_ok_and(|j| j.id == id)).cloned()
}

/// Short Portuguese explanation for a failed job, from its result and log tail.
pub fn classify(text: &str) -> Option<&'static str> {
    let t = text.to_lowercase();
    let rules: &[(&[&str], &str)] = &[
        (&["a password is required", "sudo: a terminal is required", "incorrect password", "sudo:"], "Precisa de senha de administrador (sudo)"),
        (&["another active homebrew", "has already locked", "could not get lock", "dpkg was interrupted", "unable to acquire the dpkg"], "Outro gerenciador de pacotes está em execução (lock ocupado)"),
        (&["no space left", "not enough space", "disk full", "enospc"], "Sem espaço em disco"),
        (&["could not resolve", "failed to download", "curl: (6)", "curl: (7)", "curl: (28)", "network is unreachable", "temporary failure in name resolution", "connection timed out", "connection refused", "ssl certificate problem", "etimedout", "econnreset", "getaddrinfo"], "Falha de rede ao baixar (verifique a conexão)"),
        (&["permission denied", "operation not permitted", "eacces", "eperm"], "Permissão negada"),
        (&["is running", "app is running", "quit the app", "close the app"], "O aplicativo está aberto — feche-o e tente de novo"),
        (&["checksum", "sha256 mismatch", "hash mismatch"], "Arquivo baixado corrompido (checksum não confere)"),
        (&["gatekeeper", "disabled because it does not pass"], "Bloqueado pelo Gatekeeper / pacote desativado"),
        (&["not found", "no available formula", "no cask with this name", "unable to locate package", "404 not found"], "Pacote não encontrado"),
    ];
    rules.iter().find(|(needles, _)| needles.iter().any(|n| t.contains(n))).map(|(_, r)| *r)
}

fn result_text(v: &Value) -> String {
    ["output", "error", "stderr", "message"]
        .iter()
        .filter_map(|k| v.get(*k).and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Starts a job and returns its id.
pub fn start(cfg: Arc<Config>, command: String, params: Value, label: String, timeout: u64) -> Result<String, String> {
    let script = cfg.host_script(cfg.platform).ok_or("host script not found")?;
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let id = format!("j-{}-{}", now_secs(), SEQ.fetch_add(1, Ordering::Relaxed));
    let job = Arc::new(Mutex::new(Job {
        id: id.clone(),
        label: if label.is_empty() { command.clone() } else { label },
        command: command.clone(),
        status: Status::Running,
        started_at: now_secs(),
        started: Instant::now(),
        ended_at: None,
        elapsed: None,
        log: Vec::new(),
        dropped: 0,
        exit_code: None,
        result: None,
        reason: None,
        pgid: None,
        timeout,
    }));
    {
        let mut s = store().lock().map_err(|_| "job store poisoned")?;
        s.push_front(Arc::clone(&job));
        while s.len() > KEEP_JOBS {
            // Never evict running jobs.
            match s.iter().rposition(|j| j.lock().is_ok_and(|j| j.status != Status::Running)) {
                Some(i) => {
                    s.remove(i);
                }
                None => break,
            }
        }
    }
    let payload = {
        use base64::Engine as _;
        let p = if params.is_null() { json!({}) } else { params };
        let enc = base64::engine::general_purpose::STANDARD.encode(p.to_string());
        format!("HOMELAB_PARAMS = \"{enc}\"\n{script}")
    };
    tokio::spawn(run(cfg, job, command, payload, timeout));
    Ok(id)
}

async fn run(cfg: Arc<Config>, job: JobRef, command: String, payload: String, timeout: u64) {
    let mut cmd = Command::new(&cfg.python);
    cmd.args(["-", &command])
        .env("PATH", &cfg.path_env)
        .env("HOMELAB_STREAM", "1")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .kill_on_drop(true);
    let finish = |job: &JobRef, status: Status, reason: Option<String>| {
        if let Ok(mut j) = job.lock() {
            j.status = status;
            j.ended_at = Some(now_secs());
            j.elapsed = Some(j.started.elapsed());
            if j.reason.is_none() {
                j.reason = reason;
            }
        }
    };
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return finish(&job, Status::Failed, Some(format!("Não foi possível iniciar: {e}"))),
    };
    if let Ok(mut j) = job.lock() {
        j.pgid = child.id().map(|p| p as i32);
    }
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            let _ = stdin.write_all(payload.as_bytes()).await;
        });
    }
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let log_job = Arc::clone(&job);
    let log_task = tokio::spawn(async move {
        let Some(err) = stderr.as_mut() else { return };
        let mut buf = vec![0u8; 8192];
        while let Ok(n) = err.read(&mut buf).await {
            if n == 0 {
                break;
            }
            if let Ok(mut j) = log_job.lock() {
                j.append(&buf[..n]);
            }
        }
    });
    let out_task = tokio::spawn(async move {
        let mut out = Vec::new();
        if let Some(o) = stdout.as_mut() {
            let _ = o.read_to_end(&mut out).await;
        }
        out
    });

    let waited = tokio::time::timeout(Duration::from_secs(timeout), child.wait()).await;
    let code = match waited {
        Err(_) => {
            kill_group(&job);
            let _ = child.kill().await;
            let _ = log_task.await;
            return finish(&job, Status::Timeout, Some(format!("Tempo esgotado após {timeout}s")));
        }
        Ok(Err(e)) => return finish(&job, Status::Failed, Some(e.to_string())),
        Ok(Ok(st)) => st.code(),
    };
    let _ = log_task.await;
    let stdout = out_task.await.unwrap_or_default();
    let text = String::from_utf8_lossy(&stdout);
    let result: Option<Value> =
        text.lines().rev().find(|l| !l.trim().is_empty()).and_then(|l| serde_json::from_str(l.trim()).ok());

    let cancelled = job.lock().is_ok_and(|j| j.status == Status::Cancelled);
    let mut j = match job.lock() {
        Ok(j) => j,
        Err(_) => return,
    };
    j.exit_code = code;
    if let Some(r) = &result {
        // Commands that don't stream still get their output into the log.
        if j.log.is_empty() {
            let t = result_text(r);
            if !t.is_empty() {
                j.append(t.as_bytes());
                j.append(b"\n");
            }
        }
    } else if !text.trim().is_empty() {
        j.append(text.as_bytes());
    }
    j.result = result.clone();
    let ok_flag = result.as_ref().and_then(|r| r.get("ok")).and_then(Value::as_bool);
    let status = if cancelled {
        Status::Cancelled
    } else if code == Some(0) && ok_flag != Some(false) {
        Status::Succeeded
    } else {
        Status::Failed
    };
    if status == Status::Failed && j.reason.is_none() {
        let tail_start = j.log.len().saturating_sub(16 * 1024);
        let mut hay = String::from_utf8_lossy(&j.log[tail_start..]).into_owned();
        if let Some(r) = &result {
            hay.push('\n');
            hay.push_str(&result_text(r));
        }
        j.reason = Some(match (classify(&hay), result.as_ref().and_then(|r| r.get("auth")).and_then(Value::as_bool)) {
            (_, Some(false)) => "Precisa de senha de administrador (sudo)".to_owned(),
            (Some(r), _) => r.to_owned(),
            (None, _) => {
                let last = hay.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
                match code {
                    Some(c) if c != 0 => format!("Saiu com código {c}: {}", crate::exec::tail_chars(last, 200)),
                    _ => crate::exec::tail_chars(last, 200).to_owned(),
                }
            }
        });
    }
    j.status = status;
    j.ended_at = Some(now_secs());
    j.elapsed = Some(j.started.elapsed());
}

fn kill_group(job: &JobRef) {
    if let Some(pgid) = job.lock().ok().and_then(|j| j.pgid) {
        // SAFETY: killpg only sends a signal to the job's own process group.
        unsafe {
            libc::killpg(pgid, libc::SIGTERM);
        }
    }
}

pub fn status(id: &str, offset: usize) -> Option<Value> {
    let job = find(id)?;
    let j = job.lock().ok()?;
    let total = j.dropped + j.log.len();
    let from = offset.max(j.dropped).min(total) - j.dropped;
    Some(json!({
        "ok": true, "id": j.id, "label": j.label, "command": j.command, "status": j.status.as_str(),
        "startedAt": j.started_at, "endedAt": j.ended_at,
        "elapsedMs": j.elapsed.unwrap_or_else(|| j.started.elapsed()).as_millis() as u64,
        "log": String::from_utf8_lossy(&j.log[from..]), "offset": total,
        "exitCode": j.exit_code, "result": j.result, "reason": j.reason, "timeoutSec": j.timeout,
    }))
}

pub fn list() -> Value {
    let jobs: Vec<Value> = store()
        .lock()
        .map(|s| s.iter().filter_map(|j| j.lock().ok().map(|j| j.summary())).collect())
        .unwrap_or_default();
    json!({"ok": true, "jobs": jobs})
}

pub fn cancel(id: &str) -> bool {
    let Some(job) = find(id) else { return false };
    let running = job.lock().is_ok_and(|j| j.status == Status::Running);
    if running {
        if let Ok(mut j) = job.lock() {
            j.status = Status::Cancelled;
            j.reason = Some("Cancelado pelo usuário".into());
        }
        kill_group(&job);
    }
    true
}

pub async fn handle(cfg: &Arc<Config>, path: &str, body: &Value) -> Option<(u16, Value)> {
    let id = body.get("id").and_then(Value::as_str).unwrap_or("");
    Some(match path {
        "/api/v1/jobs/start" => {
            let command = body.get("command").and_then(Value::as_str).unwrap_or("").trim().to_owned();
            if command.is_empty() || !command.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Some((400, json!({"ok": false, "error": "invalid command"})));
            }
            let label = body.get("label").and_then(Value::as_str).unwrap_or("").to_owned();
            let timeout = body.get("timeoutSec").and_then(Value::as_u64).unwrap_or(3600).clamp(10, 7200);
            let params = body.get("params").cloned().unwrap_or(Value::Null);
            match start(Arc::clone(cfg), command, params, label, timeout) {
                Ok(id) => (200, json!({"ok": true, "id": id})),
                Err(e) => (500, json!({"ok": false, "error": e})),
            }
        }
        "/api/v1/jobs/status" => {
            let offset = body.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
            match status(id, offset) {
                Some(v) => (200, v),
                None => (404, json!({"ok": false, "error": "job not found"})),
            }
        }
        "/api/v1/jobs/list" => (200, list()),
        "/api/v1/jobs/cancel" => {
            if cancel(id) {
                (200, json!({"ok": true}))
            } else {
                (404, json!({"ok": false, "error": "job not found"}))
            }
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_should_detect_sudo_prompt() {
        assert_eq!(classify("sudo: a password is required"), Some("Precisa de senha de administrador (sudo)"));
    }

    #[test]
    fn classify_should_detect_brew_lock() {
        assert!(classify("Error: Another active Homebrew update process is already in progress").is_some_and(|r| r.contains("lock")));
    }

    #[test]
    fn classify_should_detect_network_failure() {
        assert!(classify("curl: (6) Could not resolve host: ghcr.io").is_some_and(|r| r.contains("rede")));
    }

    #[test]
    fn classify_should_return_none_for_unknown_text() {
        assert_eq!(classify("something odd happened"), None);
    }
}
