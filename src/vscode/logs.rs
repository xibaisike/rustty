use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

/// Lines kept for the management API; the oldest are dropped first.
const LINE_LIMIT: usize = 1000;
/// Characters kept per line, so one runaway child line cannot grow the buffer.
const LINE_WIDTH: usize = 2000;

/// One retained line of the VS Code server's output or of the supervisor's own
/// lifecycle notes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LogLine {
    /// Monotonic within one server process; a client polls with `after`.
    pub id: u64,
    /// `stdout`, `stderr` or `supervisor`.
    pub stream: &'static str,
    pub text: String,
}

#[derive(Clone, Default)]
pub(crate) struct Logs(Arc<Mutex<Inner>>);

#[derive(Default)]
struct Inner {
    lines: VecDeque<LogLine>,
    next_id: u64,
}

impl Logs {
    pub fn push(&self, stream: &'static str, text: &str) {
        let text: String = text
            .chars()
            .filter(|c| !c.is_control())
            .take(LINE_WIDTH)
            .collect();
        let mut inner = self.0.lock().unwrap();
        inner.next_id += 1;
        let id = inner.next_id;
        inner.lines.push_back(LogLine { id, stream, text });
        while inner.lines.len() > LINE_LIMIT {
            inner.lines.pop_front();
        }
    }

    /// Every retained line newer than `after`.
    pub fn since(&self, after: u64) -> Vec<LogLine> {
        self.0
            .lock()
            .unwrap()
            .lines
            .iter()
            .filter(|line| line.id > after)
            .cloned()
            .collect()
    }
}
