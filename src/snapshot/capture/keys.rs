//! Named-key vocabulary for agent-driven capture. The agent never emits raw
//! bytes: names map to byte sequences server-side, so pager shell escapes
//! (`!cmd`, `:cmd` in less) and control sequences are inexpressible.

/// The complete named-key vocabulary, for tool schemas and error messages.
pub const KEY_NAMES: [&str; 12] = [
    "space",
    "enter",
    "up",
    "down",
    "page_up",
    "page_down",
    "home",
    "end",
    "g",
    "G",
    "q",
    "esc",
];

/// Map a key name to its bytes. Unknown names (including any raw byte or
/// escape sequence) yield `None` and must be rejected without a PTY write.
pub fn key_bytes(name: &str) -> Option<&'static [u8]> {
    Some(match name {
        "space" => b" ",
        "enter" => b"\r",
        "up" => b"\x1b[A",
        "down" => b"\x1b[B",
        "page_up" => b"\x1b[5~",
        "page_down" => b"\x1b[6~",
        "home" => b"\x1b[H",
        "end" => b"\x1b[F",
        "g" => b"g",
        "G" => b"G",
        "q" => b"q",
        "esc" => b"\x1b",
        _ => return None,
    })
}

/// Concatenate a named-key sequence, rejecting the whole sequence on any
/// unknown name.
pub fn sequence_bytes(names: &[String]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    for name in names {
        out.extend_from_slice(key_bytes(name)?);
    }
    Some(out)
}

/// Search text must be plain printable text: any control character (CR, ESC,
/// Ctrl-C, C1 controls, ...) rejects the whole call before anything is written.
pub fn sanitize_search(text: &str) -> Option<&str> {
    if text.is_empty() || text.chars().any(char::is_control) {
        return None;
    }
    Some(text)
}

/// Bytes that run a pager search: `/` + text + enter.
pub fn search_bytes(text: &str) -> Option<Vec<u8>> {
    let text = sanitize_search(text)?;
    let mut out = Vec::with_capacity(text.len() + 2);
    out.push(b'/');
    out.extend_from_slice(text.as_bytes());
    out.push(b'\r');
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_vocabulary_name_maps() {
        let expected: &[(&str, &[u8])] = &[
            ("space", b" "),
            ("enter", b"\r"),
            ("up", b"\x1b[A"),
            ("down", b"\x1b[B"),
            ("page_up", b"\x1b[5~"),
            ("page_down", b"\x1b[6~"),
            ("home", b"\x1b[H"),
            ("end", b"\x1b[F"),
            ("g", b"g"),
            ("G", b"G"),
            ("q", b"q"),
            ("esc", b"\x1b"),
        ];
        for (name, bytes) in expected {
            assert_eq!(key_bytes(name), Some(*bytes), "name {name}");
        }
    }

    #[test]
    fn unknown_names_and_raw_bytes_are_rejected() {
        for bad in [
            "bang",
            "!",
            ":",
            "\x1b[6~",
            " ",
            "\r",
            "rm -rf ~",
            "page-down",
            "SPACE",
            "",
        ] {
            assert_eq!(key_bytes(bad), None, "name {bad:?}");
        }
        let seq = vec!["space".to_string(), "!rm".to_string()];
        assert_eq!(sequence_bytes(&seq), None);
    }

    #[test]
    fn sequences_concatenate_in_order() {
        let seq = vec![
            "page_up".to_string(),
            "page_up".to_string(),
            "g".to_string(),
        ];
        assert_eq!(sequence_bytes(&seq), Some(b"\x1b[5~\x1b[5~g".to_vec()));
        assert_eq!(sequence_bytes(&[]), Some(Vec::new()));
    }

    #[test]
    fn search_rejects_control_characters_and_empty() {
        for bad in ["", "a\rb", "a\nb", "\x1b", "a\x03b", "a\u{0085}b"] {
            assert_eq!(sanitize_search(bad), None, "text {bad:?}");
            assert_eq!(search_bytes(bad), None, "text {bad:?}");
        }
        assert_eq!(sanitize_search("printf 3"), Some("printf 3"));
        assert_eq!(search_bytes("printf 3"), Some(b"/printf 3\r".to_vec()));
        // `!` is literal inside a pager search prompt, so it is allowed there.
        assert_eq!(search_bytes("a!b"), Some(b"/a!b\r".to_vec()));
    }
}
