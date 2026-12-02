use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::RecvTimeoutError,
        Arc, LazyLock, Mutex, RwLock,
    },
    time::{Duration, Instant},
};

#[cfg(target_os = "linux")]
use notify::RecommendedWatcher;

use axum::{
    extract::{Query, State},
    response::{IntoResponse, Response},
};
use notify::{
    event::{Event as NotifyEvent, EventKind, ModifyKind, RenameMode},
    Error as NotifyError, RecursiveMode, Watcher,
};
use serde::Serialize;
use tokio::sync::broadcast;
use tracing::{error, info};

use crate::{
    file_service::{
        error::{error_response, FileError},
        http::service,
        service::FileService,
        types::WatchQuery,
    },
    AppState,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchEvent {
    kind: &'static str,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    old_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchErrorEvent {
    kind: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

fn relative_watch_path(root: &Path, path: &str) -> Result<PathBuf, FileError> {
    let relative = FileService::relative_path(path)?;
    let full = root.join(&relative);
    let metadata = std::fs::symlink_metadata(&full).ok();
    if matches!(metadata, Some(ref m) if m.file_type().is_symlink()) {
        return Err(FileError::invalid_path(path));
    }
    if !full.starts_with(root) {
        return Err(FileError::invalid_path(path));
    }
    Ok(relative)
}

fn relative_event_path(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let relative = relative
        .strip_prefix(std::path::MAIN_SEPARATOR_STR)
        .unwrap_or(relative);
    let relative = relative.to_string_lossy();
    if relative.is_empty() {
        return Some(String::new());
    }
    Some(relative.replace('\\', "/"))
}

/// A single filesystem change mapped to a client payload kind.
#[derive(Debug, Clone, PartialEq)]
struct WatchEntry {
    kind: &'static str,
    path: String,
    old_path: Option<String>,
}

/// Paths whose events carry no information for clients and are dropped
/// outright. VS Code, for example, rewrites its `vscode.lock`
/// workspace-storage heartbeat about once per second, which would
/// otherwise stream a modify event on every rewrite.
fn is_ignored_watch_path(path: &str) -> bool {
    path.ends_with(".lock")
}

/// Directory names whose contents are build artifacts or dependency caches.
/// Their churn would flood the OS watcher — on macOS, fseventsd matches
/// every volume event against every registered path, so observing a `cargo
/// build` through a `target` directory keeps it busy at high CPU — while no
/// client needs live updates inside them. Applied by name at any depth, and
/// to descendants only: a directory requested explicitly as the watch root
/// is still observed.
const PRUNED_DIR_NAMES: &[&str] = &[
    "node_modules/",
    "target/",
    "dist/",
    ".next/",
    ".nuxt/",
    ".turbo/",
    "*cache/",
    ".pnpm-store/",
    "coverage/",
    "__pycache__/",
    "site-packages/",
    "pnpm/store/",
];

/// Extra directory names pruned at runtime (e.g. the parent directory of the
/// `--log` file so that log writes do not flood the file watcher).
static EXTRA_PRUNED_DIR_NAMES: LazyLock<RwLock<Vec<String>>> =
    LazyLock::new(|| RwLock::new(Vec::new()));

/// Register an additional directory name to prune from file-watch events.
/// Has no effect if the name is already present.
pub fn add_pruned_dir_name(name: String) {
    let mut dirs = EXTRA_PRUNED_DIR_NAMES.write().unwrap();
    if !dirs.contains(&name) {
        dirs.push(name);
    }
}

/// Matches a name against a glob pattern supporting `*` (any chars), `?` (single char),
/// and `[abc]` (character class). The pattern's trailing `/` is ignored since this
/// function only matches single path components.
fn glob_match(pattern: &str, name: &str) -> bool {
    // Strip trailing '/' — it only signals "directory" at the event-path level
    let pattern = pattern.strip_suffix('/').unwrap_or(pattern);
    glob_match_inner(pattern.as_bytes(), name.as_bytes())
}

fn glob_match_inner(pattern: &[u8], name: &[u8]) -> bool {
    let mut pi = 0;
    let mut ni = 0;
    // Backtrack points for '*'
    let mut star_pi: Option<usize> = None;
    let mut star_ni: Option<usize> = None;

    while ni < name.len() {
        if pi < pattern.len() && pattern[pi] == b'[' {
            // Character class
            let start = pi + 1;
            let mut end = start;
            let mut negate = false;
            if end < pattern.len() && pattern[end] == b'^' {
                negate = true;
                end += 1;
            }
            // Find closing ']'
            while end < pattern.len() && pattern[end] != b']' {
                end += 1;
            }
            if end >= pattern.len() {
                return false; // malformed pattern
            }
            let chars = &pattern[start..end];
            let ch = name[ni];
            let mut matched = false;
            let mut ci = 0;
            while ci < chars.len() {
                if ci + 2 < chars.len() && chars[ci + 1] == b'-' {
                    // Range: a-z
                    if ch >= chars[ci] && ch <= chars[ci + 2] {
                        matched = true;
                    }
                    ci += 3;
                } else if chars[ci] == ch {
                    matched = true;
                    ci += 1;
                } else {
                    ci += 1;
                }
            }
            if negate {
                matched = !matched;
            }
            if !matched {
                // Try backtrack to last '*'
                if let (Some(sp), Some(sn)) = (star_pi, star_ni) {
                    pi = sp;
                    ni = sn + 1;
                    star_ni = Some(ni);
                    continue;
                }
                return false;
            }
            pi = end + 1;
            ni += 1;
        } else if pi < pattern.len() && pattern[pi] == b'*' {
            // Star: record backtrack point
            star_pi = Some(pi);
            star_ni = Some(ni);
            pi += 1;
        } else if pi < pattern.len() && (pattern[pi] == b'?' || pattern[pi] == name[ni]) {
            pi += 1;
            ni += 1;
        } else if let (Some(sp), Some(sn)) = (star_pi, star_ni) {
            // Mismatch — backtrack to last '*'
            pi = sp;
            ni = sn + 1;
            star_ni = Some(ni);
        } else {
            return false;
        }
    }
    // Consume trailing '*'s in pattern
    while pi < pattern.len() && pattern[pi] == b'*' {
        pi += 1;
    }
    pi == pattern.len()
}

/// Whether a workspace-relative event path lies inside a pruned subtree.
/// The watch is registered recursively at the requested root, so on macOS
/// events still arrive for pruned directories; they are dropped here,
/// before the debouncer, so they never reach clients.
///
/// Patterns support glob wildcards: `*` matches any chars, `?` matches one char,
/// `[abc]` matches a character class. A trailing `/` means the pattern only matches
/// directory names. Multi-segment patterns like `pnpm/store/` match anywhere in the path.
fn is_pruned_event_path(relative: &str) -> bool {
    let extra = EXTRA_PRUNED_DIR_NAMES.read().unwrap();
    let patterns: Vec<&str> = PRUNED_DIR_NAMES
        .iter()
        .copied()
        .chain(extra.iter().map(String::as_str))
        .collect();

    for pattern in &patterns {
        // Strip trailing '/' — it only signals "directory" at the event-path level
        let pattern_no_slash = pattern.strip_suffix('/').unwrap_or(pattern);

        if pattern_no_slash.contains('/') {
            // Multi-segment pattern: match against consecutive components in the path
            // e.g. "pnpm/store" matches "foo/pnpm/store/bar.txt"
            let segments: Vec<&str> = pattern_no_slash.split('/').collect();
            let path_parts: Vec<&str> = relative.split('/').collect();

            if segments.len() > path_parts.len() {
                continue;
            }

            // Check each possible starting position
            for start in 0..=path_parts.len() - segments.len() {
                let window = &path_parts[start..start + segments.len()];
                if segments
                    .iter()
                    .zip(window.iter())
                    .all(|(pat, part)| glob_match(pat, part))
                {
                    return true;
                }
            }
        } else {
            // Single-segment pattern: check every ancestor component.
            let path_parts: Vec<&str> = relative.split('/').collect();
            if path_parts
                .iter()
                .any(|component| glob_match(pattern, component))
            {
                return true;
            }
        }
    }
    false
}

/// Whether any ancestor of the workspace-relative path between the root and
/// the path itself is a symbolic link. Symlinked directories are never
/// watched deliberately, so events arriving through them are dropped; the
/// final component is not checked because a symlinked file's events are
/// reported by its parent directory's watch.
fn passes_through_symlink(root: &Path, relative: &str) -> bool {
    let mut current = root.to_path_buf();
    let mut components: Vec<&str> = relative.split('/').collect();
    components.pop();
    for component in components {
        current.push(component);
        if std::fs::symlink_metadata(&current)
            .map(|metadata| metadata.file_type().is_symlink())
            .unwrap_or(false)
        {
            return true;
        }
    }
    false
}

/// Window over which bursts of entries for the same path are coalesced
/// into one: editors emit create/modify/metadata events in rapid
/// succession for a single change.
const WATCH_DEBOUNCE_WINDOW: Duration = Duration::from_millis(150);

/// Coalesces watcher entries per path, keeping only the latest entry for
/// each path within a window. The deadline is set by the first entry of a
/// burst, so a continuously rewritten file cannot defer its own event
/// forever.
#[derive(Default)]
struct WatchDebouncer {
    pending: HashMap<String, (WatchEntry, Instant)>,
}

impl WatchDebouncer {
    /// Records an entry and returns it immediately when it must bypass the
    /// window (state-unknown signals); otherwise `None` and the entry is
    /// held until its deadline.
    fn push(&mut self, entry: WatchEntry, now: Instant) -> Option<WatchEntry> {
        // A resync-required signal means watcher state is unknown; delaying
        // it would leave the client stale for the whole window.
        if entry.kind == "resync-required" {
            return Some(entry);
        }
        let due = match self.pending.get(&entry.path) {
            Some((pending, due)) => {
                // A file that was just created or renamed into place and
                // then written still only tells clients that it came to be;
                // a modify would downgrade that signal.
                if matches!(pending.kind, "create" | "rename") && entry.kind == "modify" {
                    return None;
                }
                *due
            }
            None => now + WATCH_DEBOUNCE_WINDOW,
        };
        self.pending.insert(entry.path.clone(), (entry, due));
        None
    }

    /// The earliest deadline among pending entries.
    fn next_due(&self) -> Option<Instant> {
        self.pending.values().map(|(_, due)| *due).min()
    }

    /// Removes and returns entries whose deadline has passed, ordered by
    /// path so flushes are deterministic.
    fn flush(&mut self, now: Instant) -> Vec<WatchEntry> {
        let mut expired: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, (_, due))| *due <= now)
            .map(|(path, _)| path.clone())
            .collect();
        expired.sort();
        expired
            .into_iter()
            .filter_map(|path| self.pending.remove(&path).map(|(entry, _)| entry))
            .collect()
    }
}

fn watch_payload(entry: &WatchEntry, session_id: Option<String>) -> String {
    serde_json::to_string(&WatchEvent {
        kind: entry.kind,
        path: entry.path.clone(),
        old_path: entry.old_path.clone(),
        session_id,
    })
    .unwrap()
}

fn event_entries(root: &Path, event: &NotifyEvent) -> Vec<WatchEntry> {
    let mut entries = Vec::new();

    // A paired rename reports the old and new path in a single event whose
    // paths are [old, new].
    if matches!(
        &event.kind,
        EventKind::Modify(ModifyKind::Name(RenameMode::Both))
    ) {
        let maybe_old = event
            .paths
            .first()
            .and_then(|path| relative_event_path(root, path));
        let maybe_new = event
            .paths
            .last()
            .and_then(|path| relative_event_path(root, path));
        if let (Some(old_path), Some(new_path)) = (maybe_old, maybe_new) {
            if !is_ignored_watch_path(&old_path)
                && !is_ignored_watch_path(&new_path)
                && !is_pruned_event_path(&old_path)
                && !is_pruned_event_path(&new_path)
            {
                entries.push(WatchEntry {
                    kind: "rename",
                    path: new_path,
                    old_path: Some(old_path),
                });
            }
            return entries;
        }
    }

    // Every other event maps each affected path to its own entry. An
    // unpaired move out of the workspace is a delete of the old path, an
    // unpaired move in is a create of the new one.
    let mut ignored = false;
    for (index, path) in event.paths.iter().enumerate() {
        let Some(relative_path) = relative_event_path(root, path) else {
            continue;
        };
        if is_ignored_watch_path(&relative_path) || is_pruned_event_path(&relative_path) {
            ignored = true;
            continue;
        }
        let kind = match &event.kind {
            EventKind::Create(_) => "create",
            EventKind::Remove(_) => "delete",
            EventKind::Modify(ModifyKind::Name(RenameMode::From)) => "delete",
            EventKind::Modify(ModifyKind::Name(RenameMode::To)) => "create",
            // A rename whose old or new path lies outside the workspace.
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => {
                if index == 0 {
                    "delete"
                } else {
                    "create"
                }
            }
            EventKind::Modify(_) | EventKind::Access(_) => "modify",
            EventKind::Any | EventKind::Other => "resync-required",
        };
        entries.push(WatchEntry {
            kind,
            path: relative_path,
            old_path: None,
        });
    }

    // An event with no mappable path leaves watcher state unknown, so the
    // client is told to resync — unless every path was deliberately
    // ignored (a lock file or pruned directory is not a state change).
    // Rename-kind events may legitimately map no path: an unpaired move
    // across the boundary.
    if entries.is_empty()
        && !ignored
        && !matches!(event.kind, EventKind::Modify(ModifyKind::Name(_)))
    {
        entries.push(WatchEntry {
            kind: "resync-required",
            path: String::new(),
            old_path: None,
        });
    }

    entries
}

/// What the shared worker publishes to subscribers: a normalized entry or
/// a watcher error, both stamped with the subscriber's own session id at
/// the SSE edge.
#[derive(Debug, Clone)]
enum SharedEvent {
    Entry(WatchEntry),
    Error(String),
}

/// Tracks files currently being watched within a watch root.
/// Updated on create/delete/rename events to maintain an accurate
/// inventory of observed files.
#[derive(Debug, Default)]
struct WatchedFiles {
    /// Relative paths of files currently existing within the watch root.
    files: RwLock<HashSet<String>>,
}

/// Tracks directories currently being watched on Linux.
/// Used to manage per-directory watches and skip pruned directories.
#[cfg(target_os = "linux")]
#[derive(Debug)]
struct WatchedDirs {
    /// Absolute paths of directories currently being watched.
    dirs: RwLock<HashSet<PathBuf>>,
}

#[cfg(target_os = "linux")]
impl Default for WatchedDirs {
    fn default() -> Self {
        Self {
            dirs: RwLock::new(HashSet::new()),
        }
    }
}

#[cfg(target_os = "linux")]
impl WatchedDirs {
    fn add(&self, path: PathBuf) {
        self.dirs.write().unwrap().insert(path);
    }

    fn remove(&self, path: &Path) {
        self.dirs.write().unwrap().remove(path);
    }

    fn contains(&self, path: &Path) -> bool {
        self.dirs.read().unwrap().contains(path)
    }

    fn len(&self) -> usize {
        self.dirs.read().unwrap().len()
    }
}

impl WatchedFiles {
    /// Records a file as being watched.
    fn add(&self, path: &str) {
        if !path.is_empty() {
            self.files.write().unwrap().insert(path.to_string());
        }
    }

    /// Removes a file from the watched set.
    fn remove(&self, path: &str) {
        if !path.is_empty() {
            self.files.write().unwrap().remove(path);
        }
    }

    /// Handles a rename: removes the old path and adds the new one.
    fn rename(&self, old_path: &str, new_path: &str) {
        let mut files = self.files.write().unwrap();
        if !old_path.is_empty() {
            files.remove(old_path);
        }
        if !new_path.is_empty() {
            files.insert(new_path.to_string());
        }
    }

    /// Returns a snapshot of all currently watched file paths.
    fn snapshot(&self) -> Vec<String> {
        let files = self.files.read().unwrap();
        let mut result: Vec<String> = files.iter().cloned().collect();
        result.sort();
        result
    }

    /// Returns the number of files currently being watched.
    fn len(&self) -> usize {
        self.files.read().unwrap().len()
    }
}

/// Recursively scans a directory and adds all files to the watched set.
/// Called when a watch is first established to populate the initial inventory.
/// `watch_root` is the directory being scanned; `file_root` is used to compute
/// workspace-relative paths for pruned-path checks.
fn scan_initial_files(watch_root: &Path, file_root: &Path, watched_files: &WatchedFiles) {
    fn scan_dir(dir: &Path, watch_root: &Path, file_root: &Path, watched_files: &WatchedFiles) {
        let entries = match std::fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(err) => {
                error!(dir = %dir.display(), error = %err, "failed to read directory for initial scan");
                return;
            }
        };

        for entry in entries {
            let entry = match entry {
                Ok(e) => e,
                Err(err) => {
                    error!(error = %err, "failed to read directory entry");
                    continue;
                }
            };

            let path = entry.path();
            let metadata = match entry.metadata() {
                Ok(m) => m,
                Err(err) => {
                    error!(path = %path.display(), error = %err, "failed to read metadata");
                    continue;
                }
            };

            // Get relative path from file_root
            let relative = match relative_event_path(file_root, &path) {
                Some(r) => r,
                None => continue,
            };

            // Skip pruned directories and ignored paths
            if is_pruned_event_path(&relative) || is_ignored_watch_path(&relative) {
                continue;
            }

            if metadata.is_dir() {
                // Recurse into subdirectories
                scan_dir(&path, watch_root, file_root, watched_files);
            } else if metadata.is_file() {
                // Track this file
                watched_files.add(&relative);
            }
        }
    }

    scan_dir(watch_root, watch_root, file_root, watched_files);
    info!(root = %watch_root.display(), count = watched_files.len(), "initial file scan complete");
}

/// One native watcher shared by every SSE connection watching the same
/// path. Dropping it signals the worker thread, which then drops the
/// native watcher: filesystem observation stops as soon as the last
/// subscriber leaves.
struct WatchShared {
    entries_tx: broadcast::Sender<SharedEvent>,
    shutdown: Arc<AtomicBool>,
    /// Tracks which files are currently being watched within this root.
    watched_files: Arc<WatchedFiles>,
}

impl Drop for WatchShared {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
    }
}

/// Capacity of the shared event broadcast. A subscriber that falls behind
/// is sent a resync-required signal, so dropping is explicit.
const WATCH_EVENT_CAPACITY: usize = 256;

/// Longest the worker blocks waiting for watcher events before
/// re-checking the shutdown flag.
const WATCH_IDLE_WAKE: Duration = Duration::from_millis(100);

/// Native watchers keyed by canonical watch root, so every connection to
/// the same path shares one native watcher — and, on macOS, one
/// FSEventStream instead of one per connection.
pub struct WatchRegistry {
    inner: Mutex<HashMap<PathBuf, Arc<WatchShared>>>,
}

impl WatchRegistry {
    pub(crate) fn new() -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
        }
    }

    #[cfg(test)]
    pub(crate) fn watch_count(&self) -> usize {
        self.inner.lock().unwrap().len()
    }

    /// Subscribes to the watch for `watch_root`, creating the shared
    /// worker on first use. `root` is the workspace root used to map
    /// events back to relative paths.
    fn acquire(
        self: &Arc<Self>,
        root: PathBuf,
        watch_root: PathBuf,
        path: String,
    ) -> Result<Subscription, FileError> {
        let mut inner = self.inner.lock().unwrap();
        if let Some(shared) = inner.get(&watch_root) {
            return Ok(Subscription {
                rx: Some(shared.entries_tx.subscribe()),
                key: watch_root,
                registry: Arc::clone(self),
            });
        }

        // The notify callback runs on the watcher's event-loop thread; the
        // unbounded std channel means event delivery never blocks on the worker.
        let (event_tx, event_rx) = std::sync::mpsc::channel::<Result<NotifyEvent, NotifyError>>();
        let (entries_tx, _) = broadcast::channel::<SharedEvent>(WATCH_EVENT_CAPACITY);
        let shutdown = Arc::new(AtomicBool::new(false));
        let mut watcher =
            notify::recommended_watcher(move |res: Result<NotifyEvent, NotifyError>| {
                let _ = event_tx.send(res);
            })
            .map_err(|err| {
                error!(
                    "failed to create file watcher for {}: {err}",
                    watch_root.display()
                );
                FileError::new(
                    "internal_error",
                    "The watcher could not be created.",
                    Some(path.clone()),
                )
            })?;

        let watched_files = Arc::new(WatchedFiles::default());
        #[cfg(target_os = "linux")]
        let watched_dirs = Arc::new(WatchedDirs::default());
        let shared = Arc::new(WatchShared {
            entries_tx: entries_tx.clone(),
            shutdown: shutdown.clone(),
            watched_files: Arc::clone(&watched_files),
        });
        // Subscribe before the sender moves into the worker thread.
        let rx = entries_tx.subscribe();
        let worker_registry = Arc::clone(self);
        let worker_key = watch_root.clone();
        let worker_shared = Arc::clone(&shared);
        let worker_watched_files = Arc::clone(&watched_files);
        #[cfg(target_os = "linux")]
        let worker_watched_dirs = Arc::clone(&watched_dirs);
        let worker_file_root = root.clone();
        let worker_watch_root = watch_root.clone();
        // Platform-specific watch registration:
        // - macOS (fseventsd): Use recursive mode - fseventsd handles it efficiently
        // - Linux (inotify): Use non-recursive mode with manual per-directory management
        //   to skip pruned directories at the watch-registration level
        #[cfg(target_os = "linux")]
        {
            info!(
                "registering per-directory file watches at {} (Linux/inotify)",
                watch_root.display()
            );
            register_watches_recursive(&mut watcher, &watch_root, &root, &watched_dirs)?;
            info!(
                "per-directory file watches registered at {} ({} directories)",
                watch_root.display(),
                watched_dirs.len()
            );
        }
        #[cfg(not(target_os = "linux"))]
        {
            // One recursive registration covers the whole subtree and keeps the
            // OS-side path list minimal: on macOS, fseventsd matches every
            // volume event against every path registered with a stream, so a
            // per-directory registration list burns CPU in fseventsd and
            // multiplies it for every concurrent connection.
            info!(
                "registering recursive file watch at {} (macOS/fseventsd)",
                watch_root.display()
            );
            watcher
                .watch(&watch_root, RecursiveMode::Recursive)
                .map_err(|err| {
                    error!(
                        "failed to start file watcher for {}: {err}",
                        watch_root.display()
                    );
                    FileError::new(
                        "internal_error",
                        "The watcher could not be started.",
                        Some(path.clone()),
                    )
                })?;
            info!(
                "recursive file watch registered at {} (macOS/fseventsd)",
                watch_root.display()
            );
        }

        // The worker lives on a dedicated thread and owns the native
        // watcher; it ends when the last subscriber leaves or the watcher
        // fails, and in both cases tears the registry entry down so
        // receivers close, streams end, and clients reconnect instead of
        // waiting on a silent connection.
        std::thread::Builder::new()
            .name("file-watch".to_string())
            .spawn(move || {
                // Scan existing files first to populate the initial watched set.
                scan_initial_files(&worker_watch_root, &worker_file_root, &worker_watched_files);
                #[cfg(target_os = "linux")]
                run_watch_worker(
                    worker_file_root,
                    worker_watch_root,
                    watcher,
                    event_rx,
                    entries_tx,
                    shutdown,
                    worker_watched_files,
                    Some(worker_watched_dirs),
                );
                #[cfg(not(target_os = "linux"))]
                run_watch_worker(
                    worker_file_root,
                    worker_watch_root,
                    watcher,
                    event_rx,
                    entries_tx,
                    shutdown,
                    worker_watched_files,
                    None,
                );
                let mut inner = worker_registry.inner.lock().unwrap();
                if inner
                    .get(&worker_key)
                    .is_some_and(|current| Arc::ptr_eq(current, &worker_shared))
                {
                    inner.remove(&worker_key);
                }
            })
            .map_err(|err| {
                error!(
                    "failed to spawn file watch worker for {}: {err}",
                    watch_root.display()
                );
                FileError::new(
                    "internal_error",
                    "The watcher could not be started.",
                    Some(path),
                )
            })?;

        inner.insert(watch_root.clone(), shared);
        Ok(Subscription {
            rx: Some(rx),
            key: watch_root,
            registry: Arc::clone(self),
        })
    }

    /// Returns a snapshot of all files currently being watched at the
    /// given path, or `None` if no watch is active for that path.
    pub fn watched_files(&self, watch_root: &Path) -> Option<Vec<String>> {
        let inner = self.inner.lock().unwrap();
        inner
            .get(watch_root)
            .map(|shared| shared.watched_files.snapshot())
    }

    /// Returns the total number of files being watched across all roots.
    pub fn total_watched_count(&self) -> usize {
        let inner = self.inner.lock().unwrap();
        inner
            .values()
            .map(|shared| shared.watched_files.len())
            .sum()
    }

    /// Returns the watch roots currently being observed.
    pub fn watch_roots(&self) -> Vec<PathBuf> {
        let inner = self.inner.lock().unwrap();
        inner.keys().cloned().collect()
    }
}

/// One SSE connection's handle on a shared watcher. Dropping it detaches
/// the broadcast receiver and, when it was the last one, reaps the shared
/// watcher so the native watcher stops with the final subscriber.
struct Subscription {
    rx: Option<broadcast::Receiver<SharedEvent>>,
    key: PathBuf,
    registry: Arc<WatchRegistry>,
}

impl Subscription {
    async fn recv(&mut self) -> Result<SharedEvent, broadcast::error::RecvError> {
        self.rx
            .as_mut()
            .expect("receiver is taken only by drop")
            .recv()
            .await
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        // Detach first so receiver_count reflects the subscribers that
        // remain after this one.
        drop(self.rx.take());
        let mut inner = self.registry.inner.lock().unwrap();
        let last = inner
            .get(&self.key)
            .is_some_and(|shared| shared.entries_tx.receiver_count() == 0);
        if last {
            inner.remove(&self.key);
        }
    }
}

/// Recursively registers watches for all non-pruned directories on Linux.
/// Walks the directory tree and adds a watch for each directory that is not
/// in the pruned list.
#[cfg(target_os = "linux")]
fn register_watches_recursive(
    watcher: &mut RecommendedWatcher,
    watch_root: &Path,
    file_root: &Path,
    watched_dirs: &WatchedDirs,
) -> Result<(), FileError> {
    fn walk_dir(
        watcher: &mut RecommendedWatcher,
        dir: &Path,
        watch_root: &Path,
        file_root: &Path,
        watched_dirs: &WatchedDirs,
    ) {
        // Add watch for this directory - if it fails, log and skip
        match watcher.watch(dir, RecursiveMode::NonRecursive) {
            Ok(()) => {
                watched_dirs.add(dir.to_path_buf());
            }
            Err(err) => {
                error!(dir = %dir.display(), error = %err, "failed to watch directory, skipping");
                return;
            }
        }

        // Recurse into subdirectories, skipping pruned ones
        let entries = match std::fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(err) => {
                error!(dir = %dir.display(), error = %err, "failed to read directory for watch registration");
                return;
            }
        };

        for entry in entries {
            let entry = match entry {
                Ok(e) => e,
                Err(err) => {
                    error!(error = %err, "failed to read directory entry");
                    continue;
                }
            };

            let path = entry.path();
            if !path.is_dir() {
                continue;
            }

            // Check if this directory should be pruned
            let relative = match relative_event_path(file_root, &path) {
                Some(r) => r,
                None => continue,
            };

            // Skip pruned directories
            if is_pruned_event_path(&relative) {
                info!(dir = %path.display(), "skipping pruned directory");
                continue;
            }

            // Recurse into this directory
            walk_dir(watcher, &path, watch_root, file_root, watched_dirs);
        }
    }

    walk_dir(watcher, watch_root, watch_root, file_root, watched_dirs);
    Ok(())
}

/// Adds a watch for a newly created directory on Linux, if it's not pruned.
#[cfg(target_os = "linux")]
fn add_watch_for_new_dir(
    watcher: &mut RecommendedWatcher,
    path: &Path,
    file_root: &Path,
    watched_dirs: &WatchedDirs,
) {
    let relative = match relative_event_path(file_root, path) {
        Some(r) => r,
        None => return,
    };

    // Skip if it's in a pruned subtree
    if is_pruned_event_path(&relative) {
        info!(dir = %path.display(), "skipping watch for new pruned directory");
        return;
    }

    // Skip if already watched
    if watched_dirs.contains(path) {
        return;
    }

    match watcher.watch(path, RecursiveMode::NonRecursive) {
        Ok(()) => {
            watched_dirs.add(path.to_path_buf());
            info!(dir = %path.display(), "added watch for new directory");
        }
        Err(err) => {
            error!(dir = %path.display(), error = %err, "failed to add watch for new directory");
        }
    }
}

/// Removes the watch for a deleted directory on Linux.
#[cfg(target_os = "linux")]
fn remove_watch_for_deleted_dir(
    watcher: &mut RecommendedWatcher,
    path: &Path,
    watched_dirs: &WatchedDirs,
) {
    if !watched_dirs.contains(path) {
        return;
    }

    match watcher.unwatch(path) {
        Ok(()) => {
            watched_dirs.remove(path);
            info!(dir = %path.display(), "removed watch for deleted directory");
        }
        Err(err) => {
            // Directory is already gone, just remove from tracking
            watched_dirs.remove(path);
            error!(dir = %path.display(), error = %err, "failed to unwatch deleted directory");
        }
    }
}

/// Debounces and normalizes watcher events for one shared watch root until
/// shutdown is signaled, publishing entries and errors to the broadcast.
/// Also maintains the watched files set by tracking create/delete/rename events.
/// On Linux, also manages per-directory watches dynamically.
fn run_watch_worker(
    // file_root is the configured file service root, used to compute
    // workspace-relative paths for events and pruned-path checks.
    #[cfg(target_os = "linux")] file_root: PathBuf,
    #[cfg(not(target_os = "linux"))] file_root: PathBuf,
    // watch_root is the directory being watched; used to build full paths
    // for filesystem operations (e.g. joining relative paths back to absolutes).
    #[cfg(target_os = "linux")] watch_root: PathBuf,
    #[cfg(not(target_os = "linux"))] watch_root: PathBuf,
    // Owned only to keep the native watcher alive for the thread's
    // lifetime; dropped when the worker exits.
    #[cfg(target_os = "linux")] mut watcher: notify::RecommendedWatcher,
    #[cfg(not(target_os = "linux"))] _watcher: notify::RecommendedWatcher,
    event_rx: std::sync::mpsc::Receiver<Result<NotifyEvent, NotifyError>>,
    entries_tx: broadcast::Sender<SharedEvent>,
    shutdown: Arc<AtomicBool>,
    watched_files: Arc<WatchedFiles>,
    #[cfg(target_os = "linux")] watched_dirs: Option<Arc<WatchedDirs>>,
    #[cfg(not(target_os = "linux"))] _watched_dirs: Option<()>,
) {
    let mut debouncer = WatchDebouncer::default();
    loop {
        if shutdown.load(Ordering::Relaxed) {
            return;
        }
        // Wake for a new watcher event or when the next coalesced entry is
        // due, whichever comes first; the wait is capped so the shutdown
        // flag is honored even while idle.
        let wait = debouncer
            .next_due()
            .map(|due| due.saturating_duration_since(Instant::now()))
            .unwrap_or(WATCH_IDLE_WAKE)
            .min(WATCH_IDLE_WAKE)
            .max(Duration::from_millis(1));
        let message = match event_rx.recv_timeout(wait) {
            Ok(message) => message,
            Err(RecvTimeoutError::Timeout) => {
                for entry in debouncer.flush(Instant::now()) {
                    let _ = entries_tx.send(SharedEvent::Entry(entry));
                }
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => return,
        };

        let mut event = match message {
            Ok(event) => event,
            Err(error) => {
                let _ = entries_tx.send(SharedEvent::Error(error.to_string()));
                continue;
            }
        };

        // Log every path the native watcher reports so we can see which
        // directories generate churn (e.g. node_modules, target).
        for path in &event.paths {
            info!(watch_root = %watch_root.display(), event_path = %path.display(), kind = ?event.kind, "watcher event");
        }

        // The watch is registered recursively at the root, so events also
        // arrive for subtrees that are deliberately not observed: pruned
        // build/dependency directories (dropped in event_entries) and
        // symlinked directories (dropped here, matching the rule that
        // links are never traversal roots).
        event.paths.retain(|path| {
            relative_event_path(&file_root, path)
                .map(|relative| !passes_through_symlink(&file_root, &relative))
                .unwrap_or(true)
        });

        // Each payload becomes its own SSE event so clients can
        // JSON.parse every data block. Entries that must bypass the
        // debounce window (state-unknown signals) are returned by
        // push; the rest flush at their deadline.
        for entry in event_entries(&file_root, &event) {
            // Update the watched files set based on the event kind.
            match entry.kind {
                "create" => {
                    watched_files.add(&entry.path);
                    info!(path = %entry.path, "tracking new file");

                    // On Linux, check if a new directory was created and add a watch
                    #[cfg(target_os = "linux")]
                    if let Some(ref dirs) = watched_dirs {
                        let full_path = file_root.join(&entry.path);
                        if full_path.is_dir() {
                            add_watch_for_new_dir(&mut watcher, &full_path, &file_root, dirs);
                        }
                    }
                }
                "delete" => {
                    watched_files.remove(&entry.path);
                    info!(path = %entry.path, "removing deleted file from tracking");

                    // On Linux, check if a watched directory was deleted and remove its watch
                    #[cfg(target_os = "linux")]
                    if let Some(ref dirs) = watched_dirs {
                        let full_path = file_root.join(&entry.path);
                        remove_watch_for_deleted_dir(&mut watcher, &full_path, dirs);
                    }
                }
                "rename" => {
                    if let Some(ref old_path) = entry.old_path {
                        watched_files.rename(old_path, &entry.path);
                        info!(old_path = %old_path, new_path = %entry.path, "tracking renamed file");

                        // On Linux, handle directory renames
                        #[cfg(target_os = "linux")]
                        if let Some(ref dirs) = watched_dirs {
                            let old_full = file_root.join(old_path);
                            let new_full = file_root.join(&entry.path);
                            remove_watch_for_deleted_dir(&mut watcher, &old_full, dirs);
                            if new_full.is_dir() {
                                add_watch_for_new_dir(&mut watcher, &new_full, &file_root, dirs);
                            }
                        }
                    } else {
                        watched_files.add(&entry.path);

                        // On Linux, check if a new directory was renamed in
                        #[cfg(target_os = "linux")]
                        if let Some(ref dirs) = watched_dirs {
                            let full_path = file_root.join(&entry.path);
                            if full_path.is_dir() {
                                add_watch_for_new_dir(&mut watcher, &full_path, &file_root, dirs);
                            }
                        }
                    }
                }
                _ => {}
            }

            if let Some(entry) = debouncer.push(entry, Instant::now()) {
                let _ = entries_tx.send(SharedEvent::Entry(entry));
            }
        }
    }
}

#[allow(clippy::result_large_err)]
async fn watch_stream(
    service: Arc<FileService>,
    path: String,
    session_id: Option<String>,
    registry: Arc<WatchRegistry>,
) -> Result<Response, Response> {
    let relative = match relative_watch_path(&service.root, &path) {
        Ok(value) => value,
        Err(error) => return Err(error_response(error)),
    };
    let watch_root = service.root.join(&relative);
    if !tokio::fs::metadata(&watch_root)
        .await
        .map(|m| m.is_dir())
        .unwrap_or(false)
    {
        return Err(error_response(FileError::new(
            "path_not_directory",
            "The requested path is not a directory.",
            Some(path),
        )));
    }
    let watch_root = std::fs::canonicalize(&watch_root).map_err(|_| {
        error_response(FileError::new(
            "internal_error",
            "The watcher could not be started.",
            Some(path.clone()),
        ))
    })?;

    let mut subscription = match registry.acquire(service.root.clone(), watch_root, path) {
        Ok(subscription) => subscription,
        Err(error) => return Err(error_response(error)),
    };

    // Forward shared entries onto this connection's SSE channel, stamping
    // the request's own session id. The task ends when the client
    // disconnects (closing the payload channel) or the shared watcher goes
    // away (the broadcast closes); dropping its Subscription then detaches
    // this connection, and the last detach reaps the shared watcher even
    // when the stream is idle.
    let (payload_tx, mut payload_rx) = tokio::sync::mpsc::channel::<String>(64);
    tokio::spawn(async move {
        loop {
            let event = tokio::select! {
                event = subscription.recv() => event,
                _ = payload_tx.closed() => break,
            };
            let payload = match event {
                Ok(SharedEvent::Entry(entry)) => watch_payload(&entry, session_id.clone()),
                Ok(SharedEvent::Error(message)) => serde_json::to_string(&WatchErrorEvent {
                    kind: "watcher-error",
                    message,
                    session_id: session_id.clone(),
                })
                .unwrap(),
                // A lagging subscriber missed events; tell it to resync
                // instead of silently displaying stale state.
                Err(broadcast::error::RecvError::Lagged(_)) => serde_json::to_string(&WatchEvent {
                    kind: "resync-required",
                    path: String::new(),
                    old_path: None,
                    session_id: session_id.clone(),
                })
                .unwrap(),
                Err(broadcast::error::RecvError::Closed) => break,
            };
            if payload_tx.send(payload).await.is_err() {
                break;
            }
        }
    });

    let response = axum::response::sse::Sse::new(futures_util::stream::poll_fn(move |cx| {
        match payload_rx.poll_recv(cx) {
            std::task::Poll::Ready(Some(payload)) => {
                std::task::Poll::Ready(Some(Ok::<_, std::convert::Infallible>(
                    axum::response::sse::Event::default().data(payload),
                )))
            }
            // The forwarder ends when the shared watcher is dropped; if it
            // dies early the channel closes and the stream ends so the
            // client reconnects instead of waiting on a silent connection.
            std::task::Poll::Ready(None) => std::task::Poll::Ready(None),
            std::task::Poll::Pending => std::task::Poll::Pending,
        }
    }))
    .into_response();

    Ok(response)
}

pub async fn watch_handler(
    State(state): State<AppState>,
    Query(query): Query<WatchQuery>,
) -> Response {
    let service = match service(&state) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let path = query.path.clone().unwrap_or_default();
    let result = watch_stream(
        service,
        path,
        query.session_id,
        state.watch_registry.clone(),
    )
    .await;
    match result {
        Ok(response) => response,
        Err(response) => response,
    }
}

#[cfg(test)]
mod tests {
    use notify::event::{Event as NotifyEvent, EventKind, ModifyKind, RenameMode};

    use super::{
        event_entries, is_ignored_watch_path, is_pruned_event_path, WatchDebouncer, WatchEntry,
        WATCH_DEBOUNCE_WINDOW,
    };

    fn entry(kind: &'static str, path: &str, old_path: Option<&str>) -> WatchEntry {
        WatchEntry {
            kind,
            path: path.to_string(),
            old_path: old_path.map(str::to_string),
        }
    }

    fn entries(kind: EventKind, paths: &[&str]) -> Vec<WatchEntry> {
        let mut event = NotifyEvent::new(kind);
        for path in paths {
            event = event.add_path(std::path::PathBuf::from(path));
        }
        event_entries(std::path::Path::new("/root"), &event)
    }

    #[test]
    fn maps_paired_rename_to_a_single_rename_event() {
        let result = entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/root/old.txt", "/root/new.txt"],
        );
        assert_eq!(result, vec![entry("rename", "new.txt", Some("old.txt"))]);
    }

    #[test]
    fn maps_unpaired_moves_to_delete_and_create() {
        let result = entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::From)),
            &["/root/old.txt"],
        );
        assert_eq!(result, vec![entry("delete", "old.txt", None)]);

        let result = entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::To)),
            &["/root/new.txt"],
        );
        assert_eq!(result, vec![entry("create", "new.txt", None)]);
    }

    #[test]
    fn maps_paths_outside_the_root_to_nothing() {
        let result = entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/elsewhere/old.txt", "/elsewhere/new.txt"],
        );
        assert!(result.is_empty());
    }

    #[test]
    fn emits_one_entry_per_affected_path() {
        let result = entries(
            EventKind::Modify(ModifyKind::Any),
            &["/root/a.txt", "/root/b.txt"],
        );
        assert_eq!(
            result,
            vec![
                entry("modify", "a.txt", None),
                entry("modify", "b.txt", None)
            ]
        );
    }

    #[test]
    fn unmappable_events_still_request_resync() {
        let result = entries(EventKind::Modify(ModifyKind::Any), &["/elsewhere/a.txt"]);
        assert_eq!(result, vec![entry("resync-required", "", None)]);
    }

    #[test]
    fn ignores_lock_file_paths() {
        assert!(is_ignored_watch_path("vscode.lock"));
        assert!(is_ignored_watch_path("nested/dir/vscode.lock"));
        assert!(!is_ignored_watch_path("lock.json"));
        assert!(!is_ignored_watch_path("src/main.rs"));
    }

    #[test]
    fn drops_lock_file_events_without_requesting_resync() {
        // A rewritten heartbeat lock is not a state change the client can
        // observe, so neither an entry nor a resync signal is produced.
        assert!(entries(EventKind::Modify(ModifyKind::Any), &["/root/vscode.lock"],).is_empty());
        assert_eq!(
            entries(
                EventKind::Modify(ModifyKind::Any),
                &["/root/a.txt", "/root/b.lock"]
            ),
            vec![entry("modify", "a.txt", None)]
        );
        assert!(entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/root/old.txt", "/root/new.lock"],
        )
        .is_empty());
        assert!(entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/root/old.lock", "/root/new.txt"],
        )
        .is_empty());
    }

    #[test]
    fn pruned_event_paths_match_ancestor_components() {
        assert!(is_pruned_event_path("node_modules/pkg/index.js"));
        assert!(is_pruned_event_path("target/debug/deps/app"));
        assert!(is_pruned_event_path("crates/app/target/out.bin"));
        assert!(is_pruned_event_path("foo/target"));
        assert!(is_pruned_event_path("target"));
        assert!(is_pruned_event_path("src/node_modules"));
        assert!(!is_pruned_event_path("targets/x"));
        assert!(!is_pruned_event_path("src/main.rs"));
        assert!(!is_pruned_event_path("src/node_modules.md"));
    }

    #[test]
    fn pruned_event_paths_match_multi_segment_patterns() {
        // "pnpm/store/" is a multi-segment pattern that should match paths containing "pnpm/store"
        assert!(is_pruned_event_path("pnpm/store"));
        assert!(is_pruned_event_path("pnpm/store/bar.txt"));
        assert!(is_pruned_event_path("foo/pnpm/store"));
        assert!(is_pruned_event_path("foo/pnpm/store/bar.txt"));
        // Should NOT match partial segments
        assert!(!is_pruned_event_path("pnpm"));
        assert!(!is_pruned_event_path("store"));
        assert!(!is_pruned_event_path("foo/pnpm"));
        assert!(!is_pruned_event_path("foo/store/bar.txt"));
    }

    #[test]
    fn drops_pruned_events_without_requesting_resync() {
        // Pruned directories are not state changes the client can observe,
        // so neither an entry nor a resync signal is produced.
        assert!(entries(EventKind::Modify(ModifyKind::Any), &["/root/target"]).is_empty());
        assert_eq!(
            entries(
                EventKind::Modify(ModifyKind::Any),
                &["/root/src/main.rs", "/root/src/node_modules"]
            ),
            vec![entry("modify", "src/main.rs", None)]
        );
        assert!(entries(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/root/old.txt", "/root/target"],
        )
        .is_empty());
    }

    #[test]
    fn debouncer_coalesces_repeated_entries_for_the_same_path() {
        let mut debouncer = WatchDebouncer::default();
        let now = std::time::Instant::now();
        assert_eq!(debouncer.push(entry("create", "a.txt", None), now), None);
        assert_eq!(
            debouncer.push(
                entry("modify", "a.txt", None),
                now + WATCH_DEBOUNCE_WINDOW / 2
            ),
            None
        );
        // The write after the create is subsumed: the entry stays a create,
        // and the deadline is the first entry's, so the burst is already due.
        assert_eq!(
            debouncer.flush(now + WATCH_DEBOUNCE_WINDOW),
            vec![entry("create", "a.txt", None)]
        );
        assert!(debouncer.flush(now + WATCH_DEBOUNCE_WINDOW).is_empty());
    }

    #[test]
    fn debouncer_keeps_the_newest_state_when_it_is_not_a_write() {
        let mut debouncer = WatchDebouncer::default();
        let now = std::time::Instant::now();
        debouncer.push(entry("create", "a.txt", None), now);
        assert_eq!(
            debouncer.push(
                entry("delete", "a.txt", None),
                now + WATCH_DEBOUNCE_WINDOW / 2
            ),
            None
        );
        assert_eq!(
            debouncer.flush(now + WATCH_DEBOUNCE_WINDOW),
            vec![entry("delete", "a.txt", None)]
        );
    }

    #[test]
    fn debouncer_flushes_separate_paths_independently_and_in_order() {
        let mut debouncer = WatchDebouncer::default();
        let now = std::time::Instant::now();
        debouncer.push(entry("modify", "b.txt", None), now);
        debouncer.push(entry("delete", "a.txt", None), now);
        assert_eq!(
            debouncer.flush(now + WATCH_DEBOUNCE_WINDOW),
            vec![
                entry("delete", "a.txt", None),
                entry("modify", "b.txt", None)
            ]
        );
    }

    #[test]
    fn debouncer_passes_resync_entries_through_immediately() {
        let mut debouncer = WatchDebouncer::default();
        let now = std::time::Instant::now();
        assert_eq!(
            debouncer.push(entry("resync-required", "", None), now),
            Some(entry("resync-required", "", None))
        );
        assert!(debouncer.flush(now + WATCH_DEBOUNCE_WINDOW).is_empty());
    }

    #[cfg(target_os = "linux")]
    mod linux_tests {
        use super::*;
        use crate::file_service::watch::{
            add_watch_for_new_dir, register_watches_recursive, remove_watch_for_deleted_dir,
            WatchedDirs,
        };
        use notify::Error as NotifyError;
        use std::path::PathBuf;

        #[test]
        fn watched_dirs_tracks_added_and_removed_paths() {
            let dirs = WatchedDirs::default();
            let path1 = PathBuf::from("/tmp/test1");
            let path2 = PathBuf::from("/tmp/test2");

            assert_eq!(dirs.len(), 0);
            assert!(!dirs.contains(&path1));

            dirs.add(path1.clone());
            assert_eq!(dirs.len(), 1);
            assert!(dirs.contains(&path1));

            dirs.add(path2.clone());
            assert_eq!(dirs.len(), 2);
            assert!(dirs.contains(&path2));

            dirs.remove(&path1);
            assert_eq!(dirs.len(), 1);
            assert!(!dirs.contains(&path1));
            assert!(dirs.contains(&path2));
        }

        #[test]
        fn watched_dirs_handles_duplicate_adds() {
            let dirs = WatchedDirs::default();
            let path = PathBuf::from("/tmp/test");

            dirs.add(path.clone());
            dirs.add(path.clone()); // Adding same path again
            assert_eq!(dirs.len(), 1);

            dirs.remove(&path);
            assert_eq!(dirs.len(), 0);
        }

        #[test]
        fn watched_dirs_remove_nonexistent_is_noop() {
            let dirs = WatchedDirs::default();
            let path = PathBuf::from("/tmp/nonexistent");

            assert!(!dirs.contains(&path));
            dirs.remove(&path); // Should not panic
            assert_eq!(dirs.len(), 0);
        }
    }
}
