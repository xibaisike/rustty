//! File-backed snapshot persistence: `<snapshot_dir>/<session>/<name>.html`.
//!
//! Metadata is recovered from the files themselves (name from the file
//! stem, type from the embedded meta tag, size and creation time from fs
//! metadata) so the listing survives server restarts without an index.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use super::SnapshotKind;

/// Bytes scanned from the file head to recover the snapshot type marker.
const TYPE_SCAN_BYTES: usize = 4096;
const TYPE_MARKER: &str = "ttyx-snapshot:type\" content=\"";

#[derive(Debug)]
pub enum StoreError {
    /// Name fails `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` or the session path is
    /// not a plain relative directory name.
    InvalidName,
    /// A snapshot with that name already exists for the session.
    DuplicateName,
    NotFound,
    Io(io::Error),
}

impl From<io::Error> for StoreError {
    fn from(err: io::Error) -> Self {
        StoreError::Io(err)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SnapshotMeta {
    pub name: String,
    pub kind: SnapshotKind,
    /// Size in kibibytes, rounded to nearest.
    pub size_kb: u64,
    /// File mtime as seconds since the UNIX epoch.
    pub created_at: u64,
}

/// Snapshot storage rooted at the configured snapshot directory.
pub struct SnapshotStore {
    root: PathBuf,
}

impl SnapshotStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// Persist `html` under `name` (or a timestamp-derived default),
    /// creating the per-session directory on first use.
    pub fn create(
        &self,
        session: &str,
        name: Option<&str>,
        html: &str,
        kind: SnapshotKind,
    ) -> Result<SnapshotMeta, StoreError> {
        let dir = self.create_session_dir(session)?;
        let name = match name {
            Some(custom) => {
                validate_name(custom)?;
                if dir.join(format!("{custom}.html")).exists() {
                    return Err(StoreError::DuplicateName);
                }
                custom.to_string()
            }
            None => self.next_default_name(&dir),
        };
        let path = dir.join(format!("{name}.html"));
        fs::write(&path, html)?;
        Ok(SnapshotMeta {
            name,
            kind,
            size_kb: size_kb(html.len() as u64),
            created_at: mtime_secs(fs::metadata(&path)?),
        })
    }

    /// Whether this session has a snapshot directory on disk. Snapshots
    /// outlive the in-memory session (and the server process), so an
    /// existing directory counts as an existing session for list/open.
    pub fn session_dir_exists(&self, session: &str) -> bool {
        self.session_dir(session)
            .map(|dir| dir.is_dir())
            .unwrap_or(false)
    }

    /// List a session's snapshots sorted by name; a session without a
    /// snapshot directory lists as empty.
    pub fn list(&self, session: &str) -> Result<Vec<SnapshotMeta>, StoreError> {
        let dir = self.session_dir(session)?;
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(StoreError::Io(err)),
        };
        let mut snapshots = Vec::new();
        for entry in entries {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("html") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let metadata = entry.metadata()?;
            snapshots.push(SnapshotMeta {
                name: name.to_string(),
                kind: read_kind(&path).unwrap_or(SnapshotKind::Full),
                size_kb: size_kb(metadata.len()),
                created_at: mtime_secs(metadata),
            });
        }
        snapshots.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(snapshots)
    }

    pub fn read(&self, session: &str, name: &str) -> Result<String, StoreError> {
        let path = self.checked_file(session, name)?;
        match fs::read_to_string(&path) {
            Ok(html) => Ok(html),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Err(StoreError::NotFound),
            Err(err) => Err(StoreError::Io(err)),
        }
    }

    /// Atomically rename a snapshot within its session directory.
    pub fn rename(&self, session: &str, from: &str, to: &str) -> Result<SnapshotMeta, StoreError> {
        let source = self.checked_file(session, from)?;
        if !source.exists() {
            return Err(StoreError::NotFound);
        }
        validate_name(to)?;
        if from != to {
            let target = self.session_dir(session)?.join(format!("{to}.html"));
            if target.exists() {
                return Err(StoreError::DuplicateName);
            }
            fs::rename(&source, &target)?;
        }
        let renamed = self.session_dir(session)?.join(format!("{to}.html"));
        let metadata = fs::metadata(&renamed)?;
        Ok(SnapshotMeta {
            name: to.to_string(),
            kind: read_kind(&renamed).unwrap_or(SnapshotKind::Full),
            size_kb: size_kb(metadata.len()),
            created_at: mtime_secs(metadata),
        })
    }

    pub fn delete(&self, session: &str, name: &str) -> Result<(), StoreError> {
        let path = self.checked_file(session, name)?;
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Err(StoreError::NotFound),
            Err(err) => Err(StoreError::Io(err)),
        }
    }

    /// The lexically-contained session directory; rejects session names that
    /// are not plain relative path components so traversal out of the root
    /// is impossible by construction.
    fn session_dir(&self, session: &str) -> Result<PathBuf, StoreError> {
        let relative = Path::new(session);
        let plain = !session.is_empty()
            && relative
                .components()
                .all(|component| matches!(component, Component::Normal(_)));
        if !plain {
            return Err(StoreError::InvalidName);
        }
        Ok(self.root.join(relative))
    }

    fn create_session_dir(&self, session: &str) -> Result<PathBuf, StoreError> {
        let dir = self.session_dir(session)?;
        fs::create_dir_all(&dir)?;
        // Defense in depth: a symlink in the path must not redirect writes
        // outside the snapshot root.
        let root = fs::canonicalize(&self.root)?;
        let resolved = fs::canonicalize(&dir)?;
        if !resolved.starts_with(&root) {
            return Err(StoreError::InvalidName);
        }
        Ok(dir)
    }

    /// Resolve `<session>/<name>.html` and canonicalize-check it stays
    /// inside the session directory before serving or mutating it.
    fn checked_file(&self, session: &str, name: &str) -> Result<PathBuf, StoreError> {
        validate_name(name)?;
        let dir = self.session_dir(session)?;
        let path = dir.join(format!("{name}.html"));
        match (fs::canonicalize(&dir), fs::canonicalize(&path)) {
            (Ok(dir), Ok(file)) if file.starts_with(&dir) => Ok(path),
            // The session dir or file is missing: report not-found rather
            // than leaking which side failed.
            (_, Err(err)) if err.kind() == io::ErrorKind::NotFound => Err(StoreError::NotFound),
            (Err(err), _) if err.kind() == io::ErrorKind::NotFound => Err(StoreError::NotFound),
            (Ok(_), Ok(_)) => Err(StoreError::InvalidName),
            (Err(err), _) | (_, Err(err)) => Err(StoreError::Io(err)),
        }
    }

    /// `YYYYMMDD-HHMMSS` (UTC), suffixed `-2`, `-3`… until the name is free.
    fn next_default_name(&self, dir: &Path) -> String {
        let base = timestamp_name(SystemTime::now());
        for suffix in 1.. {
            let candidate = if suffix == 1 {
                base.clone()
            } else {
                format!("{base}-{suffix}")
            };
            if !dir.join(format!("{candidate}.html")).exists() {
                return candidate;
            }
        }
        unreachable!()
    }
}

/// `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` — no separators, no `..`, no leading
/// dot, so path traversal is impossible by construction.
pub fn validate_name(name: &str) -> Result<(), StoreError> {
    let mut chars = name.chars();
    let valid = match chars.next() {
        Some(first) if first.is_ascii_alphanumeric() => {
            name.len() <= 64
                && chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
        }
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(StoreError::InvalidName)
    }
}

fn size_kb(bytes: u64) -> u64 {
    (bytes + 512) / 1024
}

fn mtime_secs(metadata: fs::Metadata) -> u64 {
    metadata
        .modified()
        .unwrap_or(SystemTime::UNIX_EPOCH)
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Recover the snapshot type from the document's meta tag within the first
/// few KiB; anything unparseable counts as a full snapshot.
fn read_kind(path: &Path) -> Option<SnapshotKind> {
    let bytes = fs::read(path).ok()?;
    let head = &bytes[..bytes.len().min(TYPE_SCAN_BYTES)];
    let head = std::str::from_utf8(head).ok()?;
    let start = head.find(TYPE_MARKER)? + TYPE_MARKER.len();
    let end = head[start..].find('"')? + start;
    SnapshotKind::from_str(&head[start..end])
}

/// `YYYYMMDD-HHMMSS` in UTC.
pub fn timestamp_name(now: SystemTime) -> String {
    let secs = now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let days = (secs / 86_400) as i64;
    let secs_of_day = secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}{month:02}{day:02}-{:02}{:02}{:02}",
        secs_of_day / 3600,
        (secs_of_day / 60) % 60,
        secs_of_day % 60
    )
}

/// Days since the UNIX epoch → civil (proleptic Gregorian) date.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tempdir scoped to one test, removed on drop (test-name-keyed).
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "ttyx-snapshot-store-{}-{}-{}",
                label,
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&root).unwrap();
            TempDir(root)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn html(kind: SnapshotKind, body: &str) -> String {
        format!(
            "<!DOCTYPE html>\n<meta name=\"ttyx-snapshot:type\" content=\"{}\">\n<body>{body}</body>",
            kind.as_str()
        )
    }

    #[test]
    fn timestamp_names_are_utc_civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(10_957), (2000, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
        assert_eq!(civil_from_days(19_782), (2024, 2, 29));
        assert_eq!(
            timestamp_name(UNIX_EPOCH),
            "19700101-000000",
            "epoch formats as midnight new year"
        );
        let name =
            timestamp_name(UNIX_EPOCH + std::time::Duration::from_secs(19_782 * 86_400 + 3723));
        assert_eq!(name, "20240229-010203");
    }

    #[test]
    fn create_defaults_to_timestamp_names_with_collision_suffixes() {
        let temp = TempDir::new("collide");
        let store = SnapshotStore::new(temp.0.clone());

        // Pre-occupy the current second's name so suffixing kicks in.
        let dir = temp.0.join("s");
        fs::create_dir_all(&dir).unwrap();
        let base = timestamp_name(SystemTime::now());
        fs::write(dir.join(format!("{base}.html")), "taken").unwrap();

        let first = store
            .create(
                "s",
                None,
                &html(SnapshotKind::Full, "a"),
                SnapshotKind::Full,
            )
            .unwrap();
        assert_eq!(first.name, format!("{base}-2"));
        let second = store
            .create(
                "s",
                None,
                &html(SnapshotKind::Full, "b"),
                SnapshotKind::Full,
            )
            .unwrap();
        assert_eq!(second.name, format!("{base}-3"));
        // Names stay unique and validated-looking.
        for meta in [&first, &second] {
            assert!(validate_name(&meta.name).is_ok());
        }
    }

    #[test]
    fn create_rejects_invalid_and_duplicate_names() {
        let temp = TempDir::new("reject");
        let store = SnapshotStore::new(temp.0.clone());
        for bad in [
            "",
            "/etc",
            "..",
            ".hidden",
            "a/b",
            "a b",
            "-lead",
            "_lead",
            &"x".repeat(65),
        ] {
            assert!(matches!(
                store.create("s", Some(bad), "x", SnapshotKind::Full),
                Err(StoreError::InvalidName)
            ),);
        }
        store
            .create("s", Some("mine"), "x", SnapshotKind::Full)
            .unwrap();
        assert!(matches!(
            store.create("s", Some("mine"), "x", SnapshotKind::Full),
            Err(StoreError::DuplicateName)
        ));
        // The failed duplicate leaves the original file untouched.
        assert_eq!(store.read("s", "mine").unwrap(), "x");
    }

    #[test]
    fn create_rejects_traversing_session_names() {
        let temp = TempDir::new("traverse");
        let store = SnapshotStore::new(temp.0.clone());
        for session in ["..", "../outside", "/abs", ""] {
            assert!(matches!(
                store.create(session, None, "x", SnapshotKind::Full),
                Err(StoreError::InvalidName)
            ));
            assert!(matches!(store.list(session), Err(StoreError::InvalidName)));
        }
        // Traversal was rejected before any directory was created.
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 0);
        assert!(!temp.0.parent().unwrap().join("outside").exists());
    }

    #[test]
    fn list_recovers_metadata_from_disk() {
        let temp = TempDir::new("list");
        let store = SnapshotStore::new(temp.0.clone());
        assert!(store.list("s").unwrap().is_empty());

        store
            .create(
                "s",
                Some("one"),
                &html(SnapshotKind::Full, "hello"),
                SnapshotKind::Full,
            )
            .unwrap();
        store
            .create(
                "s",
                Some("two"),
                &html(SnapshotKind::Deep, &"x".repeat(4096)),
                SnapshotKind::Deep,
            )
            .unwrap();
        // Foreign files are ignored.
        fs::write(temp.0.join("s").join("notes.txt"), "nope").unwrap();

        let list = store.list("s").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "one");
        assert_eq!(list[0].kind, SnapshotKind::Full);
        assert_eq!(list[1].name, "two");
        assert_eq!(list[1].kind, SnapshotKind::Deep);
        assert!(list[1].size_kb >= 4);
        assert!(list.iter().all(|m| m.created_at > 0));
        // Other sessions are unaffected.
        assert!(store.list("other").unwrap().is_empty());
    }

    #[test]
    fn rename_validates_and_moves_atomically() {
        let temp = TempDir::new("rename");
        let store = SnapshotStore::new(temp.0.clone());
        store
            .create(
                "s",
                Some("before"),
                &html(SnapshotKind::Deep, "body"),
                SnapshotKind::Deep,
            )
            .unwrap();

        for bad in ["", "..", ".x", "has/slash", "has space"] {
            assert!(matches!(
                store.rename("s", "before", bad),
                Err(StoreError::InvalidName)
            ));
        }
        store
            .create("s", Some("taken"), "x", SnapshotKind::Full)
            .unwrap();
        assert!(matches!(
            store.rename("s", "before", "taken"),
            Err(StoreError::DuplicateName)
        ));
        assert!(matches!(
            store.rename("s", "missing", "other"),
            Err(StoreError::NotFound)
        ));

        let renamed = store.rename("s", "before", "after").unwrap();
        assert_eq!(renamed.name, "after");
        assert_eq!(renamed.kind, SnapshotKind::Deep);
        assert_eq!(
            store.read("s", "after").unwrap(),
            html(SnapshotKind::Deep, "body")
        );
        assert!(matches!(
            store.read("s", "before"),
            Err(StoreError::NotFound)
        ));
        // The duplicate-rejected renames left both originals intact.
        assert!(temp.0.join("s").join("taken.html").exists());
    }

    #[test]
    fn delete_removes_the_file_and_lists_cleanly() {
        let temp = TempDir::new("delete");
        let store = SnapshotStore::new(temp.0.clone());
        store
            .create("s", Some("gone"), "x", SnapshotKind::Full)
            .unwrap();

        store.delete("s", "gone").unwrap();
        assert!(store.list("s").unwrap().is_empty());
        assert!(matches!(
            store.delete("s", "gone"),
            Err(StoreError::NotFound)
        ));
        assert!(matches!(
            store.delete("s", "../escape"),
            Err(StoreError::InvalidName)
        ));
    }

    #[test]
    fn restart_style_reread_from_disk_preserves_snapshots() {
        let temp = TempDir::new("restart");
        let first_boot = SnapshotStore::new(temp.0.clone());
        first_boot
            .create(
                "s",
                Some("keep"),
                &html(SnapshotKind::Deep, "kept"),
                SnapshotKind::Deep,
            )
            .unwrap();
        first_boot
            .create(
                "s",
                None,
                &html(SnapshotKind::Full, "ts"),
                SnapshotKind::Full,
            )
            .unwrap();
        drop(first_boot);

        // A fresh store instance (simulating a server restart) sees the
        // same snapshots with their types recovered from the file heads.
        let second_boot = SnapshotStore::new(temp.0.clone());
        let list = second_boot.list("s").unwrap();
        assert_eq!(list.len(), 2);
        let keep = list.iter().find(|m| m.name == "keep").unwrap();
        assert_eq!(keep.kind, SnapshotKind::Deep);
        assert_eq!(
            second_boot.read("s", "keep").unwrap(),
            html(SnapshotKind::Deep, "kept")
        );
    }

    #[test]
    fn reads_cannot_escape_the_session_dir() {
        let temp = TempDir::new("escape");
        let store = SnapshotStore::new(temp.0.clone());
        fs::write(temp.0.join("secret.html"), "secret").unwrap();
        // Name validation stops ../ traversal outright.
        assert!(matches!(
            store.read("s", "../secret"),
            Err(StoreError::InvalidName)
        ));
        // Symlink escape from an attacker-controlled session dir is caught
        // by the canonicalization check.
        let session_dir = temp.0.join("s");
        fs::create_dir_all(&session_dir).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(temp.0.join("secret.html"), session_dir.join("link.html"))
                .unwrap();
            assert!(matches!(
                store.read("s", "link"),
                Err(StoreError::InvalidName)
            ));
        }
    }
}
