//! Toolchain directories that language servers need on `PATH`.
//!
//! A process started from a desktop launcher inherits a minimal `PATH` that
//! usually omits the Rust toolchain directory, so `rust-analyzer` is neither
//! detectable by the catalog nor able to find `cargo` for the crate graph.
//! Appending the standard toolchain directories keeps both working without
//! touching the process-global environment.

use std::ffi::{OsStr, OsString};
use std::path::PathBuf;

/// The directories that hold `cargo`/`rust-analyzer` on a standard install.
///
/// `$CARGO_HOME/bin` wins when `CARGO_HOME` is set (rustup's own override);
/// `$HOME/.cargo/bin` covers the default layout; `/usr/local/cargo/bin` is
/// the official Rust image's toolchain directory.
pub fn toolchain_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut push = |dir: PathBuf| {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    };
    if let Some(cargo_home) = std::env::var_os("CARGO_HOME") {
        if !cargo_home.is_empty() {
            push(PathBuf::from(cargo_home).join("bin"));
        }
    }
    if let Some(home) = std::env::var_os("HOME") {
        push(PathBuf::from(home).join(".cargo").join("bin"));
    }
    push(PathBuf::from("/usr/local/cargo/bin"));
    dirs
}

/// The inherited `PATH` extended with the toolchain directories.
///
/// A `PATH` entry that is already present keeps its position, so the
/// inherited lookup order stays authoritative; the toolchain directories are
/// appended. A missing `PATH` still yields the toolchain directories.
pub fn augmented_path(base: Option<&OsStr>) -> OsString {
    let mut paths: Vec<PathBuf> = match base {
        Some(base) => std::env::split_paths(base)
            .filter(|dir| !dir.as_os_str().is_empty())
            .collect(),
        None => Vec::new(),
    };
    for dir in toolchain_dirs() {
        if !paths.contains(&dir) {
            paths.push(dir);
        }
    }
    std::env::join_paths(paths).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toolchain_directories_come_from_the_environment() {
        let dirs = toolchain_dirs();
        assert!(
            dirs.iter().any(|dir| dir.ends_with(".cargo/bin")),
            "{dirs:?}"
        );
    }

    #[test]
    fn the_toolchain_directory_is_appended_to_the_inherited_path() {
        let base = std::env::join_paths(["/usr/bin", "/bin"]).unwrap();
        let augmented = augmented_path(Some(base.as_os_str()));
        let entries: Vec<PathBuf> = std::env::split_paths(&augmented).collect();
        assert_eq!(entries[0], PathBuf::from("/usr/bin"));
        assert_eq!(entries[1], PathBuf::from("/bin"));
        assert_eq!(entries.len(), 2 + toolchain_dirs().len());
    }

    #[test]
    fn a_missing_path_still_yields_the_toolchain_directories() {
        let augmented = augmented_path(None);
        let entries: Vec<PathBuf> = std::env::split_paths(&augmented).collect();
        assert_eq!(entries, toolchain_dirs());
    }

    #[test]
    fn an_already_present_toolchain_directory_is_not_duplicated() {
        let toolchain = toolchain_dirs()
            .first()
            .expect("a toolchain directory")
            .clone();
        let base = std::env::join_paths([toolchain.as_path()]).unwrap();
        let augmented = augmented_path(Some(base.as_os_str()));
        let entries: Vec<PathBuf> = std::env::split_paths(&augmented).collect();
        assert_eq!(
            entries.iter().filter(|dir| **dir == toolchain).count(),
            1,
            "{entries:?}"
        );
    }
}
