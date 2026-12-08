use std::sync::{LazyLock, RwLock};

/// Directory names whose contents are build artifacts or dependency caches.
/// Their churn would flood the OS watcher — on macOS, fseventsd matches
/// every volume event against every registered path, so observing a `cargo
/// build` through a `target` directory keeps it busy at high CPU — while no
/// client needs live updates inside them. Applied by name at any depth, and
/// to descendants only: a directory requested explicitly as the watch root
/// is still observed.
const PRUNED_DIR_NAMES: &[&str] = &[
    "node_modules/",
    "target/",
    "dist/",
    ".next/",
    ".nuxt/",
    ".turbo/",
    "*cache/",
    ".pnpm-store/",
    "coverage/",
    "__pycache__/",
    "site-packages/",
    "pnpm/store/",
];

/// Extra directory names pruned at runtime (e.g. the parent directory of the
/// `--log` file so that log writes do not flood the file watcher, or patterns
/// from the `--ignore-pattern` file).
static EXTRA_PRUNED_DIR_NAMES: LazyLock<RwLock<Vec<String>>> =
    LazyLock::new(|| RwLock::new(Vec::new()));

/// Register an additional directory name to prune from file-watch events.
/// Has no effect if the name is already present.
pub fn add_pruned_dir_name(name: String) {
    let mut dirs = EXTRA_PRUNED_DIR_NAMES.write().unwrap();
    if !dirs.contains(&name) {
        dirs.push(name);
    }
}

/// Matches a name against a glob pattern supporting `*` (any chars), `?` (single char),
/// and `[abc]` (character class). The pattern's trailing `/` is ignored since this
/// function only matches single path components.
fn glob_match(pattern: &str, name: &str) -> bool {
    // Strip trailing '/' — it only signals "directory" at the event-path level
    let pattern = pattern.strip_suffix('/').unwrap_or(pattern);
    glob_match_inner(pattern.as_bytes(), name.as_bytes())
}

fn glob_match_inner(pattern: &[u8], name: &[u8]) -> bool {
    let mut pi = 0;
    let mut ni = 0;
    // Backtrack points for '*'
    let mut star_pi: Option<usize> = None;
    let mut star_ni: Option<usize> = None;

    while ni < name.len() {
        if pi < pattern.len() && pattern[pi] == b'[' {
            // Character class
            let start = pi + 1;
            let mut end = start;
            let mut negate = false;
            if end < pattern.len() && pattern[end] == b'^' {
                negate = true;
                end += 1;
            }
            // Find closing ']'
            while end < pattern.len() && pattern[end] != b']' {
                end += 1;
            }
            if end >= pattern.len() {
                return false; // malformed pattern
            }
            let chars = &pattern[start..end];
            let ch = name[ni];
            let mut matched = false;
            let mut ci = 0;
            while ci < chars.len() {
                if ci + 2 < chars.len() && chars[ci + 1] == b'-' {
                    // Range: a-z
                    if ch >= chars[ci] && ch <= chars[ci + 2] {
                        matched = true;
                    }
                    ci += 3;
                } else if chars[ci] == ch {
                    matched = true;
                    ci += 1;
                } else {
                    ci += 1;
                }
            }
            if negate {
                matched = !matched;
            }
            if !matched {
                // Try backtrack to last '*'
                if let (Some(sp), Some(sn)) = (star_pi, star_ni) {
                    pi = sp;
                    ni = sn + 1;
                    star_ni = Some(ni);
                    continue;
                }
                return false;
            }
            pi = end + 1;
            ni += 1;
        } else if pi < pattern.len() && pattern[pi] == b'*' {
            // Star: record backtrack point
            star_pi = Some(pi);
            star_ni = Some(ni);
            pi += 1;
        } else if pi < pattern.len() && (pattern[pi] == b'?' || pattern[pi] == name[ni]) {
            pi += 1;
            ni += 1;
        } else if let (Some(sp), Some(sn)) = (star_pi, star_ni) {
            // Mismatch — backtrack to last '*'
            pi = sp;
            ni = sn + 1;
            star_ni = Some(ni);
        } else {
            return false;
        }
    }
    // Consume trailing '*'s in pattern
    while pi < pattern.len() && pattern[pi] == b'*' {
        pi += 1;
    }
    pi == pattern.len()
}

/// Whether a workspace-relative event path lies inside a pruned subtree.
/// The watch is registered recursively at the requested root, so on macOS
/// events still arrive for pruned directories; they are dropped here,
/// before the debouncer, so they never reach clients.
///
/// Patterns support glob wildcards: `*` matches any chars, `?` matches one char,
/// `[abc]` matches a character class. A trailing `/` means the pattern only matches
/// directory names. Multi-segment patterns like `pnpm/store/` match anywhere in the path.
pub(super) fn is_pruned_event_path(relative: &str) -> bool {
    let extra = EXTRA_PRUNED_DIR_NAMES.read().unwrap();
    let patterns: Vec<&str> = PRUNED_DIR_NAMES
        .iter()
        .copied()
        .chain(extra.iter().map(String::as_str))
        .collect();

    for pattern in &patterns {
        // Strip trailing '/' — it only signals "directory" at the event-path level
        let pattern_no_slash = pattern.strip_suffix('/').unwrap_or(pattern);

        if pattern_no_slash.contains('/') {
            // Multi-segment pattern: match against consecutive components in the path
            // e.g. "pnpm/store" matches "foo/pnpm/store/bar.txt"
            let segments: Vec<&str> = pattern_no_slash.split('/').collect();
            let path_parts: Vec<&str> = relative.split('/').collect();

            if segments.len() > path_parts.len() {
                continue;
            }

            // Check each possible starting position
            for start in 0..=path_parts.len() - segments.len() {
                let window = &path_parts[start..start + segments.len()];
                if segments
                    .iter()
                    .zip(window.iter())
                    .all(|(pat, part)| glob_match(pat, part))
                {
                    return true;
                }
            }
        } else {
            // Single-segment pattern: check every ancestor component.
            let path_parts: Vec<&str> = relative.split('/').collect();
            if path_parts
                .iter()
                .any(|component| glob_match(pattern, component))
            {
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::is_pruned_event_path;

    #[test]
    fn pruned_event_paths_match_ancestor_components() {
        assert!(is_pruned_event_path("node_modules/pkg/index.js"));
        assert!(is_pruned_event_path("target/debug/deps/app"));
        assert!(is_pruned_event_path("crates/app/target/out.bin"));
        assert!(is_pruned_event_path("foo/target"));
        assert!(is_pruned_event_path("target"));
        assert!(is_pruned_event_path("src/node_modules"));
        assert!(!is_pruned_event_path("targets/x"));
        assert!(!is_pruned_event_path("src/main.rs"));
        assert!(!is_pruned_event_path("src/node_modules.md"));
    }

    #[test]
    fn pruned_event_paths_match_multi_segment_patterns() {
        // "pnpm/store/" is a multi-segment pattern that should match paths containing "pnpm/store"
        assert!(is_pruned_event_path("pnpm/store"));
        assert!(is_pruned_event_path("pnpm/store/bar.txt"));
        assert!(is_pruned_event_path("foo/pnpm/store"));
        assert!(is_pruned_event_path("foo/pnpm/store/bar.txt"));
        // Should NOT match partial segments
        assert!(!is_pruned_event_path("pnpm"));
        assert!(!is_pruned_event_path("store"));
        assert!(!is_pruned_event_path("foo/pnpm"));
        assert!(!is_pruned_event_path("foo/store/bar.txt"));
    }
}
