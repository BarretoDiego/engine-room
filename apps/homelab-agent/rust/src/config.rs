//! Runtime configuration plus mtime-keyed caches for the token and host scripts.
//!
//! The Python agent re-read the token file and the ~4k-line host script from
//! disk on every request; here both are cached and only reloaded when the
//! file's mtime or size changes, so edits still take effect without a restart.

use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Platform {
    Macos,
    Linux,
}

impl Platform {
    pub fn current() -> Self {
        if cfg!(target_os = "macos") { Self::Macos } else { Self::Linux }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Macos => "macos",
            Self::Linux => "linux",
        }
    }

    fn script_name(self) -> &'static str {
        match self {
            Self::Macos => "homelab-mac.py",
            Self::Linux => "homelab-host.py",
        }
    }
}

type Stamp = (SystemTime, u64);

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    Some((meta.modified().ok()?, meta.len()))
}

struct Cached<T> {
    path: PathBuf,
    stamp: Stamp,
    value: T,
}

pub struct Config {
    pub platform: Platform,
    pub port: u16,
    pub bind: String,
    pub home: PathBuf,
    pub path_env: String,
    pub python: String,
    pub hostname: String,
    pub node_id: String,
    pub node_name: String,
    token_env: Option<String>,
    pub token_path: PathBuf,
    token_cache: Mutex<Option<Cached<Arc<str>>>>,
    script_cache: Mutex<HashMap<Platform, Cached<Arc<str>>>>,
    exe_dir: Option<PathBuf>,
}

impl Config {
    pub fn from_env() -> Self {
        let home = env::var_os("HOME").map_or_else(|| PathBuf::from("/"), PathBuf::from);
        let extra = [
            "/opt/homebrew/bin".to_owned(),
            "/opt/homebrew/sbin".to_owned(),
            "/usr/local/bin".to_owned(),
            home.join(".orbstack/bin").to_string_lossy().into_owned(),
            home.join(".local/bin").to_string_lossy().into_owned(),
            "/Applications/Tailscale.app/Contents/MacOS".to_owned(),
            "/usr/bin".to_owned(),
            "/bin".to_owned(),
            "/usr/sbin".to_owned(),
            "/sbin".to_owned(),
        ];
        let existing = env::var("PATH").unwrap_or_default();
        let mut seen = std::collections::HashSet::new();
        let path_env = extra
            .iter()
            .map(String::as_str)
            .chain(existing.split(':'))
            .filter(|p| !p.is_empty() && seen.insert(p.to_owned()))
            .collect::<Vec<_>>()
            .join(":");

        let python = env::var("HOMELAB_PYTHON")
            .ok()
            .filter(|p| !p.is_empty())
            .or_else(|| which_in("python3", &path_env))
            .unwrap_or_else(|| "/usr/bin/python3".to_owned());

        let token_path = env::var("HOMELAB_TOKEN_FILE")
            .ok()
            .filter(|p| !p.is_empty())
            .map_or_else(|| home.join(".config/homelab-agent/token"), |p| expand(&home, &p));

        let platform = Platform::current();
        let (node_id, node_name) = node_identity(platform);
        Self {
            platform,
            node_id,
            node_name,
            port: env::var("HOMELAB_AGENT_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(7420),
            bind: env::var("HOMELAB_AGENT_BIND").unwrap_or_else(|_| "0.0.0.0".to_owned()),
            hostname: gethostname::gethostname().to_string_lossy().into_owned(),
            token_env: env::var("HOMELAB_AGENT_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty()),
            token_path,
            token_cache: Mutex::new(None),
            script_cache: Mutex::new(HashMap::new()),
            exe_dir: env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)),
            python,
            path_env,
            home,
        }
    }

    pub fn expand_home(&self, p: &str) -> PathBuf {
        expand(&self.home, p)
    }

    pub fn which(&self, bin: &str) -> Option<String> {
        which_in(bin, &self.path_env)
    }

    /// Current token, or `None` when unconfigured.
    pub fn token(&self) -> Option<Arc<str>> {
        if let Some(t) = &self.token_env {
            return Some(Arc::from(t.as_str()));
        }
        let st = stamp(&self.token_path)?;
        let mut cache = self.token_cache.lock().ok()?;
        if let Some(c) = cache.as_ref()
            && c.stamp == st
        {
            return Some(Arc::clone(&c.value)).filter(|t| !t.is_empty());
        }
        let raw = std::fs::read_to_string(&self.token_path).ok()?;
        let value: Arc<str> = Arc::from(raw.trim());
        *cache = Some(Cached { path: self.token_path.clone(), stamp: st, value: Arc::clone(&value) });
        Some(value).filter(|t| !t.is_empty())
    }

    fn script_candidates(&self, platform: Platform) -> Vec<PathBuf> {
        let name = platform.script_name();
        let mut c = Vec::with_capacity(6);
        if let Ok(p) = env::var("HOMELAB_SCRIPT_PATH")
            && !p.is_empty()
        {
            c.push(PathBuf::from(p));
        }
        if let Some(dir) = &self.exe_dir {
            c.push(dir.join(name));
        }
        c.push(self.home.join(".local/share/homelab-agent").join(name));
        c.push(self.home.join("Library/Application Support/Home Lab RDP/HomeLabApp/host").join(name));
        c.push(PathBuf::from("/Applications/Home Lab.app/Contents/Resources").join(name));
        if platform == Platform::Linux {
            c.push(PathBuf::from("/usr/bin/homelab-host"));
        }
        c
    }

    /// Host script source for `platform`, cached until the file changes.
    pub fn host_script(&self, platform: Platform) -> Option<Arc<str>> {
        let (path, st) = self.script_candidates(platform).into_iter().find_map(|p| stamp(&p).map(|s| (p, s)))?;
        let mut cache = self.script_cache.lock().ok()?;
        if let Some(c) = cache.get(&platform)
            && c.path == path
            && c.stamp == st
        {
            return Some(Arc::clone(&c.value));
        }
        let text: Arc<str> = Arc::from(std::fs::read_to_string(&path).ok()?);
        cache.insert(platform, Cached { path, stamp: st, value: Arc::clone(&text) });
        Some(text)
    }
}

/// `(id, name)` used by the mobile app; env overrides, else autodetected.
fn node_identity(platform: Platform) -> (String, String) {
    let env_or = |key: &str, default: &str| {
        env::var(key).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_owned())
    };
    let (id, name) = match platform {
        Platform::Macos => ("mac-mini", "Mac mini"),
        Platform::Linux => {
            let model = std::fs::read_to_string("/proc/device-tree/model").unwrap_or_default();
            if model.contains("Raspberry Pi") { ("rpi", "Raspberry Pi") } else { ("homelab", "Home Lab") }
        }
    };
    (env_or("HOMELAB_NODE_ID", id), env_or("HOMELAB_NODE_NAME", name))
}

fn expand(home: &Path, p: &str) -> PathBuf {
    match p.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) if rest.starts_with('/') => home.join(&rest[1..]),
        _ => PathBuf::from(p),
    }
}

fn which_in(bin: &str, path_env: &str) -> Option<String> {
    path_env
        .split(':')
        .map(|d| Path::new(d).join(bin))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expand_should_resolve_tilde_prefix() {
        assert_eq!(expand(Path::new("/h"), "~/x/y"), PathBuf::from("/h/x/y"));
    }

    #[test]
    fn expand_should_leave_absolute_paths_alone() {
        assert_eq!(expand(Path::new("/h"), "/etc/hosts"), PathBuf::from("/etc/hosts"));
    }
}
