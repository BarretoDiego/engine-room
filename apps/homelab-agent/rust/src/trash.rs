//! Guarded deletion: move to the platform Trash (default) or delete for good.
//!
//! macOS: `~/.Trash` (or `<volume>/.Trashes/<uid>` on other volumes).
//! Linux: freedesktop.org Trash spec (`~/.local/share/Trash` or
//! `<mount>/.Trash-<uid>`), with a `.trashinfo` so file managers can restore.

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::config::Platform;
use crate::disk;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    pub path: String,
    pub ok: bool,
    pub size_bytes: u64,
    pub error: Option<String>,
}

/// Top-level locations that must never be removed themselves.
const PROTECTED_EXACT: &[&str] = &[
    "/", "/Applications", "/Library", "/System", "/Users", "/Volumes", "/private", "/opt", "/opt/homebrew",
    "/usr/local", "/home", "/root", "/mnt", "/media", "/srv", "/snap", "/var", "/tmp", "/lib", "/lib64",
    "/run", "/nix",
];
/// Trees that are off-limits entirely.
const PROTECTED_TREES: &[&str] =
    &["/System", "/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/lib", "/usr/libexec", "/usr/share", "/etc", "/dev", "/proc", "/sys", "/boot", "/private/etc", "/private/var/db"];
/// Relative to $HOME: the folder itself may not be removed (contents may).
const PROTECTED_HOME: &[&str] = &[
    "", "Library", "Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Applications", ".ssh",
    ".config", ".local", ".local/share", ".Trash", ".cache", "Library/Application Support", "Library/Caches",
    "Library/Preferences", "Library/Containers", "Library/Group Containers", "Library/Logs",
];
/// Relative to $HOME: whole trees the agent depends on.
const PROTECTED_HOME_TREES: &[&str] =
    &[".config/homelab-agent", ".local/share/homelab-agent", ".ssh", "Library/Keychains", ".gnupg"];

fn lexically_clean(p: &Path) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::RootDir => out.push("/"),
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            Component::ParentDir | Component::Prefix(_) => return None,
        }
    }
    Some(out)
}

/// Why `path` may not be deleted, or `None` when it is allowed.
pub fn refusal(path: &Path, home: &Path) -> Option<String> {
    if !path.is_absolute() {
        return Some("path must be absolute".into());
    }
    let Some(clean) = lexically_clean(path) else {
        return Some("'..' is not allowed".into());
    };
    // Resolve the parent (not the leaf) so a symlink leaf is removed, not followed.
    let resolved = match (clean.parent(), clean.file_name()) {
        (Some(parent), Some(name)) => fs::canonicalize(parent).map_or_else(|_| clean.clone(), |p| p.join(name)),
        _ => clean.clone(),
    };
    for cand in [&clean, &resolved] {
        if PROTECTED_EXACT.iter().any(|p| cand == Path::new(p)) {
            return Some(format!("protected system location: {}", cand.display()));
        }
        if PROTECTED_TREES.iter().any(|p| cand.starts_with(p)) {
            return Some(format!("inside protected system tree: {}", cand.display()));
        }
        if PROTECTED_HOME.iter().any(|p| cand == &home.join(p)) {
            return Some(format!("protected home folder: {}", cand.display()));
        }
        if PROTECTED_HOME_TREES.iter().any(|p| cand.starts_with(home.join(p))) {
            return Some(format!("protected (agent/credentials): {}", cand.display()));
        }
    }
    // Mount points: removing them would empty a whole volume.
    if let (Ok(m), Some(parent)) = (fs::symlink_metadata(&resolved), resolved.parent())
        && m.is_dir()
        && fs::metadata(parent).is_ok_and(|pm| pm.dev() != m.dev())
    {
        return Some("refusing to remove a mount point".into());
    }
    None
}

fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

/// Mount root containing `path` (walk up until the device changes).
fn mount_root(path: &Path) -> Option<PathBuf> {
    let dev = fs::symlink_metadata(path).ok()?.dev();
    let mut cur = path.to_path_buf();
    while let Some(parent) = cur.parent() {
        if fs::metadata(parent).ok()?.dev() != dev {
            return Some(cur);
        }
        cur = parent.to_path_buf();
    }
    Some(cur)
}

fn unique_target(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if fs::symlink_metadata(&first).is_err() {
        return first;
    }
    let stamp = disk::now_secs();
    (1..1000)
        .map(|i| dir.join(format!("{name} {stamp}-{i}")))
        .find(|p| fs::symlink_metadata(p).is_err())
        .unwrap_or_else(|| dir.join(format!("{name} {stamp}-x")))
}

fn percent_encode(p: &Path) -> String {
    let mut out = String::new();
    for b in p.to_string_lossy().bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn trash_one(path: &Path, platform: Platform, home: &Path) -> Result<(), String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("no file name")?;
    let home_dev = fs::metadata(home).map(|m| m.dev()).ok();
    let path_dev = fs::symlink_metadata(path).map_err(|e| e.to_string())?.dev();
    let same_volume = home_dev == Some(path_dev);
    match platform {
        Platform::Macos => {
            let dir = if same_volume {
                home.join(".Trash")
            } else {
                mount_root(path).ok_or("cannot find volume")?.join(".Trashes").join(uid().to_string())
            };
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let target = unique_target(&dir, &name);
            fs::rename(path, &target).map_err(|e| e.to_string())
        }
        Platform::Linux => {
            let base = if same_volume {
                home.join(".local/share/Trash")
            } else {
                mount_root(path).ok_or("cannot find mount")?.join(format!(".Trash-{}", uid()))
            };
            let (files, info) = (base.join("files"), base.join("info"));
            fs::create_dir_all(&files).map_err(|e| e.to_string())?;
            fs::create_dir_all(&info).map_err(|e| e.to_string())?;
            let target = unique_target(&files, &name);
            let tname = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name);
            let date = String::from_utf8_lossy(
                &std::process::Command::new("date")
                    .arg("+%Y-%m-%dT%H:%M:%S")
                    .output()
                    .map(|o| o.stdout)
                    .unwrap_or_default(),
            )
            .trim()
            .to_owned();
            let info_body = format!("[Trash Info]\nPath={}\nDeletionDate={date}\n", percent_encode(path));
            fs::write(info.join(format!("{tname}.trashinfo")), info_body).map_err(|e| e.to_string())?;
            fs::rename(path, &target).map_err(|e| {
                let _ = fs::remove_file(info.join(format!("{tname}.trashinfo")));
                e.to_string()
            })
        }
    }
}

fn delete_one(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if meta.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) }.map_err(|e| e.to_string())
}

/// Deletes/trashes each path; blocking (run on a blocking thread).
pub fn remove(paths: &[String], to_trash: bool, platform: Platform, home: &Path) -> (u64, Vec<DeleteResult>) {
    let mut freed = 0;
    let mut out = Vec::with_capacity(paths.len());
    for raw in paths {
        let path = PathBuf::from(raw);
        let fail = |e: String| DeleteResult { path: raw.clone(), ok: false, size_bytes: 0, error: Some(e) };
        if let Some(why) = refusal(&path, home) {
            out.push(fail(why));
            continue;
        }
        if fs::symlink_metadata(&path).is_err() {
            out.push(fail("not found".into()));
            continue;
        }
        let size = disk::measure(&path);
        let res = if to_trash { trash_one(&path, platform, home) } else { delete_one(&path) };
        match res {
            Ok(()) => {
                freed += size;
                disk::Store::global().forget(&path, size);
                out.push(DeleteResult { path: raw.clone(), ok: true, size_bytes: size, error: None });
            }
            Err(e) => out.push(fail(e)),
        }
    }
    (freed, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusal_should_block_home_itself() {
        assert!(refusal(Path::new("/Users/x"), Path::new("/Users/x")).is_some());
    }

    #[test]
    fn refusal_should_block_parent_dir_traversal() {
        assert!(refusal(Path::new("/Users/x/Downloads/../../etc"), Path::new("/Users/x")).is_some());
    }

    #[test]
    fn refusal_should_block_system_trees() {
        assert!(refusal(Path::new("/usr/bin/ls"), Path::new("/Users/x")).is_some());
    }

    #[test]
    fn refusal_should_block_agent_token_dir() {
        assert!(refusal(Path::new("/Users/x/.config/homelab-agent/token"), Path::new("/Users/x")).is_some());
    }

    #[test]
    fn refusal_should_allow_cache_contents() {
        assert!(refusal(Path::new("/Users/x/Library/Caches/com.foo"), Path::new("/Users/x")).is_none());
    }

    #[test]
    fn percent_encode_should_escape_spaces() {
        assert_eq!(percent_encode(Path::new("/a b")), "/a%20b");
    }

    #[test]
    fn delete_mode_should_remove_file_and_report_size() {
        let dir = std::env::temp_dir().join(format!("hl-trash-test-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("mkdir");
        let f = dir.join("junk.bin");
        fs::write(&f, vec![1u8; 8192]).expect("write");
        let (freed, res) =
            remove(&[f.to_string_lossy().into_owned()], false, Platform::current(), Path::new("/nonexistent-home"));
        assert!(res[0].ok && freed > 0 && !f.exists());
        let _ = fs::remove_dir_all(dir);
    }
}
