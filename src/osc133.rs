/// OSC 133 shell integration events (prompt / command zone markers).
#[derive(Debug, Clone, PartialEq)]
pub enum Osc133Event {
    /// A — prompt start
    A,
    /// B — command input start
    B,
    /// C — command output start
    C,
    /// D — command end (with optional exit code)
    D { exit_code: Option<i32> },
    /// R — rollback (also triggered by clear-screen sequence)
    R,
}

/// Scan a buffer for OSC 133 sequences and the clear-screen escape, invoking
/// `cb` for each event found.  Mirrors `osc133_scan` in the C implementation.
pub fn scan(buf: &[u8], mut cb: impl FnMut(Osc133Event)) {
    let len = buf.len();
    let mut i = 0;
    while i < len {
        if buf[i] != b'\x1b' {
            i += 1;
            continue;
        }

        // ESC [ 1 ; 1 H  ESC [ J  — clear-screen triggers R
        if i + 9 <= len && &buf[i..i + 9] == b"\x1b[1;1H\x1b[J" {
            cb(Osc133Event::R);
            i += 9;
            continue;
        }

        // OSC 133 ; <type> <params?> <ST>
        // Prefix: ESC ] 1 3 3 ;
        if i + 6 <= len
            && buf[i + 1] == b']'
            && buf[i + 2] == b'1'
            && buf[i + 3] == b'3'
            && buf[i + 4] == b'3'
            && buf[i + 5] == b';'
        {
            let type_pos = i + 6;
            if type_pos >= len {
                i += 1;
                continue;
            }
            let type_char = buf[type_pos];
            let params_start = type_pos + 1;

            // Find string terminator: BEL or ESC \
            let end = find_st(buf, params_start);
            if end == 0 {
                i += 1;
                continue;
            }

            let event = match type_char {
                b'A' => Some(Osc133Event::A),
                b'B' => Some(Osc133Event::B),
                b'C' => Some(Osc133Event::C),
                b'D' => {
                    let exit_code = if params_start < end && buf[params_start] == b';' {
                        let st_pos = st_content_end(buf, end);
                        let num_bytes = &buf[params_start + 1..st_pos];
                        std::str::from_utf8(num_bytes)
                            .ok()
                            .and_then(|s| s.parse::<i32>().ok())
                    } else {
                        None
                    };
                    Some(Osc133Event::D { exit_code })
                }
                b'R' => Some(Osc133Event::R),
                _ => None,
            };

            if let Some(ev) = event {
                cb(ev);
            }
            i = end;
            continue;
        }

        i += 1;
    }
}

/// Find the string terminator (BEL or ESC \) starting at `pos`.
/// Returns the index *after* the terminator, or 0 if not found.
fn find_st(buf: &[u8], pos: usize) -> usize {
    let mut i = pos;
    while i < buf.len() {
        if buf[i] == b'\x07' {
            return i + 1;
        }
        if buf[i] == b'\x1b' && i + 1 < buf.len() && buf[i + 1] == b'\\' {
            return i + 2;
        }
        i += 1;
    }
    0
}

/// Return the index of the start of the ST terminator (the BEL or ESC byte).
fn st_content_end(buf: &[u8], end: usize) -> usize {
    if end > 0 && buf[end - 1] == b'\x07' {
        end - 1
    } else if end >= 2 && buf[end - 2] == b'\x1b' {
        end - 2
    } else {
        end
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_abcd() {
        let buf = b"\x1b]133;A\x07\x1b]133;B\x07\x1b]133;C\x07\x1b]133;D\x07";
        let mut events = vec![];
        scan(buf, |e| events.push(e));
        assert_eq!(
            events,
            vec![
                Osc133Event::A,
                Osc133Event::B,
                Osc133Event::C,
                Osc133Event::D { exit_code: None },
            ]
        );
    }

    #[test]
    fn parses_d_with_exit_code() {
        let buf = b"\x1b]133;D;42\x07";
        let mut events = vec![];
        scan(buf, |e| events.push(e));
        assert_eq!(
            events,
            vec![Osc133Event::D {
                exit_code: Some(42)
            }]
        );
    }

    #[test]
    fn clear_screen_triggers_r() {
        let buf = b"\x1b[1;1H\x1b[J";
        let mut events = vec![];
        scan(buf, |e| events.push(e));
        assert_eq!(events, vec![Osc133Event::R]);
    }
}
