//! Read-only inspection of session-owned process trees and their TCP/UDP
//! listeners, backed by Linux `/proc`.
//!
//! Every read is best-effort: a process that exits mid-scan is skipped (or
//! reported with missing optional fields) rather than failing the whole
//! snapshot. Where `/proc` is absent or unreadable the snapshot reports a
//! structured inspection-unavailable state instead of host data.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Root identity of one session's PTY, snapshotted under the session map
/// lock so `/proc` traversal happens without holding it.
#[derive(Debug, Clone)]
pub struct ProcessRoot {
    pub name: String,
    /// A PTY handle exists (the PTY was spawned at least once; it may have
    /// exited since).
    pub pty_started: bool,
    /// Retained PTY root PID; cleared when the root process exits.
    pub root_pid: Option<u32>,
    /// `/proc` start-time identity captured at spawn, checked during
    /// collection to reject PID reuse of a stale root.
    pub root_start: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessRecord {
    pub pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ppid: Option<u32>,
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenerRecord {
    /// "tcp" or "udp".
    pub protocol: String,
    pub local_address: String,
    pub local_port: u16,
    pub pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionProcesses {
    pub name: String,
    /// "running" | "notStarted" | "unavailable"
    pub state: &'static str,
    pub processes: Vec<ProcessRecord>,
    pub listeners: Vec<ListenerRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSnapshot {
    /// "ready" | "unavailable"
    pub state: &'static str,
    pub sessions: Vec<SessionProcesses>,
}

impl ProcessSnapshot {
    pub fn unavailable() -> Self {
        Self {
            state: "unavailable",
            sessions: Vec::new(),
        }
    }
}

/// Parsed subset of `/proc/<pid>/stat`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ProcEntry {
    pid: u32,
    ppid: Option<u32>,
    comm: String,
    state: Option<String>,
    start_time: Option<u64>,
}

/// Parse `/proc/<pid>/stat`. The comm field may contain spaces and
/// parentheses, so bracket it with the first `(` and the last `)`.
fn parse_stat(content: &str) -> Option<ProcEntry> {
    let open = content.find('(')?;
    let close = content.rfind(')')?;
    if close <= open {
        return None;
    }
    let pid: u32 = content[..open].trim().parse().ok()?;
    let comm = content[open + 1..close].to_string();
    let rest: Vec<&str> = content[close + 1..].split_whitespace().collect();
    // Fields after comm: 3=state, 4=ppid, ... 22=starttime → rest[0], rest[1],
    // ..., rest[19].
    if rest.len() < 20 {
        return None;
    }
    let state = rest[0].chars().next().map(|c| c.to_string());
    let ppid = rest[1].parse::<u32>().ok();
    let start_time = rest[19].parse::<u64>().ok();
    Some(ProcEntry {
        pid,
        ppid,
        comm,
        state,
        start_time,
    })
}

fn read_stat(proc_root: &Path, pid: u32) -> Option<ProcEntry> {
    let content = std::fs::read_to_string(proc_root.join(pid.to_string()).join("stat")).ok()?;
    parse_stat(&content)
}

/// Start-time identity of a live process, captured at PTY spawn so a reused
/// PID can be rejected later. `None` where `/proc` is unavailable.
pub(crate) fn current_start_time(pid: u32) -> Option<u64> {
    read_stat(Path::new("/proc"), pid).and_then(|entry| entry.start_time)
}

/// Resolve `/proc/<pid>/cwd`: the fallback cwd source for sessions whose
/// shell never emits OSC 7 (a default bash, for one). `None` where `/proc`
/// is unavailable, the process is gone, or the directory is unreadable or
/// deleted (the kernel marks a removed target with a ` (deleted)` suffix
/// that is not part of the real path).
///
/// Unlike the logical `$PWD` an OSC 7 report carries, the readlink result
/// is canonical — the two sources must never mix on the same session.
pub(crate) fn process_cwd(proc_root: &Path, pid: u32) -> Option<String> {
    let path = std::fs::read_link(proc_root.join(pid.to_string()).join("cwd")).ok()?;
    let text = path.to_str()?;
    if text.ends_with(" (deleted)") {
        return None;
    }
    Some(text.to_string())
}

/// Snapshot the process table. `None` means process inspection is wholly
/// unavailable (no `/proc`, unreadable, or no readable processes at all).
fn read_process_table(proc_root: &Path) -> Option<HashMap<u32, ProcEntry>> {
    let entries = std::fs::read_dir(proc_root).ok()?;
    let mut table = HashMap::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Ok(pid) = name.parse::<u32>() else {
            continue;
        };
        // A process that exits between listing and reading is skipped.
        if let Some(stat) = read_stat(proc_root, pid) {
            table.insert(pid, stat);
        }
    }
    if table.is_empty() {
        return None;
    }
    Some(table)
}

/// BFS the descendants of `root` over one table snapshot, claiming every
/// reached PID so an overlapping root from a later session cannot own it.
fn walk_tree(table: &HashMap<u32, ProcEntry>, root: u32, claimed: &mut HashSet<u32>) -> Vec<u32> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, entry) in table {
        if let Some(ppid) = entry.ppid {
            children.entry(ppid).or_default().push(*pid);
        }
    }
    let mut tree = Vec::new();
    let mut queue = VecDeque::from([root]);
    while let Some(pid) = queue.pop_front() {
        if !claimed.insert(pid) {
            continue;
        }
        tree.push(pid);
        if let Some(kids) = children.get(&pid) {
            for kid in kids {
                queue.push_back(*kid);
            }
        }
    }
    tree.sort_unstable();
    tree
}

/// Command line from `/proc/<pid>/cmdline`, falling back to the bracketed
/// comm name for kernel-style or vanished entries.
fn read_command(proc_root: &Path, pid: u32, comm: &str) -> String {
    if let Ok(raw) = std::fs::read(proc_root.join(pid.to_string()).join("cmdline")) {
        let parts: Vec<String> = raw
            .split(|byte| *byte == 0)
            .filter(|part| !part.is_empty())
            .map(|part| String::from_utf8_lossy(part).into_owned())
            .collect();
        if !parts.is_empty() {
            return parts.join(" ");
        }
    }
    format!("[{comm}]")
}

fn build_record(proc_root: &Path, entry: &ProcEntry) -> ProcessRecord {
    let cwd = std::fs::read_link(proc_root.join(entry.pid.to_string()).join("cwd"))
        .ok()
        .map(|path| path.to_string_lossy().into_owned());
    ProcessRecord {
        pid: entry.pid,
        ppid: entry.ppid,
        command: read_command(proc_root, entry.pid, &entry.comm),
        state: entry.state.clone(),
        cwd,
    }
}

/// Socket inodes owned by `pid`, discovered from its `/proc/<pid>/fd` links.
/// Unreadable fd directories (exited or foreign-owned processes) contribute
/// nothing.
fn socket_inodes(proc_root: &Path, pid: u32) -> HashSet<u64> {
    let mut inodes = HashSet::new();
    let fd_dir = proc_root.join(pid.to_string()).join("fd");
    let Ok(entries) = std::fs::read_dir(fd_dir) else {
        return inodes;
    };
    for entry in entries.flatten() {
        let Ok(target) = std::fs::read_link(entry.path()) else {
            continue;
        };
        let target = target.to_string_lossy();
        let Some(inner) = target
            .strip_prefix("socket:[")
            .and_then(|rest| rest.strip_suffix(']'))
        else {
            continue;
        };
        if let Ok(inode) = inner.parse::<u64>() {
            inodes.insert(inode);
        }
    }
    inodes
}

/// Kernel TCP LISTEN state in `/proc/net/tcp{,6}`.
const TCP_LISTEN: u8 = 0x0A;

#[derive(Debug, Clone, PartialEq, Eq)]
struct SocketEntry {
    protocol: &'static str,
    local_address: String,
    local_port: u16,
    remote_is_unconnected: bool,
    state: u8,
    inode: u64,
}

/// Decode a `/proc/net/*` hex address. IPv4 is one little-endian u32; IPv6
/// is four little-endian u32 words.
fn decode_address(hex: &str, ipv6: bool) -> Option<String> {
    if !ipv6 {
        if hex.len() != 8 {
            return None;
        }
        let raw = u32::from_str_radix(hex, 16).ok()?;
        let bytes = raw.to_le_bytes();
        return Some(format!(
            "{}.{}.{}.{}",
            bytes[0], bytes[1], bytes[2], bytes[3]
        ));
    }
    if hex.len() != 32 {
        return None;
    }
    let mut bytes = [0u8; 16];
    for word in 0..4 {
        let raw = u32::from_str_radix(&hex[word * 8..word * 8 + 8], 16).ok()?;
        bytes[word * 4..word * 4 + 4].copy_from_slice(&raw.to_le_bytes());
    }
    Some(std::net::Ipv6Addr::from(bytes).to_string())
}

fn parse_socket_line(line: &str, protocol: &'static str, ipv6: bool) -> Option<SocketEntry> {
    let fields: Vec<&str> = line.split_whitespace().collect();
    // sl local_address rem_address st tx_queue:rx_queue tr:tm->when retrnsmt
    // uid timeout inode ...
    if fields.len() < 10 {
        return None;
    }
    let (local_addr, local_port) = fields[1].rsplit_once(':')?;
    let (remote_addr, remote_port) = fields[2].rsplit_once(':')?;
    let local_address = decode_address(local_addr, ipv6)?;
    let local_port = u16::from_str_radix(local_port, 16).ok()?;
    let remote_port = u16::from_str_radix(remote_port, 16).ok()?;
    let remote_is_unconnected =
        remote_port == 0 && !remote_addr.is_empty() && remote_addr.chars().all(|c| c == '0');
    let state = u8::from_str_radix(fields[3], 16).ok()?;
    let inode: u64 = fields[9].parse().ok()?;
    if inode == 0 {
        return None;
    }
    Some(SocketEntry {
        protocol,
        local_address,
        local_port,
        remote_is_unconnected,
        state,
        inode,
    })
}

fn parse_socket_table(content: &str, protocol: &'static str, ipv6: bool) -> Vec<SocketEntry> {
    // The first line is the column header; malformed lines are skipped so a
    // corrupt entry never fails the whole table.
    content
        .lines()
        .skip(1)
        .filter_map(|line| parse_socket_line(line, protocol, ipv6))
        .collect()
}

fn read_socket_tables(proc_root: &Path) -> Vec<SocketEntry> {
    let mut entries = Vec::new();
    for (file, protocol, ipv6) in [
        ("net/tcp", "tcp", false),
        ("net/tcp6", "tcp", true),
        ("net/udp", "udp", false),
        ("net/udp6", "udp", true),
    ] {
        if let Ok(content) = std::fs::read_to_string(proc_root.join(file)) {
            entries.extend(parse_socket_table(&content, protocol, ipv6));
        }
    }
    entries
}

/// True when a socket table entry is a listener: TCP in LISTEN, or a UDP
/// socket bound to a local port with no connected remote (UDP has no
/// LISTEN state).
fn is_listener(entry: &SocketEntry) -> bool {
    match entry.protocol {
        "tcp" => entry.state == TCP_LISTEN,
        _ => entry.local_port != 0 && entry.remote_is_unconnected,
    }
}

/// Match socket-table entries against the socket inodes owned by `pids`,
/// keeping only listeners and deduplicating sockets visible through
/// multiple descriptors or inherited across a fork.
fn collect_listeners(
    proc_root: &Path,
    tables: &[SocketEntry],
    pids: &[u32],
    commands: &HashMap<u32, String>,
) -> Vec<ListenerRecord> {
    let mut inode_owner: HashMap<u64, u32> = HashMap::new();
    for pid in pids {
        for inode in socket_inodes(proc_root, *pid) {
            // First (lowest) PID to claim the inode wins; a socket shared by
            // duplicated descriptors yields one record.
            inode_owner.entry(inode).or_insert(*pid);
        }
    }
    let mut seen: HashSet<(&'static str, &str, u16)> = HashSet::new();
    let mut listeners = Vec::new();
    for entry in tables {
        if !is_listener(entry) {
            continue;
        }
        let Some(&pid) = inode_owner.get(&entry.inode) else {
            continue;
        };
        if !seen.insert((entry.protocol, &entry.local_address, entry.local_port)) {
            continue;
        }
        listeners.push(ListenerRecord {
            protocol: entry.protocol.to_string(),
            local_address: entry.local_address.clone(),
            local_port: entry.local_port,
            pid,
            command: commands.get(&pid).cloned(),
        });
    }
    listeners.sort_by(|a, b| {
        (&a.protocol, a.local_port, &a.local_address).cmp(&(
            &b.protocol,
            b.local_port,
            &b.local_address,
        ))
    });
    listeners
}

/// Collect the all-session snapshot against the real `/proc`.
pub fn collect_snapshot(roots: &[ProcessRoot]) -> ProcessSnapshot {
    collect_snapshot_at(Path::new("/proc"), roots)
}

fn collect_snapshot_at(proc_root: &Path, roots: &[ProcessRoot]) -> ProcessSnapshot {
    let Some(table) = read_process_table(proc_root) else {
        return ProcessSnapshot::unavailable();
    };
    let tables = read_socket_tables(proc_root);
    let mut claimed: HashSet<u32> = HashSet::new();
    let mut sessions = Vec::with_capacity(roots.len());
    for root in roots {
        let group = |state: &'static str| SessionProcesses {
            name: root.name.clone(),
            state,
            processes: Vec::new(),
            listeners: Vec::new(),
        };
        let Some(root_pid) = root.root_pid else {
            // No retained root PID: either the PTY was never spawned, or the
            // root exited and its PID was cleared.
            sessions.push(group(if root.pty_started {
                "unavailable"
            } else {
                "notStarted"
            }));
            continue;
        };
        // PID-reuse check: the root must exist and, when a start-time
        // identity was captured at spawn, still match it.
        let alive = table
            .get(&root_pid)
            .map(|entry| match (root.root_start, entry.start_time) {
                (Some(expected), Some(actual)) => expected == actual,
                _ => true,
            })
            .unwrap_or(false);
        if !alive || claimed.contains(&root_pid) {
            sessions.push(group("unavailable"));
            continue;
        }
        let tree = walk_tree(&table, root_pid, &mut claimed);
        let mut commands: HashMap<u32, String> = HashMap::new();
        let mut records = Vec::with_capacity(tree.len());
        for pid in &tree {
            let entry = &table[pid];
            let record = build_record(proc_root, entry);
            commands.insert(*pid, record.command.clone());
            records.push(record);
        }
        let listeners = collect_listeners(proc_root, &tables, &tree, &commands);
        sessions.push(SessionProcesses {
            name: root.name.clone(),
            state: "running",
            processes: records,
            listeners,
        });
    }
    ProcessSnapshot {
        state: "ready",
        sessions,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_proc(tag: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-proc-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    struct FakeProc {
        cmdline: Option<&'static str>,
        cwd: Option<PathBuf>,
        fds: Vec<&'static str>,
    }

    impl Default for FakeProc {
        fn default() -> Self {
            Self {
                cmdline: None,
                cwd: None,
                fds: Vec::new(),
            }
        }
    }

    /// Write a minimal `/proc/<pid>` directory. The stat tail carries 17
    /// filler fields between ppid and starttime (field 22).
    fn add_proc(
        proc_root: &Path,
        pid: u32,
        comm: &str,
        state: &str,
        ppid: u32,
        start: u64,
        fake: &FakeProc,
    ) {
        let dir = proc_root.join(pid.to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let mut rest = format!("{state} {ppid}");
        for _ in 0..17 {
            rest.push_str(" 0");
        }
        rest.push_str(&format!(" {start} 0 0 0 0"));
        std::fs::write(dir.join("stat"), format!("{pid} ({comm}) {rest}\n")).unwrap();
        if let Some(cmdline) = fake.cmdline {
            let raw = cmdline.replace(' ', "\0");
            std::fs::write(dir.join("cmdline"), format!("{raw}\0")).unwrap();
        }
        #[cfg(unix)]
        {
            if let Some(cwd) = &fake.cwd {
                std::os::unix::fs::symlink(cwd, dir.join("cwd")).unwrap();
            }
            if !fake.fds.is_empty() {
                let fd_dir = dir.join("fd");
                std::fs::create_dir_all(&fd_dir).unwrap();
                for (index, target) in fake.fds.iter().enumerate() {
                    std::os::unix::fs::symlink(target, fd_dir.join(index.to_string())).unwrap();
                }
            }
        }
    }

    fn root(
        name: &str,
        pty_started: bool,
        root_pid: Option<u32>,
        root_start: Option<u64>,
    ) -> ProcessRoot {
        ProcessRoot {
            name: name.to_string(),
            pty_started,
            root_pid,
            root_start,
        }
    }

    fn pids(group: &SessionProcesses) -> Vec<u32> {
        group.processes.iter().map(|p| p.pid).collect()
    }

    #[test]
    fn unstarted_session_is_explicit_and_fabricates_nothing() {
        let proc_root = temp_proc("unstarted");
        add_proc(&proc_root, 100, "sh", "S", 1, 5000, &FakeProc::default());
        let snapshot = collect_snapshot_at(&proc_root, &[root("idle", false, None, None)]);
        assert_eq!(snapshot.state, "ready");
        assert_eq!(snapshot.sessions.len(), 1);
        let group = &snapshot.sessions[0];
        assert_eq!(group.name, "idle");
        assert_eq!(group.state, "notStarted");
        assert!(group.processes.is_empty());
        assert!(group.listeners.is_empty());
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn exited_root_is_unavailable_not_not_started() {
        let proc_root = temp_proc("exited");
        add_proc(&proc_root, 100, "sh", "S", 1, 5000, &FakeProc::default());
        // A PTY existed once, but its root PID was cleared on exit.
        let snapshot = collect_snapshot_at(&proc_root, &[root("gone", true, None, None)]);
        assert_eq!(snapshot.sessions[0].state, "unavailable");
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn tree_is_confined_to_the_session_root() {
        let proc_root = temp_proc("confined");
        add_proc(
            &proc_root,
            100,
            "sh",
            "S",
            1,
            5000,
            &FakeProc {
                cmdline: Some("/bin/sh"),
                ..FakeProc::default()
            },
        );
        add_proc(
            &proc_root,
            101,
            "python3",
            "S",
            100,
            5001,
            &FakeProc {
                cmdline: Some("python3 -m http.server 8000"),
                ..FakeProc::default()
            },
        );
        add_proc(
            &proc_root,
            102,
            "worker",
            "S",
            101,
            5002,
            &FakeProc::default(),
        );
        // Unrelated host processes: not reachable from the session root.
        add_proc(&proc_root, 200, "sshd", "S", 1, 4000, &FakeProc::default());
        add_proc(
            &proc_root,
            201,
            "attacker",
            "S",
            200,
            4001,
            &FakeProc::default(),
        );

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), Some(5000))]);
        let group = &snapshot.sessions[0];
        assert_eq!(group.state, "running");
        assert_eq!(pids(group), vec![100, 101, 102]);
        let python = group.processes.iter().find(|p| p.pid == 101).unwrap();
        assert_eq!(python.command, "python3 -m http.server 8000");
        assert_eq!(python.ppid, Some(100));
        assert_eq!(python.state.as_deref(), Some("S"));
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn root_start_identity_mismatch_is_unavailable() {
        let proc_root = temp_proc("reuse");
        add_proc(&proc_root, 100, "sh", "S", 1, 5000, &FakeProc::default());
        add_proc(
            &proc_root,
            101,
            "evil",
            "S",
            100,
            5001,
            &FakeProc::default(),
        );
        // Spawn captured start 4000, but PID 100 was reused by a new process.
        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), Some(4000))]);
        let group = &snapshot.sessions[0];
        assert_eq!(group.state, "unavailable");
        assert!(group.processes.is_empty());
        // Match accepts the same identity.
        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), Some(5000))]);
        assert_eq!(snapshot.sessions[0].state, "running");
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn missing_root_process_is_unavailable() {
        let proc_root = temp_proc("vanished");
        add_proc(&proc_root, 100, "sh", "S", 1, 5000, &FakeProc::default());
        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(999), None)]);
        assert_eq!(snapshot.sessions[0].state, "unavailable");
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn overlapping_roots_belong_to_the_first_session() {
        let proc_root = temp_proc("overlap");
        add_proc(&proc_root, 100, "sh", "S", 1, 5000, &FakeProc::default());
        add_proc(
            &proc_root,
            101,
            "child",
            "S",
            100,
            5001,
            &FakeProc::default(),
        );
        let snapshot = collect_snapshot_at(
            &proc_root,
            &[
                root("first", true, Some(100), None),
                root("second", true, Some(100), None),
            ],
        );
        assert_eq!(snapshot.sessions[0].state, "running");
        assert_eq!(pids(&snapshot.sessions[0]), vec![100, 101]);
        assert_eq!(snapshot.sessions[1].state, "unavailable");
        assert!(snapshot.sessions[1].processes.is_empty());
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn processes_exiting_during_collection_are_tolerated() {
        let proc_root = temp_proc("churn");
        add_proc(
            &proc_root,
            100,
            "sh",
            "S",
            1,
            5000,
            &FakeProc {
                cmdline: Some("/bin/sh"),
                ..FakeProc::default()
            },
        );
        add_proc(
            &proc_root,
            101,
            "half-gone",
            "S",
            100,
            5001,
            &FakeProc::default(),
        );
        // 102's stat references the tree but the directory is an unreadable
        // shell: it vanished between listing and reading.
        std::fs::create_dir_all(proc_root.join("102")).unwrap();
        // 103 claims 102 (vanished) as parent; it must not be pulled in.
        add_proc(
            &proc_root,
            103,
            "orphan",
            "S",
            102,
            5002,
            &FakeProc::default(),
        );

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), Some(5000))]);
        let group = &snapshot.sessions[0];
        assert_eq!(group.state, "running");
        assert_eq!(pids(group), vec![100, 101]);
        let half_gone = group.processes.iter().find(|p| p.pid == 101).unwrap();
        // cmdline vanished with the process: fall back to the comm name.
        assert_eq!(half_gone.command, "[half-gone]");
        assert_eq!(half_gone.cwd, None);
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn stat_parsing_handles_paren_comm_and_rejects_garbage() {
        let entry = parse_stat("7 (weird (name)) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 42 0 0 0 0")
            .expect("parses");
        assert_eq!(entry.pid, 7);
        assert_eq!(entry.comm, "weird (name)");
        assert_eq!(entry.ppid, Some(1));
        assert_eq!(entry.state.as_deref(), Some("S"));
        assert_eq!(entry.start_time, Some(42));

        assert!(parse_stat("").is_none());
        assert!(parse_stat("no-parens-at-all").is_none());
        assert!(parse_stat("x (y) S").is_none());
        assert!(parse_stat("7 (unterminated S 1").is_none());
    }

    #[test]
    fn missing_proc_root_is_a_structured_unavailable_response() {
        let proc_root = temp_proc("nothing").join("does-not-exist");
        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(1), None)]);
        assert_eq!(snapshot.state, "unavailable");
        assert!(snapshot.sessions.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn process_cwd_reads_links_and_skips_deleted_or_missing_targets() {
        let proc_root = temp_proc("process-cwd");
        let target = proc_root.join("workdir");
        std::fs::create_dir_all(&target).unwrap();

        let live = proc_root.join("100");
        std::fs::create_dir_all(&live).unwrap();
        std::os::unix::fs::symlink(&target, live.join("cwd")).unwrap();
        assert_eq!(
            process_cwd(&proc_root, 100).as_deref(),
            Some(target.to_str().unwrap())
        );

        // The kernel marks a removed directory with a ` (deleted)` suffix;
        // the probe must not adopt the dangling path.
        let gone = proc_root.join("gone (deleted)");
        let removed = proc_root.join("101");
        std::fs::create_dir_all(&removed).unwrap();
        std::os::unix::fs::symlink(&gone, removed.join("cwd")).unwrap();
        assert_eq!(process_cwd(&proc_root, 101), None);

        // A vanished process resolves to no update.
        assert_eq!(process_cwd(&proc_root, 999), None);
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn record_carries_cwd_when_readable() {
        let proc_root = temp_proc("cwd");
        let target = proc_root.join("workdir");
        std::fs::create_dir_all(&target).unwrap();
        add_proc(
            &proc_root,
            100,
            "sh",
            "S",
            1,
            5000,
            &FakeProc {
                cwd: Some(target.clone()),
                ..FakeProc::default()
            },
        );
        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), None)]);
        let record = &snapshot.sessions[0].processes[0];
        assert_eq!(record.cwd, Some(target.to_string_lossy().into_owned()));
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    // --- socket table parsing and listener association ---------------

    const TCP_HEADER: &str = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";

    fn tcp_line(local: &str, remote: &str, st: &str, inode: u64) -> String {
        format!("   0: {local} {remote} {st} 00000000:00000000 00:00000000 00000000  1000        0 {inode} 1 0000000000000000 100 0 0 10 0")
    }

    #[cfg(unix)]
    fn listener_proc(
        proc_root: &Path,
        pid: u32,
        ppid: u32,
        cmdline: &'static str,
        fds: Vec<&'static str>,
    ) {
        add_proc(
            proc_root,
            pid,
            "svc",
            "S",
            ppid,
            5000 + pid as u64,
            &FakeProc {
                cmdline: Some(cmdline),
                fds,
                ..FakeProc::default()
            },
        );
    }

    #[cfg(unix)]
    #[test]
    fn tcp_listeners_are_matched_and_established_excluded() {
        let proc_root = temp_proc("tcp");
        listener_proc(&proc_root, 100, 1, "/bin/sh", vec![]);
        listener_proc(
            &proc_root,
            101,
            100,
            "python3 -m http.server 8000",
            vec!["socket:[111]", "socket:[222]"],
        );
        let mut tcp = String::from(TCP_HEADER);
        tcp.push('\n');
        // LISTEN on 127.0.0.1:8000 owned by the session.
        tcp.push_str(&tcp_line("0100007F:1F40", "00000000:0000", "0A", 111));
        tcp.push('\n');
        // ESTABLISHED outbound connection: never a listener.
        tcp.push_str(&tcp_line("0100007F:9C40", "08080808:0050", "01", 222));
        tcp.push('\n');
        // LISTEN owned by a host process outside the session: no fd reference.
        tcp.push_str(&tcp_line("00000000:0016", "00000000:0000", "0A", 999));
        tcp.push('\n');
        std::fs::create_dir_all(proc_root.join("net")).unwrap();
        std::fs::write(proc_root.join("net/tcp"), tcp).unwrap();

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), None)]);
        let group = &snapshot.sessions[0];
        assert_eq!(group.state, "running");
        assert_eq!(group.listeners.len(), 1);
        let listener = &group.listeners[0];
        assert_eq!(listener.protocol, "tcp");
        assert_eq!(listener.local_address, "127.0.0.1");
        assert_eq!(listener.local_port, 8000);
        assert_eq!(listener.pid, 101);
        assert_eq!(
            listener.command.as_deref(),
            Some("python3 -m http.server 8000")
        );
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn udp_bound_unconnected_sockets_are_listeners_connected_are_not() {
        let proc_root = temp_proc("udp");
        listener_proc(
            &proc_root,
            100,
            1,
            "dnsmasq",
            vec!["socket:[333]", "socket:[444]", "socket:[555]"],
        );
        let mut udp = String::from(TCP_HEADER);
        udp.push('\n');
        // Bound, unconnected UDP on 0.0.0.0:5353 → listener.
        udp.push_str(&tcp_line("00000000:14E9", "00000000:0000", "07", 333));
        udp.push('\n');
        // Connected UDP (remote set): excluded like any established socket.
        udp.push_str(&tcp_line("0100007F:C000", "08080808:0035", "07", 444));
        udp.push('\n');
        // Unbound port-0 socket: excluded (no local endpoint to display).
        udp.push_str(&tcp_line("00000000:0000", "00000000:0000", "07", 555));
        udp.push('\n');
        std::fs::create_dir_all(proc_root.join("net")).unwrap();
        std::fs::write(proc_root.join("net/udp"), udp).unwrap();

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), None)]);
        let listeners = &snapshot.sessions[0].listeners;
        assert_eq!(listeners.len(), 1);
        assert_eq!(listeners[0].protocol, "udp");
        assert_eq!(listeners[0].local_address, "0.0.0.0");
        assert_eq!(listeners[0].local_port, 5353);
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn ipv6_listeners_are_decoded() {
        let proc_root = temp_proc("tcp6");
        listener_proc(
            &proc_root,
            100,
            1,
            "svc",
            vec!["socket:[666]", "socket:[667]"],
        );
        let mut tcp6 = String::from(TCP_HEADER);
        tcp6.push('\n');
        // ::1 port 8080 (0x1F90), LISTEN.
        tcp6.push_str(&tcp_line(
            "00000000000000000000000001000000:1F90",
            "00000000000000000000000000000000:0000",
            "0A",
            666,
        ));
        tcp6.push('\n');
        // :: port 53 (0x0035) UDP, unconnected.
        std::fs::create_dir_all(proc_root.join("net")).unwrap();
        std::fs::write(proc_root.join("net/tcp6"), tcp6).unwrap();
        let mut udp6 = String::from(TCP_HEADER);
        udp6.push('\n');
        udp6.push_str(&tcp_line(
            "00000000000000000000000000000000:0035",
            "00000000000000000000000000000000:0000",
            "07",
            667,
        ));
        udp6.push('\n');
        std::fs::write(proc_root.join("net/udp6"), udp6).unwrap();

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), None)]);
        let listeners = &snapshot.sessions[0].listeners;
        assert_eq!(listeners.len(), 2);
        let tcp = listeners.iter().find(|l| l.protocol == "tcp").unwrap();
        assert_eq!(tcp.local_address, "::1");
        assert_eq!(tcp.local_port, 8080);
        let udp = listeners.iter().find(|l| l.protocol == "udp").unwrap();
        assert_eq!(udp.local_address, "::");
        assert_eq!(udp.local_port, 53);
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn shared_sockets_deduplicate_to_one_record() {
        let proc_root = temp_proc("dedupe");
        // Parent and child both hold a descriptor for the same socket (fork
        // inheritance), and the child holds it twice.
        listener_proc(&proc_root, 100, 1, "master", vec!["socket:[777]"]);
        listener_proc(
            &proc_root,
            101,
            100,
            "worker",
            vec!["socket:[777]", "socket:[777]"],
        );
        let mut tcp = String::from(TCP_HEADER);
        tcp.push('\n');
        tcp.push_str(&tcp_line("00000000:2328", "00000000:0000", "0A", 777));
        tcp.push('\n');
        std::fs::create_dir_all(proc_root.join("net")).unwrap();
        std::fs::write(proc_root.join("net/tcp"), tcp).unwrap();

        let snapshot = collect_snapshot_at(&proc_root, &[root("a", true, Some(100), None)]);
        let listeners = &snapshot.sessions[0].listeners;
        assert_eq!(listeners.len(), 1);
        assert_eq!(listeners[0].local_port, 9000);
        assert_eq!(listeners[0].pid, 100);
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn invalid_socket_table_entries_are_skipped() {
        let mut content = String::from(TCP_HEADER);
        content.push('\n');
        for line in [
            "",
            "garbage",
            "too: few fields",
            "0: ZZZZZZZZ:1F40 00000000:0000 0A 0:0 0:0 0 0 0 111",
            "0: 0100007F:GGGG 00000000:0000 0A 0:0 0:0 0 0 0 111",
            "0: 0100007F:1F40 00000000:0000 XX 0:0 0:0 0 0 0 111",
            "0: 0100007F:1F40 00000000:0000 0A 0:0 0:0 0 0 0 notaninode",
            // inode 0 is not a real socket.
            "0: 0100007F:1F40 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 0",
        ] {
            content.push_str(line);
            content.push('\n');
        }
        content.push_str(&tcp_line("0100007F:1F40", "00000000:0000", "0A", 111));
        content.push('\n');
        let entries = parse_socket_table(&content, "tcp", false);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].inode, 111);
        assert_eq!(entries[0].local_port, 8000);
    }

    #[test]
    fn ipv6_decode_rejects_bad_shapes() {
        assert_eq!(
            decode_address("0100007F", false).as_deref(),
            Some("127.0.0.1")
        );
        assert!(decode_address("0100007", false).is_none());
        assert!(decode_address("0100007FFF", false).is_none());
        assert_eq!(
            decode_address("00000000000000000000000001000000", true).as_deref(),
            Some("::1")
        );
        assert!(decode_address("0100007F", true).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn fd_discovery_ignores_non_socket_links() {
        let proc_root = temp_proc("fds");
        listener_proc(
            &proc_root,
            100,
            1,
            "svc",
            vec![
                "socket:[123]",
                "pipe:[456]",
                "/dev/null",
                "anon_inode:[eventpoll]",
                "socket:[not-a-number]",
            ],
        );
        let inodes = socket_inodes(&proc_root, 100);
        assert_eq!(inodes, HashSet::from([123]));
        // Vanished fd directory: no inodes, no panic.
        assert!(socket_inodes(&proc_root, 999).is_empty());
        std::fs::remove_dir_all(&proc_root).unwrap();
    }

    #[test]
    fn snapshot_serializes_expected_wire_shape() {
        let snapshot = ProcessSnapshot {
            state: "ready",
            sessions: vec![SessionProcesses {
                name: "a".to_string(),
                state: "running",
                processes: vec![ProcessRecord {
                    pid: 100,
                    ppid: Some(1),
                    command: "/bin/sh".to_string(),
                    state: Some("S".to_string()),
                    cwd: None,
                }],
                listeners: vec![ListenerRecord {
                    protocol: "tcp".to_string(),
                    local_address: "127.0.0.1".to_string(),
                    local_port: 8000,
                    pid: 100,
                    command: None,
                }],
            }],
        };
        let json = serde_json::to_value(&snapshot).unwrap();
        assert_eq!(json["state"], "ready");
        let group = &json["sessions"][0];
        assert_eq!(group["name"], "a");
        assert_eq!(group["state"], "running");
        let process = &group["processes"][0];
        assert_eq!(process["pid"], 100);
        assert_eq!(process["ppid"], 1);
        assert_eq!(process["command"], "/bin/sh");
        // Unreadable optional fields are omitted, not null.
        assert!(process.get("cwd").is_none());
        let listener = &group["listeners"][0];
        assert_eq!(listener["protocol"], "tcp");
        assert_eq!(listener["localAddress"], "127.0.0.1");
        assert_eq!(listener["localPort"], 8000);
        assert!(listener.get("command").is_none());
    }
}
