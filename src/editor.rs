//! Locating an external editor and building its argv for a file session.
//!
//! The browser never spawns anything: it asks the server for a session whose
//! first PTY attach runs the editor. Probing `PATH` here keeps that decision in
//! one place (and testable without touching the real `PATH`).

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// The editor used for `vim`-routed files.
pub const VIM: &str = "vim";

/// Locate `binary` on an explicit `PATH` value. The caller supplies the
/// lookup path (the server's `PATH`, or `config.editor_path` in tests) so this
/// function never touches the process-global environment.
pub fn locate_in_path(path_var: Option<&OsStr>, binary: &str) -> Option<PathBuf> {
    let path_var = path_var?;
    for dir in std::env::split_paths(path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        for candidate in candidates(&dir, binary) {
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn candidates(dir: &Path, binary: &str) -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        vec![dir.join(format!("{binary}.exe")), dir.join(binary)]
    }
    #[cfg(not(windows))]
    {
        vec![dir.join(binary)]
    }
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// `vim [-R] <absolute path>`. `read_only` is the inverse of the server's
/// `--writable` flag, so a read-only server can never break workspace rules
/// from inside the editor.
pub fn vim_argv(program: &Path, file: &Path, read_only: bool) -> Vec<String> {
    let mut argv = vec![program.to_string_lossy().into_owned()];
    if read_only {
        argv.push("-R".to_string());
    }
    argv.push(file.to_string_lossy().into_owned());
    argv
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
            "ttyx-editor-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn write_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(path, b"#!/bin/sh\n").unwrap();
        let mut perms = std::fs::metadata(path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(path, perms).unwrap();
    }

    #[test]
    fn locate_in_path_finds_an_executable_and_skips_plain_files() {
        let dir = temp_dir("path");
        let empty = dir.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        let executable = dir.join(VIM);
        #[cfg(unix)]
        write_executable(&executable);
        #[cfg(not(unix))]
        std::fs::write(&executable, b"x").unwrap();

        let path_var = std::env::join_paths([empty.as_path(), dir.as_path()]).unwrap();
        assert_eq!(
            locate_in_path(Some(path_var.as_os_str()), VIM),
            Some(executable)
        );

        std::fs::remove_file(dir.join(VIM)).unwrap();
        std::fs::write(dir.join(VIM), b"not executable").unwrap();
        #[cfg(unix)]
        assert_eq!(locate_in_path(Some(path_var.as_os_str()), VIM), None);
        assert_eq!(locate_in_path(None, VIM), None);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn vim_argv_adds_read_only_flag_only_when_asked() {
        let program = Path::new("/usr/bin/vim");
        let file = Path::new("/workspace/notes.md");
        assert_eq!(
            vim_argv(program, file, false),
            vec![
                "/usr/bin/vim".to_string(),
                "/workspace/notes.md".to_string()
            ]
        );
        assert_eq!(
            vim_argv(program, file, true),
            vec![
                "/usr/bin/vim".to_string(),
                "-R".to_string(),
                "/workspace/notes.md".to_string()
            ]
        );
    }
}
