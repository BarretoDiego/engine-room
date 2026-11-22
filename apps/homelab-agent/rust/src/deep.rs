//! HTTP handlers for the deep-analysis API (see API-DEEP-ANALYSIS.md).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Value, json};

use crate::config::{Config, Platform};
use crate::{apps, disk, trash};

type Reply = (u16, Value);

fn err(status: u16, msg: &str) -> Reply {
    (status, json!({"ok": false, "error": msg}))
}

fn num(body: &Value, key: &str, default: u64) -> u64 {
    match body.get(key) {
        Some(Value::Number(n)) => n.as_u64().or_else(|| n.as_f64().map(|f| f.max(0.0) as u64)).unwrap_or(default),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(default),
        _ => default,
    }
}

fn path_arg(cfg: &Config, body: &Value, key: &str) -> Option<PathBuf> {
    let raw = body.get(key)?.as_str()?.trim();
    if raw.is_empty() {
        return None;
    }
    let p = cfg.expand_home(raw);
    let p = if p.as_os_str().len() > 1 { PathBuf::from(p.to_string_lossy().trim_end_matches('/')) } else { p };
    p.is_absolute().then_some(p)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, Reply> {
    tokio::task::spawn_blocking(f).await.map_err(|e| err(500, &format!("worker failed: {e}")))
}

/// Dispatches `/api/v1/disk/*`, `/api/v1/fs/*`, `/api/v1/apps/*`; hands `body` back if not ours.
pub async fn handle(cfg: &Arc<Config>, path: &str, body: Value) -> Result<Reply, Value> {
    let reply = match path {
        "/api/v1/disk/volumes" => volumes(cfg).await,
        "/api/v1/disk/scan" => scan(cfg, &body),
        "/api/v1/disk/tree" => with_scan(cfg, &body, |r, b, cfg| {
            let target = path_arg(cfg, b, "path").unwrap_or_else(|| r.root.clone());
            let limit = num(b, "limit", 60).clamp(5, 500) as usize;
            match disk::tree(r, &target, limit) {
                Some(view) => (200, serde_json::to_value(view).unwrap_or(Value::Null)),
                None => err(404, "path not in scan (excluded mount or deleted)"),
            }
        })
        .await,
        "/api/v1/disk/large-files" => with_scan(cfg, &body, |r, b, _| {
            let files = disk::large_files(r, num(b, "minBytes", 100 << 20), num(b, "limit", 200).min(2000) as usize);
            (200, json!({"ok": true, "files": files}))
        })
        .await,
        "/api/v1/disk/old-files" => with_scan(cfg, &body, |r, b, _| {
            let files = disk::old_files(
                r,
                num(b, "olderThanDays", 180),
                num(b, "minBytes", 10 << 20),
                num(b, "limit", 200).min(2000) as usize,
            );
            (200, json!({"ok": true, "files": files}))
        })
        .await,
        "/api/v1/disk/duplicates" => duplicates(cfg, &body).await,
        "/api/v1/fs/delete" => delete(cfg, &body).await,
        "/api/v1/apps/list" => list_apps(cfg, &body).await,
        "/api/v1/apps/uninstall" => uninstall(cfg, &body).await,
        _ => return Err(body),
    };
    Ok(reply)
}

async fn volumes(cfg: &Arc<Config>) -> Reply {
    let platform = cfg.platform;
    let home = cfg.home.clone();
    let path_env = cfg.path_env.clone();
    let res = blocking(move || {
        let run = |args: &[&str]| {
            std::process::Command::new(args[0])
                .args(&args[1..])
                .env("PATH", &path_env)
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                .unwrap_or_default()
        };
        let mut vols = Vec::new();
        match platform {
            Platform::Macos => {
                // fs type per mount from `mount`: "/dev/disk3s1 on / (apfs, ...)"
                let mounts = run(&["mount"]);
                let fs_of = |mnt: &str| {
                    mounts
                        .lines()
                        .find_map(|l| {
                            let (_, rest) = l.split_once(" on ")?;
                            let (m, opts) = rest.rsplit_once(" (")?;
                            (m == mnt).then(|| opts.split(',').next().unwrap_or("").to_owned())
                        })
                        .unwrap_or_default()
                };
                for l in run(&["df", "-kP"]).lines().skip(1) {
                    let cols: Vec<&str> = l.split_whitespace().collect();
                    if cols.len() < 6 {
                        continue;
                    }
                    let mnt = cols[5..].join(" ");
                    if mnt != "/" && !mnt.starts_with("/Volumes/") {
                        continue;
                    }
                    let k = |i: usize| cols[i].parse::<u64>().unwrap_or(0) * 1024;
                    vols.push(json!({"mount": mnt, "fs": fs_of(&mnt), "totalBytes": k(1), "usedBytes": k(1) - k(3), "freeBytes": k(3)}));
                }
            }
            Platform::Linux => {
                let out = run(&["df", "-kPT", "-x", "tmpfs", "-x", "devtmpfs", "-x", "squashfs", "-x", "overlay", "-x", "efivarfs"]);
                for l in out.lines().skip(1) {
                    let cols: Vec<&str> = l.split_whitespace().collect();
                    if cols.len() < 7 {
                        continue;
                    }
                    let mnt = cols[6..].join(" ");
                    if mnt.starts_with("/boot") || mnt.starts_with("/snap") || mnt.starts_with("/run") {
                        continue;
                    }
                    let k = |i: usize| cols[i].parse::<u64>().unwrap_or(0) * 1024;
                    vols.push(json!({"mount": mnt, "fs": cols[1], "totalBytes": k(2), "usedBytes": k(3), "freeBytes": k(4)}));
                }
            }
        }
        let h = home.to_string_lossy().into_owned();
        let mut roots = vec![json!({"path": h, "label": "Pasta pessoal"}), json!({"path": "/", "label": "Disco inteiro"})];
        for v in &vols {
            if let Some(m) = v["mount"].as_str()
                && m != "/"
            {
                roots.push(json!({"path": m, "label": format!("Volume {}", m.rsplit('/').next().unwrap_or(m))}));
            }
        }
        json!({"ok": true, "home": h, "volumes": vols, "suggestedRoots": roots})
    })
    .await;
    match res {
        Ok(v) => (200, v),
        Err(r) => r,
    }
}

fn scan(cfg: &Arc<Config>, body: &Value) -> Reply {
    let Some(root) = path_arg(cfg, body, "path") else {
        return err(400, "path is required");
    };
    if !root.is_dir() {
        return err(404, "directory not found");
    }
    let refresh = body.get("refresh").and_then(Value::as_bool).unwrap_or(false);
    let status = disk::Store::global().scan(root, refresh);
    (200, serde_json::to_value(status).unwrap_or(Value::Null))
}

async fn with_scan<F>(cfg: &Arc<Config>, body: &Value, f: F) -> Reply
where
    F: FnOnce(&disk::ScanResult, &Value, &Config) -> Reply + Send + 'static,
{
    let Some(root) = path_arg(cfg, body, "root") else {
        return err(400, "root is required");
    };
    let Some(result) = disk::Store::global().result(&root) else {
        return err(409, "scan not ready");
    };
    let body = body.clone();
    let cfg = Arc::clone(cfg);
    match blocking(move || match result.read() {
        Ok(r) => f(&r, &body, &cfg),
        Err(_) => err(500, "scan cache poisoned"),
    })
    .await
    {
        Ok(r) | Err(r) => r,
    }
}

async fn duplicates(cfg: &Arc<Config>, body: &Value) -> Reply {
    let Some(root) = path_arg(cfg, body, "root") else {
        return err(400, "root is required");
    };
    let Some(result) = disk::Store::global().result(&root) else {
        return err(409, "scan not ready");
    };
    let (min, limit) = (num(body, "minBytes", disk::DEFAULT_DUP_MIN), num(body, "limit", 100).min(1000) as usize);
    match blocking(move || disk::duplicates_cached(&result, min, limit)).await {
        Ok(Some(rep)) => {
            let wasted: u64 = rep.groups.iter().map(|g| g.wasted_bytes).sum();
            (200, json!({"ok": true, "wastedBytes": wasted, "hashedFiles": rep.hashed,
                          "elapsedMs": rep.elapsed_ms, "groups": rep.groups}))
        }
        Ok(None) => err(500, "scan cache poisoned"),
        Err(r) => r,
    }
}

async fn trash_paths(cfg: &Arc<Config>, paths: Vec<String>, to_trash: bool) -> Reply {
    let (platform, home) = (cfg.platform, cfg.home.clone());
    match blocking(move || trash::remove(&paths, to_trash, platform, &home)).await {
        Ok((freed, results)) => {
            let ok = results.iter().all(|r| r.ok);
            (200, json!({"ok": ok, "freedBytes": freed, "results": results}))
        }
        Err(r) => r,
    }
}

async fn delete(cfg: &Arc<Config>, body: &Value) -> Reply {
    let paths: Vec<String> = body
        .get("paths")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(|s| cfg.expand_home(s).to_string_lossy().into_owned())).collect())
        .unwrap_or_default();
    if paths.is_empty() {
        return err(400, "paths is required");
    }
    if paths.len() > 5000 {
        return err(413, "too many paths (max 5000)");
    }
    let to_trash = body.get("mode").and_then(Value::as_str) != Some("delete");
    trash_paths(cfg, paths, to_trash).await
}

async fn list_apps(cfg: &Arc<Config>, body: &Value) -> Reply {
    if cfg.platform != Platform::Macos {
        return (200, json!({"ok": true, "apps": [], "unsupported": true}));
    }
    let home = cfg.home.clone();
    let refresh = body.get("refresh").and_then(Value::as_bool).unwrap_or(false);
    match blocking(move || apps::list(&home, refresh)).await {
        Ok(list) => (200, json!({"ok": true, "apps": list})),
        Err(r) => r,
    }
}

async fn uninstall(cfg: &Arc<Config>, body: &Value) -> Reply {
    if cfg.platform != Platform::Macos {
        return err(400, "uninstall is only supported on macOS");
    }
    let Some(app) = path_arg(cfg, body, "path") else {
        return err(400, "path is required");
    };
    let include = body.get("includeLeftovers").and_then(Value::as_bool).unwrap_or(true);
    let home = cfg.home.clone();
    let targets = match blocking(move || apps::uninstall_targets(Path::new(&app), &home, include)).await {
        Ok(Ok(t)) => t,
        Ok(Err(e)) => return err(409, &e),
        Err(r) => return r,
    };
    let reply = trash_paths(cfg, targets, true).await;
    apps::invalidate();
    reply
}
