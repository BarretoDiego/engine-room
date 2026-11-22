//! macOS app inventory and uninstaller (app bundle + per-user leftovers).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use rayon::prelude::*;
use serde::Serialize;

use crate::disk;

const CACHE_TTL: Duration = Duration::from_secs(5 * 60);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Leftover {
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub path: String,
    pub bundle_id: String,
    pub version: String,
    pub size_bytes: u64,
    pub leftover_bytes: u64,
    pub system: bool,
    pub leftovers: Vec<Leftover>,
}

fn plist_string(dict: &plist::Dictionary, key: &str) -> String {
    dict.get(key).and_then(plist::Value::as_string).unwrap_or_default().to_owned()
}

/// Per-user locations that apps leave behind, keyed by bundle id / name.
fn leftover_candidates(home: &Path, bundle_id: &str, name: &str) -> Vec<PathBuf> {
    let lib = home.join("Library");
    let mut c = Vec::new();
    if !bundle_id.is_empty() {
        for (dir, suffix) in [
            ("Application Support", ""),
            ("Caches", ""),
            ("Containers", ""),
            ("Logs", ""),
            ("HTTPStorages", ""),
            ("HTTPStorages", ".binarycookies"),
            ("WebKit", ""),
            ("Application Scripts", ""),
            ("Preferences", ".plist"),
            ("Saved Application State", ".savedState"),
            ("Cookies", ".binarycookies"),
        ] {
            c.push(lib.join(dir).join(format!("{bundle_id}{suffix}")));
        }
        // Group containers are named "<TEAMID>.<bundle id>" or similar.
        if let Ok(rd) = fs::read_dir(lib.join("Group Containers")) {
            c.extend(
                rd.flatten()
                    .filter(|e| e.file_name().to_string_lossy().ends_with(bundle_id))
                    .map(|e| e.path()),
            );
        }
    }
    // Name-based folders only for distinctive names (avoid "Notes", "Mail"...).
    if name.chars().count() >= 5 {
        c.push(lib.join("Application Support").join(name));
        c.push(lib.join("Caches").join(name));
        c.push(lib.join("Logs").join(name));
    }
    c.sort();
    c.dedup();
    c
}

fn inspect(app: &Path, home: &Path) -> Option<AppInfo> {
    let info = plist::Value::from_file(app.join("Contents/Info.plist")).ok()?;
    let dict = info.as_dictionary()?;
    let bundle_id = plist_string(dict, "CFBundleIdentifier");
    let name = app.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let version = {
        let short = plist_string(dict, "CFBundleShortVersionString");
        if short.is_empty() { plist_string(dict, "CFBundleVersion") } else { short }
    };
    let system = bundle_id.starts_with("com.apple.") || app.starts_with("/System");
    let leftovers: Vec<Leftover> = if system {
        Vec::new()
    } else {
        leftover_candidates(home, &bundle_id, &name)
            .into_iter()
            .filter(|p| fs::symlink_metadata(p).is_ok())
            .map(|p| Leftover { size_bytes: disk::measure(&p), path: p.to_string_lossy().into_owned() })
            .collect()
    };
    Some(AppInfo {
        size_bytes: disk::measure(app),
        leftover_bytes: leftovers.iter().map(|l| l.size_bytes).sum(),
        name,
        path: app.to_string_lossy().into_owned(),
        bundle_id,
        version,
        system,
        leftovers,
    })
}

fn app_bundles(home: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for dir in [PathBuf::from("/Applications"), PathBuf::from("/Applications/Utilities"), home.join("Applications")] {
        if let Ok(rd) = fs::read_dir(&dir) {
            out.extend(rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "app")));
        }
    }
    out
}

type AppCache = Mutex<Option<(Instant, Vec<AppInfo>)>>;

fn cache() -> &'static AppCache {
    static CACHE: OnceLock<AppCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// All apps sorted by total footprint; cached for a few minutes.
pub fn list(home: &Path, refresh: bool) -> Vec<AppInfo> {
    let cache = cache();
    if !refresh
        && let Ok(guard) = cache.lock()
        && let Some((at, apps)) = guard.as_ref()
        && at.elapsed() < CACHE_TTL
    {
        return apps.clone();
    }
    let mut apps: Vec<AppInfo> = app_bundles(home).par_iter().filter_map(|a| inspect(a, home)).collect();
    apps.sort_by_key(|a| std::cmp::Reverse(a.size_bytes + a.leftover_bytes));
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((Instant::now(), apps.clone()));
    }
    apps
}

pub fn invalidate() {
    if let Ok(mut guard) = cache().lock() {
        *guard = None;
    }
}

/// Whether any running process lives inside `app`.
pub fn is_running(app: &Path) -> bool {
    let prefix = format!("{}/Contents/", app.to_string_lossy());
    std::process::Command::new("ps")
        .args(["-axo", "comm="])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).lines().any(|l| l.starts_with(&prefix)))
        .unwrap_or(false)
}

/// Paths to trash for an uninstall, or an error message.
pub fn uninstall_targets(app: &Path, home: &Path, include_leftovers: bool) -> Result<Vec<String>, String> {
    if app.extension().is_none_or(|e| e != "app") {
        return Err("not an .app bundle".into());
    }
    let info = inspect(app, home).ok_or("cannot read Info.plist")?;
    if info.system {
        return Err("system apps cannot be uninstalled".into());
    }
    if is_running(app) {
        return Err("app is running".into());
    }
    let mut targets = vec![info.path];
    if include_leftovers {
        targets.extend(info.leftovers.into_iter().map(|l| l.path));
    }
    Ok(targets)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leftovers_should_skip_short_generic_names() {
        let c = leftover_candidates(Path::new("/h"), "", "Mail");
        assert!(c.is_empty());
    }

    #[test]
    fn leftovers_should_include_preferences_plist_for_bundle_id() {
        let c = leftover_candidates(Path::new("/h"), "com.foo.bar", "Foo");
        assert!(c.contains(&PathBuf::from("/h/Library/Preferences/com.foo.bar.plist")));
    }
}
