use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tracing::info;

use crate::session::SessionManager;
use crate::shell::integration;

/// Spawned PTY process handle.
pub struct PtyHandle {
    /// Write end — send bytes from the browser to the child.
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    /// Resize the PTY window.
    pty_master: Arc<Mutex<Box<dyn portable_pty::MasterPty + Send>>>,
}

impl PtyHandle {
    pub fn write(&self, data: &[u8]) -> anyhow::Result<()> {
        let mut w = self.writer.lock().unwrap();
        w.write_all(data)?;
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> anyhow::Result<()> {
        let master = self.pty_master.lock().unwrap();
        master.resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        Ok(())
    }

    /// Foreground process-group leader PID of the PTY (unix only).
    pub fn process_group_leader(&self) -> Option<i32> {
        #[cfg(unix)]
        {
            self.pty_master.lock().unwrap().process_group_leader()
        }
        #[cfg(not(unix))]
        {
            None
        }
    }
}

/// The shell spawned when a session carries no explicit command: zsh when
/// installed, then `$SHELL`, then the platform's last-resort shell. A
/// GUI-launched desktop app often has no `$SHELL` in its environment, so
/// relying on it alone drops sessions into `/bin/sh`.
fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "cmd".to_string())
    }
    #[cfg(not(windows))]
    {
        if let Some(zsh) = find_zsh() {
            return zsh;
        }
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
    }
}

/// First installed zsh among the standard locations and `$PATH` entries.
/// The fixed candidates cover Homebrew and system installs even when a
/// GUI-launched process inherits a minimal `$PATH`.
#[cfg(not(windows))]
fn find_zsh() -> Option<String> {
    const STANDARD: [&str; 4] = [
        "/bin/zsh",
        "/usr/bin/zsh",
        "/usr/local/bin/zsh",
        "/opt/homebrew/bin/zsh",
    ];
    let from_path = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .unwrap_or_default();
    STANDARD
        .iter()
        .map(std::path::PathBuf::from)
        .chain(from_path.into_iter().map(|dir| dir.join("zsh")))
        .find(|candidate| executable_file(candidate))
        .map(|candidate| candidate.to_string_lossy().into_owned())
}

#[cfg(not(windows))]
fn executable_file(candidate: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;

    match std::fs::metadata(candidate) {
        Ok(metadata) => metadata.is_file() && metadata.permissions().mode() & 0o111 != 0,
        Err(_) => false,
    }
}

/// Spawn a PTY for `session_name`, feed its output into the session manager,
/// and notify connections when the process exits.
#[allow(clippy::too_many_arguments)]
pub fn spawn(
    session_name: String,
    argv: Vec<String>,
    cwd: Option<String>,
    terminal_type: String,
    columns: u16,
    rows: u16,
    sessions: Arc<SessionManager>,
    _exit_signal: i32,
) -> anyhow::Result<PtyHandle> {
    let (program, args) = if argv.is_empty() {
        (default_shell(), Vec::new())
    } else {
        (argv[0].clone(), argv.iter().skip(1).cloned().collect())
    };
    let inject_zsh_integration = argv.is_empty() && integration::is_zsh(&program);

    let pty_system = NativePtySystem::default();
    let pair = pty_system.openpty(PtySize {
        rows,
        cols: columns,
        pixel_width: 0,
        pixel_height: 0,
    })?;

    let mut cmd = CommandBuilder::new(&program);
    for arg in args {
        cmd.arg(&arg);
    }
    cmd.env("TERM", &terminal_type);
    if inject_zsh_integration {
        if let Some(dir) = integration::zsh_integration_dir() {
            // The wrapper rc restores ZDOTDIR from _TTYX_ZDOTDIR; an absent
            // original must stay absent (the wrapper then unsets ZDOTDIR).
            match std::env::var_os("ZDOTDIR") {
                Some(original) => cmd.env("_TTYX_ZDOTDIR", original),
                None => cmd.env_remove("_TTYX_ZDOTDIR"),
            }
            cmd.env("ZDOTDIR", dir);
        }
    }
    if let Some(ref dir) = cwd {
        cmd.cwd(dir);
    }

    let child = pair.slave.spawn_command(cmd)?;
    let master = pair.master;

    // Surface the resolved shell (or argv[0]) in session metadata so clients
    // can display it; initial frames reach late-attaching clients via the
    // attach-time snapshot.
    sessions.with(&session_name, |s| s.set_shell(program.clone()));
    let reader = master.try_clone_reader()?;
    let writer = master.take_writer()?;

    let master_arc = Arc::new(Mutex::new(master));
    let writer_arc = Arc::new(Mutex::new(writer));

    let pid = child.process_id().unwrap_or(0);
    info!("started process pid={}", pid);

    // Retain the PTY root identity for session process inspection. The
    // start-time identity is captured so a reused PID can be rejected later.
    if pid != 0 {
        let start = crate::processes::current_start_time(pid);
        sessions.with(&session_name, |s| s.set_pty_root(pid, start));
    }

    // Reader thread: pump PTY output into the session
    {
        let sname = session_name.clone();
        let sessions = sessions.clone();
        let mut reader = reader;
        std::thread::spawn(move || {
            let mut buf = vec![0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        sessions.with(&sname, |s| s.feed(&buf[..n]));
                    }
                    Err(_) => break,
                }
            }
            // Process exited
            sessions.with(&sname, |s| s.clear_pty_root());
            let exit_code = {
                // portable-pty doesn't give us exit code easily after the fact,
                // so we just signal close with 1000 (normal) for now.
                // A production port would track exit status via wait().
                1000u16
            };
            sessions.with(&sname, |s| s.close_all(exit_code));
            info!("process exited, session={}", sname);
        });
    }

    Ok(PtyHandle {
        writer: writer_arc,
        pty_master: master_arc,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With no explicit command, an installed zsh wins over `$SHELL`; without
    /// zsh the `$SHELL`/platform fallback holds.
    #[cfg(unix)]
    #[test]
    fn default_shell_prefers_installed_zsh() {
        let shell = default_shell();
        match find_zsh() {
            Some(zsh) => {
                assert_eq!(shell, zsh);
                assert!(shell.ends_with("zsh"));
            }
            None => {
                let expected = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
                assert_eq!(shell, expected);
            }
        }
    }

    /// Spawning seeds the session metadata with the resolved program, which
    /// is the value the attach-time `;` metadata frame carries to clients.
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn spawn_records_resolved_shell_in_session_metadata() {
        let sessions = SessionManager::new(100, None, None);
        assert!(sessions.create("shell-seed", 80, 24));

        let handle = spawn(
            "shell-seed".to_string(),
            vec!["/bin/sh".to_string()],
            None,
            "xterm-256color".to_string(),
            80,
            24,
            sessions.clone(),
            15,
        )
        .expect("spawn /bin/sh");

        let shell = sessions.with("shell-seed", |s| s.session_metadata.shell.clone());
        assert_eq!(shell, Some(Some("/bin/sh".to_string())));
        drop(handle);
    }

    /// The PTY root PID is retained when the lazy spawn succeeds and cleared
    /// once the process exits, so process inspection always reflects a live
    /// root.
    #[cfg(unix)]
    #[cfg(target_os = "linux")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn pty_root_pid_is_retained_then_cleared_on_exit() {
        let sessions = SessionManager::new(100, None, None);
        assert!(sessions.create("root-track", 80, 24));

        let handle = spawn(
            "root-track".to_string(),
            vec!["/bin/sh".to_string()],
            None,
            "xterm-256color".to_string(),
            80,
            24,
            sessions.clone(),
            15,
        )
        .expect("spawn /bin/sh");

        let (pid, start) = sessions
            .with("root-track", |s| (s.pty_root_pid, s.pty_root_start))
            .expect("session exists");
        let pid = pid.expect("root pid retained after spawn");
        assert!(pid > 0);
        // Linux records a start-time identity for PID-reuse checks.
        assert_eq!(start, crate::processes::current_start_time(pid));
        assert!(start.is_some());

        // Exiting the shell invalidates the retained root.
        handle.write(b"exit\n").expect("write exit");
        let cleared = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let root = sessions.with("root-track", |s| s.pty_root_pid);
                if root == Some(None) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await;
        assert!(cleared.is_ok(), "root pid cleared after process exit");
        drop(handle);
    }

    /// With the injected ZDOTDIR wrapper, a default zsh reports its cwd via
    /// OSC 7 on every prompt — no shell profile support or /proc needed
    /// (the macOS path). `cd /` must land in the session metadata.
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn default_zsh_reports_cwd_via_injected_osc7_hook() {
        if find_zsh().is_none() {
            return;
        }
        let sessions = SessionManager::new(100, None, None);
        assert!(sessions.create("osc7-inject", 80, 24));

        let handle = spawn(
            "osc7-inject".to_string(),
            Vec::new(),
            None,
            "xterm-256color".to_string(),
            80,
            24,
            sessions.clone(),
            15,
        )
        .expect("spawn default shell");

        // Wait for the first prompt's report, then change directory.
        let first = tokio::time::timeout(std::time::Duration::from_secs(10), async {
            loop {
                let cwd = sessions.with("osc7-inject", |s| s.session_metadata.cwd.clone());
                if cwd.flatten().is_some() {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        })
        .await;
        assert!(first.is_ok(), "injected hook reports the spawn cwd");
        assert!(
            sessions.with("osc7-inject", |s| s.osc7_reported) == Some(true),
            "cwd arrived via OSC 7, not a fallback probe"
        );

        handle.write(b"cd /\n").expect("write cd");
        let changed = tokio::time::timeout(std::time::Duration::from_secs(10), async {
            loop {
                let cwd = sessions.with("osc7-inject", |s| s.session_metadata.cwd.clone());
                if cwd.flatten().as_deref() == Some("/") {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        })
        .await;
        assert!(changed.is_ok(), "cd / lands in session metadata via OSC 7");
        drop(handle);
    }

    /// Candidate discovery requires both a regular file and at least one
    /// execute permission bit, not merely a file that exists.
    #[cfg(unix)]
    #[test]
    fn executable_file_checks_execute_permission() {
        use std::os::unix::fs::PermissionsExt;

        let unique = format!(
            "ttyx-zsh-permissions-{}-{}",
            std::process::id(),
            std::thread::current().name().unwrap_or("test")
        );
        let path = std::env::temp_dir().join(unique);
        std::fs::write(&path, b"#!/bin/sh\n").expect("create candidate");

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644))
            .expect("make candidate non-executable");
        assert!(!executable_file(&path));

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))
            .expect("make candidate executable");
        assert!(executable_file(&path));

        let _ = std::fs::remove_file(path);
    }
}
