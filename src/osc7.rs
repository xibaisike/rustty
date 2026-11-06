/// OSC 7 cwd reporting (shell integration: "current directory" notifications).
///
/// Unlike `osc133`, this scanner is stateful: PTY output arrives in arbitrary
/// chunks, and an OSC 7 sequence split across two reads must still be decoded.
/// A bounded carry buffer holds a trailing incomplete escape sequence between
/// feeds; over-long or malformed payloads are dropped.
#[derive(Debug, Default)]
pub struct Osc7Scanner {
    /// Trailing bytes of the previous feed that may start an OSC sequence.
    carry: Vec<u8>,
}

/// Maximum bytes retained between feeds. A legitimate OSC 7 payload is a
/// short URI/path; anything longer is dropped instead of growing unbounded.
const MAX_CARRY: usize = 512;

impl Osc7Scanner {
    pub fn new() -> Self {
        Self { carry: Vec::new() }
    }

    /// Feed a chunk of PTY output, invoking `cb` with each recognized cwd
    /// (already percent-decoded when the payload was a `file://` URI).
    /// Change detection is the caller's job — every recognized payload is
    /// reported, even when it repeats the previous one.
    pub fn feed(&mut self, buf: &[u8], mut cb: impl FnMut(&str)) {
        let mut data = std::mem::take(&mut self.carry);
        data.extend_from_slice(buf);

        let len = data.len();
        let mut i = 0;
        while i < len {
            if data[i] != b'\x1b' {
                i += 1;
                continue;
            }
            // A trailing lone ESC may continue in the next chunk.
            if i + 1 >= len {
                break;
            }
            if data[i + 1] != b']' {
                i += 1;
                continue;
            }

            // OSC sequence: ESC ] <num> ; <payload> <BEL|ST>.
            match find_terminator(&data, i + 2) {
                Some(end) => {
                    if data[i + 2..].starts_with(b"7;") {
                        let payload_end = content_end(&data, end);
                        if i + 4 <= payload_end {
                            let payload = &data[i + 4..payload_end];
                            if let Some(cwd) = parse_payload(payload) {
                                cb(&cwd);
                            }
                        }
                    }
                    i = end;
                }
                // Incomplete OSC — keep from the ESC and wait for more bytes.
                None => break,
            }
        }

        let rest = &data[i..];
        if rest.len() > MAX_CARRY {
            self.carry = Vec::new();
        } else {
            self.carry = rest.to_vec();
        }
    }
}

/// Find the string terminator (BEL or ESC \) starting at `pos`.
/// Returns the index *after* the terminator, or None if not found.
fn find_terminator(buf: &[u8], pos: usize) -> Option<usize> {
    let mut i = pos;
    while i < buf.len() {
        if buf[i] == b'\x07' {
            return Some(i + 1);
        }
        if buf[i] == b'\x1b' && i + 1 < buf.len() && buf[i + 1] == b'\\' {
            return Some(i + 2);
        }
        i += 1;
    }
    None
}

/// Return the index of the last payload byte (before the terminator).
fn content_end(buf: &[u8], end: usize) -> usize {
    if end > 0 && buf[end - 1] == b'\x07' {
        end - 1
    } else if end >= 2 && buf[end - 2] == b'\x1b' {
        end - 2
    } else {
        end
    }
}

/// Decode an OSC 7 payload into a cwd. Accepts `file://host/path` URIs
/// (path percent-decoded) and bare absolute paths; anything else is malformed
/// and yields None.
fn parse_payload(payload: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(payload).ok()?;
    if let Some(rest) = text.strip_prefix("file://") {
        // Skip the host: the path starts at the first '/'.
        let path_start = rest.find('/')?;
        percent_decode(&rest[path_start..])
    } else if text.starts_with('/') {
        Some(text.to_string())
    } else {
        None
    }
}

/// Percent-decode a URI path. Sequences that are not valid hex escapes are
/// kept literally; invalid UTF-8 after decoding yields None.
fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                decoded.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        decoded.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(decoded).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan_all(chunks: &[&[u8]]) -> Vec<String> {
        let mut scanner = Osc7Scanner::new();
        let mut out = Vec::new();
        for chunk in chunks {
            scanner.feed(chunk, |cwd| out.push(cwd.to_string()));
        }
        out
    }

    #[test]
    fn parses_file_uri_with_bel() {
        let out = scan_all(&[b"noise\x1b]7;file://host/home/user/project\x07more"]);
        assert_eq!(out, vec!["/home/user/project".to_string()]);
    }

    #[test]
    fn parses_file_uri_with_st() {
        let out = scan_all(&[b"\x1b]7;file://host/tmp\x1b\\"]);
        assert_eq!(out, vec!["/tmp".to_string()]);
    }

    #[test]
    fn parses_bare_path() {
        let out = scan_all(&[b"\x1b]7;/home/user/project\x07"]);
        assert_eq!(out, vec!["/home/user/project".to_string()]);
    }

    #[test]
    fn percent_decodes_uri_paths() {
        let out = scan_all(&[b"\x1b]7;file://host/home/my%20dir/a%2Fb\x07"]);
        assert_eq!(out, vec!["/home/my dir/a/b".to_string()]);
    }

    #[test]
    fn handles_sequence_split_across_chunks() {
        let out = scan_all(&[
            b"before\x1b]7;file://ho",
            b"st/home/user/project",
            b"\x07after",
        ]);
        assert_eq!(out, vec!["/home/user/project".to_string()]);
    }

    #[test]
    fn handles_split_terminator() {
        let out = scan_all(&[b"\x1b]7;/tmp\x1b", b"\\"]);
        assert_eq!(out, vec!["/tmp".to_string()]);
    }

    #[test]
    fn handles_split_osc_prefix() {
        let out = scan_all(&[b"\x1b", b"]", b"7", b";", b"/tmp", b"\x07"]);
        assert_eq!(out, vec!["/tmp".to_string()]);
    }

    #[test]
    fn skips_other_osc_sequences_including_split() {
        let out = scan_all(&[b"\x1b]0;window ti", b"tle\x07\x1b]7;/tmp\x07"]);
        assert_eq!(out, vec!["/tmp".to_string()]);
    }

    #[test]
    fn ignores_malformed_payloads() {
        let out = scan_all(&[
            b"\x1b]7;relative/path\x07",
            b"\x1b]7;file://host\x07",
            b"\x1b]7;\xff\xfe\x07",
            b"\x1b]8;;http://example.com\x1b\\",
        ]);
        assert!(out.is_empty(), "{out:?}");
    }

    #[test]
    fn reports_every_occurrence() {
        let out = scan_all(&[b"\x1b]7;/a\x07\x1b]7;/a\x07"]);
        assert_eq!(out, vec!["/a".to_string(), "/a".to_string()]);
    }

    #[test]
    fn drops_overlong_incomplete_sequence() {
        let mut scanner = Osc7Scanner::new();
        let mut out = Vec::new();
        // Start an OSC that never terminates and blow past the carry bound.
        scanner.feed(b"\x1b]7;", |cwd| out.push(cwd.to_string()));
        let filler = vec![b'x'; MAX_CARRY + 1];
        scanner.feed(&filler, |cwd| out.push(cwd.to_string()));
        // The carry was dropped; a fresh complete sequence still parses.
        scanner.feed(b"\x1b]7;/tmp\x07", |cwd| out.push(cwd.to_string()));
        assert_eq!(out, vec!["/tmp".to_string()]);
    }
}
