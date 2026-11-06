use std::collections::VecDeque;

/// Line-based scrollback buffer capped at `max_lines`.
///
/// Completed lines retain their original line endings so the buffered byte
/// stream can be replayed through a terminal parser without changing cursor
/// movement semantics.
pub struct LineBuf {
    lines: VecDeque<Vec<u8>>,
    partial: Vec<u8>,
    max_lines: usize,
    pub total_lines_written: usize,
}

impl LineBuf {
    pub fn new(max_lines: usize) -> Self {
        Self {
            lines: VecDeque::new(),
            partial: Vec::new(),
            max_lines,
            total_lines_written: 0,
        }
    }

    pub fn write(&mut self, data: &[u8]) -> bool {
        if data.is_empty() {
            return false;
        }

        let mut buf = std::mem::take(&mut self.partial);
        buf.extend_from_slice(data);

        let mut start = 0usize;
        let mut evicted = false;
        while let Some(rel) = buf[start..].iter().position(|&b| b == b'\n') {
            let end = start + rel + 1;
            evicted |= self.push_line(buf[start..end].to_vec());
            start = end;
        }

        self.partial = buf[start..].to_vec();
        evicted
    }

    fn push_line(&mut self, line: Vec<u8>) -> bool {
        self.lines.push_back(line);
        self.total_lines_written += 1;
        let mut evicted = false;
        while self.lines.len() > self.max_lines {
            self.lines.pop_front();
            evicted = true;
        }
        evicted
    }

    /// Completed lines only (partial line without trailing `\n` is excluded).
    pub fn line_count(&self) -> usize {
        self.lines.len()
    }

    /// Concatenate all stored lines and any partial bytes exactly as received.
    pub fn read_all_bytes(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for line in &self.lines {
            out.extend_from_slice(line);
        }
        out.extend_from_slice(&self.partial);
        out
    }

    /// Keep the oldest `keep` completed lines; drop newer ones. Partial bytes are preserved.
    pub fn truncate_lines(&mut self, keep: usize) {
        if keep >= self.lines.len() {
            return;
        }
        let drop = self.lines.len() - keep;
        self.lines.drain(keep..);
        self.total_lines_written = self.total_lines_written.saturating_sub(drop);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_write_one_line() {
        let mut buf = LineBuf::new(100);
        buf.write(b"hello\n");
        assert_eq!(buf.line_count(), 1);
        assert_eq!(buf.read_all_bytes(), b"hello\n");
    }

    #[test]
    fn split_across_writes() {
        let mut buf = LineBuf::new(100);
        buf.write(b"hel");
        buf.write(b"lo\nworld\n");
        assert_eq!(buf.line_count(), 2);
        assert_eq!(buf.read_all_bytes(), b"hello\nworld\n");
    }

    #[test]
    fn crlf() {
        let mut buf = LineBuf::new(100);
        buf.write(b"a\r\nb\n");
        assert_eq!(buf.line_count(), 2);
        assert_eq!(buf.read_all_bytes(), b"a\r\nb\n");
    }

    #[test]
    fn overflow_drops_oldest() {
        let mut buf = LineBuf::new(2);
        buf.write(b"1\n2\n3\n");
        assert_eq!(buf.line_count(), 2);
        assert_eq!(buf.read_all_bytes(), b"2\n3\n");
    }

    #[test]
    fn truncate_lines_osc133() {
        let mut buf = LineBuf::new(100);
        buf.write(b"1\n2\n3\n4\n5\n");
        buf.truncate_lines(2);
        assert_eq!(buf.line_count(), 2);
        assert_eq!(buf.read_all_bytes(), b"1\n2\n");
    }

    #[test]
    fn partial_not_counted_in_line_count() {
        let mut buf = LineBuf::new(100);
        buf.write(b"no newline yet");
        assert_eq!(buf.line_count(), 0);
        assert_eq!(buf.read_all_bytes(), b"no newline yet");
    }

    #[test]
    fn read_all_bytes_includes_partial() {
        let mut buf = LineBuf::new(100);
        buf.write(b"done\npartial");
        assert_eq!(buf.line_count(), 1);
        assert_eq!(buf.read_all_bytes(), b"done\npartial");
    }

    #[test]
    fn preserves_original_line_endings() {
        let mut buf = LineBuf::new(100);
        buf.write(b"one\r");
        buf.write(b"\ntwo\nthree\r\n");
        assert_eq!(buf.read_all_bytes(), b"one\r\ntwo\nthree\r\n");
    }
}
