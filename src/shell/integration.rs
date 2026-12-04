//! Zsh OSC 7 shell-integration injection at PTY spawn.
//!
//! A stock macOS zsh only emits OSC 7 under `TERM_PROGRAM=Apple_Terminal`,
//! and macOS has no `/proc` fallback, so without injection the session cwd
//! never updates. The standard remedy (kitty/WezTerm style): point `ZDOTDIR`
//! at a wrapper directory whose `.zshenv`/`.zshrc` load the user's real
//! config and then install a precmd hook reporting `$PWD` via OSC 7.
//!
//! The original `ZDOTDIR` travels in `_TTYX_ZDOTDIR` (absent means `$HOME`);
//! the wrapper restores it before sourcing the user's `.zshrc`, so child
//! shells and later rc lookups see the user's own environment again.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[cfg(unix)]
use std::os::unix::{
    fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
};

/// Wrapper `.zshenv`: run the user's `.zshenv` from the original ZDOTDIR.
/// ZDOTDIR itself is restored later, in `.zshrc`, so zsh keeps reading the
/// wrapper for the rc stage.
const ZSHENV: &str = r#"# ttyx shell integration: load the user's .zshenv.
if [[ -n "${_TTYX_ZDOTDIR:-}" ]]; then
    [[ -r "$_TTYX_ZDOTDIR/.zshenv" ]] && builtin source "$_TTYX_ZDOTDIR/.zshenv"
else
    [[ -r "$HOME/.zshenv" ]] && builtin source "$HOME/.zshenv"
fi
"#;

/// Wrapper `.zshrc`: restore ZDOTDIR, run the user's `.zshrc`, then add the
/// OSC 7 precmd hook. The hook runs after the user's config so a profile
/// that resets `precmd_functions` cannot drop it.
const ZSHRC: &str = r#"# ttyx shell integration: restore ZDOTDIR and load the user's .zshrc.
if [[ -n "${_TTYX_ZDOTDIR+x}" ]]; then
    ZDOTDIR="$_TTYX_ZDOTDIR"
    unset _TTYX_ZDOTDIR
else
    unset ZDOTDIR
fi
[[ -r "${ZDOTDIR:-$HOME}/.zshrc" ]] && builtin source "${ZDOTDIR:-$HOME}/.zshrc"

# Report the logical cwd (file:// URI) on every prompt; the server's OSC 7
# scanner dedupes unchanged reports.
_ttyx_osc7_precmd() {
    builtin printf '\e]7;file://%s%s\a' "${HOST:-localhost}" "$PWD"
}
autoload -Uz add-zsh-hook
add-zsh-hook precmd _ttyx_osc7_precmd
"#;

/// The shared wrapper directory, created once per server process. Its files
/// are identical for every session (the per-session original ZDOTDIR rides
/// in the environment), so one directory serves all spawns. Left in the OS
/// temp dir for the platform's temp cleanup; two tiny files, no growth.
static ZDOTDIR: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Path to the wrapper ZDOTDIR, or `None` if it could not be created (spawn
/// then proceeds without integration, keeping the passive OSC 7 path).
pub(crate) fn zsh_integration_dir() -> Option<&'static Path> {
    ZDOTDIR
        .get_or_init(|| {
            let dir = std::env::temp_dir().join(format!("ttyx-zsh-{}", std::process::id()));

            #[cfg(unix)]
            {
                match create_private_wrapper_dir(&dir) {
                    Ok(()) => Some(dir),
                    Err(_) => None,
                }
            }

            #[cfg(not(unix))]
            {
                None
            }
        })
        .as_deref()
}

#[cfg(unix)]
fn create_private_wrapper_dir(dir: &Path) -> std::io::Result<()> {
    use std::fs::DirBuilder;

    // Fail closed if the PID-named directory already exists.  This avoids
    // reusing a directory whose contents or ownership may be attacker-controlled.
    let mut builder = DirBuilder::new();
    builder.mode(0o700);
    builder.create(dir)?;

    let metadata = std::fs::symlink_metadata(dir)?;
    if !metadata.is_dir() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "zsh integration wrapper is not a directory",
        ));
    }
    if metadata.uid() != unsafe { libc::geteuid() } as u32 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "zsh integration wrapper is owned by another user",
        ));
    }
    if metadata.permissions().mode() & 0o777 != 0o700 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "zsh integration wrapper has unexpected permissions",
        ));
    }

    write_create_new_private(&dir.join(".zshenv"), ZSHENV)?;
    write_create_new_private(&dir.join(".zshrc"), ZSHRC)?;
    Ok(())
}

#[cfg(unix)]
fn write_create_new_private(path: &Path, contents: &str) -> std::io::Result<()> {
    use std::io::Write;

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true).mode(0o600);
    let mut file = options.open(path)?;
    file.write_all(contents.as_bytes())?;
    file.sync_all()
}

/// Whether `program` is a zsh binary (by basename, covering `/bin/zsh`,
/// Homebrew paths, and a bare `zsh`).
pub(crate) fn is_zsh(program: &str) -> bool {
    Path::new(program)
        .file_name()
        .is_some_and(|name| name == "zsh")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrapper_files_exist_and_install_hook_after_user_rc() {
        let dir = zsh_integration_dir().expect("create wrapper dir");
        let zshenv = std::fs::read_to_string(dir.join(".zshenv")).unwrap();
        let zshrc = std::fs::read_to_string(dir.join(".zshrc")).unwrap();

        assert!(zshenv.contains("_TTYX_ZDOTDIR"));
        assert!(zshenv.contains(".zshenv"));

        let user_rc = zshrc.find("/.zshrc").expect("sources user's .zshrc");
        let hook = zshrc.find("add-zsh-hook precmd").expect("installs precmd");
        assert!(user_rc < hook, "hook must be installed after the user's rc");
        assert!(zshrc.contains("file://%s%s"));
        assert!(zshrc.contains("unset _TTYX_ZDOTDIR"));
    }

    #[test]
    fn is_zsh_matches_basename_only() {
        assert!(is_zsh("/bin/zsh"));
        assert!(is_zsh("/opt/homebrew/bin/zsh"));
        assert!(is_zsh("zsh"));
        assert!(!is_zsh("/bin/bash"));
        assert!(!is_zsh("/bin/zshish"));
        assert!(!is_zsh(""));
    }
}
