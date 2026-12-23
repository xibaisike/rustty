use super::logs::Logs;
use crate::lsp::toolchain::augmented_path;
use std::{
    collections::BTreeSet,
    ffi::{OsStr, OsString},
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::{Child, Command},
    task::JoinHandle,
};

pub(super) const OUTPUT_LIMIT: usize = 64 * 1024;

#[derive(Default)]
pub(super) struct Groups {
    closed: bool,
    pub(super) pids: BTreeSet<u32>,
}

impl Groups {
    pub fn close(&mut self) {
        self.closed = true;
        for &pid in &self.pids {
            kill_group(pid);
        }
    }
}

fn kill_group(pid: u32) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

/// The directory the child runs in: the package root, which is the launcher's
/// grandparent in the packaged layout (`<package>/server/server.mjs`) and the
/// launcher's own directory for an explicitly configured launcher file.
pub(super) fn working_directory(launcher: &Path) -> &Path {
    let parent = launcher.parent().unwrap_or(Path::new("."));
    if parent.file_name().is_some_and(|name| name == "server") {
        parent.parent().unwrap_or(parent)
    } else {
        parent
    }
}

struct Group {
    pid: u32,
    groups: Arc<Mutex<Groups>>,
}

impl Drop for Group {
    fn drop(&mut self) {
        let mut groups = self.groups.lock().unwrap();
        kill_group(self.pid);
        groups.pids.remove(&self.pid);
    }
}

pub(super) struct Process {
    pub child: Child,
    group: Option<Group>,
    stdout: Option<JoinHandle<Vec<u8>>>,
    stderr: Option<JoinHandle<Vec<u8>>>,
}

impl Process {
    pub fn spawn(
        node: &Path,
        launcher: &Path,
        args: &[OsString],
        groups: &Arc<Mutex<Groups>>,
        logs: &Logs,
    ) -> Result<Self, String> {
        Self::spawn_with_path(
            node,
            launcher,
            args,
            groups,
            std::env::var_os("PATH").as_deref(),
            logs,
        )
    }

    /// Spawn with an explicit inherited `PATH` as the augmentation base, so a
    /// test can show what a child started without the toolchain directories
    /// sees.
    pub(super) fn spawn_with_path(
        node: &Path,
        launcher: &Path,
        args: &[OsString],
        groups: &Arc<Mutex<Groups>>,
        base: Option<&OsStr>,
        logs: &Logs,
    ) -> Result<Self, String> {
        let mut locked = groups.lock().unwrap();
        if locked.closed {
            return Err("VS Code supervisor is stopped".into());
        }
        let mut command = Command::new(node);
        command
            .arg(launcher)
            .args(args)
            .current_dir(working_directory(launcher))
            // The extensions a session hosts run their own language servers,
            // so the child needs the toolchain directories even when a desktop
            // launcher started ttyx with a minimal PATH.
            .env("PATH", augmented_path(base))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(unix)]
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command.spawn().map_err(|e| {
            format!(
                "cannot spawn VS Code Node executable {}: {e}",
                node.display()
            )
        })?;
        let pid = child.id().ok_or("VS Code child has no pid")?;
        locked.pids.insert(pid);
        let stdout = tokio::spawn(capture(
            child.stdout.take().unwrap(),
            "stdout",
            logs.clone(),
        ));
        let stderr = tokio::spawn(capture(
            child.stderr.take().unwrap(),
            "stderr",
            logs.clone(),
        ));
        Ok(Self {
            child,
            group: Some(Group {
                pid,
                groups: groups.clone(),
            }),
            stdout: Some(stdout),
            stderr: Some(stderr),
        })
    }

    pub async fn cleanup(&mut self) -> Vec<u8> {
        if let Some(group) = &self.group {
            kill_group(group.pid);
        }
        let _ = self.child.start_kill();
        let _ = self.child.wait().await;
        let stdout = finish(&mut self.stdout).await;
        let _ = finish(&mut self.stderr).await;
        self.group.take();
        stdout
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        self.group.take();
        let _ = self.child.start_kill();
        for task in [&mut self.stdout, &mut self.stderr] {
            if let Some(task) = task.take() {
                task.abort();
            }
        }
    }
}

async fn finish(task: &mut Option<JoinHandle<Vec<u8>>>) -> Vec<u8> {
    let Some(mut handle) = task.take() else {
        return Vec::new();
    };
    match tokio::time::timeout(Duration::from_millis(250), &mut handle).await {
        Ok(Ok(bytes)) => bytes,
        _ => {
            handle.abort();
            Vec::new()
        }
    }
}

async fn capture(mut reader: impl AsyncRead + Unpin, stream: &'static str, logs: Logs) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut pending: Vec<u8> = Vec::new();
    let mut buffer = [0; 4096];
    loop {
        match reader.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let remaining = OUTPUT_LIMIT.saturating_sub(bytes.len());
                bytes.extend_from_slice(&buffer[..n.min(remaining)]);
                pending.extend_from_slice(&buffer[..n]);
                while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                    let line: Vec<u8> = pending.drain(..=end).collect();
                    logs.push(stream, &String::from_utf8_lossy(&line));
                }
                // A child that never writes a newline still lands in the log.
                if pending.len() > OUTPUT_LIMIT {
                    logs.push(stream, &String::from_utf8_lossy(&pending));
                    pending.clear();
                }
            }
        }
    }
    if !pending.is_empty() {
        logs.push(stream, &String::from_utf8_lossy(&pending));
    }
    bytes
}
