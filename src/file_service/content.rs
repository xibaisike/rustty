use axum::{
    extract::{Query, State},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};

use crate::{
    file_service::{
        error::{error_response, FileError},
        http::service,
        service::{atomic_replace, metadata_for, FileService},
        types::{
            ContentMatch, ContentSearchFile, ContentSearchPage, ContentSearchQuery, FileMetadata,
            ReplaceBody, ReplaceFileEdit, ReplaceResponse, ReplaceResult,
        },
        util::etag,
    },
    matcher::{ContentMatcher, NameMatcher},
    AppState,
};

/// Page geometry and work bounds for content search (design decision 3):
/// the examined-entry budget matches the filename search's traversal
/// budget, the match budget and per-file cap keep one hot file or tree
/// from drowning a page, and results are grouped by file. The same-origin
/// and authentication policy comes free from the file API router; the size
/// cap behind `skipped_large` is the service's existing `text_limit`.
const CONTENT_SEARCH_DEFAULT_LIMIT: usize = 100;
const CONTENT_SEARCH_MAX_LIMIT: usize = 1000;
const CONTENT_SEARCH_ENTRY_BUDGET: usize = 5000;
const CONTENT_SEARCH_MATCH_BUDGET: usize = 2000;
const CONTENT_SEARCH_PER_FILE_MATCH_CAP: usize = 100;
const CONTENT_SEARCH_MAX_CURSOR: usize = 64 * 1024;
const CONTENT_SEARCH_MAX_DEPTH: usize = 256;
/// Whole-request batch caps for the replace endpoint; larger or malformed
/// batches fail before any file is touched.
const CONTENT_REPLACE_MAX_FILES: usize = 100;
const CONTENT_REPLACE_MAX_EDITS: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ContentSearchFrame {
    path: String,
    last: Option<String>,
}

/// Versioned (2), query-bound continuation cursor: pages only resume with
/// the exact same query, flags, patterns, and directory, so a stale or
/// borrowed cursor fails closed instead of mixing result spaces.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct ContentSearchCursor {
    version: u8,
    query: String,
    path: String,
    match_case: bool,
    whole_word: bool,
    regex: bool,
    include: Vec<String>,
    exclude: Vec<String>,
    stack: Vec<ContentSearchFrame>,
}

fn content_cursor_error() -> FileError {
    FileError::new("bad_request", "The continuation cursor is invalid.", None)
}

fn encode_content_cursor(cursor: &ContentSearchCursor) -> Result<String, FileError> {
    let bytes = serde_json::to_vec(cursor).map_err(|_| content_cursor_error())?;
    let encoded = URL_SAFE_NO_PAD.encode(bytes);
    if encoded.len() > CONTENT_SEARCH_MAX_CURSOR {
        return Err(content_cursor_error());
    }
    Ok(encoded)
}

#[allow(clippy::too_many_arguments)]
fn decode_content_cursor(
    value: &str,
    query: &str,
    path: &str,
    match_case: bool,
    whole_word: bool,
    regex: bool,
    include: &[String],
    exclude: &[String],
) -> Result<ContentSearchCursor, FileError> {
    if value.is_empty() || value.len() > CONTENT_SEARCH_MAX_CURSOR {
        return Err(content_cursor_error());
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(value)
        .map_err(|_| content_cursor_error())?;
    let cursor: ContentSearchCursor =
        serde_json::from_slice(&bytes).map_err(|_| content_cursor_error())?;
    if cursor.version != 2
        || cursor.query != query
        || cursor.path != path
        || cursor.match_case != match_case
        || cursor.whole_word != whole_word
        || cursor.regex != regex
        || cursor.include != include
        || cursor.exclude != exclude
        || cursor.stack.is_empty()
        || cursor.stack.len() > CONTENT_SEARCH_MAX_DEPTH
        || cursor.stack.iter().any(|frame| {
            FileService::relative_path(&frame.path).is_err()
                || frame.path.split('/').count() > CONTENT_SEARCH_MAX_DEPTH
                || frame
                    .last
                    .as_deref()
                    .is_some_and(|last| last.is_empty() || last.contains('/'))
        })
    {
        return Err(content_cursor_error());
    }
    Ok(cursor)
}

/// `GET {base_path}/api/files/content/search` — bounded, grouped,
/// line-oriented workspace content search inside the authenticated file
/// API. Bad queries (empty or uncompilable) are rejected before any
/// traversal.
pub async fn content_search_handler(
    State(state): State<AppState>,
    Query(query): Query<ContentSearchQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let text = match query.query.as_deref() {
        Some(text) if !text.is_empty() => text,
        _ => {
            return error_response(FileError::new(
                "bad_request",
                "A non-empty content query is required.",
                None,
            ))
        }
    };
    // String flags, same convention as the `mkdir`/`recursive` params.
    let match_case = matches!(query.match_case.as_deref(), Some("1") | Some("true"));
    let whole_word = matches!(query.whole_word.as_deref(), Some("1") | Some("true"));
    let regex_mode = matches!(query.regex.as_deref(), Some("1") | Some("true"));
    let include = split_patterns(query.include.as_deref());
    let exclude = split_patterns(query.exclude.as_deref());
    match service
        .search_content(
            text,
            query.path.as_deref().unwrap_or(""),
            match_case,
            whole_word,
            regex_mode,
            &include,
            &exclude,
            query.limit.unwrap_or(CONTENT_SEARCH_DEFAULT_LIMIT),
            query.cursor.as_deref(),
        )
        .await
    {
        Ok(page) => Json(page).into_response(),
        Err(error) => error_response(error),
    }
}

/// Comma-separated include/exclude fields: surrounding whitespace is not
/// significant and empty entries are dropped.
fn split_patterns(value: Option<&str>) -> Vec<String> {
    value
        .map(|value| {
            value
                .split(',')
                .map(str::trim)
                .filter(|pattern| !pattern.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// `POST {base_path}/api/files/content/replace` — verified per-file
/// replacement behind the file API's authentication and same-origin
/// mutation check. Whole-request validation failures reject the batch
/// before any file is touched; per-file failures are reported inline.
pub async fn content_replace_handler(
    State(state): State<AppState>,
    Json(body): Json<ReplaceBody>,
) -> Response {
    let service = match service(&state, body.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    if body.files.is_empty() {
        return error_response(FileError::new(
            "bad_request",
            "At least one file is required.",
            None,
        ));
    }
    if body.files.len() > CONTENT_REPLACE_MAX_FILES
        || body
            .files
            .iter()
            .any(|file| file.edits.len() > CONTENT_REPLACE_MAX_EDITS)
    {
        return error_response(FileError::new(
            "bad_request",
            "The replace batch is too large.",
            None,
        ));
    }
    // With `regex`, the query is compiled once up front and drives
    // server-side capture expansion per edit; without it replacements are
    // literal text.
    let expander = if body.regex.unwrap_or(false) {
        let query = match body.query.as_deref() {
            Some(query) if !query.is_empty() => query,
            _ => {
                return error_response(FileError::new(
                    "bad_request",
                    "A non-empty content query is required.",
                    None,
                ))
            }
        };
        match ContentMatcher::new(
            query,
            body.match_case.unwrap_or(false),
            body.whole_word.unwrap_or(false),
            true,
        ) {
            Ok(matcher) => Some(matcher),
            Err(_) => {
                return error_response(FileError::new(
                    "bad_request",
                    "The content query is not a valid regular expression.",
                    None,
                ))
            }
        }
    } else {
        None
    };
    let results = service
        .replace_content(&body.files, expander.as_ref())
        .await;
    Json(ReplaceResponse { results }).into_response()
}

fn replace_result_replaced(path: &str, etag: String) -> ReplaceResult {
    ReplaceResult {
        path: path.to_string(),
        status: "replaced",
        etag: Some(etag),
        code: None,
        message: None,
    }
}

fn replace_result_conflict(path: &str) -> ReplaceResult {
    ReplaceResult {
        path: path.to_string(),
        status: "conflict",
        etag: None,
        code: None,
        message: None,
    }
}

fn replace_result_error(path: &str, error: &FileError) -> ReplaceResult {
    ReplaceResult {
        path: path.to_string(),
        status: "error",
        etag: None,
        code: Some(error.code),
        message: Some(error.message),
    }
}

/// Scan one decoded file: line matches in line order, stored up to the
/// per-file cap with the true (uncapped) count alongside (design decision
/// 3). `line`/`column` are 1-based (column counts characters, not bytes);
/// `start`/`end` are absolute byte offsets into the file such that
/// `content[start..end]` equals `match` — replace depends on this.
fn scan_content_file(path: String, content: &str, matcher: &ContentMatcher) -> ContentSearchFile {
    let mut matches = Vec::new();
    let mut total_matches = 0;
    let mut line_start = 0;
    for (index, raw_line) in content.split('\n').enumerate() {
        // A CR only ever terminates a CRLF pair here, so stripping it keeps
        // previews clean and matches off the line terminator; byte offsets
        // stay correct because the stripped line is a prefix of the raw one.
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        for (start, end) in matcher.line_match_ranges(line) {
            total_matches += 1;
            if matches.len() < CONTENT_SEARCH_PER_FILE_MATCH_CAP {
                matches.push(ContentMatch {
                    line: index + 1,
                    column: line[..start].chars().count() + 1,
                    matched: line[start..end].to_string(),
                    line_text: line.to_string(),
                    start: line_start + start,
                    end: line_start + end,
                });
            }
        }
        line_start += raw_line.len() + 1;
    }
    ContentSearchFile {
        path,
        etag: etag(content.as_bytes()),
        total_matches,
        truncated: total_matches > matches.len(),
        matches,
    }
}

impl FileService {
    /// Line-oriented content search beneath `path` (empty = workspace
    /// root). Traversal reuses the filename search's discipline — sorted
    /// entries, depth-first stack, hidden-file skip, symlink skip, root
    /// confinement — and pages resume at file granularity through the
    /// versioned, query-bound cursor. Binary (non-UTF-8) and oversized
    /// files are skipped with aggregate counters; unreadable directories
    /// surface as the structured error instead of a silently partial page.
    #[allow(clippy::too_many_arguments)]
    pub async fn search_content(
        &self,
        query: &str,
        path: &str,
        match_case: bool,
        whole_word: bool,
        regex_mode: bool,
        include: &[String],
        exclude: &[String],
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<ContentSearchPage, FileError> {
        if query.is_empty() {
            return Err(FileError::new(
                "bad_request",
                "A non-empty content query is required.",
                None,
            ));
        }
        // A regular expression that does not compile is rejected before any
        // traversal, exactly like an empty query.
        let matcher =
            ContentMatcher::new(query, match_case, whole_word, regex_mode).map_err(|_| {
                FileError::new(
                    "bad_request",
                    "The content query is not a valid regular expression.",
                    None,
                )
            })?;
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|error| FileError::io(error, Some(path.to_string())))?;
        if !metadata.is_dir() {
            return Err(FileError::new(
                "path_not_directory",
                "The requested path is not a directory.",
                Some(path.to_string()),
            ));
        }

        let normalized_path = relative.to_string_lossy().into_owned();
        let mut cursor = cursor
            .map(|value| {
                decode_content_cursor(
                    value,
                    query,
                    &normalized_path,
                    match_case,
                    whole_word,
                    regex_mode,
                    include,
                    exclude,
                )
            })
            .transpose()?
            .unwrap_or_else(|| ContentSearchCursor {
                version: 2,
                query: query.to_string(),
                path: normalized_path.clone(),
                match_case,
                whole_word,
                regex: regex_mode,
                include: include.to_vec(),
                exclude: exclude.to_vec(),
                stack: vec![ContentSearchFrame {
                    path: normalized_path.clone(),
                    last: None,
                }],
            });
        // Include/exclude patterns match against workspace-relative paths
        // with the same substring-or-anchored-wildcard semantics as the
        // filename matcher (matchesFileNamePattern); a file is searched
        // when it satisfies every include pattern and no exclude pattern.
        let includes: Vec<NameMatcher> = include
            .iter()
            .map(|pattern| NameMatcher::new(pattern.clone()))
            .collect();
        let excludes: Vec<NameMatcher> = exclude
            .iter()
            .map(|pattern| NameMatcher::new(pattern.clone()))
            .collect();
        let page_limit = limit.clamp(1, CONTENT_SEARCH_MAX_LIMIT);
        let mut files = Vec::new();
        let mut examined = 0;
        let mut matched = 0;
        let mut skipped_binary = 0;
        let mut skipped_large = 0;

        while !cursor.stack.is_empty()
            && files.len() < page_limit
            && examined < CONTENT_SEARCH_ENTRY_BUDGET
            && matched < CONTENT_SEARCH_MATCH_BUDGET
        {
            let frame_index = cursor.stack.len() - 1;
            let frame = &mut cursor.stack[frame_index];
            let frame_full = if frame.path.is_empty() {
                self.root.clone()
            } else {
                self.root
                    .join(Self::relative_path(&frame.path).map_err(|_| content_cursor_error())?)
            };
            let mut entries = Vec::new();
            let mut directory = tokio::fs::read_dir(&frame_full)
                .await
                .map_err(|error| FileError::io(error, Some(frame.path.clone())))?;
            while let Some(entry) = directory
                .next_entry()
                .await
                .map_err(|error| FileError::io(error, Some(frame.path.clone())))?
            {
                let name = match entry.file_name().to_str() {
                    Some(name) => name.to_string(),
                    None => continue,
                };
                if !name.starts_with('.') {
                    entries.push(name);
                }
            }
            entries.sort();
            let next_name = entries.into_iter().find(|entry_name| {
                frame
                    .last
                    .as_deref()
                    .is_none_or(|last| entry_name.as_str() > last)
            });
            let Some(entry_name) = next_name else {
                cursor.stack.pop();
                continue;
            };
            frame.last = Some(entry_name.clone());
            examined += 1;

            let entry_path = frame_full.join(&entry_name);
            let entry_metadata = tokio::fs::symlink_metadata(&entry_path)
                .await
                .map_err(|error| FileError::io(error, Some(frame.path.clone())))?;
            if entry_metadata.file_type().is_symlink() {
                continue;
            }
            let entry_relative = if frame.path.is_empty() {
                entry_name.clone()
            } else {
                format!("{}/{}", frame.path, entry_name)
            };
            if entry_metadata.is_dir() {
                if cursor.stack.len() >= CONTENT_SEARCH_MAX_DEPTH {
                    return Err(FileError::new(
                        "internal_error",
                        "The workspace directory tree is too deep to search.",
                        None,
                    ));
                }
                cursor.stack.push(ContentSearchFrame {
                    path: entry_relative,
                    last: None,
                });
            } else if entry_metadata.is_file() {
                if !includes.is_empty() && !includes.iter().all(|m| m.is_match(&entry_relative)) {
                    continue;
                }
                if excludes.iter().any(|m| m.is_match(&entry_relative)) {
                    continue;
                }
                if entry_metadata.len() > self.text_limit() {
                    skipped_large += 1;
                    continue;
                }
                let bytes = tokio::fs::read(&entry_path)
                    .await
                    .map_err(|error| FileError::io(error, Some(entry_relative.clone())))?;
                let Ok(content) = String::from_utf8(bytes) else {
                    skipped_binary += 1;
                    continue;
                };
                let file = scan_content_file(entry_relative, &content, &matcher);
                // Only files with at least one match join the page; files
                // with zero matches are neither listed nor counted.
                if file.total_matches > 0 {
                    matched += file.total_matches;
                    files.push(file);
                }
            }
        }

        let complete = cursor.stack.is_empty();
        let next_cursor = (!complete)
            .then(|| encode_content_cursor(&cursor))
            .transpose()?;
        Ok(ContentSearchPage {
            files,
            complete,
            next_cursor,
            skipped_binary,
            skipped_large,
        })
    }

    /// Verified batch replace (design decision 4): every file is resolved
    /// with the usual containment discipline, re-read with the text
    /// endpoint's size/UTF-8 rules, and its current etag compared against
    /// the client-supplied tag; edits apply in descending offset order to
    /// an in-memory copy and the result writes through the same atomic
    /// path as text save. Outcomes are per file — a failed file never
    /// receives partial edits and never blocks independent files.
    pub async fn replace_content(
        &self,
        files: &[ReplaceFileEdit],
        expander: Option<&ContentMatcher>,
    ) -> Vec<ReplaceResult> {
        let mut results = Vec::with_capacity(files.len());
        for file in files {
            let result = match self.replace_file_verified(file, expander).await {
                Ok(metadata) => replace_result_replaced(&file.path, metadata.etag),
                Err(error) if error.code == "file_changed" => replace_result_conflict(&file.path),
                Err(error) => replace_result_error(&file.path, &error),
            };
            results.push(result);
        }
        results
    }

    async fn replace_file_verified(
        &self,
        file: &ReplaceFileEdit,
        expander: Option<&ContentMatcher>,
    ) -> Result<FileMetadata, FileError> {
        let (full, relative) = self.resolve(&file.path, false).await?;
        // read_text enforces the file-type check, the text size limit, and
        // UTF-8 validity, and returns the etag of the exact bytes the
        // edits were computed against.
        let current = self.read_text(&file.path).await?;
        if current.etag != file.etag {
            return Err(FileError::new(
                "file_changed",
                "The file changed since it was read.",
                Some(file.path.clone()),
            ));
        }
        // Edits may arrive in any order; descending offset order makes
        // every pending absolute range stay valid in the already-edited
        // string. Overlaps and duplicate starts reject the whole file.
        let mut edits = file.edits.clone();
        edits.sort_by_key(|edit| std::cmp::Reverse(edit.start));
        let mut previous_start: Option<usize> = None;
        for edit in &edits {
            if edit.start > edit.end || current.content.get(edit.start..edit.end).is_none() {
                return Err(FileError::new(
                    "bad_request",
                    "The edit range is not valid for the file content.",
                    Some(file.path.clone()),
                ));
            }
            if let Some(previous) = previous_start {
                if edit.start == previous || edit.end > previous {
                    return Err(FileError::new(
                        "bad_request",
                        "The edit ranges overlap.",
                        Some(file.path.clone()),
                    ));
                }
            }
            previous_start = Some(edit.start);
        }
        let mut updated = current.content;
        for edit in &edits {
            let replacement = match expander {
                Some(matcher) => {
                    let matched = updated
                        .get(edit.start..edit.end)
                        .expect("edit range validated against the content");
                    matcher.expand(matched, &edit.replacement).ok_or_else(|| {
                        FileError::new(
                            "bad_request",
                            "The edit range does not match the query.",
                            Some(file.path.clone()),
                        )
                    })?
                }
                None => edit.replacement.clone(),
            };
            updated.replace_range(edit.start..edit.end, &replacement);
        }
        atomic_replace(&full, updated.as_bytes(), current.size).await?;
        metadata_for(&full, &relative, updated.as_bytes()).await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use crate::{
        file_service::{
            service::FileService,
            types::{ReplaceEdit, ReplaceFileEdit},
        },
        matcher::ContentMatcher,
    };

    static TEMP_ROOT_ID: AtomicU64 = AtomicU64::new(0);

    async fn temp_root() -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-content-search-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
                + u128::from(TEMP_ROOT_ID.fetch_add(1, Ordering::Relaxed))
        ));
        let _ = tokio::fs::remove_dir_all(&root).await;
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    fn edit(start: usize, end: usize, replacement: &str) -> ReplaceEdit {
        ReplaceEdit {
            start,
            end,
            replacement: replacement.to_string(),
        }
    }

    fn op(path: &str, etag: &str, edits: Vec<ReplaceEdit>) -> ReplaceFileEdit {
        ReplaceFileEdit {
            path: path.to_string(),
            etag: etag.to_string(),
            edits,
        }
    }

    #[tokio::test]
    async fn content_search_groups_matches_with_absolute_offsets_and_etags() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("src")).await.unwrap();
        tokio::fs::write(root.join("src/main.rs"), "let todo = 1;\nTODO todo\n")
            .await
            .unwrap();
        tokio::fs::write(root.join("notes.txt"), "nothing here\n")
            .await
            .unwrap();

        let page = service
            .search_content("todo", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap();
        assert!(page.complete);
        assert!(page.next_cursor.is_none());
        assert_eq!((page.skipped_binary, page.skipped_large), (0, 0));
        // Only files with at least one match are listed.
        assert_eq!(page.files.len(), 1);
        let group = &page.files[0];
        assert_eq!(group.path, "src/main.rs");
        assert_eq!(
            group.etag,
            service.read_text("src/main.rs").await.unwrap().etag
        );
        assert_eq!(group.total_matches, 3);
        assert!(!group.truncated);
        let first = &group.matches[0];
        assert_eq!(first.line, 1);
        assert_eq!(first.column, 5);
        assert_eq!(first.matched, "todo");
        assert_eq!(first.line_text, "let todo = 1;");
        assert_eq!((first.start, first.end), (4, 8));
        // The byte offsets slice the raw file back to the matched text.
        let bytes = tokio::fs::read(root.join("src/main.rs")).await.unwrap();
        assert_eq!(&bytes[first.start..first.end], b"todo");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_skips_binary_and_oversized_files() {
        let root = temp_root().await;
        // A tiny text_limit turns the padded file into an oversized skip.
        let service = FileService::new(&root, 16, 1024).await.unwrap();
        tokio::fs::write(root.join("big.txt"), "needle needle needle")
            .await
            .unwrap();
        tokio::fs::write(root.join("binary.bin"), [0xff, 0x00, 0xfe, 0xfd])
            .await
            .unwrap();
        tokio::fs::write(root.join("ok.txt"), "needle")
            .await
            .unwrap();

        let page = service
            .search_content("needle", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap();
        assert_eq!(page.skipped_large, 1);
        assert_eq!(page.skipped_binary, 1);
        assert_eq!(page.files.len(), 1);
        assert_eq!(page.files[0].path, "ok.txt");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_filters_by_workspace_relative_include_and_exclude() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("src")).await.unwrap();
        tokio::fs::create_dir_all(root.join("docs")).await.unwrap();
        for path in ["src/main.rs", "src/util.rs", "docs/readme.md"] {
            tokio::fs::write(root.join(path), "needle").await.unwrap();
        }
        let search = |include: &[&str], exclude: &[&str]| {
            let service = service.clone();
            let include: Vec<String> = include.iter().map(|value| value.to_string()).collect();
            let exclude: Vec<String> = exclude.iter().map(|value| value.to_string()).collect();
            async move {
                service
                    .search_content(
                        "needle", "", false, false, false, &include, &exclude, 10, None,
                    )
                    .await
                    .unwrap()
                    .files
                    .into_iter()
                    .map(|file| file.path)
                    .collect::<Vec<_>>()
            }
        };

        // Wildcards anchor against the whole workspace-relative path.
        assert_eq!(search(&["*.rs"], &[]).await, ["src/main.rs", "src/util.rs"]);
        // Plain patterns are substrings of the path.
        assert_eq!(search(&["src"], &[]).await, ["src/main.rs", "src/util.rs"]);
        assert_eq!(
            search(&[], &["util"]).await,
            ["docs/readme.md", "src/main.rs"]
        );
        // Multiple include patterns must all be satisfied.
        assert_eq!(
            search(&["src", "*.rs"], &[]).await,
            ["src/main.rs", "src/util.rs"]
        );
        assert!(search(&["src", "*.md"], &[]).await.is_empty());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_never_follows_symlinks() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::write(root.join("real/secret.txt"), "needle")
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real"), root.join("dirlink"))
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real/secret.txt"), root.join("filelink"))
            .await
            .unwrap();

        let page = service
            .search_content("needle", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap();
        // The real file is found once, through its real path; the links are
        // neither followed nor searched nor counted as skipped.
        assert_eq!(page.files.len(), 1);
        assert_eq!(page.files[0].path, "real/secret.txt");
        assert_eq!((page.skipped_binary, page.skipped_large), (0, 0));

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_rejects_bad_queries_without_traversing() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("note.txt"), "needle")
            .await
            .unwrap();

        let error = service
            .search_content("", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, "bad_request");
        let error = service
            .search_content("(unclosed", "", true, false, true, &[], &[], 10, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, "bad_request");
        // A missing directory is the structured not-found; a file as the
        // search directory is the path-type error.
        let error = service
            .search_content("needle", "missing", false, false, false, &[], &[], 10, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        let error = service
            .search_content(
                "needle",
                "note.txt",
                false,
                false,
                false,
                &[],
                &[],
                10,
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, "path_not_directory");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_clamps_the_limit_and_paginates_deterministically() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        for name in ["a.txt", "b.txt", "c.txt"] {
            tokio::fs::write(root.join(name), "needle").await.unwrap();
        }

        // The limit is file groups per page; 0 clamps up to 1, huge values
        // clamp down to the maximum.
        let page = service
            .search_content("needle", "", false, false, false, &[], &[], 0, None)
            .await
            .unwrap();
        assert_eq!(page.files.len(), 1);
        let page = service
            .search_content("needle", "", false, false, false, &[], &[], 100_000, None)
            .await
            .unwrap();
        assert_eq!(page.files.len(), 3);
        assert!(page.complete);

        let first = service
            .search_content("needle", "", false, false, false, &[], &[], 2, None)
            .await
            .unwrap();
        assert!(!first.complete);
        assert!(first.next_cursor.is_some());
        assert_eq!(
            first
                .files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["a.txt", "b.txt"]
        );
        let second = service
            .search_content(
                "needle",
                "",
                false,
                false,
                false,
                &[],
                &[],
                2,
                first.next_cursor.as_deref(),
            )
            .await
            .unwrap();
        assert!(second.complete);
        assert!(second.next_cursor.is_none());
        assert_eq!(
            second
                .files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["c.txt"]
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_match_budget_continues_across_files() {
        let root = temp_root().await;
        let service = FileService::new(&root, 16 * 1024, 1024).await.unwrap();
        // Traversal order is the sorted depth-first one: a, then b, then c.
        tokio::fs::write(root.join("a.txt"), "x".repeat(1500))
            .await
            .unwrap();
        tokio::fs::write(root.join("b.txt"), "x".repeat(1000))
            .await
            .unwrap();
        tokio::fs::write(root.join("c.txt"), "xxxxx").await.unwrap();

        let first = service
            .search_content("x", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap();
        // The 2000-match budget trips after b: both groups are on the page
        // and the cursor resumes at c.
        assert!(!first.complete);
        assert_eq!(
            first
                .files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["a.txt", "b.txt"]
        );
        assert_eq!(first.files[0].total_matches, 1500);

        let second = service
            .search_content(
                "x",
                "",
                false,
                false,
                false,
                &[],
                &[],
                10,
                first.next_cursor.as_deref(),
            )
            .await
            .unwrap();
        assert!(second.complete);
        assert_eq!(
            second
                .files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["c.txt"]
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_caps_matches_per_file_and_reports_the_true_count() {
        let root = temp_root().await;
        let service = FileService::new(&root, 16 * 1024, 1024).await.unwrap();
        // 150 lines with one match each: past the 100-match per-file cap.
        let hot = (0..150).map(|_| "t").collect::<Vec<_>>().join("\n");
        tokio::fs::write(root.join("hot.txt"), hot).await.unwrap();
        tokio::fs::write(root.join("calm.txt"), "t").await.unwrap();

        let page = service
            .search_content("t", "", false, false, false, &[], &[], 10, None)
            .await
            .unwrap();
        assert_eq!(
            page.files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["calm.txt", "hot.txt"]
        );
        let hot_group = &page.files[1];
        assert_eq!(hot_group.total_matches, 150);
        assert!(hot_group.truncated);
        assert_eq!(hot_group.matches.len(), 100);
        // The stored matches are the first 100 in line order.
        assert_eq!(hot_group.matches.last().unwrap().line, 100);
        let calm_group = &page.files[0];
        assert_eq!(calm_group.total_matches, 1);
        assert!(!calm_group.truncated);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn content_search_rejects_mismatched_cursors() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("sub")).await.unwrap();
        for name in ["a.txt", "b.txt"] {
            tokio::fs::write(root.join(name), "needle").await.unwrap();
        }
        let page = service
            .search_content("needle", "", false, false, false, &[], &[], 1, None)
            .await
            .unwrap();
        let cursor = page.next_cursor.unwrap();

        // Same parameters resume cleanly.
        assert!(service
            .search_content(
                "needle",
                "",
                false,
                false,
                false,
                &[],
                &[],
                1,
                Some(&cursor)
            )
            .await
            .is_ok());
        // Any change to the query, flags, patterns, or directory
        // invalidates the cursor with the same structured error.
        type Probe = (
            &'static str,
            &'static str,
            bool,
            bool,
            bool,
            Vec<String>,
            Vec<String>,
        );
        let mismatched: Vec<Probe> = vec![
            ("other", "", false, false, false, vec![], vec![]),
            ("needle", "", true, false, false, vec![], vec![]),
            ("needle", "", false, true, false, vec![], vec![]),
            ("needle", "", false, false, true, vec![], vec![]),
            (
                "needle",
                "",
                false,
                false,
                false,
                vec!["*.txt".to_string()],
                vec![],
            ),
            (
                "needle",
                "",
                false,
                false,
                false,
                vec![],
                vec!["b.txt".to_string()],
            ),
            ("needle", "sub", false, false, false, vec![], vec![]),
        ];
        for (query, path, match_case, whole_word, regex, include, exclude) in &mismatched {
            let error = service
                .search_content(
                    query,
                    path,
                    *match_case,
                    *whole_word,
                    *regex,
                    include,
                    exclude,
                    1,
                    Some(&cursor),
                )
                .await
                .unwrap_err();
            assert_eq!(error.code, "bad_request");
            assert_eq!(error.message, "The continuation cursor is invalid.");
        }
        // Malformed and foreign cursors fail the same closed check.
        for value in ["%%%", "bm90LWpzb24", ""] {
            let error = service
                .search_content("needle", "", false, false, false, &[], &[], 1, Some(value))
                .await
                .unwrap_err();
            assert_eq!(error.code, "bad_request");
        }

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn replace_content_applies_edits_and_returns_the_new_etag() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("notes.txt"), "hello world hello\n")
            .await
            .unwrap();
        let current = service.read_text("notes.txt").await.unwrap();
        // Any input order works: the service sorts before applying.
        let results = service
            .replace_content(
                &[op(
                    "notes.txt",
                    &current.etag,
                    vec![edit(0, 5, "bye"), edit(12, 17, "bye")],
                )],
                None,
            )
            .await;
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].status, "replaced");
        let new_etag = results[0].etag.as_deref().unwrap();
        assert_ne!(new_etag, current.etag);
        assert_eq!(
            tokio::fs::read(root.join("notes.txt")).await.unwrap(),
            b"bye world bye\n"
        );
        // The returned tag is exactly what a fresh read computes.
        assert_eq!(new_etag, service.read_text("notes.txt").await.unwrap().etag);
        // Without the regex expander, "$1" is literal text.
        let results = service
            .replace_content(&[op("notes.txt", new_etag, vec![edit(0, 3, "$1")])], None)
            .await;
        assert_eq!(results[0].status, "replaced");
        assert_eq!(
            tokio::fs::read(root.join("notes.txt")).await.unwrap(),
            b"$1 world bye\n"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn replace_content_stale_etag_conflicts_and_leaves_the_file() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("note.txt"), "hello\n")
            .await
            .unwrap();
        let stale = service.read_text("note.txt").await.unwrap().etag;
        // The file changes after the search captured the tag.
        tokio::fs::write(root.join("note.txt"), "changed outside\n")
            .await
            .unwrap();

        let results = service
            .replace_content(&[op("note.txt", &stale, vec![edit(0, 5, "bye")])], None)
            .await;
        assert_eq!(results[0].status, "conflict");
        assert!(results[0].etag.is_none());
        assert_eq!(
            tokio::fs::read(root.join("note.txt")).await.unwrap(),
            b"changed outside\n"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn replace_content_reports_mixed_batch_outcomes_independently() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("good.txt"), "hello\n")
            .await
            .unwrap();
        tokio::fs::write(root.join("stale.txt"), "world\n")
            .await
            .unwrap();
        let good = service.read_text("good.txt").await.unwrap().etag;
        let stale = service.read_text("stale.txt").await.unwrap().etag;
        tokio::fs::write(root.join("stale.txt"), "changed\n")
            .await
            .unwrap();

        let results = service
            .replace_content(
                &[
                    op("good.txt", &good, vec![edit(0, 5, "bye")]),
                    op("stale.txt", &stale, vec![edit(0, 5, "bye")]),
                    op("missing.txt", "sha256:whatever", vec![edit(0, 0, "x")]),
                ],
                None,
            )
            .await;
        assert_eq!(
            results
                .iter()
                .map(|result| (result.path.as_str(), result.status))
                .collect::<Vec<_>>(),
            [
                ("good.txt", "replaced"),
                ("stale.txt", "conflict"),
                ("missing.txt", "error")
            ]
        );
        assert_eq!(results[2].code, Some("not_found"));
        // One file's failure never blocks the rest of the batch, and a
        // rejected file's bytes are untouched.
        assert_eq!(
            tokio::fs::read(root.join("good.txt")).await.unwrap(),
            b"bye\n"
        );
        assert_eq!(
            tokio::fs::read(root.join("stale.txt")).await.unwrap(),
            b"changed\n"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn replace_content_rejects_bad_ranges_without_partial_edits() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("note.txt"), "hello world\n")
            .await
            .unwrap();
        let tag = service.read_text("note.txt").await.unwrap().etag;

        // A valid edit next to an out-of-range one: the file is untouched.
        for edits in [
            vec![edit(0, 5, "bye"), edit(6, 100, "x")],
            vec![edit(0, 5, "bye"), edit(3, 8, "x")], // overlapping
            vec![edit(0, 5, "bye"), edit(0, 2, "x")], // duplicate start
            vec![edit(5, 2, "x")],
        ] {
            let results = service
                .replace_content(&[op("note.txt", &tag, edits)], None)
                .await;
            assert_eq!(results[0].status, "error");
            assert_eq!(results[0].code, Some("bad_request"));
            assert_eq!(
                tokio::fs::read(root.join("note.txt")).await.unwrap(),
                b"hello world\n"
            );
        }
        // Beats that never reach the workspace: traversal and symlinks are
        // per-file structured errors, not batch failures.
        for path in ["../escape.txt", "/etc/passwd"] {
            let results = service
                .replace_content(&[op(path, "sha256:whatever", vec![edit(0, 0, "x")])], None)
                .await;
            assert_eq!(results[0].status, "error");
            assert_eq!(results[0].code, Some("bad_request"));
        }

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn replace_content_expands_regex_captures_from_stored_ranges() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("users.txt"), "user_42 user_9\n")
            .await
            .unwrap();

        // The ranges a content search captured drive the verified edits.
        let search = service
            .search_content(r"user_(\d+)", "", true, false, true, &[], &[], 10, None)
            .await
            .unwrap();
        let group = &search.files[0];
        let expander = ContentMatcher::new(r"user_(\d+)", true, false, true).unwrap();
        let edits = group
            .matches
            .iter()
            .map(|found| edit(found.start, found.end, "user-$1"))
            .collect::<Vec<_>>();
        let results = service
            .replace_content(&[op("users.txt", &group.etag, edits)], Some(&expander))
            .await;
        assert_eq!(results[0].status, "replaced");
        assert_eq!(
            tokio::fs::read(root.join("users.txt")).await.unwrap(),
            b"user-42 user-9\n"
        );

        // Named captures and the "$$" literal-dollar escape work the same.
        let tag = service.read_text("users.txt").await.unwrap().etag;
        let expander = ContentMatcher::new(r"user-(?<id>\d+)", true, false, true).unwrap();
        let results = service
            .replace_content(
                &[op(
                    "users.txt",
                    &tag,
                    vec![edit(0, 7, "${id}"), edit(8, 14, "$$${id}")],
                )],
                Some(&expander),
            )
            .await;
        assert_eq!(results[0].status, "replaced");
        assert_eq!(
            tokio::fs::read(root.join("users.txt")).await.unwrap(),
            b"42 $9\n"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }
}
