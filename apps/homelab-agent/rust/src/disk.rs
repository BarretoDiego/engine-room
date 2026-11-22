//! Deep disk analysis: parallel scan into an in-memory arena, cached per root.
//!
//! A scan walks one filesystem (never crosses mount points, never follows
//! symlinks) with rayon, recording every directory plus every file ≥ 1 MiB.
//! Smaller files are only aggregated per directory, which keeps memory bounded
//! (≈100 B per dir/large file) even on multi-million-file home folders.

use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use serde::Serialize;

/// Files at or above this size are kept individually.
pub const BIG_FILE: u64 = 1024 * 1024;
const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
const MAX_CACHED_ROOTS: usize = 4;

pub fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// Bytes actually allocated on disk (sparse files / APFS clones aside).
pub fn disk_bytes(meta: &fs::Metadata) -> u64 {
    meta.blocks() * 512
}

// ---------------------------------------------------------------- progress

#[derive(Default)]
pub struct Progress {
    pub files: AtomicU64,
    pub dirs: AtomicU64,
    pub bytes: AtomicU64,
    pub errors: AtomicU64,
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct ProgressView {
    pub files: u64,
    pub dirs: u64,
    pub bytes: u64,
    pub errors: u64,
    pub elapsed_ms: u64,
}

impl Progress {
    fn view(&self, elapsed: Duration) -> ProgressView {
        ProgressView {
            files: self.files.load(Ordering::Relaxed),
            dirs: self.dirs.load(Ordering::Relaxed),
            bytes: self.bytes.load(Ordering::Relaxed),
            errors: self.errors.load(Ordering::Relaxed),
            elapsed_ms: elapsed.as_millis() as u64,
        }
    }
}

// ---------------------------------------------------------------- arena

pub struct DirNode {
    pub name: String,
    pub parent: Option<u32>,
    pub children: Vec<u32>,
    pub big_files: Vec<u32>,
    /// Subtree totals.
    pub size: u64,
    pub files: u64,
    pub dirs: u64,
    pub modified: i64,
    /// Files < BIG_FILE directly in this dir.
    pub small_size: u64,
    pub small_count: u64,
}

pub struct FileRec {
    pub dir: u32,
    pub name: String,
    pub size: u64,
    pub modified: i64,
    pub accessed: i64,
    pub ino: u64,
    pub removed: bool,
}

pub struct ScanResult {
    pub root: PathBuf,
    pub dirs: Vec<DirNode>,
    pub files: Vec<FileRec>,
    pub index: HashMap<PathBuf, u32>,
    pub finished_at: i64,
    /// Duplicate results by (minBytes, limit); dropped whenever the tree changes.
    pub dup_cache: Mutex<HashMap<(u64, usize), DupCell>>,
}

/// Computed at most once per key; concurrent callers wait for the same result.
pub type DupCell = Arc<OnceLock<Arc<DupReport>>>;

/// Parameters both apps request; pre-computed right after each scan.
pub const DEFAULT_DUP_MIN: u64 = 1 << 20;
pub const DEFAULT_DUP_LIMIT: usize = 100;

pub struct DupReport {
    pub groups: Vec<DupGroup>,
    pub hashed: usize,
    pub elapsed_ms: u64,
}

impl ScanResult {
    pub fn dir_path(&self, mut id: u32) -> PathBuf {
        let mut parts = Vec::new();
        while let Some(p) = self.dirs[id as usize].parent {
            parts.push(self.dirs[id as usize].name.as_str());
            id = p;
        }
        let mut path = self.root.clone();
        for part in parts.iter().rev() {
            path.push(part);
        }
        path
    }

    pub fn file_path(&self, f: &FileRec) -> PathBuf {
        self.dir_path(f.dir).join(&f.name)
    }

    fn subtract_up(&mut self, mut id: u32, size: u64, files: u64, dirs: u64) {
        loop {
            let n = &mut self.dirs[id as usize];
            n.size = n.size.saturating_sub(size);
            n.files = n.files.saturating_sub(files);
            n.dirs = n.dirs.saturating_sub(dirs);
            match n.parent {
                Some(p) => id = p,
                None => break,
            }
        }
    }

    /// Reflects a deletion of `path` (of `size` bytes) in the cached tree.
    pub fn forget(&mut self, path: &Path, size: u64) {
        if let Ok(mut c) = self.dup_cache.lock() {
            c.clear();
        }
        if let Some(&id) = self.index.get(path) {
            let (s, f, d) = {
                let n = &self.dirs[id as usize];
                (n.size, n.files, n.dirs + 1)
            };
            if let Some(parent) = self.dirs[id as usize].parent {
                self.dirs[parent as usize].children.retain(|&c| c != id);
                self.subtract_up(parent, s, f, d);
            }
            // Mark files below as removed so file lists skip them.
            let prefix = path.to_path_buf();
            let dead: std::collections::HashSet<u32> =
                self.index.iter().filter(|(p, _)| p.starts_with(&prefix)).map(|(_, &i)| i).collect();
            for f in &mut self.files {
                if dead.contains(&f.dir) {
                    f.removed = true;
                }
            }
            self.index.retain(|p, _| !p.starts_with(&prefix));
            return;
        }
        let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return };
        let Some(&pid) = self.index.get(parent) else { return };
        let name = name.to_string_lossy();
        let found = self.dirs[pid as usize]
            .big_files
            .iter()
            .copied()
            .find(|&fi| self.files[fi as usize].name == name);
        if let Some(fi) = found {
            self.files[fi as usize].removed = true;
            self.dirs[pid as usize].big_files.retain(|&x| x != fi);
            let sz = self.files[fi as usize].size;
            self.subtract_up(pid, sz, 1, 0);
        } else {
            let n = &mut self.dirs[pid as usize];
            n.small_size = n.small_size.saturating_sub(size);
            n.small_count = n.small_count.saturating_sub(1);
            self.subtract_up(pid, size, 1, 0);
        }
    }
}

// ---------------------------------------------------------------- walk

struct Built {
    name: String,
    size: u64,
    files: u64,
    dirs: u64,
    modified: i64,
    small_size: u64,
    small_count: u64,
    big: Vec<(String, u64, i64, i64, u64)>,
    children: Vec<Built>,
}

fn walk(path: &Path, name: String, dev: u64, modified: i64, progress: &Progress) -> Built {
    let mut node = Built {
        name,
        size: 0,
        files: 0,
        dirs: 0,
        modified,
        small_size: 0,
        small_count: 0,
        big: Vec::new(),
        children: Vec::new(),
    };
    let mut subdirs: Vec<(PathBuf, String, i64)> = Vec::new();
    match fs::read_dir(path) {
        Err(_) => {
            progress.errors.fetch_add(1, Ordering::Relaxed);
        }
        Ok(rd) => {
            for entry in rd.flatten() {
                let Ok(meta) = entry.metadata() else {
                    progress.errors.fetch_add(1, Ordering::Relaxed);
                    continue;
                };
                let ft = meta.file_type();
                let entry_name = entry.file_name().to_string_lossy().into_owned();
                if ft.is_dir() {
                    if meta.dev() == dev {
                        subdirs.push((entry.path(), entry_name, meta.mtime()));
                    }
                    continue;
                }
                if ft.is_symlink() {
                    continue;
                }
                let sz = disk_bytes(&meta);
                node.files += 1;
                node.size += sz;
                progress.files.fetch_add(1, Ordering::Relaxed);
                progress.bytes.fetch_add(sz, Ordering::Relaxed);
                if sz >= BIG_FILE {
                    node.big.push((entry_name, sz, meta.mtime(), meta.atime(), meta.ino()));
                } else {
                    node.small_size += sz;
                    node.small_count += 1;
                }
            }
        }
    }
    progress.dirs.fetch_add(1, Ordering::Relaxed);
    node.children = subdirs.into_par_iter().map(|(p, n, m)| walk(&p, n, dev, m, progress)).collect();
    for c in &node.children {
        node.size += c.size;
        node.files += c.files;
        node.dirs += c.dirs + 1;
    }
    node
}

fn flatten(root: PathBuf, built: Built) -> ScanResult {
    let mut res = ScanResult {
        root: root.clone(),
        dirs: Vec::new(),
        files: Vec::new(),
        index: HashMap::new(),
        finished_at: now_secs(),
        dup_cache: Mutex::new(HashMap::new()),
    };
    // Iterative DFS: (node, parent id, path)
    let mut stack: Vec<(Built, Option<u32>, PathBuf)> = vec![(built, None, root)];
    while let Some((b, parent, path)) = stack.pop() {
        let id = res.dirs.len() as u32;
        let mut big_ids = Vec::with_capacity(b.big.len());
        for (name, size, modified, accessed, ino) in b.big {
            big_ids.push(res.files.len() as u32);
            res.files.push(FileRec { dir: id, name, size, modified, accessed, ino, removed: false });
        }
        res.dirs.push(DirNode {
            name: b.name,
            parent,
            children: Vec::with_capacity(b.children.len()),
            big_files: big_ids,
            size: b.size,
            files: b.files,
            dirs: b.dirs,
            modified: b.modified,
            small_size: b.small_size,
            small_count: b.small_count,
        });
        if let Some(p) = parent {
            res.dirs[p as usize].children.push(id);
        }
        res.index.insert(path.clone(), id);
        for c in b.children {
            let cp = path.join(&c.name);
            stack.push((c, Some(id), cp));
        }
    }
    res
}

/// Shared pool: IO-bound, so more threads than cores helps on SSDs.
fn pool() -> &'static rayon::ThreadPool {
    static POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| {
        let n = std::thread::available_parallelism().map_or(4, |n| n.get());
        rayon::ThreadPoolBuilder::new()
            .num_threads((n * 2).clamp(4, 16))
            .thread_name(|i| format!("scan-{i}"))
            .build()
            .unwrap_or_else(|_| rayon::ThreadPoolBuilder::new().build().unwrap_or_else(|e| panic!("rayon pool: {e}")))
    })
}

/// Total allocated size of `path` (file or tree), staying on its filesystem.
pub fn measure(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else { return 0 };
    if !meta.is_dir() {
        return disk_bytes(&meta);
    }
    let progress = Progress::default();
    pool().install(|| walk(path, String::new(), meta.dev(), meta.mtime(), &progress)).size
}

// ---------------------------------------------------------------- cache / jobs

pub enum JobState {
    Scanning { progress: Arc<Progress>, started: Instant },
    Done { result: Arc<RwLock<ScanResult>>, elapsed: Duration, errors: u64 },
    Failed { error: String },
}

#[derive(Default)]
pub struct Store {
    jobs: Mutex<HashMap<PathBuf, (JobState, Instant)>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub ok: bool,
    pub root: String,
    pub status: &'static str,
    pub progress: ProgressView,
    pub finished_at: Option<i64>,
    pub error: Option<String>,
}

impl Store {
    pub fn global() -> &'static Store {
        static S: OnceLock<Store> = OnceLock::new();
        S.get_or_init(Store::default)
    }

    fn status_of(root: &Path, st: &JobState) -> ScanStatus {
        let root = root.to_string_lossy().into_owned();
        match st {
            JobState::Scanning { progress, started } => ScanStatus {
                ok: true,
                root,
                status: "scanning",
                progress: progress.view(started.elapsed()),
                finished_at: None,
                error: None,
            },
            JobState::Done { result, elapsed, errors } => {
                let (n, fin) = result
                    .read()
                    .map(|r| {
                        let d = &r.dirs[0];
                        ((d.files, d.dirs, d.size), r.finished_at)
                    })
                    .unwrap_or(((0, 0, 0), 0));
                ScanStatus {
                    ok: true,
                    root,
                    status: "done",
                    progress: ProgressView {
                        files: n.0,
                        dirs: n.1,
                        bytes: n.2,
                        errors: *errors,
                        elapsed_ms: elapsed.as_millis() as u64,
                    },
                    finished_at: Some(fin),
                    error: None,
                }
            }
            JobState::Failed { error } => ScanStatus {
                ok: true,
                root,
                status: "error",
                progress: Progress::default().view(Duration::ZERO),
                finished_at: None,
                error: Some(error.clone()),
            },
        }
    }

    /// Starts or reuses a scan of `root`, returning its current status.
    pub fn scan(&'static self, root: PathBuf, refresh: bool) -> ScanStatus {
        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        jobs.retain(|_, (st, at)| matches!(st, JobState::Scanning { .. }) || at.elapsed() < CACHE_TTL);
        if let Some((st, _)) = jobs.get(&root) {
            let busy = matches!(st, JobState::Scanning { .. });
            if busy || !refresh {
                return Self::status_of(&root, st);
            }
        }
        if jobs.len() >= MAX_CACHED_ROOTS
            && let Some(oldest) = jobs
                .iter()
                .filter(|(_, (st, _))| !matches!(st, JobState::Scanning { .. }))
                .min_by_key(|(_, (_, at))| *at)
                .map(|(k, _)| k.clone())
        {
            jobs.remove(&oldest);
        }
        let progress = Arc::new(Progress::default());
        let started = Instant::now();
        jobs.insert(root.clone(), (JobState::Scanning { progress: Arc::clone(&progress), started }, started));
        let status = Self::status_of(&root, &jobs[&root].0);
        drop(jobs);

        std::thread::spawn(move || {
            let outcome = match fs::symlink_metadata(&root) {
                Ok(m) if m.is_dir() => {
                    let built = pool().install(|| walk(&root, String::new(), m.dev(), m.mtime(), &progress));
                    let result = Arc::new(RwLock::new(flatten(root.clone(), built)));
                    let warm = Arc::clone(&result);
                    // Pre-compute the default duplicate search so the tab opens instantly.
                    std::thread::spawn(move || {
                        let _ = duplicates_cached(&warm, DEFAULT_DUP_MIN, DEFAULT_DUP_LIMIT);
                    });
                    JobState::Done {
                        result,
                        elapsed: started.elapsed(),
                        errors: progress.errors.load(Ordering::Relaxed),
                    }
                }
                Ok(_) => JobState::Failed { error: "not a directory".into() },
                Err(e) => JobState::Failed { error: e.to_string() },
            };
            let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
            jobs.insert(root, (outcome, Instant::now()));
        });
        status
    }

    pub fn result(&self, root: &Path) -> Option<Arc<RwLock<ScanResult>>> {
        let jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        match jobs.get(root) {
            Some((JobState::Done { result, .. }, _)) => Some(Arc::clone(result)),
            _ => None,
        }
    }

    /// Updates every cached scan that contains `path`.
    pub fn forget(&self, path: &Path, size: u64) {
        let results: Vec<_> = {
            let jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
            jobs.iter()
                .filter(|(root, _)| path.starts_with(root) && path != root.as_path())
                .filter_map(|(_, (st, _))| match st {
                    JobState::Done { result, .. } => Some(Arc::clone(result)),
                    _ => None,
                })
                .collect()
        };
        for r in results {
            if let Ok(mut w) = r.write() {
                w.forget(path, size);
            }
        }
    }
}

// ---------------------------------------------------------------- queries

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeRow {
    pub name: String,
    pub path: Option<String>,
    pub kind: &'static str,
    pub size_bytes: u64,
    pub files: u64,
    pub dirs: u64,
    pub modified: Option<i64>,
    pub share: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeView {
    pub ok: bool,
    pub root: String,
    pub path: String,
    pub parent: Option<String>,
    pub size_bytes: u64,
    pub files: u64,
    pub dirs: u64,
    pub modified: i64,
    pub children: Vec<TreeRow>,
}

pub fn tree(r: &ScanResult, path: &Path, limit: usize) -> Option<TreeView> {
    let &id = r.index.get(path)?;
    let n = &r.dirs[id as usize];
    let total = n.size.max(1) as f64;
    let mut rows: Vec<TreeRow> = Vec::with_capacity(n.children.len() + n.big_files.len());
    for &c in &n.children {
        let d = &r.dirs[c as usize];
        rows.push(TreeRow {
            name: d.name.clone(),
            path: Some(path.join(&d.name).to_string_lossy().into_owned()),
            kind: "dir",
            size_bytes: d.size,
            files: d.files,
            dirs: d.dirs,
            modified: Some(d.modified),
            share: d.size as f64 / total,
        });
    }
    for &fi in &n.big_files {
        let f = &r.files[fi as usize];
        rows.push(TreeRow {
            name: f.name.clone(),
            path: Some(path.join(&f.name).to_string_lossy().into_owned()),
            kind: "file",
            size_bytes: f.size,
            files: 1,
            dirs: 0,
            modified: Some(f.modified),
            share: f.size as f64 / total,
        });
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r.size_bytes));
    let (mut other_size, mut other_files) = (n.small_size, n.small_count);
    if rows.len() > limit {
        for extra in rows.drain(limit..) {
            other_size += extra.size_bytes;
            other_files += extra.files;
        }
    }
    if other_files > 0 {
        rows.push(TreeRow {
            name: format!("({other_files} arquivos menores)"),
            path: None,
            kind: "other",
            size_bytes: other_size,
            files: other_files,
            dirs: 0,
            modified: None,
            share: other_size as f64 / total,
        });
    }
    Some(TreeView {
        ok: true,
        root: r.root.to_string_lossy().into_owned(),
        path: path.to_string_lossy().into_owned(),
        parent: n.parent.map(|p| r.dir_path(p).to_string_lossy().into_owned()),
        size_bytes: n.size,
        files: n.files,
        dirs: n.dirs,
        modified: n.modified,
        children: rows,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRow {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub modified: i64,
    pub accessed: i64,
    pub ext: String,
}

fn file_row(r: &ScanResult, f: &FileRec) -> FileRow {
    FileRow {
        path: r.file_path(f).to_string_lossy().into_owned(),
        ext: Path::new(&f.name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default(),
        name: f.name.clone(),
        size_bytes: f.size,
        modified: f.modified,
        accessed: f.accessed,
    }
}

pub fn large_files(r: &ScanResult, min: u64, limit: usize) -> Vec<FileRow> {
    let mut v: Vec<&FileRec> = r.files.iter().filter(|f| !f.removed && f.size >= min).collect();
    v.sort_unstable_by_key(|f| std::cmp::Reverse(f.size));
    v.into_iter().take(limit).map(|f| file_row(r, f)).collect()
}

pub fn old_files(r: &ScanResult, days: u64, min: u64, limit: usize) -> Vec<FileRow> {
    let cutoff = now_secs() - (days as i64) * 86_400;
    let mut v: Vec<&FileRec> =
        r.files.iter().filter(|f| !f.removed && f.size >= min && f.modified.max(f.accessed) < cutoff).collect();
    v.sort_unstable_by_key(|f| std::cmp::Reverse(f.size));
    v.into_iter().take(limit).map(|f| file_row(r, f)).collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[derive(Clone)]
pub struct DupFile {
    pub path: String,
    pub modified: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[derive(Clone)]
pub struct DupGroup {
    pub hash: String,
    pub size_bytes: u64,
    pub count: usize,
    pub wasted_bytes: u64,
    /// false when confirmed by sampling (files > 64 MiB), not a full read.
    pub verified: bool,
    pub files: Vec<DupFile>,
}

/// Files above this are confirmed by sampling instead of a full read.
pub const SAMPLE_ABOVE: u64 = 64 << 20;
const SAMPLE: usize = 4 << 20;

enum HashMode {
    Head,
    Full,
    /// Head, middle and tail samples plus the length.
    Sampled,
}

fn hash_file(path: &Path, mode: HashMode) -> Option<blake3::Hash> {
    use std::io::{Seek, SeekFrom};
    let mut f = fs::File::open(path).ok()?;
    let mut h = blake3::Hasher::new();
    match mode {
        HashMode::Head => {
            let mut buf = vec![0u8; 64 * 1024];
            let n = f.read(&mut buf).ok()?;
            h.update(&buf[..n]);
        }
        HashMode::Full => {
            h.update_reader(&mut f).ok()?;
        }
        HashMode::Sampled => {
            let len = f.metadata().ok()?.len();
            h.update(&len.to_le_bytes());
            let mut buf = vec![0u8; SAMPLE];
            for pos in [0, len / 2, len.saturating_sub(SAMPLE as u64)] {
                f.seek(SeekFrom::Start(pos)).ok()?;
                let n = f.read(&mut buf).ok()?;
                h.update(&buf[..n]);
            }
        }
    }
    Some(h.finalize())
}

type SizeBucket = (u64, Vec<(PathBuf, i64, u64)>);

/// Cached duplicate search. Candidates are copied under a short read lock and
/// hashed without it, so deletions are never blocked by a long hash run.
pub fn duplicates_cached(result: &RwLock<ScanResult>, min: u64, limit: usize) -> Option<Arc<DupReport>> {
    let key = (min, limit);
    let cell: DupCell = {
        let r = result.read().ok()?;
        let mut cache = r.dup_cache.lock().ok()?;
        Arc::clone(cache.entry(key).or_default())
    };
    let report = cell.get_or_init(|| {
        let started = Instant::now();
        let candidates = result.read().map(|r| dup_candidates(&r, min)).unwrap_or_default();
        let (groups, hashed) = hash_candidates(candidates, limit);
        Arc::new(DupReport { groups, hashed, elapsed_ms: started.elapsed().as_millis() as u64 })
    });
    Some(Arc::clone(report))
}

/// Same-size groups (hard links collapsed) worth hashing.
fn dup_candidates(r: &ScanResult, min: u64) -> Vec<SizeBucket> {
    let mut by_size: HashMap<u64, Vec<(PathBuf, i64, u64)>> = HashMap::new();
    for f in r.files.iter().filter(|f| !f.removed && f.size >= min.max(BIG_FILE)) {
        by_size.entry(f.size).or_default().push((r.file_path(f), f.modified, f.ino));
    }
    by_size
        .into_iter()
        .filter_map(|(size, mut v)| {
            v.sort_by_key(|x| x.2);
            v.dedup_by_key(|x| x.2);
            (v.len() > 1).then_some((size, v))
        })
        .collect()
}

/// Returns (groups, files hashed).
#[cfg(test)]
pub fn duplicates(r: &ScanResult, min: u64, limit: usize) -> (Vec<DupGroup>, usize) {
    hash_candidates(dup_candidates(r, min), limit)
}

fn hash_candidates(candidates: Vec<SizeBucket>, limit: usize) -> (Vec<DupGroup>, usize) {
    let hashed = AtomicU64::new(0);
    let mut groups: Vec<DupGroup> = pool().install(|| {
        candidates
            .into_par_iter()
            .flat_map_iter(|(size, files)| {
                let mut stage: HashMap<[u8; 32], Vec<(PathBuf, i64)>> = HashMap::new();
                for (p, m, _) in files {
                    if let Some(h) = hash_file(&p, HashMode::Head) {
                        hashed.fetch_add(1, Ordering::Relaxed);
                        stage.entry(*h.as_bytes()).or_default().push((p, m));
                    }
                }
                let mut out = Vec::new();
                for (_, same_head) in stage.into_iter().filter(|(_, v)| v.len() > 1) {
                    let mut full: HashMap<[u8; 32], Vec<(PathBuf, i64)>> = HashMap::new();
                    for (p, m) in same_head {
                        let h = if size > SAMPLE_ABOVE { hash_file(&p, HashMode::Sampled) } else { hash_file(&p, HashMode::Full) };
                        if let Some(h) = h {
                            full.entry(*h.as_bytes()).or_default().push((p, m));
                        }
                    }
                    for (h, mut v) in full.into_iter().filter(|(_, v)| v.len() > 1) {
                        v.sort_by_key(|x| std::cmp::Reverse(x.1));
                        out.push(DupGroup {
                            hash: format!("b3:{}", &blake3::Hash::from_bytes(h).to_hex()[..16]),
                            size_bytes: size,
                            count: v.len(),
                            wasted_bytes: size * (v.len() as u64 - 1),
                            verified: size <= SAMPLE_ABOVE,
                            files: v
                                .into_iter()
                                .map(|(p, m)| DupFile { path: p.to_string_lossy().into_owned(), modified: m })
                                .collect(),
                        });
                    }
                }
                out
            })
            .collect()
    });
    groups.sort_by_key(|g| std::cmp::Reverse(g.wasted_bytes));
    groups.truncate(limit);
    (groups, hashed.load(Ordering::Relaxed) as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(tag: &str) -> (PathBuf, ScanResult) {
        let dir = std::env::temp_dir().join(format!("hl-disk-test-{}-{tag}", std::process::id()));
        fs::create_dir_all(dir.join("a/b")).expect("mkdir");
        fs::write(dir.join("a/big1.bin"), vec![7u8; 2 * 1024 * 1024]).expect("write");
        fs::write(dir.join("a/b/big2.bin"), vec![7u8; 2 * 1024 * 1024]).expect("write");
        fs::write(dir.join("a/b/other.bin"), vec![9u8; 2 * 1024 * 1024]).expect("write");
        fs::write(dir.join("small.txt"), b"hello").expect("write");
        let meta = fs::metadata(&dir).expect("meta");
        let p = Progress::default();
        let built = walk(&dir, String::new(), meta.dev(), meta.mtime(), &p);
        let res = flatten(dir.clone(), built);
        (dir, res)
    }

    #[test]
    fn scan_should_total_all_files_in_root() {
        let (dir, r) = fixture("scan_should_total_all_files_in_root");
        assert_eq!(r.dirs[0].files, 4);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn tree_should_sort_children_by_size_and_fold_small_files() {
        let (dir, r) = fixture("tree_should_sort_children_by_size_and_fold_small_files");
        let t = tree(&r, &dir, 10).expect("tree");
        let kinds: Vec<&str> = t.children.iter().map(|c| c.kind).collect();
        assert_eq!(kinds, vec!["dir", "other"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn duplicates_should_group_identical_content_only() {
        let (dir, r) = fixture("duplicates_should_group_identical_content_only");
        let (groups, _) = duplicates(&r, BIG_FILE, 10);
        assert_eq!(groups.iter().map(|g| g.count).collect::<Vec<_>>(), vec![2]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn duplicates_cached_should_reuse_result_until_tree_changes() {
        let (dir, r) = fixture("dup_cache");
        let lock = RwLock::new(r);
        let a = duplicates_cached(&lock, BIG_FILE, 10).expect("first");
        let b = duplicates_cached(&lock, BIG_FILE, 10).expect("second");
        assert!(Arc::ptr_eq(&a, &b));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn forget_should_subtract_deleted_dir_from_ancestors() {
        let (dir, mut r) = fixture("forget_should_subtract_deleted_dir_from_ancestors");
        let before = r.dirs[0].size;
        let b = dir.join("a/b");
        let removed = r.dirs[r.index[&b] as usize].size;
        r.forget(&b, removed);
        assert_eq!(r.dirs[0].size, before - removed);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn forget_should_hide_deleted_big_file_from_large_list() {
        let (dir, mut r) = fixture("forget_should_hide_deleted_big_file_from_large_list");
        let f = dir.join("a/big1.bin");
        r.forget(&f, 0);
        assert!(large_files(&r, BIG_FILE, 10).iter().all(|row| row.name != "big1.bin"));
        let _ = fs::remove_dir_all(dir);
    }
}
