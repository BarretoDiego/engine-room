//! Home Lab unified Tailscale HTTP agent — Rust drop-in replacement for `server.py`.
//!
//! Same endpoints, payloads and status codes:
//!   GET  /api/v1/health                        unauthenticated liveness + platform
//!   GET  /api/v1/info                          node info
//!   POST /api/v1/cmd/<command>                 host-script command
//!   POST /api/v1/proxy/<target>/cmd/<command>  SSH fallback proxy
//!   GET  /api/v1/proxy/<target>/health         cheap SSH reachability check
//!   POST /api/v1/shell                         quick shell command
//!   GET  /api/v1/file/download?path=<path>     streamed file download (max 50 MB)
//!   POST /api/v1/{disk,fs,apps}/*              deep analysis (API-DEEP-ANALYSIS.md)
//!   POST /api/v1/jobs/*                        background jobs with live logs
//!   POST /api/v1/android/*                     adb-based Android cleaning (Mac)

mod android;
mod apps;
mod config;
mod deep;
mod disk;
mod exec;
mod jobs;
mod trash;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use tokio_util::io::ReaderStream;

use config::{Config, Platform, VERSION};

const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES: u64 = 50 * 1024 * 1024;

type Shared = Arc<Config>;

fn command_timeout(command: &str) -> u64 {
    match command {
        "hardware" => 120,
        "tool-install" | "docker-compose" => 600,
        "system-action" | "memory-action" | "sudo" => 300,
        _ => 60,
    }
}

fn with_cors(mut resp: Response) -> Response {
    let h = resp.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, X-Homelab-Token"),
    );
    h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, OPTIONS"));
    resp
}

fn json_resp(status: u16, data: Value) -> Response {
    let status = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let body = data.to_string();
    let mut resp = (status, body).into_response();
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    resp
}

fn err(status: u16, msg: &str) -> Response {
    json_resp(status, json!({"ok": false, "error": msg}))
}

/// Extracts the client token from `Authorization: Bearer` or `X-Homelab-Token`.
fn presented_token(headers: &HeaderMap) -> Option<&str> {
    let auth = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
    if auth.len() >= 7 && auth[..7].eq_ignore_ascii_case("bearer ") {
        return Some(auth[7..].trim()).filter(|t| !t.is_empty());
    }
    headers
        .get("x-homelab-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

/// `None` when authorized, otherwise the 503/401 response to send.
fn auth_failure(cfg: &Config, headers: &HeaderMap) -> Option<Response> {
    let Some(expected) = cfg.token() else {
        return Some(err(503, "agent token not configured"));
    };
    match presented_token(headers) {
        Some(t) if bool::from(t.as_bytes().ct_eq(expected.as_bytes())) => None,
        _ => Some(err(401, "unauthorized")),
    }
}

async fn quick_node_info(cfg: &Config) -> Value {
    let ts_bin = cfg.which("tailscale").or_else(|| {
        let app = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
        (cfg.platform == Platform::Macos && std::path::Path::new(app).exists()).then(|| app.to_owned())
    });
    let ts_fut = async {
        let bin = ts_bin?;
        let c = exec::run(cfg, &bin, &["ip", "-4"], None, None, Duration::from_secs(3)).await.ok()?;
        (c.code == 0).then(|| c.stdout.lines().next().unwrap_or("").trim().to_owned())
    };
    let lan_fut = async {
        if cfg.platform == Platform::Macos {
            for iface in ["en0", "en1"] {
                if let Ok(c) = exec::run(cfg, "ipconfig", &["getifaddr", iface], None, None, Duration::from_secs(2)).await
                    && c.code == 0
                    && !c.stdout.trim().is_empty()
                {
                    return c.stdout.trim().to_owned();
                }
            }
            String::new()
        } else {
            exec::run(cfg, "hostname", &["-I"], None, None, Duration::from_secs(2))
                .await
                .ok()
                .and_then(|c| {
                    c.stdout
                        .split_whitespace()
                        .find(|ip| !(ip.starts_with("100.") || ip.starts_with("127.") || ip.starts_with("172.")))
                        .map(str::to_owned)
                })
                .unwrap_or_default()
        }
    };
    // Both probes run concurrently (Python ran them back to back).
    let (ts_ip, lan_ip) = tokio::join!(ts_fut, lan_fut);
    let mac = cfg.platform == Platform::Macos;
    json!({
        "id": cfg.node_id,
        "name": cfg.node_name,
        "platform": cfg.platform.as_str(),
        "hostname": cfg.hostname,
        "lanIP": lan_ip,
        "tailscaleIP": ts_ip.unwrap_or_default(),
        "agentVersion": VERSION,
        "agentRuntime": "rust",
        "proxyTargets": if mac { json!(["homelab", "rpi"]) } else { json!([]) },
    })
}

async fn download(cfg: &Config, query: &HashMap<String, String>) -> Response {
    let raw = query.get("path").map_or("", String::as_str);
    if raw.is_empty() {
        return err(404, "file not found");
    }
    let mut path = cfg.expand_home(raw);
    if path.is_relative()
        && let Ok(cwd) = std::env::current_dir()
    {
        path = cwd.join(path);
    }
    let meta = match tokio::fs::metadata(&path).await {
        Ok(m) if m.is_file() => m,
        _ => return err(404, "file not found"),
    };
    if meta.len() > MAX_DOWNLOAD_BYTES {
        return err(413, "file exceeds 50MB limit");
    }
    let file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => return err(403, &e.to_string()),
    };
    let mime = mime_guess::from_path(&path).first_or_octet_stream();
    let name = path.file_name().map(|n| n.to_string_lossy().replace('"', "")).unwrap_or_default();
    let mut resp = Body::from_stream(ReaderStream::new(file)).into_response();
    let h = resp.headers_mut();
    if let Ok(v) = HeaderValue::from_str(mime.as_ref()) {
        h.insert(header::CONTENT_TYPE, v);
    }
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(meta.len()));
    resp
}

/// JSON body, `{}` when empty or invalid, `Err` when over the size limit.
async fn read_json_body(headers: &HeaderMap, body: Body) -> Result<Value, Response> {
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if declared > MAX_BODY_BYTES {
        return Err(err(413, "payload too large"));
    }
    let bytes = to_bytes(body, MAX_BODY_BYTES).await.map_err(|_| err(413, "payload too large"))?;
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    Ok(serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({})))
}

fn shell_timeout(v: Option<&Value>) -> u64 {
    let n = match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(30.0),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(30.0),
        _ => 30.0,
    };
    // Truncates like Python's int(); clamped to 1..=180 by the runner.
    if n.is_finite() && n > 0.0 { n as u64 } else { 1 }
}

async fn handle_post(cfg: &Shared, path: &str, body: Value) -> Response {
    if let Some((s, v)) = jobs::handle(cfg, path, &body).await {
        return json_resp(s, v);
    }
    if let Some((s, v)) = android::handle(cfg, path, &body).await {
        return json_resp(s, v);
    }
    let body = match deep::handle(cfg, path, body).await {
        Ok((s, v)) => return json_resp(s, v),
        Err(body) => body,
    };
    if let Some(command) = path.strip_prefix("/api/v1/cmd/") {
        if command.is_empty() || command.contains('/') {
            return err(400, "invalid command");
        }
        let (s, v) = exec::run_local_command(cfg, command, &body, command_timeout(command)).await;
        return json_resp(s, v);
    }
    if let Some(rest) = path.strip_prefix("/api/v1/proxy/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if let [target, "cmd", command] = parts.as_slice() {
            let (s, v) = exec::run_ssh_proxy_command(cfg, target, command, &body, command_timeout(command)).await;
            return json_resp(s, v);
        }
        return err(400, "invalid proxy path");
    }
    if path == "/api/v1/shell" {
        let cmd = match body.get("command") {
            Some(Value::String(s)) => s.trim().to_owned(),
            Some(Value::Null) | None => String::new(),
            Some(other) => other.to_string(),
        };
        if cmd.is_empty() {
            return err(400, "empty command");
        }
        let cwd = body.get("cwd").and_then(Value::as_str).filter(|c| !c.is_empty());
        let (s, v) = exec::run_shell_command(cfg, &cmd, shell_timeout(body.get("timeout")), cwd).await;
        return json_resp(s, v);
    }
    err(404, "not found")
}

async fn dispatch(cfg: Shared, req: Request<Body>) -> Response {
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().trim_end_matches('/');
    match parts.method {
        Method::OPTIONS => StatusCode::NO_CONTENT.into_response(),
        Method::GET => {
            if path == "/api/v1/health" {
                return json_resp(
                    200,
                    json!({"ok": true, "hostname": cfg.hostname, "platform": cfg.platform.as_str(), "version": VERSION}),
                );
            }
            if let Some(r) = auth_failure(&cfg, &parts.headers) {
                return r;
            }
            match path {
                "/api/v1/info" => json_resp(200, quick_node_info(&cfg).await),
                "/api/v1/file/download" => {
                    let q: HashMap<String, String> =
                        Query::try_from_uri(&parts.uri).map(|Query(q)| q).unwrap_or_default();
                    download(&cfg, &q).await
                }
                _ => match path.strip_prefix("/api/v1/proxy/").and_then(|r| r.strip_suffix("/health")) {
                    Some(target) if !target.contains('/') => {
                        let (s, v) = exec::run_ssh_proxy_health(&cfg, target).await;
                        json_resp(s, v)
                    }
                    _ => err(404, "not found"),
                },
            }
        }
        Method::POST => {
            if let Some(r) = auth_failure(&cfg, &parts.headers) {
                return r;
            }
            match read_json_body(&parts.headers, body).await {
                Ok(v) => handle_post(&cfg, path, v).await,
                Err(r) => r,
            }
        }
        _ => err(405, "method not allowed"),
    }
}

async fn entry(State(cfg): State<Shared>, req: Request<Body>) -> Response {
    let started = Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_owned();
    let resp = with_cors(dispatch(cfg, req).await);
    eprintln!(
        "[homelab-agent] {method} {path} -> {} ({} ms)",
        resp.status().as_u16(),
        started.elapsed().as_millis()
    );
    resp
}

pub fn app(cfg: Shared) -> Router {
    Router::new().fallback(entry).with_state(cfg)
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { () = ctrl_c => {}, () = term => {} }
}

fn main() -> std::process::ExitCode {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("homelab-agentd {VERSION}");
        return std::process::ExitCode::SUCCESS;
    }
    // Small, mostly-idle daemon: two workers keep RSS low on the Pi 3B.
    let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("[homelab-agent] failed to start runtime: {e}");
            return std::process::ExitCode::FAILURE;
        }
    };
    rt.block_on(async {
        let cfg = Arc::new(Config::from_env());
        if cfg.token().is_none() {
            eprintln!("[homelab-agent] WARNING: token file missing at {}", cfg.token_path.display());
        }
        let addr = format!("{}:{}", cfg.bind, cfg.port);
        let listener = match tokio::net::TcpListener::bind(&addr).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[homelab-agent] cannot bind {addr}: {e}");
                return std::process::ExitCode::FAILURE;
            }
        };
        eprintln!(
            "[homelab-agent] listening on http://{addr} ({}, rust {VERSION}, python {})",
            cfg.platform.as_str(),
            cfg.python
        );
        match axum::serve(listener, app(cfg)).with_graceful_shutdown(shutdown_signal()).await {
            Ok(()) => std::process::ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("[homelab-agent] server error: {e}");
                std::process::ExitCode::FAILURE
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn test_app() -> Router {
        // SAFETY: tests that touch the env all set the same value.
        unsafe { std::env::set_var("HOMELAB_AGENT_TOKEN", "secret") };
        app(Arc::new(Config::from_env()))
    }

    async fn send(req: Request<Body>) -> (StatusCode, Value) {
        let resp = test_app().oneshot(req).await.expect("infallible");
        let status = resp.status();
        let bytes = resp.into_body().collect().await.expect("body").to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    fn post(path: &str, token: Option<&str>, body: &str) -> Request<Body> {
        let mut b = Request::post(path).header("content-type", "application/json");
        if let Some(t) = token {
            b = b.header("authorization", format!("Bearer {t}"));
        }
        b.body(Body::from(body.to_owned())).expect("request")
    }

    #[tokio::test]
    async fn health_should_not_require_auth() {
        let (s, v) = send(Request::get("/api/v1/health/").body(Body::empty()).expect("req")).await;
        assert_eq!((s, v["ok"].clone()), (StatusCode::OK, json!(true)));
    }

    #[tokio::test]
    async fn info_should_reject_missing_token() {
        let (s, _) = send(Request::get("/api/v1/info").body(Body::empty()).expect("req")).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn shell_should_reject_wrong_token() {
        let (s, _) = send(post("/api/v1/shell", Some("nope"), r#"{"command":"true"}"#)).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn shell_should_return_combined_output() {
        let (_, v) = send(post("/api/v1/shell", Some("secret"), r#"{"command":"echo hi; echo err >&2"}"#)).await;
        assert_eq!(v["output"], json!("hi\n\nerr"));
    }

    #[tokio::test]
    async fn shell_should_report_timeout_as_code_124() {
        let (_, v) = send(post("/api/v1/shell", Some("secret"), r#"{"command":"sleep 5","timeout":1}"#)).await;
        assert_eq!(v["code"], json!(124));
    }

    #[tokio::test]
    async fn shell_should_reject_empty_command() {
        let (s, _) = send(post("/api/v1/shell", Some("secret"), "{}")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn proxy_should_reject_unknown_target() {
        let (s, _) = send(post("/api/v1/proxy/evil/cmd/status", Some("secret"), "{}")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn cmd_should_reject_nested_command() {
        let (s, _) = send(post("/api/v1/cmd/a/b", Some("secret"), "{}")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn download_should_404_missing_file() {
        let req = Request::get("/api/v1/file/download?path=/nonexistent/x")
            .header("x-homelab-token", "secret")
            .body(Body::empty())
            .expect("req");
        let (s, _) = send(req).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn proxy_health_should_reject_unknown_target() {
        let req = Request::get("/api/v1/proxy/evil/health")
            .header("x-homelab-token", "secret")
            .body(Body::empty())
            .expect("req");
        let (s, _) = send(req).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn shell_timeout_should_parse_numeric_strings() {
        assert_eq!(shell_timeout(Some(&json!("45"))), 45);
    }
}
