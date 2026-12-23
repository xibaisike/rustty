use super::logs::Logs;
use crate::lsp::toolchain::augmented_path;
#[cfg(windows)]
use std::collections::BTreeMap;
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
#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
        },
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{
            OpenProcess, OpenThread, ResumeThread, CREATE_SUSPENDED, PROCESS_SET_QUOTA,
            PROCESS_TERMINATE, THREAD_SUSPEND_RESUME,
        },
    },
};

pub(super) const OUTPUT_LIMIT: usize = 64 * 1024;

#[derive(Default)]
pub(super) struct Groups {
    closed: bool,
    pub(super) pids: BTreeSet<u32>,
    #[cfg(windows)]
    jobs: BTreeMap<u32, Arc<WindowsJob>>,
}

impl Groups {
    pub fn close(&mut self) {
        self.closed = true;
        #[cfg(unix)]
        for &pid in &self.pids {
            kill_group(pid);
        }
        #[cfg(windows)]
        for job in self.jobs.values() {
            job.terminate();
        }
    }
}

#[cfg(unix)]
fn kill_group(pid: u32) {
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

#[cfg(windows)]
struct WindowsJob {
    handle: HANDLE,
}

#[cfg(windows)]
// The handle is owned by this value and the Win32 job APIs are thread-safe.
unsafe impl Send for WindowsJob {}
#[cfg(windows)]
unsafe impl Sync for WindowsJob {}

#[cfg(windows)]
impl WindowsJob {
    fn create() -> Result<Self, String> {
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(format!(
                "CreateJobObject failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        let job = Self { handle };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = unsafe {
            SetInformationJobObject(
                job.handle,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&info).cast(),
                std::mem::size_of_val(&info) as u32,
            )
        };
        if configured == 0 {
            return Err(format!(
                "SetInformationJobObject failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(job)
    }

    fn assign(&self, pid: u32) -> Result<(), String> {
        let process = unsafe { OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid) };
        if process.is_null() {
            return Err(format!(
                "OpenProcess({pid}) failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        let assigned = unsafe { AssignProcessToJobObject(self.handle, process) };
        let error = (assigned == 0).then(std::io::Error::last_os_error);
        unsafe {
            CloseHandle(process);
        }
        error.map_or(Ok(()), |error| {
            Err(format!("AssignProcessToJobObject({pid}) failed: {error}"))
        })
    }

    fn terminate(&self) {
        unsafe {
            TerminateJobObject(self.handle, 1);
        }
    }
}

#[cfg(windows)]
impl Drop for WindowsJob {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.handle);
        }
    }
}

#[cfg(windows)]
fn resume_process(pid: u32) -> Result<(), String> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) };
    if snapshot.is_null() || snapshot == INVALID_HANDLE_VALUE {
        return Err(format!(
            "CreateToolhelp32Snapshot failed: {}",
            std::io::Error::last_os_error()
        ));
    }
    let mut entry = THREADENTRY32 {
        dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
        ..Default::default()
    };
    let mut resumed = false;
    let mut failure = None;
    let mut current = unsafe { Thread32First(snapshot, &mut entry) } != 0;
    while current {
        if entry.th32OwnerProcessID == pid {
            let thread = unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID) };
            if !thread.is_null() {
                if unsafe { ResumeThread(thread) } == u32::MAX {
                    failure = Some(format!(
                        "ResumeThread({pid}) failed: {}",
                        std::io::Error::last_os_error()
                    ));
                    unsafe {
                        CloseHandle(thread);
                    }
                    break;
                }
                unsafe {
                    CloseHandle(thread);
                }
                resumed = true;
            }
        }
        current = unsafe { Thread32Next(snapshot, &mut entry) } != 0;
    }
    unsafe {
        CloseHandle(snapshot);
    }
    if let Some(failure) = failure {
        return Err(failure);
    }
    if !resumed {
        return Err(format!("VS Code child {pid} has no resumable thread"));
    }
    Ok(())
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
    #[cfg(windows)]
    job: Arc<WindowsJob>,
}

impl Group {
    fn kill(&self) {
        #[cfg(unix)]
        kill_group(self.pid);
        #[cfg(windows)]
        self.job.terminate();
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        let mut groups = self.groups.lock().unwrap();
        self.kill();
        groups.pids.remove(&self.pid);
        #[cfg(windows)]
        groups.jobs.remove(&self.pid);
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
        #[cfg(windows)]
        {
            // The child stays suspended until it belongs to a job object, so no
            // descendant can escape the tree before cleanup can terminate it.
            command.creation_flags(CREATE_SUSPENDED);
        }
        #[cfg(windows)]
        let job = Arc::new(WindowsJob::create()?);
        let mut child = command.spawn().map_err(|e| {
            format!(
                "cannot spawn VS Code Node executable {}: {e}",
                node.display()
            )
        })?;
        let pid = child.id().ok_or("VS Code child has no pid")?;
        #[cfg(windows)]
        {
            if let Err(error) = job.assign(pid).and_then(|()| resume_process(pid)) {
                let _ = child.start_kill();
                job.terminate();
                return Err(error);
            }
            locked.jobs.insert(pid, job.clone());
        }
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
                #[cfg(windows)]
                job,
            }),
            stdout: Some(stdout),
            stderr: Some(stderr),
        })
    }

    pub async fn cleanup(&mut self) -> Vec<u8> {
        if let Some(group) = &self.group {
            group.kill();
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
