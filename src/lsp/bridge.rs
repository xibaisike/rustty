//! `Content-Length` framing codec and child-process plumbing for `/ws/lsp`
//! (add-lsp-editor-integration tasks 3.2/3.3; spec "Framed stdio bridge",
//! "Session lifecycle and exit reporting").
//!
//! The child speaks the LSP base protocol on its stdio: `<headers>\r\n\r\n`
//! where a `Content-Length` header announces the JSON body. The bridge
//! translates in both directions so the browser never deals with header
//! framing:
//!
//! - [`FrameParser`] is a streaming parser: bytes may arrive split anywhere,
//!   and one read may contain several complete messages. Every complete
//!   message is returned exactly once, in order — never merged or split.
//! - [`encode_frame`] re-applies the header before writing a client text frame
//!   to the child's stdin.
//!
//! Child discipline copies the agent-run precedent (`crate::agent::spawn`):
//! `tokio::process::Command` with piped stdio — never a PTY — argv comes only
//! from the registry template, stdin/stdout/stderr are separate pipes, and
//! `kill_on_drop(true)` means a forgotten handle cannot leak a process. The
//! caller additionally kills + reaps on socket close (spec: no orphan).

use std::collections::{BTreeMap, VecDeque};
use std::io;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command};
use tokio::sync::mpsc;

use crate::config::{resolve_secret_refs, SecretError};
use crate::lsp::registry::LspPreset;
use crate::lsp::toolchain::augmented_path;

/// Bound on the header block of one frame. LSP headers are a few dozen bytes;
/// a sender that never sends the blank line is rejected instead of buffered
/// forever (design Risks: "never buffers unboundedly").
pub const MAX_HEADER_BYTES: usize = 16 * 1024;

/// Bound on one child→socket message body. LiB-scale `publishDiagnostics`
/// payloads fit comfortably; a corrupt header cannot allocate arbitrarily.
pub const MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;

/// How many stderr bytes the exit frame carries (spec "Stderr stays bounded").
pub const STDERR_TAIL_BYTES: usize = 8 * 1024;

/// Bound on the text of one `log` control frame (spec "Log frames stay
/// bounded"): a stderr burst is forwarded as chunks, never as one huge frame.
pub const LOG_CHUNK_BYTES: usize = 4 * 1024;

/// Read chunk size for both stdio pumps.
const PUMP_BUFFER_BYTES: usize = 16 * 1024;

/// How long the bridge waits for the stdio pumps to drain after the child
/// exited, before reporting the exit anyway. Normally EOF is immediate; the
/// timeout only guards against an out-of-tree descendant holding a pipe open.
pub const EXIT_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// How long the bridge waits for a killed child to be reaped.
pub const KILL_GRACE: Duration = Duration::from_secs(5);

/// A framing failure in the child's stdout. The bridge stops forwarding
/// stdout on this; the stderr tail and exit frame still reach the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameError {
    /// The header block grew past [`MAX_HEADER_BYTES`] without a blank line.
    HeaderTooLarge,
    /// The header block carried no `Content-Length`.
    MissingContentLength,
    /// `Content-Length` was not a non-negative integer.
    InvalidContentLength,
    /// The announced body exceeds [`MAX_MESSAGE_BYTES`].
    MessageTooLarge,
}

impl std::fmt::Display for FrameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FrameError::HeaderTooLarge => write!(f, "frame header is too large"),
            FrameError::MissingContentLength => write!(f, "frame has no Content-Length header"),
            FrameError::InvalidContentLength => write!(f, "frame has an invalid Content-Length"),
            FrameError::MessageTooLarge => write!(f, "frame body is too large"),
        }
    }
}

/// Streaming `Content-Length` parser (one instance per stdout pipe).
#[derive(Debug, Default)]
pub struct FrameParser {
    buffer: Vec<u8>,
    /// Bytes of `buffer` already consumed as complete frames.
    consumed: usize,
}

impl FrameParser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed newly read bytes; return every complete message body now
    /// available, in wire order. Partial frames stay buffered.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Vec<u8>>, FrameError> {
        self.buffer.extend_from_slice(chunk);
        let mut messages = Vec::new();
        loop {
            let Some(offset) = find_subslice(&self.buffer[self.consumed..], b"\r\n\r\n") else {
                if self.buffer.len() - self.consumed > MAX_HEADER_BYTES {
                    return Err(FrameError::HeaderTooLarge);
                }
                break;
            };
            let header_end = self.consumed + offset;
            let body_len = parse_content_length(&self.buffer[self.consumed..header_end])?;
            if body_len > MAX_MESSAGE_BYTES {
                return Err(FrameError::MessageTooLarge);
            }
            let body_start = header_end + b"\r\n\r\n".len();
            let body_end = match body_start.checked_add(body_len) {
                Some(end) => end,
                None => return Err(FrameError::MessageTooLarge),
            };
            if self.buffer.len() < body_end {
                // Body still in flight: keep the header + partial body.
                break;
            }
            messages.push(self.buffer[body_start..body_end].to_vec());
            self.consumed = body_end;
        }
        if self.consumed > 0 {
            self.buffer.drain(..self.consumed);
            self.consumed = 0;
        }
        Ok(messages)
    }
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn parse_content_length(headers: &[u8]) -> Result<usize, FrameError> {
    let headers = String::from_utf8_lossy(headers);
    for line in headers.split("\r\n") {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if name.trim().eq_ignore_ascii_case("content-length") {
            return value
                .trim()
                .parse::<usize>()
                .map_err(|_| FrameError::InvalidContentLength);
        }
    }
    Err(FrameError::MissingContentLength)
}

/// Frame one client text payload for the child's stdin.
pub fn encode_frame(payload: &[u8]) -> Vec<u8> {
    let header = format!("Content-Length: {}\r\n\r\n", payload.len());
    let mut framed = Vec::with_capacity(header.len() + payload.len());
    framed.extend_from_slice(header.as_bytes());
    framed.extend_from_slice(payload);
    framed
}

/// How a child process ended. Signal death leaves `code` as `None`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChildExit {
    pub code: Option<i32>,
    pub signal: Option<i32>,
}

impl ChildExit {
    /// Build from a reaped status.
    pub fn from_status(status: &std::process::ExitStatus) -> Self {
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            Self {
                code: status.code(),
                signal: status.signal(),
            }
        }
        #[cfg(not(unix))]
        {
            Self {
                code: status.code(),
                signal: None,
            }
        }
    }
}

/// One spawned language-server child, all three pipes owned by the bridge.
pub struct SpawnedChild {
    pub child: Child,
    pub stdin: ChildStdin,
    pub stdout: ChildStdout,
    pub stderr: ChildStderr,
}

/// Failure to turn a registry preset into a running child.
#[derive(Debug)]
pub enum SpawnError {
    /// A `${secret:NAME}` reference in the preset env is unset or malformed.
    /// The message names the reference, never a value.
    Secret(SecretError),
    /// The OS refused to start the command.
    Io(io::Error),
}

impl std::fmt::Display for SpawnError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SpawnError::Secret(error) => write!(f, "language server environment: {error}"),
            SpawnError::Io(error) => write!(f, "cannot start the language server: {error}"),
        }
    }
}

/// Spawn the registry template verbatim: argv = `cmd` + `args`, environment =
/// the server's inherited environment plus the preset's entries with
/// `${secret:NAME}` resolved from the server environment, working directory =
/// the resolved workspace root.
///
/// Nothing client-supplied can reach any of these fields: the request only
/// names a preset id and a workspace-relative path (spec "Client fields
/// cannot inject argv").
pub fn spawn(
    preset: &LspPreset,
    cwd: &Path,
    lookup: &dyn Fn(&str) -> Option<String>,
) -> Result<SpawnedChild, SpawnError> {
    let env = preset
        .env
        .iter()
        .map(|(key, value)| {
            let resolved = resolve_secret_refs(value, lookup).map_err(SpawnError::Secret)?;
            Ok((key.clone(), resolved))
        })
        .collect::<Result<BTreeMap<_, _>, SpawnError>>()?;

    let mut command = Command::new(&preset.cmd);
    command
        .args(&preset.args)
        .current_dir(cwd)
        // `envs` adds to the inherited environment; it never clears it, so a
        // language server still sees PATH/HOME like it would interactively.
        // The toolchain directories are appended to PATH because a server
        // started from a desktop launcher inherits a PATH without them, and
        // `rust-analyzer` needs `cargo` to load the crate graph.
        .env("PATH", augmented_path(std::env::var_os("PATH").as_deref()))
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // If this server dies without reaping the session, the dropped handle
        // takes the child down with it (spec: no orphaned process).
        .kill_on_drop(true);

    let mut child = command.spawn().map_err(SpawnError::Io)?;
    let stdin = child.stdin.take().ok_or_else(|| missing_pipe("stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| missing_pipe("stdout"))?;
    let stderr = child.stderr.take().ok_or_else(|| missing_pipe("stderr"))?;
    Ok(SpawnedChild {
        child,
        stdin,
        stdout,
        stderr,
    })
}

fn missing_pipe(which: &str) -> SpawnError {
    SpawnError::Io(io::Error::new(
        io::ErrorKind::Other,
        format!("language server {which} pipe unavailable"),
    ))
}

/// Forward every complete JSON-RPC message from the child's stdout to `tx` as
/// text. The channel's bounded capacity provides backpressure when the socket
/// is slow; a framing error ends the pump (stderr/exit still report).
pub async fn pump_stdout(mut stdout: ChildStdout, tx: mpsc::Sender<String>) {
    let mut parser = FrameParser::new();
    let mut buffer = vec![0u8; PUMP_BUFFER_BYTES];
    loop {
        match stdout.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(read) => match parser.push(&buffer[..read]) {
                Ok(messages) => {
                    for message in messages {
                        // Lossy only on invalid UTF-8: LSP is UTF-8 JSON, so
                        // this is a defensive last resort, not a normal path.
                        let text = String::from_utf8_lossy(&message).into_owned();
                        if tx.send(text).await.is_err() {
                            return; // Bridge gone (socket closed).
                        }
                    }
                }
                Err(error) => {
                    tracing::debug!("lsp child stdout framing error: {error}");
                    return;
                }
            },
        }
    }
}

/// Drain the child's stderr, keeping only the last [`STDERR_TAIL_BYTES`]
/// bytes for the exit frame, and forward the output as it arrives in bounded
/// `log` frames (spec "Session log stream").
///
/// Log delivery is best-effort: `try_send` drops a chunk when the client is
/// slow instead of stalling the drain, so JSON-RPC keeps its own channel and
/// the exit tail stays correct.
pub async fn pump_stderr(mut stderr: ChildStderr, logs: mpsc::Sender<String>) -> String {
    let mut buffer = vec![0u8; PUMP_BUFFER_BYTES];
    let mut tail: VecDeque<u8> = VecDeque::with_capacity(STDERR_TAIL_BYTES);
    let mut pending: Vec<u8> = Vec::new();
    loop {
        match stderr.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(read) => {
                let chunk = &buffer[..read];
                push_bounded_tail(&mut tail, chunk);
                pending.extend_from_slice(chunk);
                while let Some(text) = take_log_chunk(&mut pending, false) {
                    let _ = logs.try_send(log_frame(&text));
                }
            }
        }
    }
    if let Some(text) = take_log_chunk(&mut pending, true) {
        let _ = logs.try_send(log_frame(&text));
    }
    let bytes: Vec<u8> = tail.into_iter().collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Take one bounded chunk off `pending` as log text. Unless `flush`, an
/// incomplete trailing UTF-8 sequence stays buffered so a multi-byte
/// character split across reads is not mangled.
fn take_log_chunk(pending: &mut Vec<u8>, flush: bool) -> Option<String> {
    if pending.is_empty() {
        return None;
    }
    let mut end = pending.len().min(LOG_CHUNK_BYTES);
    if !flush {
        if let Err(error) = std::str::from_utf8(&pending[..end]) {
            if error.error_len().is_none() {
                end = error.valid_up_to();
                if end == 0 {
                    return None;
                }
            }
        }
    }
    let text = String::from_utf8_lossy(&pending[..end]).into_owned();
    pending.drain(..end);
    Some(text)
}

/// Keep the last [`STDERR_TAIL_BYTES`] bytes of `chunk` appended to `tail`.
fn push_bounded_tail(tail: &mut VecDeque<u8>, chunk: &[u8]) {
    if chunk.len() >= STDERR_TAIL_BYTES {
        tail.clear();
        tail.extend(&chunk[chunk.len() - STDERR_TAIL_BYTES..]);
        return;
    }
    let overflow = (tail.len() + chunk.len()).saturating_sub(STDERR_TAIL_BYTES);
    for _ in 0..overflow {
        tail.pop_front();
    }
    tail.extend(chunk);
}

/// Kill a still-running child and reap it. Idempotent: a child that already
/// exited is simply reaped (the exit status is discarded; the normal exit
/// path reports it before this is ever called).
pub async fn kill_and_reap(child: &mut Child) {
    // A second SIGKILL on a reaped pid is harmless; `start_kill` reporting an
    // error here just means the child is already gone.
    if let Err(error) = child.start_kill() {
        tracing::trace!("lsp child was already gone: {error}");
    }
    let _ = tokio::time::timeout(KILL_GRACE, child.wait()).await;
}

/// `{"type":"ready","root":...,"fileRoot":...}` — the first frame on a live
/// socket, sent before any child output is forwarded (design D4/D5). Both
/// paths are absolute server paths; the browser builds `file://` URIs from
/// `fileRoot` plus the workspace-relative path it opened.
pub fn ready_frame(root: &Path, file_root: &Path) -> String {
    serde_json::json!({
        "type": "ready",
        "root": root.to_string_lossy(),
        "fileRoot": file_root.to_string_lossy(),
    })
    .to_string()
}

/// `{"type":"error","code":...,"message":...}` — always followed by a close.
/// Codes: `unknown_preset`, `invalid_path`, `spawn_failed` (pinned wire
/// contract; control envelopes never carry a `jsonrpc` key).
pub fn error_frame(code: &str, message: &str) -> String {
    serde_json::json!({
        "type": "error",
        "code": code,
        "message": message,
    })
    .to_string()
}

/// `{"type":"log","stream":"stderr","text":"..."}` — child stderr forwarded
/// while the session lives (spec "Session log stream"). Like every control
/// envelope it carries no `jsonrpc` key, so it never shadows a protocol frame.
pub fn log_frame(text: &str) -> String {
    serde_json::json!({
        "type": "log",
        "stream": "stderr",
        "text": text,
    })
    .to_string()
}

/// `{"type":"exit","code":...,"signal":...,"stderr":...}` — the last data
/// frame before the socket closes (spec "Crash is reported").
pub fn exit_frame(exit: ChildExit, stderr_tail: &str) -> String {
    serde_json::json!({
        "type": "exit",
        "code": exit.code,
        "signal": exit.signal,
        "stderr": stderr_tail,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn frame(body: &str) -> Vec<u8> {
        encode_frame(body.as_bytes())
    }

    #[test]
    fn one_frame_per_complete_message_and_batched_reads_stay_separated() {
        let mut parser = FrameParser::new();
        // Two messages in one read: two results, in order, exactly.
        let mut batch = frame(r#"{"jsonrpc":"2.0","id":1}"#);
        batch.extend(frame(r#"{"jsonrpc":"2.0","id":2}"#));
        let messages = parser.push(&batch).unwrap();
        assert_eq!(
            messages,
            vec![
                br#"{"jsonrpc":"2.0","id":1}"#.to_vec(),
                br#"{"jsonrpc":"2.0","id":2}"#.to_vec()
            ]
        );
        // Trailing partial header stays buffered.
        assert!(parser.push(b"Content-Len").unwrap().is_empty());
        let mut rest = b"gth: 2\r\n\r\n[]".to_vec();
        rest.extend(frame(r#"{"jsonrpc":"2.0","id":3}"#));
        let messages = parser.push(&rest).unwrap();
        assert_eq!(
            messages,
            vec![b"[]".to_vec(), br#"{"jsonrpc":"2.0","id":3}"#.to_vec()]
        );
    }

    #[test]
    fn a_frame_split_across_arbitrary_reads_is_delivered_once() {
        let body = r#"{"jsonrpc":"2.0","method":"window/logMessage","params":{"type":3,"message":"h\u00e9llo"}}"#;
        let wire = frame(body);
        let mut parser = FrameParser::new();
        let mut messages = Vec::new();
        for byte in &wire {
            messages.extend(parser.push(std::slice::from_ref(byte)).unwrap());
        }
        assert_eq!(messages, vec![body.as_bytes().to_vec()]);
        // Extra headers are skipped; Content-Length is what matters.
        let mut parser = FrameParser::new();
        let with_type = b"Content-Length: 2\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n{}";
        assert_eq!(parser.push(with_type).unwrap(), vec![b"{}".to_vec()]);
    }

    #[test]
    fn malformed_framing_is_rejected() {
        let mut parser = FrameParser::new();
        assert_eq!(
            parser.push(b"not a header\r\n\r\n{}"),
            Err(FrameError::MissingContentLength)
        );
        let mut parser = FrameParser::new();
        assert_eq!(
            parser.push(b"Content-Length: nope\r\n\r\n{}"),
            Err(FrameError::InvalidContentLength)
        );
        let mut parser = FrameParser::new();
        let oversized = format!("Content-Length: {}\r\n\r\n", MAX_MESSAGE_BYTES + 1);
        assert_eq!(
            parser.push(oversized.as_bytes()),
            Err(FrameError::MessageTooLarge)
        );
        // A header that never terminates cannot grow unboundedly either.
        let mut parser = FrameParser::new();
        let mut error = None;
        for _ in 0..=MAX_HEADER_BYTES / 1024 {
            if let Err(frame_error) = parser.push(&[b'x'; 1024]) {
                error = Some(frame_error);
                break;
            }
        }
        assert_eq!(error, Some(FrameError::HeaderTooLarge));
    }

    #[test]
    fn encode_frame_declares_the_exact_byte_length() {
        let payload = "héllo→";
        let framed = encode_frame(payload.as_bytes());
        let text = String::from_utf8(framed).unwrap();
        assert_eq!(
            text,
            format!("Content-Length: {}\r\n\r\n{payload}", payload.len())
        );
        // The encoding round-trips through the parser.
        let mut parser = FrameParser::new();
        assert_eq!(
            parser.push(text.as_bytes()).unwrap(),
            vec![payload.as_bytes().to_vec()]
        );
    }

    #[test]
    fn stderr_tail_keeps_only_the_last_bounded_bytes() {
        let mut tail = VecDeque::new();
        push_bounded_tail(&mut tail, b"early");
        push_bounded_tail(&mut tail, &vec![b'a'; STDERR_TAIL_BYTES]);
        assert_eq!(tail.len(), STDERR_TAIL_BYTES);
        let collected: Vec<u8> = tail.iter().copied().collect();
        assert!(collected.iter().all(|byte| *byte == b'a'));

        // A single chunk larger than the bound replaces everything.
        let mut big = vec![b'x'; STDERR_TAIL_BYTES * 2];
        big.extend_from_slice(b"TAIL-END");
        push_bounded_tail(&mut tail, &big);
        assert_eq!(tail.len(), STDERR_TAIL_BYTES);
        let collected: Vec<u8> = tail.iter().copied().collect();
        assert!(collected.ends_with(b"TAIL-END"));

        // Many small chunks keep the rolling window bounded.
        let mut tail = VecDeque::new();
        for index in 0..1000 {
            push_bounded_tail(&mut tail, format!("chunk-{index};").as_bytes());
        }
        assert_eq!(tail.len(), STDERR_TAIL_BYTES);
        let text: String = tail.iter().map(|byte| *byte as char).collect();
        assert!(text.ends_with("chunk-999;"));
    }

    #[test]
    fn control_envelopes_are_typed_and_never_carry_jsonrpc() {
        let ready = ready_frame(Path::new("/srv/work"), Path::new("/srv/root"));
        let value: Value = serde_json::from_str(&ready).unwrap();
        assert_eq!(value["type"], "ready");
        assert_eq!(value["root"], "/srv/work");
        assert_eq!(value["fileRoot"], "/srv/root");
        assert!(value.get("jsonrpc").is_none());

        let error = error_frame("invalid_path", "nope");
        let value: Value = serde_json::from_str(&error).unwrap();
        assert_eq!(value["type"], "error");
        assert_eq!(value["code"], "invalid_path");
        assert_eq!(value["message"], "nope");
        assert!(value.get("jsonrpc").is_none());

        let exit = exit_frame(
            ChildExit {
                code: None,
                signal: Some(9),
            },
            "tail",
        );
        let value: Value = serde_json::from_str(&exit).unwrap();
        assert_eq!(value["type"], "exit");
        assert!(value["code"].is_null());
        assert_eq!(value["signal"], 9);
        assert_eq!(value["stderr"], "tail");
        assert!(value.get("jsonrpc").is_none());

        let log = log_frame("loading crates");
        let value: Value = serde_json::from_str(&log).unwrap();
        assert_eq!(value["type"], "log");
        assert_eq!(value["stream"], "stderr");
        assert_eq!(value["text"], "loading crates");
        assert!(value.get("jsonrpc").is_none());
    }

    #[test]
    fn log_chunks_are_bounded_and_keep_split_characters_intact() {
        let mut pending = vec![b'a'; LOG_CHUNK_BYTES * 2 + 5];
        let first = take_log_chunk(&mut pending, false).unwrap();
        assert_eq!(first.len(), LOG_CHUNK_BYTES);
        let second = take_log_chunk(&mut pending, false).unwrap();
        assert_eq!(second.len(), LOG_CHUNK_BYTES);
        let third = take_log_chunk(&mut pending, false).unwrap();
        assert_eq!(third, "aaaaa");
        assert!(take_log_chunk(&mut pending, false).is_none());

        // A multi-byte character cut by the chunk bound waits for its tail.
        let mut pending = vec![b'a'; LOG_CHUNK_BYTES - 1];
        pending.extend_from_slice("→".as_bytes());
        let chunk = take_log_chunk(&mut pending, false).unwrap();
        assert_eq!(chunk.len(), LOG_CHUNK_BYTES - 1);
        assert_eq!(pending, "→".as_bytes());
        assert_eq!(take_log_chunk(&mut pending, false).unwrap(), "→");

        // An incomplete character below the bound stays buffered until the
        // rest of it arrives.
        let mut pending = "→".as_bytes()[..2].to_vec();
        assert!(take_log_chunk(&mut pending, false).is_none());
        pending.extend_from_slice(&"→".as_bytes()[2..]);
        assert_eq!(take_log_chunk(&mut pending, false).unwrap(), "→");

        // Flushing at EOF emits whatever is left, lossily.
        let mut pending = vec![0xff, b'x'];
        assert_eq!(take_log_chunk(&mut pending, true).unwrap(), "\u{fffd}x");
        assert!(pending.is_empty());
    }

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-lsp-bridge-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    fn preset(cmd: &str, args: &[&str], env: BTreeMap<String, String>) -> LspPreset {
        LspPreset {
            name: None,
            cmd: cmd.to_string(),
            args: args.iter().map(|arg| arg.to_string()).collect(),
            env,
            languages: BTreeMap::from([("txt".to_string(), "plaintext".to_string())]),
            root_markers: vec![],
            initialization_options: None,
            install: None,
            max_memory_mb: None,
        }
    }

    /// Task 3.2: argv comes only from the template, the preset env is injected
    /// (with `${secret:...}` resolved), and the child's cwd is the resolved
    /// root.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn spawn_uses_the_template_argv_env_and_cwd() {
        std::env::set_var("TTYX_LSP_BRIDGE_SECRET_32", "bridge-secret-32");
        let dir = temp_dir("spawn").await;
        let preset = preset(
            "/bin/sh",
            &[
                "-c",
                r#"printf 'ARGV=%s|%s\nCWD=%s\nSECRET=%s\nEXTRA=%s\nPATH=%s' "$0" "$1" "$PWD" "$PROBE_SECRET" "$PROBE_PLAIN" "$PATH""#,
                "fixed-zero",
                "fixed-one",
            ],
            BTreeMap::from([
                (
                    "PROBE_SECRET".to_string(),
                    "${secret:TTYX_LSP_BRIDGE_SECRET_32}".to_string(),
                ),
                ("PROBE_PLAIN".to_string(), "plain-value".to_string()),
            ]),
        );
        let mut spawned = spawn(&preset, &dir, &|name| std::env::var(name).ok()).expect("spawns");
        // stdout stays clean: the shell writes diagnostics to stdout — read it
        // through the codec (plain text is not framed, so read directly).
        let mut child = spawned.child;
        drop(spawned.stdin);
        let status = child.wait().await.unwrap();
        assert!(status.success());
        // Read whatever the child wrote before it exited.
        let mut output = String::new();
        spawned.stdout.read_to_string(&mut output).await.unwrap();
        assert!(output.contains("ARGV=fixed-zero|fixed-one"), "{output}");
        let canonical_dir = std::fs::canonicalize(&dir).unwrap();
        assert!(
            output.contains(&format!("CWD={}", canonical_dir.display()))
                || output.contains(&format!("CWD={}", dir.display())),
            "{output}"
        );
        assert!(output.contains("SECRET=bridge-secret-32"), "{output}");
        assert!(output.contains("EXTRA=plain-value"), "{output}");
        // The child's PATH carries the toolchain directories, so a language
        // server finds `cargo` even when the server inherited a PATH without
        // it.
        for dir in crate::lsp::toolchain::toolchain_dirs() {
            assert!(output.contains(&dir.display().to_string()), "{output}");
        }

        std::env::remove_var("TTYX_LSP_BRIDGE_SECRET_32");
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// A missing secret rejects before anything spawns, naming the reference
    /// only — never a value.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn spawn_rejects_unset_secrets_without_starting_a_child() {
        let dir = temp_dir("secret").await;
        let preset = preset(
            "definitely-not-a-real-binary-ttyx",
            &[],
            BTreeMap::from([(
                "K".to_string(),
                "${secret:TTYX_LSP_BRIDGE_ABSENT_32}".to_string(),
            )]),
        );
        match spawn(&preset, &dir, &|_| None) {
            Err(SpawnError::Secret(SecretError::Missing(name))) => {
                assert_eq!(name, "TTYX_LSP_BRIDGE_ABSENT_32")
            }
            Err(other) => panic!("expected a missing-secret rejection, got {other:?}"),
            Ok(_) => panic!("expected a missing-secret rejection, but a child spawned"),
        }
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
