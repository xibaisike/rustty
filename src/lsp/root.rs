//! Workspace-root resolution for `/ws/lsp` (add-lsp-editor-integration task
//! 3.1; spec "Workspace root resolution", design D5).
//!
//! The browser only ever handles workspace-relative paths — the server owns
//! the absolute filesystem. Before spawning, the bridge walks up from the
//! opened file's directory toward `--file-root` looking for a directory that
//! contains any of the preset's root markers; the walk never goes above the
//! file root, and when nothing matches the file root itself is the workspace
//! root.
//!
//! The requested path is validated with the same containment discipline as the
//! file API (`FileService::relative_path`): absolute paths, `..` traversal,
//! NUL bytes and backslashes are rejected before any filesystem access, so a
//! request can never resolve outside the workspace. Marker checks are
//! read-only `stat` calls (a bounded handful per connection), which keeps the
//! function synchronous and directly unit-testable.

use std::path::{Path, PathBuf};

use crate::file_service::FileService;

/// Why a requested workspace path could not be resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RootError {
    /// The path is empty, absolute, escapes the file root, or is otherwise
    /// not a valid workspace-relative path (spec "Containment enforced").
    InvalidPath,
}

/// Resolve the workspace root for the opened file at `workspace_path` inside
/// `file_root`. Returns an absolute path under `file_root` (the caller passes
/// a canonicalized file root).
pub fn resolve_workspace_root(
    file_root: &Path,
    workspace_path: &str,
    root_markers: &[String],
) -> Result<PathBuf, RootError> {
    if workspace_path.is_empty() {
        return Err(RootError::InvalidPath);
    }
    // Same validation as the file API: rejects absolute paths, traversal,
    // backslashes and NUL bytes, and normalizes the remaining components.
    let relative =
        FileService::relative_path(workspace_path).map_err(|_| RootError::InvalidPath)?;
    if relative.as_os_str().is_empty() {
        return Err(RootError::InvalidPath);
    }

    // The opened file itself need not exist yet; the search starts at its
    // parent directory.
    let mut directory = match file_root.join(&relative).parent() {
        Some(parent) => parent.to_path_buf(),
        None => return Err(RootError::InvalidPath),
    };
    // Containment clamp: everything below assumes the walk stays inside the
    // workspace, never above the file root.
    if directory != file_root && !directory.starts_with(file_root) {
        return Err(RootError::InvalidPath);
    }

    loop {
        if contains_marker(&directory, root_markers) {
            return Ok(directory);
        }
        if directory == file_root {
            return Ok(file_root.to_path_buf());
        }
        match directory.parent() {
            Some(parent) if parent.starts_with(file_root) => directory = parent.to_path_buf(),
            // Defensive: a path whose parent is above the file root can only
            // appear if the roots disagree; fall back to the file root.
            _ => return Ok(file_root.to_path_buf()),
        }
    }
}

/// Whether `directory` directly contains any of the preset's root markers.
fn contains_marker(directory: &Path, root_markers: &[String]) -> bool {
    root_markers
        .iter()
        .any(|marker| directory.join(marker).exists())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-lsp-root-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn markers(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"marker").unwrap();
    }

    /// Spec "Marker ancestor wins": the nearest ancestor holding a marker is
    /// the root, not the file's immediate directory.
    #[test]
    fn nearest_marker_ancestor_wins() {
        let root = temp_dir("ancestor");
        touch(&root.join("project/Cargo.toml"));
        touch(&root.join("project/src/main.rs"));
        assert_eq!(
            resolve_workspace_root(&root, "project/src/main.rs", &markers(&["Cargo.toml"])),
            Ok(root.join("project"))
        );

        // A closer marker wins over a farther one.
        touch(&root.join("project/crate/Cargo.toml"));
        touch(&root.join("project/crate/src/lib.rs"));
        assert_eq!(
            resolve_workspace_root(&root, "project/crate/src/lib.rs", &markers(&["Cargo.toml"])),
            Ok(root.join("project/crate"))
        );

        // Any one of several markers matches.
        touch(&root.join("web/package.json"));
        assert_eq!(
            resolve_workspace_root(
                &root,
                "web/src/app.ts",
                &markers(&["tsconfig.json", "package.json"])
            ),
            Ok(root.join("web"))
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Spec "File-root fallback": no marker on any ancestor above the file
    /// root means the file root itself spawns.
    #[test]
    fn file_root_is_the_fallback() {
        let root = temp_dir("fallback");
        touch(&root.join("loose/notes/sketch.txt"));
        // A marker exists, but in a sibling tree the file is not under.
        touch(&root.join("elsewhere/Cargo.toml"));
        assert_eq!(
            resolve_workspace_root(&root, "loose/notes/sketch.txt", &markers(&["Cargo.toml"])),
            Ok(root.clone())
        );
        // No markers configured at all: the same fallback.
        assert_eq!(
            resolve_workspace_root(&root, "loose/notes/sketch.txt", &[]),
            Ok(root.clone())
        );
        // A path whose directories do not exist yet still falls back.
        assert_eq!(
            resolve_workspace_root(&root, "brand/new/file.rs", &markers(&["Cargo.toml"])),
            Ok(root.clone())
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Spec "Containment enforced": traversal, absolute paths, empty strings
    /// and backslash/NUL tricks are rejected before any walk.
    #[test]
    fn paths_outside_the_file_root_are_rejected() {
        let root = temp_dir("containment");
        for path in [
            "../outside",
            "a/../../outside",
            "/etc/passwd",
            "~/secrets",
            "",
            "./inside",
            "dir\\evil",
            "a//b",
        ] {
            assert_eq!(
                resolve_workspace_root(&root, path, &markers(&["Cargo.toml"])),
                Err(RootError::InvalidPath),
                "must reject {path:?}"
            );
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Spec "Marker at the file root": a marker directly in `--file-root`
    /// resolves to the file root (never above it).
    #[test]
    fn marker_at_the_file_root_resolves_to_the_file_root() {
        let root = temp_dir("root-marker");
        touch(&root.join("Cargo.toml"));
        touch(&root.join("src/main.rs"));
        assert_eq!(
            resolve_workspace_root(&root, "src/main.rs", &markers(&["Cargo.toml"])),
            Ok(root.clone())
        );
        // A file directly in the root starts its walk at the file root too.
        touch(&root.join("main.rs"));
        assert_eq!(
            resolve_workspace_root(&root, "main.rs", &markers(&["Cargo.toml"])),
            Ok(root.clone())
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// The returned root is always inside the file root and absolute when the
    /// caller passed an absolute file root.
    #[test]
    fn resolved_roots_stay_inside_the_file_root() {
        let root = temp_dir("inside");
        touch(&root.join("a/b/Cargo.toml"));
        let resolved =
            resolve_workspace_root(&root, "a/b/deep/file.rs", &markers(&["Cargo.toml"])).unwrap();
        assert!(resolved.starts_with(&root));
        assert!(resolved.is_absolute());
        assert_eq!(resolved, root.join("a/b"));

        let _ = std::fs::remove_dir_all(&root);
    }
}
