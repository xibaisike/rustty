use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum NavigationResult {
    WorkspaceRoot { path: String },
    InWorkspace { path: String },
    OutsideWorkspace,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileMetadata {
    pub path: String,
    pub size: u64,
    pub mtime: String,
    pub etag: String,
}

/// Success body of `DELETE /api/files/text`: the workspace-relative path
/// of the file that was removed.
#[derive(Debug, Clone, Serialize)]
pub struct DeletedFile {
    pub path: String,
}

/// Success body of `POST /api/files/mkdir`: the workspace-relative path of
/// the directory that was created.
#[derive(Debug, Clone, Serialize)]
pub struct CreatedDirectory {
    pub path: String,
}

/// Success body of `GET /api/files/root`: the canonical path of the file root
/// the file service serves, which is the folder the browser extension host is
/// initialized with.
#[derive(Debug, Clone, Serialize)]
pub struct FileRoot {
    pub path: String,
}

/// Request body of `POST /api/files/rename`: both paths are
/// workspace-relative and go through the same containment discipline.
#[derive(Debug, Deserialize)]
pub struct RenameBody {
    pub path: String,
    #[serde(rename = "newPath")]
    pub new_path: String,
    /// The project the request applies to.
    pub project: Option<String>,
}

/// Success body of `POST /api/files/rename`: the new workspace-relative
/// path of the moved file or directory.
#[derive(Debug, Clone, Serialize)]
pub struct RenamedPath {
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TreeEntry {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub entry_type: &'static str,
    pub size: Option<u64>,
    pub mtime: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TreePage {
    pub path: String,
    pub entries: Vec<TreeEntry>,
    #[serde(rename = "nextCursor", skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TextFile {
    pub path: String,
    pub content: String,
    pub encoding: &'static str,
    pub size: u64,
    pub mtime: String,
    pub etag: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

#[derive(Debug, Deserialize)]
pub struct FileQuery {
    pub name: Option<String>,
    pub path: Option<String>,
    /// The project the request applies to. Absent names the default
    /// project; an unknown one is refused rather than falling back.
    pub project: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
    pub range: Option<String>,
    /// Opt-in for the upload route: `mkdir=1` (or `true`) creates missing
    /// parent directories inside the workspace root before storing the file.
    /// Absent/other values keep the original behavior.
    pub mkdir: Option<String>,
    /// Opt-in for the delete route: `recursive=1` (or `true`) deletes a
    /// directory target with `remove_dir_all` (interior symlinks are removed
    /// as links, never followed). Absent/other values keep the original
    /// files-only behavior; files ignore the flag.
    pub recursive: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct NavigationQuery {
    pub cwd: String,
    /// The project the request applies to.
    pub project: Option<String>,
}

/// Query parameters that only select a project — the shape the file root
/// endpoint takes.
#[derive(Debug, Deserialize)]
pub struct ProjectQuery {
    /// The project the request applies to.
    pub project: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub mtime: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchPage {
    pub files: Vec<SearchFile>,
    pub complete: bool,
    #[serde(rename = "nextCursor", skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WatchQuery {
    pub path: Option<String>,
    #[serde(rename = "sessionId")]
    pub session_id: Option<String>,
    /// The project the request applies to.
    pub project: Option<String>,
}

/// Query parameters of `GET /api/files/content/search`: the required
/// `query`, an optional workspace-relative directory `path`, string flags
/// in the same `1`/`true` convention as `mkdir`/`recursive`, optional
/// comma-separated `include`/`exclude` patterns matched against
/// workspace-relative paths, a bounded page limit (file groups per page,
/// not matches), and the opaque continuation `cursor`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchQuery {
    pub query: Option<String>,
    pub path: Option<String>,
    /// The project the request applies to.
    pub project: Option<String>,
    pub match_case: Option<String>,
    pub whole_word: Option<String>,
    pub regex: Option<String>,
    pub include: Option<String>,
    pub exclude: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

/// One line match inside a content-search file group: 1-based line and
/// character column, the matched text, the full line without its trailing
/// newline, and the absolute byte offsets into the file such that
/// `content[start..end]` equals `match` (replace depends on this).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMatch {
    pub line: usize,
    pub column: usize,
    #[serde(rename = "match")]
    pub matched: String,
    pub line_text: String,
    pub start: usize,
    pub end: usize,
}

/// One file group in a content-search page. `matches` carries at most the
/// per-file cap in line order; `total_matches` is the true count for the
/// file and `truncated` marks a capped group. `etag` tags the exact
/// content bytes that were scanned so a later replace can verify freshness.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchFile {
    pub path: String,
    pub etag: String,
    pub total_matches: usize,
    pub truncated: bool,
    pub matches: Vec<ContentMatch>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchPage {
    pub files: Vec<ContentSearchFile>,
    pub complete: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    pub skipped_binary: usize,
    pub skipped_large: usize,
}

/// Request body of `POST /api/files/content/replace`. The query optionals
/// only matter when `regex` is true: then the server compiles the query
/// once and expands `$1`/`${name}` capture references in each replacement
/// server-side; otherwise replacements are applied literally.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceBody {
    pub query: Option<String>,
    /// The project the request applies to.
    pub project: Option<String>,
    pub match_case: Option<bool>,
    pub whole_word: Option<bool>,
    pub regex: Option<bool>,
    pub files: Vec<ReplaceFileEdit>,
}

/// One file in a replace batch: the workspace-relative path, the entity
/// tag the edits were computed against, and the edit list. Edits may
/// arrive in any order and offsets always refer to the etag-verified
/// content, never to intermediate states.
#[derive(Debug, Clone, Deserialize)]
pub struct ReplaceFileEdit {
    pub path: String,
    pub etag: String,
    pub edits: Vec<ReplaceEdit>,
}

/// One verified edit: absolute byte offsets into the etag-verified content
/// (end-exclusive) plus the replacement text.
#[derive(Debug, Clone, Deserialize)]
pub struct ReplaceEdit {
    pub start: usize,
    pub end: usize,
    pub replacement: String,
}

/// Per-file outcome of a replace batch: `replaced` carries the file's new
/// entity tag, `conflict` marks a file changed after the search (bytes
/// untouched), and `error` reports the structured failure — paths stay
/// workspace-relative.
#[derive(Debug, Clone, Serialize)]
pub struct ReplaceResult {
    pub path: String,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReplaceResponse {
    pub results: Vec<ReplaceResult>,
}
