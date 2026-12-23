use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;

use serde::{Deserialize, Serialize};

use crate::line_buf::LineBuf;
use crate::osc133::{self, Osc133Event};
use crate::osc7::Osc7Scanner;
use crate::processes::ProcessRoot;
use crate::projects::ProjectRegistry;
use crate::pty::PtyHandle;
use crate::term::{
    ClientMode, ClipboardRequest, ColorQuery, HistoryRequest, ScreenDiff, ScreenFrame,
    ScreenSnapshot, SearchError, SearchRequest, SearchResults,
};
use crate::term::{HistoryError, HistoryMetadata, HistoryPage};
use crate::term_state::{TermState, MIN_COLUMNS, MIN_ROWS};

const MAX_OUTBOUND_QUEUE: usize = 64;

const LIVE_FLUSH_INTERVAL: Duration = Duration::from_millis(16);

const FLUSH_POLL_INTERVAL: Duration = Duration::from_millis(5);

/// Interval between /proc fallback cwd probes for sessions whose shell
/// never reports OSC 7 (e.g. a default bash). Debounce-free: `set_cwd`
/// already no-ops when the resolved path is unchanged.
const CWD_PROBE_INTERVAL: Duration = Duration::from_secs(1);

/// Minimum interval between scheduled Git probes for one session, so bursts
/// of OSC 7 prompt redraws collapse into a single repository read.
const GIT_PROBE_DEBOUNCE: Duration = Duration::from_millis(250);

/// Session-level context (cwd + Git state), the sibling of `HistoryMetadata`
/// that travels on the same WebSocket message queue.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionMetadata {
    pub cwd: Option<String>,
    pub git_branch: Option<String>,
    pub git_commit: Option<String>,
    /// Resolved shell (or spawned program), seeded at PTY spawn.
    pub shell: Option<String>,
}

/// Messages the server sends down a WebSocket connection.
#[derive(Debug, Clone)]
pub enum ServerMsg {
    /// Raw PTY output — prefixed with '0' on the wire
    Output(Vec<u8>),
    HistoryMetadata(HistoryMetadata),
    HistoryPage(HistoryPage),
    HistoryError(HistoryError),
    HistoryReset(u64),
    /// Find-in-history results - prefixed with 'r' on the wire
    SearchResults(SearchResults),
    /// Find-in-history failure (stale generation, invalid regex) - 'e'
    SearchError(SearchError),
    /// Backend-authored screen diff - prefixed with '9' on the wire
    ScreenDiff(ScreenDiff),
    /// Backend-authored screen snapshot - prefixed with ':' on the wire
    ScreenSnapshot(ScreenSnapshot),
    /// Session context (cwd, git branch/commit) - prefixed with ';' on the wire
    SessionMetadata(SessionMetadata),
    /// OSC 52 clipboard request (copy with base64 data, or query with
    /// `data: None`) - prefixed with 'c' on the wire
    Clipboard(ClipboardRequest),
    /// Dynamic color query (`OSC 10/11/4 ... ?`) - prefixed with 'q' on the
    /// wire; the frontend answers with its theme colors
    ColorQuery(ColorQuery),
    /// Request WebSocket close with the given code
    Close(u16),
}

/// State machine for shell prompt phases (OSC 133).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ShellPhase {
    Idle,
    Prompt,
    Input,
    Output,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SessionState {
    Running,
    Paused,
}

/// A live terminal session: line scrollback + VT state + connected WS senders.
pub struct Session {
    pub name: String,
    pub state: SessionState,
    pub created_at: u64,
    pub line_buf: LineBuf,
    pub term: TermState,
    pub scrollback_lines: usize,
    pub pty_columns: u16,
    pub pty_rows: u16,
    pub paused: AtomicBool,
    /// Session context (cwd + Git state) broadcast to connections.
    pub session_metadata: SessionMetadata,

    pub shell_phase: ShellPhase,
    pub last_exit_code: Option<i32>,
    /// Completed line count when the last OSC133_C was seen.
    pub output_start_line: usize,

    // OSC 7 scanner state carried across PTY chunks.
    osc7: Osc7Scanner,
    // Latched once any OSC 7 payload is recognized: live shell integration
    // then wins over the /proc fallback probe for the rest of the session.
    pub(crate) osc7_reported: bool,
    // Resolves Git context off the reader thread; set by the SessionManager.
    pub(crate) metadata_enricher: Option<Arc<SessionMetadataEnricher>>,

    // Raw PTY output accumulated since the last broadcast flush.
    pending_output: Vec<u8>,
    // Timestamp of the last broadcast flush, used to throttle flushes.
    last_flush: Option<Instant>,
    // Minimum interval bettwen broadcast flushes.
    flush_interval: Duration,

    pub connections: HashMap<u64, Connection>,
    next_conn_id: u64,

    pub pty: Option<Arc<PtyHandle>>,
    /// Program to spawn instead of the server's default command: a vim file
    /// session names `vim [-R] <abs path>`. `ensure_pty` prefers it.
    pub spawn_argv: Option<Vec<String>>,
    /// The project the session was created in — the workspace its working
    /// directory was validated against.
    pub(crate) project_id: Option<String>,
    /// Set while a deep pager capture is typing scroll keys into this PTY,
    /// so a second capture request is turned away instead of interleaving.
    pub capture_in_progress: AtomicBool,
    /// Retained PID of the PTY root process, captured when the lazy spawn
    /// succeeds and cleared when the process exits. Server-side identity
    /// used for session process inspection; never broadcast to clients.
    pub pty_root_pid: Option<u32>,
    /// `/proc` start-time identity of the PTY root, captured at spawn so a
    /// reused PID can be rejected during process collection.
    pub pty_root_start: Option<u64>,
}

pub struct Connection {
    pub mode: ClientMode,
    pub queue: VecDeque<ServerMsg>,
    pub notify: Arc<Notify>,
}

impl Session {
    pub fn new(
        name: &str,
        columns: u16,
        rows: u16,
        scrollback_lines: usize,
        cwd: Option<String>,
    ) -> Self {
        let created_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let cols = columns.max(MIN_COLUMNS);
        let rws = rows.max(MIN_ROWS);
        Self {
            name: name.to_string(),
            state: SessionState::Running,
            created_at,
            line_buf: LineBuf::new(scrollback_lines),
            term: TermState::new(rws, cols, scrollback_lines),
            scrollback_lines,
            pty_columns: cols,
            pty_rows: rws,
            paused: AtomicBool::new(false),
            session_metadata: SessionMetadata {
                cwd,
                git_branch: None,
                git_commit: None,
                shell: None,
            },
            shell_phase: ShellPhase::Idle,
            last_exit_code: None,
            output_start_line: 0,
            osc7: Osc7Scanner::new(),
            osc7_reported: false,
            metadata_enricher: None,
            pending_output: Vec::new(),
            last_flush: None,
            flush_interval: LIVE_FLUSH_INTERVAL,
            connections: HashMap::new(),
            next_conn_id: 0,
            pty: None,
            spawn_argv: None,
            project_id: None,
            capture_in_progress: AtomicBool::new(false),
            pty_root_pid: None,
            pty_root_start: None,
        }
    }

    /// Give this session its own program instead of `config.command`.
    pub fn set_spawn_argv(&mut self, argv: Option<Vec<String>>) {
        self.spawn_argv = argv;
    }

    /// Record the spawned PTY root process identity.
    pub fn set_pty_root(&mut self, pid: u32, start: Option<u64>) {
        self.pty_root_pid = Some(pid);
        self.pty_root_start = start;
    }

    /// Invalidate the root process identity when the PTY process exits.
    pub fn clear_pty_root(&mut self) {
        self.pty_root_pid = None;
        self.pty_root_start = None;
    }

    pub fn attach(&mut self, notify: Arc<Notify>, mode: ClientMode) -> u64 {
        let id = self.next_conn_id;
        self.next_conn_id += 1;
        self.connections.insert(
            id,
            Connection {
                mode,
                queue: VecDeque::new(),
                notify,
            },
        );
        id
    }

    pub fn detach(&mut self, conn_id: u64) {
        self.connections.remove(&conn_id);
    }

    /// Drain all queued messages for a connection, preserving order.
    pub fn drain(&mut self, conn_id: u64) -> Vec<ServerMsg> {
        match self.connections.get_mut(&conn_id) {
            Some(connection) => connection.queue.drain(..).collect(),
            None => Vec::new(),
        }
    }

    pub fn send_to(&mut self, conn_id: u64, msg: ServerMsg) {
        if let Some(connection) = self.connections.get_mut(&conn_id) {
            connection.queue.push_back(msg);
            connection.notify.notify_one();
        }
    }

    pub fn history_page(&self, request: HistoryRequest) -> Result<HistoryPage, HistoryError> {
        let metadata = self.term.metadata();
        if request.generation != metadata.generation {
            return Err(HistoryError {
                generation: metadata.generation,
                oldest_row: metadata.oldest_row,
                screen_start: metadata.screen_start,
                message: "history generation is stale".to_string(),
            });
        }
        self.term.history_page(request).ok_or_else(|| HistoryError {
            generation: metadata.generation,
            oldest_row: metadata.oldest_row,
            screen_start: metadata.screen_start,
            message: "history range is unavailable".to_string(),
        })
    }

    /// Find a pattern across the retained history + live screen; forwards the
    /// terminal state's generation guard and typed errors as-is.
    pub fn search(&self, request: &SearchRequest) -> Result<SearchResults, SearchError> {
        self.term.search(request)
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Relaxed);
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Relaxed)
    }

    /// Feed PTY output: update line buffer + VT state, process OSC133, broadcast.
    pub fn feed(&mut self, data: &[u8]) {
        if self.is_paused() {
            return;
        }
        self.term.feed(data);
        // self.process_osc133(data);

        // Relay OSC 52 clipboard requests the VT parser captured from the raw
        // stream: for cell-diff clients the raw bytes never leave the server,
        // so these events are the only way the frontend learns about them.
        let clipboard_requests = self.term.take_clipboard_requests();
        if !clipboard_requests.is_empty() {
            self.broadcast_clipboard(clipboard_requests);
        }

        // Relay dynamic color queries the VT parser captured; the frontend
        // answers them with its theme colors like a local terminal would.
        let color_queries = self.term.take_color_queries();
        if !color_queries.is_empty() {
            self.broadcast_color_queries(color_queries);
        }

        // Track cwd from OSC 7 shell integration. Every recognized payload is
        // reported by the scanner; only an actual change broadcasts. Shells
        // without integration (a default bash reports nothing) are covered by
        // the manager's /proc probe of the foreground process instead.
        let mut reported_cwd: Option<String> = None;
        self.osc7
            .feed(data, |cwd| reported_cwd = Some(cwd.to_string()));
        if let Some(cwd) = reported_cwd {
            // Live shell integration wins: keep the /proc fallback off so its
            // canonicalized path never fights the logical $PWD reported here.
            self.osc7_reported = true;
            self.set_cwd(cwd);
        }

        self.pending_output.extend_from_slice(data);
        self.flush_if_due();
    }

    /// PID whose `/proc/<pid>/cwd` approximates the shell's cwd: the
    /// terminal's foreground process-group leader (the shell itself while it
    /// waits at a prompt), falling back to the retained PTY root. `None`
    /// once OSC 7 shell integration has reported — a live reporter wins over
    /// the fallback probe.
    pub fn cwd_probe_pid(&self) -> Option<u32> {
        if self.osc7_reported {
            return None;
        }
        let leader = self
            .pty
            .as_ref()
            .and_then(|pty| pty.process_group_leader())
            .filter(|pid| *pid > 0);
        match leader {
            Some(pid) => Some(pid as u32),
            None => self.pty_root_pid,
        }
    }

    /// Update the tracked cwd, broadcasting metadata and scheduling a Git
    /// probe when it actually changed.
    pub fn set_cwd(&mut self, cwd: String) {
        if self.session_metadata.cwd.as_deref() == Some(cwd.as_str()) {
            return;
        }
        self.session_metadata.cwd = Some(cwd.clone());
        self.broadcast_session_metadata();
        if let Some(enricher) = self.metadata_enricher.clone() {
            enricher.schedule(&self.name, cwd);
        }
    }

    /// Record the resolved shell (or spawned program) at PTY spawn,
    /// broadcasting metadata when it changed.
    pub fn set_shell(&mut self, shell: String) {
        if self.session_metadata.shell.as_deref() == Some(shell.as_str()) {
            return;
        }
        self.session_metadata.shell = Some(shell);
        self.broadcast_session_metadata();
    }

    /// Apply resolved Git context, broadcasting only when it changed.
    pub fn apply_git_context(&mut self, branch: Option<String>, commit: Option<String>) {
        if self.session_metadata.git_branch == branch && self.session_metadata.git_commit == commit
        {
            return;
        }
        self.session_metadata.git_branch = branch;
        self.session_metadata.git_commit = commit;
        self.broadcast_session_metadata();
    }

    /// Broadcast the current session metadata to every connection, coalescing
    /// to at most one pending frame per connection.
    fn broadcast_session_metadata(&mut self) {
        let metadata = self.session_metadata.clone();
        for connection in self.connections.values_mut() {
            connection
                .queue
                .retain(|queued| !matches!(queued, ServerMsg::SessionMetadata(_)));
            connection
                .queue
                .push_back(ServerMsg::SessionMetadata(metadata.clone()));
            while connection.queue.len() > MAX_OUTBOUND_QUEUE {
                connection.queue.pop_front();
            }
            connection.notify.notify_one();
        }
    }

    /// Broadcast OSC 52 clipboard requests to every client mode. Unlike
    /// frames and metadata, each request is a distinct event and must not
    /// coalesce.
    fn broadcast_clipboard(&mut self, requests: Vec<ClipboardRequest>) {
        for connection in self.connections.values_mut() {
            for request in &requests {
                connection
                    .queue
                    .push_back(ServerMsg::Clipboard(request.clone()));
            }
            while connection.queue.len() > MAX_OUTBOUND_QUEUE {
                connection.queue.pop_front();
            }
            connection.notify.notify_one();
        }
    }

    /// Broadcast dynamic color queries to every client mode. Each query is a
    /// distinct event and must not coalesce.
    fn broadcast_color_queries(&mut self, queries: Vec<ColorQuery>) {
        for connection in self.connections.values_mut() {
            for query in &queries {
                connection
                    .queue
                    .push_back(ServerMsg::ColorQuery(query.clone()));
            }
            while connection.queue.len() > MAX_OUTBOUND_QUEUE {
                connection.queue.pop_front();
            }
            connection.notify.notify_one();
        }
    }

    pub fn set_flush_interval(&mut self, interval: Duration) {
        self.flush_interval = interval;
    }

    // Flush buffered live output if enough time has elapsed since the last
    // flush. The first flush is immediate as a single feed is still delivered
    // without added latency.
    fn flush_if_due(&mut self) {
        let due = match self.last_flush {
            None => true,
            Some(last) => last.elapsed() >= self.flush_interval,
        };
        if due {
            self.flush();
        }
    }

    pub fn flush(&mut self) {
        if self.pending_output.is_empty() {
            return;
        }
        self.last_flush = Some(Instant::now());
        let output = std::mem::take(&mut self.pending_output);

        let metadata = self.term.metadata();
        let frame = self.term.take_screen_frame();

        let coalesce_snapshot = self
            .connections
            .values()
            .any(|connection| connection.mode == ClientMode::CellDiff)
            .then(|| self.term.screen_snapshot());
        let frame_msg: Option<ServerMsg> = frame.as_ref().map(|frame| match frame {
            ScreenFrame::Diff(diff) => ServerMsg::ScreenDiff(diff.clone()),
            ScreenFrame::Snapshot(snapshot) => ServerMsg::ScreenSnapshot(snapshot.clone()),
        });

        for connection in self.connections.values_mut() {
            match connection.mode {
                ClientMode::Legacy => {
                    connection
                        .queue
                        .push_back(ServerMsg::Output(output.clone()));
                }
                ClientMode::Lazy => {
                    connection
                        .queue
                        .push_back(ServerMsg::HistoryMetadata(metadata));
                    connection
                        .queue
                        .push_back(ServerMsg::Output(output.clone()));
                }
                ClientMode::CellDiff => {
                    push_cell_diff(
                        connection,
                        ServerMsg::HistoryMetadata(metadata),
                        coalesce_snapshot.clone(),
                    );
                    if let Some(msg) = &frame_msg {
                        push_cell_diff(connection, msg.clone(), coalesce_snapshot.clone());
                    }
                }
            }
            connection.notify.notify_one();
        }
    }

    pub fn close_all(&mut self, code: u16) {
        self.flush();
        for connection in self.connections.values_mut() {
            connection.queue.push_back(ServerMsg::Close(code));
            connection.notify.notify_one();
        }
    }

    pub fn resize(&mut self, columns: u16, rows: u16) {
        let columns = columns.max(MIN_COLUMNS);
        let rows = rows.max(MIN_ROWS);
        // A duplicate resize changes nothing, and the flush below would turn
        // the next frame into a diff even though `resize` guarantees a
        // snapshot for every queued connection.
        if self.pty_columns == columns && self.pty_rows == rows {
            return;
        }
        self.flush();
        self.pty_columns = columns;
        self.pty_rows = rows;
        self.term.resize(self.pty_rows, self.pty_columns);

        let generation = self.term.generation();
        let metadata = self.term.metadata();
        let frame = self.term.take_screen_frame();
        let current_screen = self.term.current_screen();

        let frame_msg: Option<ServerMsg> = frame.as_ref().map(|frame| match frame {
            ScreenFrame::Diff(_) => unreachable!("resize always force a snapshot"),
            ScreenFrame::Snapshot(snapshot) => ServerMsg::ScreenSnapshot(snapshot.clone()),
        });

        for connection in self.connections.values_mut() {
            match connection.mode {
                ClientMode::Legacy => {}
                ClientMode::Lazy => {
                    connection
                        .queue
                        .push_back(ServerMsg::HistoryReset(generation));
                    connection
                        .queue
                        .push_back(ServerMsg::HistoryMetadata(metadata));
                    connection
                        .queue
                        .push_back(ServerMsg::Output(current_screen.clone()));
                }
                ClientMode::CellDiff => {
                    connection
                        .queue
                        .push_back(ServerMsg::HistoryReset(generation));
                    push_cell_diff(connection, ServerMsg::HistoryMetadata(metadata), None);
                    if let Some(msg) = &frame_msg {
                        push_cell_diff(connection, msg.clone(), None);
                    }
                }
            }
            connection.notify.notify_one();
        }
    }

    fn process_osc133(&mut self, data: &[u8]) {
        let shell_phase = &mut self.shell_phase;
        let last_exit_code = &mut self.last_exit_code;
        let output_start_line = &mut self.output_start_line;

        osc133::scan(data, |event| match event {
            Osc133Event::A => *shell_phase = ShellPhase::Prompt,
            Osc133Event::B => *shell_phase = ShellPhase::Input,
            Osc133Event::C => {
                *shell_phase = ShellPhase::Output;
                *output_start_line = self.line_buf.line_count();
            }
            Osc133Event::D { exit_code } => {
                *shell_phase = ShellPhase::Idle;
                if let Some(code) = exit_code {
                    *last_exit_code = Some(code);
                }
            }
            Osc133Event::R => {
                self.line_buf.truncate_lines(*output_start_line);
                self.term.rebuild_from_lines(
                    &self.line_buf,
                    self.pty_rows,
                    self.pty_columns,
                    self.scrollback_lines,
                );
            }
        });
    }

    /// Serialize buffered output followed by the exact live terminal state.
    ///
    /// Replaying the buffered output rebuilds the client's scrollback. The
    /// formatted state then corrects the visible screen, cursor, attributes,
    /// and input modes without erasing the newly rebuilt scrollback.
    pub fn replay_screen_dump(&self) -> Vec<u8> {
        self.term.dump()
    }
}

/// Thread-safe map of all sessions.
pub struct SessionManager {
    sessions: Mutex<HashMap<String, Session>>,
    scrollback_lines: usize,
    // Directory PTY sessions are spawned in; seeds each session's cwd.
    spawn_cwd: Option<String>,
    // Resolves session Git context asynchronously for every session.
    enricher: Arc<SessionMetadataEnricher>,
    // The registered projects; resolves which project owns a session.
    projects: Option<Arc<ProjectRegistry>>,
}

impl SessionManager {
    pub fn new(
        scrollback_lines: usize,
        spawn_cwd: Option<String>,
        projects: Option<Arc<ProjectRegistry>>,
    ) -> Arc<Self> {
        let enricher = Arc::new(SessionMetadataEnricher::new(projects.clone()));
        let manager = Arc::new(Self {
            sessions: Mutex::new(HashMap::new()),
            scrollback_lines,
            spawn_cwd,
            enricher: enricher.clone(),
            projects,
        });
        enricher.attach(&manager);
        spawn_flush_loop(&manager);
        manager
    }

    pub fn create(&self, name: &str, columns: u16, rows: u16) -> bool {
        self.create_with_argv(name, columns, rows, None)
    }

    /// Create a session whose first PTY attach spawns `argv` (when set)
    /// instead of the configured default command.
    pub fn create_with_argv(
        &self,
        name: &str,
        columns: u16,
        rows: u16,
        argv: Option<Vec<String>>,
    ) -> bool {
        self.create_with_argv_and_cwd(name, columns, rows, argv, None)
    }

    /// Like `create_with_argv`, with an optional per-session spawn cwd: when
    /// `cwd_override` is set (a directory already validated against the
    /// workspace file API) it seeds the session's cwd — and the initial Git
    /// enrichment — instead of the manager's `spawn_cwd`. `None` keeps the
    /// manager's spawn cwd, so every existing caller is untouched.
    pub fn create_with_argv_and_cwd(
        &self,
        name: &str,
        columns: u16,
        rows: u16,
        argv: Option<Vec<String>>,
        cwd_override: Option<String>,
    ) -> bool {
        self.create_with_argv_cwd_and_project(name, columns, rows, argv, cwd_override, None)
    }

    /// Like `create_with_argv_and_cwd`, with the project the session was
    /// created in: the identifier of the workspace the working directory
    /// was validated against.
    pub fn create_with_argv_cwd_and_project(
        &self,
        name: &str,
        columns: u16,
        rows: u16,
        argv: Option<Vec<String>>,
        cwd_override: Option<String>,
        project_id: Option<String>,
    ) -> bool {
        let mut map = self.sessions.lock().unwrap();
        if map.contains_key(name) {
            return false;
        }
        let cwd: Option<String> = cwd_override.or_else(|| self.spawn_cwd.clone());
        let mut session = Session::new(name, columns, rows, self.scrollback_lines, cwd.clone());
        session.set_spawn_argv(argv);
        session.project_id = project_id;
        session.metadata_enricher = Some(self.enricher.clone());
        map.insert(name.to_string(), session);
        // Evaluate the initial Git context for the spawn cwd.
        if let Some(cwd) = cwd {
            self.enricher.schedule(name, cwd);
        }
        true
    }

    pub fn with<F, R>(&self, name: &str, f: F) -> Option<R>
    where
        F: FnOnce(&mut Session) -> R,
    {
        let mut map = self.sessions.lock().unwrap();
        map.get_mut(name).map(f)
    }

    pub fn remove(&self, name: &str) {
        self.sessions.lock().unwrap().remove(name);
    }

    /// How many sessions exist. The websocket's default session name only
    /// needs the count, never the list.
    pub fn session_count(&self) -> usize {
        self.sessions.lock().unwrap().len()
    }

    /// Every session, each carrying the project that owns it: the project
    /// whose root contains the session's current working directory — the
    /// deepest root when several contain it — the project it was created in
    /// when it has reported no working directory, and none when neither
    /// applies. The rows are collected under the map lock; the ownership
    /// lookup canonicalizes paths on the filesystem and runs outside it.
    pub async fn list_info_with_projects(&self) -> Vec<SessionInfo> {
        let rows: Vec<(SessionInfo, Option<String>, Option<String>)> = {
            let map = self.sessions.lock().unwrap();
            map.values()
                .map(|s| {
                    (
                        SessionInfo {
                            name: s.name.clone(),
                            state: s.state,
                            connections: s.connections.len(),
                            created_at: s.created_at,
                            project: None,
                        },
                        s.session_metadata.cwd.clone(),
                        s.project_id.clone(),
                    )
                })
                .collect()
        };
        let mut sessions = Vec::with_capacity(rows.len());
        for (mut info, cwd, created_in) in rows {
            info.project = match cwd {
                Some(cwd) => match &self.projects {
                    Some(projects) => projects
                        .project_for_path(Path::new(&cwd))
                        .await
                        .map(|project| project.id.clone()),
                    None => None,
                },
                // A session that never reported a working directory falls
                // back to the project it was created in, when that project
                // is still registered.
                None => created_in.filter(|id| match &self.projects {
                    Some(projects) => projects.get(Some(id)).is_ok(),
                    None => false,
                }),
            };
            sessions.push(info);
        }
        sessions
    }

    /// The project a session was created in, when it was created through
    /// a project-scoped request.
    pub fn project_of(&self, name: &str) -> Option<String> {
        let map = self.sessions.lock().unwrap();
        map.get(name).and_then(|session| session.project_id.clone())
    }

    pub fn exists(&self, name: &str) -> bool {
        self.sessions.lock().unwrap().contains_key(name)
    }

    /// Snapshot each session's PTY root identity for process inspection.
    /// Returning owned data keeps `/proc` traversal outside the session map
    /// lock.
    pub fn process_roots(&self) -> Vec<ProcessRoot> {
        let map = self.sessions.lock().unwrap();
        map.values()
            .map(|s| ProcessRoot {
                name: s.name.clone(),
                pty_started: s.pty.is_some(),
                root_pid: s.pty_root_pid,
                root_start: s.pty_root_start,
            })
            .collect()
    }

    /// Flush every session whose broadcast interval has elapsed. Invoked by
    /// the background flush loop so trailing output is delivered even when no
    /// new PTY chunk arrives.
    fn flush_due(&self) {
        let mut map = self.sessions.lock().unwrap();
        for session in map.values_mut() {
            session.flush_if_due();
        }
    }

    /// /proc fallback for shells that never emit OSC 7: resolve each live
    /// session's foreground-process cwd and run it through the same
    /// `set_cwd` change detection as OSC reports. Sessions with live shell
    /// integration are skipped, so the two path representations never fight.
    fn probe_cwds(&self) {
        let targets: Vec<(String, u32)> = {
            let map = self.sessions.lock().unwrap();
            map.values()
                .filter_map(|s| s.cwd_probe_pid().map(|pid| (s.name.clone(), pid)))
                .collect()
        };
        // /proc reads happen outside the session map lock; an exited
        // process simply resolves to no update.
        for (name, pid) in targets {
            if let Some(cwd) = crate::processes::process_cwd(Path::new("/proc"), pid) {
                self.with(&name, |s| s.set_cwd(cwd));
            }
        }
    }
}

#[derive(Debug, serde::Serialize)]
pub struct SessionInfo {
    pub name: String,
    #[serde(serialize_with = "serialize_state")]
    pub state: SessionState,
    pub connections: usize,
    pub created_at: u64,
    /// The identifier of the project that owns the session, or `null`
    /// when no registered project does.
    pub project: Option<String>,
}

fn serialize_state<S>(state: &SessionState, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    s.serialize_str(match state {
        SessionState::Running => "running",
        SessionState::Paused => "paused",
    })
}

/// Resolves the Git half of `SessionMetadata` asynchronously, off the PTY
/// reader thread. Probes are debounced per session; a newer request
/// supersedes an older pending one. Failures leave the previous metadata
/// standing rather than blocking terminal output.
pub(crate) struct SessionMetadataEnricher {
    runtime: tokio::runtime::Handle,
    sessions: OnceLock<Weak<SessionManager>>,
    /// The registered projects; the Git service of the one that owns the
    /// session's working directory answers the probe.
    projects: Option<Arc<ProjectRegistry>>,
    // Latest scheduled probe id per session.
    pending: Mutex<HashMap<String, u64>>,
}

impl SessionMetadataEnricher {
    fn new(projects: Option<Arc<ProjectRegistry>>) -> Self {
        Self {
            runtime: tokio::runtime::Handle::current(),
            sessions: OnceLock::new(),
            projects,
            pending: Mutex::new(HashMap::new()),
        }
    }

    fn attach(&self, sessions: &Arc<SessionManager>) {
        let _ = self.sessions.set(Arc::downgrade(sessions));
    }

    /// Schedule a debounced Git probe for `name` at `cwd`.
    pub(crate) fn schedule(self: &Arc<Self>, name: &str, cwd: String) {
        let request_id = {
            let mut pending = self.pending.lock().unwrap();
            let entry = pending.entry(name.to_string()).or_insert(0);
            *entry += 1;
            *entry
        };
        let enricher = Arc::clone(self);
        let name = name.to_string();
        self.runtime.spawn(async move {
            tokio::time::sleep(GIT_PROBE_DEBOUNCE).await;
            // Superseded by a newer probe for this session?
            {
                let mut pending = enricher.pending.lock().unwrap();
                match pending.get(&name) {
                    Some(id) if *id == request_id => {
                        pending.remove(&name);
                    }
                    _ => return,
                }
            }
            let (branch, commit) = match enricher.projects.as_ref() {
                Some(projects) => match projects.project_for_path(Path::new(&cwd)).await {
                    Some(project) => project.git.session_head(Path::new(&cwd)).await,
                    None => (None, None),
                },
                None => (None, None),
            };
            if let Some(sessions) = enricher.sessions.get().and_then(Weak::upgrade) {
                sessions.with(&name, |s| s.apply_git_context(branch, commit));
            }
        });
    }
}

fn spawn_flush_loop(manager: &Arc<SessionManager>) {
    let weak = Arc::downgrade(manager);
    std::thread::spawn(move || {
        let mut last_probe = Instant::now();
        loop {
            std::thread::sleep(FLUSH_POLL_INTERVAL);
            match weak.upgrade() {
                Some(manager) => {
                    manager.flush_due();
                    if last_probe.elapsed() >= CWD_PROBE_INTERVAL {
                        last_probe = Instant::now();
                        manager.probe_cwds();
                    }
                }
                None => break,
            }
        }
    });
}

fn push_cell_diff(
    connection: &mut Connection,
    msg: ServerMsg,
    coalesce_snapshot: Option<ScreenSnapshot>,
) {
    match msg {
        ServerMsg::HistoryMetadata(metadata) => {
            connection
                .queue
                .retain(|queued| !matches!(queued, ServerMsg::HistoryMetadata(_)));
            connection
                .queue
                .push_back(ServerMsg::HistoryMetadata(metadata));
        }
        ServerMsg::SessionMetadata(metadata) => {
            connection
                .queue
                .retain(|queued| !matches!(queued, ServerMsg::SessionMetadata(_)));
            connection
                .queue
                .push_back(ServerMsg::SessionMetadata(metadata));
        }
        ServerMsg::ScreenDiff(diff) => {
            let had_frame = connection.queue.iter().any(|queued| {
                matches!(
                    queued,
                    ServerMsg::ScreenDiff(_) | ServerMsg::ScreenSnapshot(_)
                )
            });
            if !had_frame {
                connection.queue.push_back(ServerMsg::ScreenDiff(diff));
            } else {
                connection.queue.retain(|queued| {
                    !matches!(
                        queued,
                        ServerMsg::ScreenDiff(_) | ServerMsg::ScreenSnapshot(_)
                    )
                });
                // A diff cannot chain onto a dropped frame, so emit a full snapshot of the latest state instead.
                match coalesce_snapshot {
                    Some(snapshot) => connection
                        .queue
                        .push_back(ServerMsg::ScreenSnapshot(snapshot)),
                    None => connection.queue.push_back(ServerMsg::ScreenDiff(diff)),
                }
            }
        }
        ServerMsg::ScreenSnapshot(snapshot) => {
            connection.queue.retain(|queued| {
                !matches!(
                    queued,
                    ServerMsg::ScreenDiff(_) | ServerMsg::ScreenSnapshot(_)
                )
            });
            connection
                .queue
                .push_back(ServerMsg::ScreenSnapshot(snapshot));
        }
        other => connection.queue.push_back(other),
    }

    while connection.queue.len() > MAX_OUTBOUND_QUEUE {
        connection.queue.pop_front();
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_session_carries_spawn_cwd() {
        let session = Session::new("test", 80, 24, 1000, Some("/workspace".to_string()));
        assert_eq!(session.session_metadata.cwd.as_deref(), Some("/workspace"));
        assert_eq!(session.session_metadata.git_branch, None);
        assert_eq!(session.session_metadata.git_commit, None);
    }

    /// `create_with_argv_and_cwd` seeds the per-session cwd override (and
    /// keeps the argv); `create_with_argv` delegates with `None`, so plain
    /// creation keeps the manager's spawn cwd exactly as before.
    #[tokio::test]
    async fn create_with_argv_and_cwd_overrides_the_manager_spawn_cwd() {
        let sessions = SessionManager::new(1000, Some("/default".to_string()), None);
        assert!(sessions.create_with_argv_and_cwd(
            "custom",
            80,
            24,
            Some(vec!["vim".to_string()]),
            Some("/workspace/sub".to_string())
        ));
        assert_eq!(
            sessions.with("custom", |s| s.session_metadata.cwd.clone()),
            Some(Some("/workspace/sub".to_string()))
        );
        assert_eq!(
            sessions.with("custom", |s| s.spawn_argv.clone()),
            Some(Some(vec!["vim".to_string()]))
        );

        // The delegating path is unchanged: the manager's spawn cwd seeds.
        assert!(sessions.create_with_argv("plain", 80, 24, None));
        assert_eq!(
            sessions.with("plain", |s| s.session_metadata.cwd.clone()),
            Some(Some("/default".to_string()))
        );

        // A duplicate name is rejected without disturbing the live session.
        assert!(!sessions.create_with_argv_and_cwd(
            "custom",
            80,
            24,
            None,
            Some("/other".to_string())
        ));
        assert_eq!(
            sessions.with("custom", |s| s.session_metadata.cwd.clone()),
            Some(Some("/workspace/sub".to_string()))
        );
    }

    #[test]
    fn set_shell_seeds_metadata_and_broadcasts_once() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        assert_eq!(session.session_metadata.shell, None);
        session.attach(Arc::new(Notify::new()), ClientMode::Lazy);
        session.drain(0);

        session.set_shell("/bin/zsh".to_string());
        assert_eq!(session.session_metadata.shell.as_deref(), Some("/bin/zsh"));
        let messages = session.drain(0);
        let shells: Vec<_> = messages
            .iter()
            .filter_map(|msg| match msg {
                ServerMsg::SessionMetadata(metadata) => metadata.shell.as_deref(),
                _ => None,
            })
            .collect();
        assert_eq!(shells, vec!["/bin/zsh"]);

        // Idempotent: re-seeding the same shell does not rebroadcast.
        session.set_shell("/bin/zsh".to_string());
        assert!(session
            .drain(0)
            .iter()
            .all(|msg| !matches!(msg, ServerMsg::SessionMetadata(_))));
    }

    #[test]
    fn osc7_cwd_change_broadcasts_to_every_client_mode() {
        for mode in [ClientMode::Legacy, ClientMode::Lazy, ClientMode::CellDiff] {
            let mut session = Session::new("test", 80, 24, 1000, Some("/before".to_string()));
            session.attach(Arc::new(Notify::new()), mode);

            session.feed(b"\x1b]7;file://host/workspace/project\x07");

            let messages = session.drain(0);
            let metadata = messages
                .iter()
                .find_map(|msg| match msg {
                    ServerMsg::SessionMetadata(metadata) => Some(metadata),
                    _ => None,
                })
                .expect("expected a session metadata broadcast");
            assert_eq!(metadata.cwd.as_deref(), Some("/workspace/project"));
        }
    }

    #[test]
    fn same_cwd_report_does_not_broadcast() {
        let mut session = Session::new("test", 80, 24, 1000, Some("/workspace".to_string()));
        session.attach(Arc::new(Notify::new()), ClientMode::Lazy);

        session.feed(b"\x1b]7;/workspace\x07");

        let messages = session.drain(0);
        assert!(!messages
            .iter()
            .any(|msg| matches!(msg, ServerMsg::SessionMetadata(_))));
    }

    #[test]
    fn queued_session_metadata_frames_coalesce_to_latest() {
        let mut session = Session::new("test", 80, 24, 1000, Some("/a".to_string()));
        session.attach(Arc::new(Notify::new()), ClientMode::Lazy);
        session.drain(0);

        session.feed(b"\x1b]7;/b\x07\x1b]7;/c\x07");
        // A git resolution lands after the cwd updates.
        session.apply_git_context(Some("main".to_string()), Some("abc123".to_string()));
        session.apply_git_context(Some("main".to_string()), Some("def456".to_string()));

        let messages = session.drain(0);
        let frames: Vec<_> = messages
            .iter()
            .filter(|msg| matches!(msg, ServerMsg::SessionMetadata(_)))
            .collect();
        assert_eq!(frames.len(), 1, "{messages:?}");
        match frames[0] {
            ServerMsg::SessionMetadata(metadata) => {
                assert_eq!(metadata.cwd.as_deref(), Some("/c"));
                assert_eq!(metadata.git_branch.as_deref(), Some("main"));
                assert_eq!(metadata.git_commit.as_deref(), Some("def456"));
            }
            _ => unreachable!(),
        }
    }

    #[test]
    fn apply_git_context_only_broadcasts_on_change() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.attach(Arc::new(Notify::new()), ClientMode::Lazy);
        session.drain(0);

        session.apply_git_context(None, None);
        assert!(!session
            .drain(0)
            .iter()
            .any(|msg| matches!(msg, ServerMsg::SessionMetadata(_))));

        session.apply_git_context(Some("main".to_string()), Some("abc123".to_string()));
        let messages = session.drain(0);
        assert_eq!(
            messages
                .iter()
                .filter(|msg| matches!(msg, ServerMsg::SessionMetadata(_)))
                .count(),
            1
        );

        session.apply_git_context(Some("main".to_string()), Some("abc123".to_string()));
        assert!(!session
            .drain(0)
            .iter()
            .any(|msg| matches!(msg, ServerMsg::SessionMetadata(_))));
    }

    #[test]
    fn osc52_broadcasts_to_every_client_mode() {
        for mode in [ClientMode::Legacy, ClientMode::Lazy, ClientMode::CellDiff] {
            let mut session = Session::new("test", 80, 24, 1000, None);
            session.attach(Arc::new(Notify::new()), mode);
            session.drain(0);

            session.feed(b"\x1b]52;c;aGVsbG8=\x07\x1b]52;c;?\x07");

            let messages = session.drain(0);
            let requests: Vec<_> = messages
                .iter()
                .filter_map(|msg| match msg {
                    ServerMsg::Clipboard(request) => Some(request.clone()),
                    _ => None,
                })
                .collect();
            assert_eq!(
                requests,
                vec![
                    ClipboardRequest {
                        selector: "c".to_string(),
                        data: Some("aGVsbG8=".to_string()),
                    },
                    ClipboardRequest {
                        selector: "c".to_string(),
                        data: None,
                    },
                ],
                "mode {mode:?}"
            );
        }
    }

    #[test]
    fn color_queries_broadcast_to_every_client_mode() {
        use crate::term::ColorQuery;

        for mode in [ClientMode::Legacy, ClientMode::Lazy, ClientMode::CellDiff] {
            let mut session = Session::new("test", 80, 24, 1000, None);
            session.attach(Arc::new(Notify::new()), mode);
            session.drain(0);

            session.feed(b"\x1b]10;?\x07\x1b]4;5;?\x07");

            let messages = session.drain(0);
            let queries: Vec<_> = messages
                .iter()
                .filter_map(|msg| match msg {
                    ServerMsg::ColorQuery(query) => Some(query.clone()),
                    _ => None,
                })
                .collect();
            assert_eq!(
                queries,
                vec![ColorQuery::Foreground, ColorQuery::Palette { index: 5 }],
                "mode {mode:?}"
            );
        }
    }

    #[test]
    fn osc7_report_latches_off_the_proc_probe() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.set_pty_root(100, None);
        // Without a PTY handle the probe falls back to the retained root.
        assert_eq!(session.cwd_probe_pid(), Some(100));

        // One recognized OSC 7 payload disables the probe for good.
        session.feed(b"\x1b]7;/workspace\x07");
        assert_eq!(session.cwd_probe_pid(), None);
    }

    /// A default bash never emits OSC 7: the manager's /proc probe must
    /// still place the foreground process's cwd into session metadata, and
    /// must stop touching the session once shell integration shows up.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn proc_probe_tracks_sessions_without_osc7() {
        let sessions = SessionManager::new(1000, None, None);
        sessions.create("bash", 80, 24);
        // No real PTY in this fixture: the probe falls back to the root
        // identity, which points at the test process itself.
        sessions.with("bash", |s| s.set_pty_root(std::process::id(), None));

        sessions.probe_cwds();
        let expected = std::fs::canonicalize(std::env::current_dir().unwrap())
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert_eq!(
            sessions.with("bash", |s| s.session_metadata.cwd.clone()),
            Some(Some(expected))
        );

        // Shell integration arriving later latches the probe off: the
        // /proc path no longer rewrites the reported cwd.
        sessions.with("bash", |s| s.feed(b"\x1b]7;/elsewhere\x07"));
        sessions.probe_cwds();
        assert_eq!(
            sessions.with("bash", |s| s.session_metadata.cwd.clone()),
            Some(Some("/elsewhere".to_string()))
        );
    }

    #[test]
    fn paused_feed_does_not_track_cwd() {
        let mut session = Session::new("test", 80, 24, 1000, Some("/before".to_string()));
        session.set_paused(true);
        session.feed(b"\x1b]7;/after\x07");
        assert_eq!(session.session_metadata.cwd.as_deref(), Some("/before"));
    }

    /// A session whose working directory sits in a second project reports
    /// that project's branch and commit — not the default project's.
    #[tokio::test]
    async fn git_enrichment_follows_the_project_that_owns_the_working_directory() {
        let dir = std::env::temp_dir().join(format!(
            "ttyx-session-project-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let root = dir.join("workspace");
        let second = dir.join("second");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        // Two repositories on different branches: the default project's and
        // the second project's.
        for (path, branch) in [(&root, "main"), (&second, "other")] {
            gix::init(path).unwrap();
            std::fs::write(path.join("tracked.txt"), "base\n").unwrap();
            for args in [
                vec!["config", "user.name", "Test User"],
                vec!["config", "user.email", "test@example.com"],
                vec!["add", "tracked.txt"],
                vec!["commit", "-m", "initial"],
                vec!["branch", "-M", branch],
            ] {
                let output = std::process::Command::new("git")
                    .arg("-C")
                    .arg(path)
                    .args(&args)
                    .output()
                    .unwrap();
                assert!(
                    output.status.success(),
                    "{}",
                    String::from_utf8_lossy(&output.stderr)
                );
            }
        }

        let projects = Some(Arc::new(
            crate::projects::ProjectRegistry::new(&root, std::path::Path::new("/"), 1024, 1024)
                .await
                .unwrap(),
        ));
        // Register the second project and start a session inside it.
        let registered = projects.as_ref().unwrap().register(&second).await.unwrap();
        let sessions = SessionManager::new(1000, None, projects);
        sessions.create_with_argv_cwd_and_project(
            "in-second",
            80,
            24,
            None,
            Some(second.to_string_lossy().into_owned()),
            Some(registered.id.clone()),
        );
        sessions.with("in-second", |s| {
            s.attach(Arc::new(Notify::new()), ClientMode::Lazy);
        });

        tokio::time::sleep(Duration::from_millis(400)).await;
        let frames = sessions.with("in-second", |s| s.drain(0)).unwrap();
        let metadata = frames
            .iter()
            .find_map(|msg| match msg {
                ServerMsg::SessionMetadata(metadata) => Some(metadata.clone()),
                _ => None,
            })
            .expect("a session metadata frame");
        assert_eq!(metadata.git_branch.as_deref(), Some("other"));
        assert!(metadata.git_commit.is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn git_enrichment_broadcasts_on_change_only() {
        let root = std::env::temp_dir().join(format!(
            "ttyx-session-enrich-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        gix::init(&root).unwrap();
        std::fs::write(root.join("tracked.txt"), "base\n").unwrap();
        for args in [
            vec!["config", "user.name", "Test User"],
            vec!["config", "user.email", "test@example.com"],
            vec!["add", "tracked.txt"],
            vec!["commit", "-m", "initial"],
        ] {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(&root)
                .args(&args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
        std::fs::create_dir_all(root.join("src")).unwrap();

        let projects = Some(Arc::new(
            crate::projects::ProjectRegistry::new(&root, std::path::Path::new("/"), 1024, 1024)
                .await
                .unwrap(),
        ));
        let sessions =
            SessionManager::new(1000, Some(root.to_string_lossy().to_string()), projects);
        sessions.create("test", 80, 24);
        sessions.with("test", |s| {
            s.attach(Arc::new(Notify::new()), ClientMode::Lazy);
        });

        // The initial probe resolves after the debounce window and
        // broadcasts one frame with the branch and commit.
        tokio::time::sleep(Duration::from_millis(400)).await;
        let first = sessions.with("test", |s| s.drain(0)).unwrap();
        let frames: Vec<_> = first
            .iter()
            .filter(|msg| matches!(msg, ServerMsg::SessionMetadata(_)))
            .collect();
        assert_eq!(frames.len(), 1, "{first:?}");
        match frames[0] {
            ServerMsg::SessionMetadata(metadata) => {
                assert_eq!(
                    metadata.cwd.as_deref(),
                    Some(root.to_string_lossy().as_ref())
                );
                assert_eq!(metadata.git_branch.as_deref(), Some("main"));
                assert!(metadata.git_commit.is_some());
            }
            _ => unreachable!(),
        }

        // A cwd change within the same repository re-resolves to identical
        // Git context: the cwd change broadcasts, the unchanged resolution
        // does not.
        let osc = format!("\x1b]7;file://h{}\x07", root.join("src").display());
        sessions.with("test", |s| s.feed(osc.as_bytes())).unwrap();
        let second = sessions.with("test", |s| s.drain(0)).unwrap();
        assert_eq!(
            second
                .iter()
                .filter(|msg| matches!(msg, ServerMsg::SessionMetadata(_)))
                .count(),
            1
        );
        tokio::time::sleep(Duration::from_millis(400)).await;
        let third = sessions.with("test", |s| s.drain(0)).unwrap();
        assert!(!third
            .iter()
            .any(|msg| matches!(msg, ServerMsg::SessionMetadata(_))));

        drop(sessions);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn feed_updates_line_buf_and_term() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.feed(b"hello\n");
        let dump = session.replay_screen_dump();
        assert!(!dump.is_empty());
        assert!(String::from_utf8_lossy(&dump).contains("hello"));
    }

    #[test]
    fn feed_broadcasts_updated_metadata_to_lazy_connections() {
        let mut session = Session::new("test", 80, 3, 1000, None);
        let initial_metadata = session.term.metadata();
        session.attach(Arc::new(Notify::new()), ClientMode::Lazy);

        session.feed(b"one\r\ntwo\r\nthree\r\nfour\r\n");

        let messages = session.drain(0);
        let metadata = messages
            .iter()
            .find_map(|msg| match msg {
                ServerMsg::HistoryMetadata(metadata) => Some(*metadata),
                _ => None,
            })
            .expect("expected updated history metadata");
        assert!(metadata.end_row > initial_metadata.end_row);
        assert!(metadata.revision > initial_metadata.revision);
        assert!(messages
            .iter()
            .any(|msg| matches!(msg, ServerMsg::Output(_))));
    }

    #[test]
    fn replay_screen_dump_is_formatted_not_raw_tape() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.feed(b"hello\n");
        let dump = session.replay_screen_dump();
        assert!(dump.starts_with(b"\x1b") || dump.contains(&b'J'));
    }

    #[test]
    fn replay_screen_dump_restores_scrollback_and_current_screen() {
        let mut session = Session::new("test", 20, 3, 100, None);
        for i in 0..8 {
            session.feed(format!("line-{i}\r\n").as_bytes());
        }
        session.feed(b"current");

        let dump = session.replay_screen_dump();
        let mut client = crate::term_state::test_parser(3, 20, 100);
        client.process(&dump);

        let current = client.screen().contents();
        assert!(current.contains("current"));

        client.screen_mut().set_scrollback(usize::MAX);
        let oldest = client.screen().contents();
        assert!(oldest.contains("line-0"), "{oldest:?}");
    }

    #[test]
    fn resize_syncs_term() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.feed(b"hello\n");
        session.resize(120, 40);
        let dump = session.replay_screen_dump();
        assert!(String::from_utf8_lossy(&dump).contains("hello"));
    }

    /// A client that reports 1×1 before its terminal is laid out must not take
    /// the emulator down: vt100 underflows in its wrap path at a single column
    /// or row, and the panic happens with the session map locked.
    #[test]
    fn degenerate_geometry_is_clamped_and_feed_survives() {
        let mut session = Session::new("test", 1, 1, 1000, None);
        assert_eq!(
            (session.pty_columns, session.pty_rows),
            (MIN_COLUMNS, MIN_ROWS)
        );
        session.feed(b"0123456789\n");
        session.resize(1, 1);
        assert_eq!(
            (session.pty_columns, session.pty_rows),
            (MIN_COLUMNS, MIN_ROWS)
        );
        session.feed(b"0123456789\n");
    }

    #[test]
    fn paused_feed_is_ignored() {
        let mut session = Session::new("test", 80, 24, 1000, None);
        session.set_paused(true);
        session.feed(b"hidden\n");
        let dump = session.replay_screen_dump();
        assert!(!String::from_utf8_lossy(&dump).contains("hidden"));
    }
}
