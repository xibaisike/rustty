use regex::{Regex, RegexBuilder};

/// Line-oriented content matcher behind the workspace content search and
/// the verified replace endpoint. One compile per request; literal and
/// regular-expression queries share a single execution engine (design
/// decision 2): literal queries are escaped into a regex, case-insensitive
/// default matching is a regex option, and whole-word wraps the source in a
/// boundary group. The matcher only ever sees one line at a time (no
/// multiline matching), which keeps per-file memory O(line).
#[derive(Debug, Clone)]
pub struct ContentMatcher {
    pattern: Regex,
}

impl ContentMatcher {
    /// Compile `query` for one request. `regex_mode` compiles the query
    /// verbatim (a compile failure is returned so the caller can reject the
    /// request before any traversal); otherwise the query is escaped and
    /// matched literally. `whole_word` wraps either source in `\b(?:...)\b`
    /// (the regex crate's unicode-aware `\b`), and the default behavior is
    /// case-insensitive unless `match_case` is set.
    pub fn new(
        query: &str,
        match_case: bool,
        whole_word: bool,
        regex_mode: bool,
    ) -> Result<Self, regex::Error> {
        let source = if regex_mode {
            query.to_string()
        } else {
            regex::escape(query)
        };
        let source = if whole_word {
            format!(r"\b(?:{source})\b")
        } else {
            source
        };
        let pattern = RegexBuilder::new(&source)
            .case_insensitive(!match_case)
            .build()?;
        Ok(Self { pattern })
    }

    /// Byte ranges of every non-overlapping match within one line. The
    /// caller slices lines itself, so ranges are relative to the given line.
    pub fn line_match_ranges(&self, line: &str) -> Vec<(usize, usize)> {
        self.pattern
            .find_iter(line)
            .map(|found| (found.start(), found.end()))
            .collect()
    }

    /// Server-side capture expansion for verified replace: the compiled
    /// query is re-matched against `matched` (the exact stored match text)
    /// and `replacement` is expanded with the regex crate's semantics —
    /// `$1`/`${name}` capture references and the `$$` escape. `None` when
    /// the query does not match the stored text.
    pub fn expand(&self, matched: &str, replacement: &str) -> Option<String> {
        let captures = self.pattern.captures(matched)?;
        let mut expanded = String::new();
        captures.expand(replacement, &mut expanded);
        Some(expanded)
    }
}

#[derive(Debug, Clone)]
pub struct NameMatcher {
    query: String,
    wildcard: Option<Regex>,
}

impl NameMatcher {
    pub fn new(query: impl Into<String>) -> Self {
        let query = query.into();
        let wildcard = if query.contains('*') || query.contains('?') {
            let pattern = regex::escape(&query)
                .replace("\\*", ".*")
                .replace("\\?", ".");
            Some(Regex::new(&format!("^{pattern}$")).expect("escaped wildcard pattern is valid"))
        } else {
            None
        };
        Self { query, wildcard }
    }

    pub fn is_match(&self, name: &str) -> bool {
        match &self.wildcard {
            Some(pattern) => pattern.is_match(name),
            None => name.contains(&self.query),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{ContentMatcher, NameMatcher};

    fn literal(query: &str) -> ContentMatcher {
        ContentMatcher::new(query, false, false, false).unwrap()
    }

    #[test]
    fn matches_substrings_and_wildcards() {
        assert!(NameMatcher::new("test").is_match("api-test-1"));
        assert!(NameMatcher::new("*.rs").is_match("main.rs"));
        assert!(NameMatcher::new("test-?.txt").is_match("test-1.txt"));
        assert!(!NameMatcher::new("test-?.txt").is_match("test-10.txt"));
    }

    #[test]
    fn anchors_wildcards_and_treats_other_metacharacters_literally() {
        assert!(!NameMatcher::new("*.rs").is_match("main.rs.bak"));
        assert!(NameMatcher::new("a.+(b)").is_match("xxa.+(b)yy"));
        assert!(!NameMatcher::new("a.+(b)").is_match("xxabyy"));
    }

    #[test]
    fn supports_unicode_and_empty_input() {
        assert!(NameMatcher::new("é").is_match("café"));
        assert!(NameMatcher::new("").is_match(""));
        assert!(NameMatcher::new("").is_match("anything"));
    }

    #[test]
    fn content_literal_is_case_insensitive_by_default() {
        let matcher = literal("todo");
        assert_eq!(
            matcher.line_match_ranges("TODO Todo todo"),
            [(0, 4), (5, 9), (10, 14)]
        );
        // Metacharacters in a literal query are escaped, not a pattern.
        assert!(
            ContentMatcher::new("a.(b)", false, false, false)
                .unwrap()
                .line_match_ranges("xxa.(b)yy")
                .len()
                == 1
        );
        assert!(literal("a.(b)").line_match_ranges("xxaaxbyy").is_empty());
    }

    #[test]
    fn content_match_case_makes_the_literal_case_sensitive() {
        let matcher = ContentMatcher::new("Todo", true, false, false).unwrap();
        assert!(matcher.line_match_ranges("TODO todo").is_empty());
        assert_eq!(matcher.line_match_ranges("Todo todo"), [(0, 4)]);
    }

    #[test]
    fn content_whole_word_requires_boundaries() {
        let matcher = ContentMatcher::new("log", false, true, false).unwrap();
        assert!(matcher.line_match_ranges("logger backlog").is_empty());
        assert_eq!(matcher.line_match_ranges("log a log."), [(0, 3), (6, 9)]);
        // Word characters on one side only are still not a whole word.
        assert!(matcher.line_match_ranges("_log").is_empty());
    }

    #[test]
    fn content_regex_compiles_once_and_shares_boundary_wrapping() {
        let matcher = ContentMatcher::new(r"user_\d+", true, false, true).unwrap();
        assert_eq!(matcher.line_match_ranges("x user_42 y"), [(2, 9)]);
        // Whole-word wrapping applies to regular expressions too.
        let matcher = ContentMatcher::new(r"log\w*", true, true, true).unwrap();
        assert_eq!(matcher.line_match_ranges("alog logon"), [(5, 10)]);
    }

    #[test]
    fn content_regex_compile_failures_are_rejected() {
        assert!(ContentMatcher::new("(unclosed", true, false, true).is_err());
        assert!(ContentMatcher::new("*", true, false, true).is_err());
    }

    #[test]
    fn content_matching_is_unicode_aware() {
        // Unicode case folding on the insensitive default path (É is two
        // bytes, so the byte ranges widen past the ASCII preview).
        assert_eq!(
            literal("café").line_match_ranges("CAFÉ café"),
            [(0, 5), (6, 11)]
        );
        // Byte ranges stay character-aligned over multi-byte content.
        assert_eq!(literal("変").line_match_ranges("あ変い"), [(3, 6)]);
        // Whole-word boundaries treat accented letters as word characters.
        let matcher = ContentMatcher::new("café", false, true, false).unwrap();
        assert!(matcher.line_match_ranges("xcafé").is_empty());
    }

    #[test]
    fn content_expand_substitutes_numbered_and_named_captures() {
        let matcher = ContentMatcher::new(r"user_(\d+)", true, false, true).unwrap();
        assert_eq!(
            matcher.expand("user_42", "user-$1"),
            Some("user-42".to_string())
        );
        // "$$" escapes a literal dollar sign.
        assert_eq!(
            matcher.expand("user_42", "$$1-$1"),
            Some("$1-42".to_string())
        );
        let named = ContentMatcher::new(r"user_(?<id>\d+)", true, false, true).unwrap();
        assert_eq!(
            named.expand("user_42", "id=${id}"),
            Some("id=42".to_string())
        );
        // A slice the query no longer matches cannot expand.
        assert_eq!(matcher.expand("other", "user-$1"), None);
    }
}
