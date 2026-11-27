use std::{
    io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use bytes::Bytes;
use tokio::io::AsyncWriteExt;

use crate::file_service::{
    error::FileError,
    types::{
        ByteRange, CreatedDirectory, DeletedFile, FileMetadata, NavigationResult, RenamedPath,
        TextFile, TreeEntry, TreePage,
    },
    util::{
        decode_cursor, decode_percent_escapes, encode_cursor, etag, format_time, hash_file,
        range_error,
    },
};

#[derive(Clone)]
pub struct FileService {
    configured_root: PathBuf,
    pub(crate) root: PathBuf,
    text_limit: u64,
    upload_limit: u64,
}

impl FileService {
    pub async fn new(root: &Path, text_limit: u64, upload_limit: u64) -> anyhow::Result<Self> {
        let configured_root = root.to_path_buf();
        let root = tokio::fs::canonicalize(&configured_root).await?;
        let metadata = tokio::fs::symlink_metadata(&root).await?;
        if !metadata.is_dir() {
            anyhow::bail!("file root is not a directory")
        }
        let mut entries = tokio::fs::read_dir(&root).await?;
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.')
                && name.contains(".ttyd-tmp-")
                && entry.file_type().await?.is_file()
            {
                let _ = tokio::fs::remove_file(entry.path()).await;
            }
        }
        Ok(Self {
            configured_root,
            root,
            text_limit,
            upload_limit,
        })
    }

    pub fn text_limit(&self) -> u64 {
        self.text_limit
    }

    pub fn upload_limit(&self) -> u64 {
        self.upload_limit
    }

    pub async fn resolve_navigation(&self, cwd: &Path) -> NavigationResult {
        if !cwd.is_absolute() {
            return NavigationResult::OutsideWorkspace;
        }

        let relative = cwd
            .strip_prefix(&self.configured_root)
            .or_else(|_| cwd.strip_prefix(&self.root));
        let relative = match relative {
            Ok(path) => path,
            Err(_) => return NavigationResult::OutsideWorkspace,
        };
        let mut current = self.root.clone();
        for component in relative.components() {
            current.push(component.as_os_str());
            match tokio::fs::symlink_metadata(&current).await {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return NavigationResult::OutsideWorkspace
                }
                Ok(_) => {}
                Err(_) => return NavigationResult::OutsideWorkspace,
            }
        }
        let canonical = match tokio::fs::canonicalize(cwd).await {
            Ok(path) => path,
            Err(_) => return NavigationResult::OutsideWorkspace,
        };
        if !canonical.starts_with(&self.root) {
            return NavigationResult::OutsideWorkspace;
        }
        let path = relative.to_string_lossy().replace('\\', "/");
        if path.is_empty() {
            NavigationResult::WorkspaceRoot { path }
        } else {
            NavigationResult::InWorkspace { path }
        }
    }

    pub fn relative_path(path: &str) -> Result<PathBuf, FileError> {
        if path.is_empty() {
            return Ok(PathBuf::new());
        }
        let decoded = decode_percent_escapes(path).map_err(|_| FileError::invalid_path(path))?;
        if decoded.contains('\0')
            || decoded.contains('\\')
            || decoded.starts_with('/')
            || decoded.starts_with('~')
        {
            return Err(FileError::invalid_path(path));
        }
        if decoded.len() >= 2 && decoded.as_bytes()[1] == b':' {
            return Err(FileError::invalid_path(path));
        }
        let mut normalized = PathBuf::new();
        for segment in decoded.split('/') {
            if segment.is_empty() || segment == "." || segment == ".." || segment.contains('\0') {
                return Err(FileError::invalid_path(path));
            }
            normalized.push(segment);
        }
        if normalized.as_os_str().is_empty() {
            return Err(FileError::invalid_path(path));
        }
        Ok(normalized)
    }

    pub(crate) async fn resolve(
        &self,
        path: &str,
        allow_missing: bool,
    ) -> Result<(PathBuf, PathBuf), FileError> {
        let relative = Self::relative_path(path)?;
        let mut current = self.root.clone();
        let components: Vec<_> = relative.components().collect();
        for (index, component) in components.iter().enumerate() {
            current.push(component.as_os_str());
            let metadata = match tokio::fs::symlink_metadata(&current).await {
                Ok(metadata) => metadata,
                Err(error)
                    if allow_missing
                        && index + 1 == components.len()
                        && error.kind() == io::ErrorKind::NotFound =>
                {
                    break
                }
                Err(error) => return Err(FileError::io(error, Some(path.to_string()))),
            };
            if metadata.file_type().is_symlink() {
                return Err(FileError::new(
                    "bad_request",
                    "Symbolic links are not allowed.",
                    Some(path.to_string()),
                ));
            }
        }
        Ok((current, relative))
    }

    /// Resolve a path that must name an existing regular file inside the
    /// workspace. Vim sessions use this before any session is created, so a
    /// rejected request leaves the server unchanged.
    pub async fn resolve_openable_file(&self, path: &str) -> Result<(PathBuf, PathBuf), FileError> {
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|error| FileError::io(error, Some(path.to_string())))?;
        if !metadata.is_file() {
            return Err(FileError::new(
                "path_not_file",
                "The requested path is not a regular file.",
                Some(path.to_string()),
            ));
        }
        Ok((full, relative))
    }

    /// Resolve a path that must name an existing directory inside the
    /// workspace. Session creation with an explicit `cwd` uses this before
    /// any session is created, so a rejected request leaves the server
    /// unchanged. Same discipline as `resolve_openable_file`: containment,
    /// no symlinks anywhere in the chain, structured errors.
    pub async fn resolve_openable_directory(
        &self,
        path: &str,
    ) -> Result<(PathBuf, PathBuf), FileError> {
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
        Ok((full, relative))
    }

    pub async fn list(
        &self,
        path: &str,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<TreePage, FileError> {
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if !metadata.is_dir() {
            return Err(FileError::new(
                "path_not_directory",
                "The requested path is not a directory.",
                Some(path.to_string()),
            ));
        }
        let start = cursor.map(decode_cursor).transpose()?.unwrap_or_default();
        let mut entries = Vec::new();
        let mut dir = tokio::fs::read_dir(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        while let Some(entry) = dir
            .next_entry()
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?
        {
            let file_type = entry
                .file_type()
                .await
                .map_err(|e| FileError::io(e, Some(path.to_string())))?;
            if file_type.is_symlink() {
                continue;
            }
            let metadata = entry
                .metadata()
                .await
                .map_err(|e| FileError::io(e, Some(path.to_string())))?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let entry_path = if path.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", path.trim_end_matches('/'), name)
            };
            entries.push(TreeEntry {
                name,
                path: entry_path,
                entry_type: if metadata.is_dir() {
                    "directory"
                } else if metadata.is_file() {
                    "file"
                } else {
                    "other"
                },
                size: metadata.is_file().then_some(metadata.len()),
                mtime: format_time(metadata.modified().ok()),
            });
        }
        entries.sort_by(|a, b| {
            a.entry_type
                .cmp(b.entry_type)
                .then_with(|| a.name.cmp(&b.name))
        });
        let start = entries
            .iter()
            .position(|entry| entry.name > start)
            .unwrap_or(entries.len());
        let page_limit = limit.clamp(1, 1000);
        let has_more = entries.len() > start + page_limit;
        let page = entries
            .into_iter()
            .skip(start)
            .take(page_limit)
            .collect::<Vec<_>>();
        let next_cursor = has_more.then(|| encode_cursor(&page.last().unwrap().name));
        Ok(TreePage {
            path: relative.to_string_lossy().into_owned(),
            entries: page,
            next_cursor,
        })
    }

    pub async fn read_text(&self, path: &str) -> Result<TextFile, FileError> {
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if !metadata.is_file() {
            return Err(FileError::new(
                "path_not_file",
                "The requested path is not a file.",
                Some(path.to_string()),
            ));
        }
        if metadata.len() > self.text_limit {
            return Err(FileError::new(
                "payload_too_large",
                "The text file exceeds the configured size limit.",
                Some(path.to_string()),
            ));
        }
        let bytes = tokio::fs::read(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if bytes.len() as u64 > self.text_limit {
            return Err(FileError::new(
                "payload_too_large",
                "The text file exceeds the configured size limit.",
                Some(path.to_string()),
            ));
        }
        let content = String::from_utf8(bytes.clone()).map_err(|_| {
            FileError::new(
                "unsupported_encoding",
                "The file is not valid UTF-8.",
                Some(path.to_string()),
            )
        })?;
        Ok(TextFile {
            path: relative.to_string_lossy().into_owned(),
            content,
            encoding: "utf-8",
            size: metadata.len(),
            mtime: format_time(metadata.modified().ok()),
            etag: etag(&bytes),
        })
    }

    pub async fn save_text(
        &self,
        path: &str,
        expected: &str,
        content: Bytes,
    ) -> Result<FileMetadata, FileError> {
        if content.len() as u64 > self.text_limit {
            return Err(FileError::new(
                "payload_too_large",
                "The text file exceeds the configured size limit.",
                Some(path.to_string()),
            ));
        }
        if std::str::from_utf8(&content).is_err() {
            return Err(FileError::new(
                "unsupported_encoding",
                "The file is not valid UTF-8.",
                Some(path.to_string()),
            ));
        }
        let (full, relative) = self.resolve(path, false).await?;
        let current = self.read_text(path).await?;
        if current.etag != expected {
            return Err(FileError::new(
                "file_changed",
                "The file changed since it was read.",
                Some(path.to_string()),
            ));
        }
        atomic_replace(&full, &content, current.size).await?;
        metadata_for(&full, &relative, &content).await
    }

    /// Store an uploaded file. `create_only` rejects an existing destination
    /// (If-None-Match: *); `mkdir_parents` (opt-in `mkdir=1` query param)
    /// creates the missing parent-directory chain inside the workspace root
    /// first — default callers pass `false` and see the original behavior.
    pub async fn write_upload(
        &self,
        path: &str,
        content: Bytes,
        create_only: bool,
        mkdir_parents: bool,
    ) -> Result<FileMetadata, FileError> {
        if content.len() as u64 > self.upload_limit {
            return Err(FileError::new(
                "payload_too_large",
                "The upload exceeds the configured size limit.",
                Some(path.to_string()),
            ));
        }
        if mkdir_parents {
            self.ensure_parent_dirs(path).await?;
        }
        let (full, relative) = self.resolve(path, true).await?;
        if let Ok(metadata) = tokio::fs::symlink_metadata(&full).await {
            if metadata.file_type().is_symlink() {
                return Err(FileError::invalid_path(path));
            }
            if create_only {
                return Err(FileError::new(
                    "conflict",
                    "The destination already exists.",
                    Some(path.to_string()),
                ));
            }
        }
        let parent = full.parent().ok_or_else(|| FileError::invalid_path(path))?;
        let parent_meta = tokio::fs::symlink_metadata(parent)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if !parent_meta.is_dir() {
            return Err(FileError::new(
                "path_not_directory",
                "The parent path is not a directory.",
                Some(path.to_string()),
            ));
        }
        atomic_replace(&full, &content, 0).await?;
        metadata_for(&full, &relative, &content).await
    }

    /// Opt-in helper for the upload route (`mkdir=1`): create the parent
    /// directory chain of `path` inside the workspace root (mkdir -p
    /// semantics). Same containment discipline as `resolve`: platform and
    /// traversal paths are rejected up front, symbolic links anywhere in the
    /// existing chain are rejected, and a non-directory intermediate
    /// component is `path_not_directory`. Missing components cannot be
    /// symlinks, so once creation starts the tail is built blindly but
    /// strictly under the root.
    async fn ensure_parent_dirs(&self, path: &str) -> Result<(), FileError> {
        self.walk_parent_dirs(path, true).await
    }

    /// Shared parent-chain walk behind `ensure_parent_dirs` (create mode) and
    /// the rename destination check (verify mode). Every existing component
    /// must be a real directory — symlinks are `bad_request`, non-directories
    /// are `path_not_directory`. A missing component either builds the whole
    /// remaining tail under the root (`create_missing`) or is the structured
    /// `not_found` io error.
    async fn walk_parent_dirs(&self, path: &str, create_missing: bool) -> Result<(), FileError> {
        let relative = Self::relative_path(path)?;
        let parent = match relative.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => parent,
            // Top-level path: the parent is the workspace root itself.
            _ => return Ok(()),
        };
        let mut current = self.root.clone();
        for component in parent.components() {
            current.push(component.as_os_str());
            match tokio::fs::symlink_metadata(&current).await {
                Ok(metadata) => {
                    if metadata.file_type().is_symlink() {
                        return Err(FileError::new(
                            "bad_request",
                            "Symbolic links are not allowed.",
                            Some(path.to_string()),
                        ));
                    }
                    if !metadata.is_dir() {
                        return Err(FileError::new(
                            "path_not_directory",
                            "The parent path is not a directory.",
                            Some(path.to_string()),
                        ));
                    }
                }
                Err(error) if create_missing && error.kind() == io::ErrorKind::NotFound => {
                    // The existing prefix is verified clean (no symlinks,
                    // all directories): build the whole remaining parent
                    // tail under the root in one shot.
                    let full_parent = self.root.join(parent);
                    tokio::fs::create_dir_all(&full_parent)
                        .await
                        .map_err(|e| FileError::io(e, Some(path.to_string())))?;
                    return Ok(());
                }
                Err(error) => return Err(FileError::io(error, Some(path.to_string()))),
            }
        }
        Ok(())
    }

    /// Create a directory beneath the workspace root (`POST /api/files/mkdir`).
    /// Missing intermediate directories are created with mkdir -p semantics
    /// so `a/b/c` lands in one commit. A path whose final component already
    /// exists — file or directory — is the structured `conflict` error and
    /// the existing entry is left untouched. Containment is the shared
    /// `ensure_parent_dirs` + `resolve` discipline: traversal, absolute and
    /// encoded paths are rejected up front and symbolic links anywhere in
    /// the chain are never traversed or operated on.
    pub async fn create_directory(&self, path: &str) -> Result<CreatedDirectory, FileError> {
        // Build/verify the parent chain first (the final component may be
        // missing, intermediates may not be symlinks or files), then re-check
        // the target itself for the conflict rule.
        self.ensure_parent_dirs(path).await?;
        let (full, relative) = self.resolve(path, true).await?;
        match tokio::fs::symlink_metadata(&full).await {
            // `resolve` already rejected symlinks, so this is a real file or
            // directory: creating over it is a conflict, never a mutation.
            Ok(_) => {
                return Err(FileError::new(
                    "conflict",
                    "The destination already exists.",
                    Some(path.to_string()),
                ))
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(FileError::io(error, Some(path.to_string()))),
        }
        tokio::fs::create_dir_all(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        Ok(CreatedDirectory {
            path: relative.to_string_lossy().into_owned(),
        })
    }

    /// Move a file or directory from one workspace-relative path to another
    /// (`POST /api/files/rename`). A renamed directory carries its whole
    /// subtree. The source must exist (`allow_missing: false` → structured
    /// `not_found` otherwise); the destination must NOT exist (→ structured
    /// `conflict`), and its parent must be an existing directory. Both paths
    /// pass the same containment discipline as every other method: no
    /// absolute/traversal/encoded escapes, no symlinks anywhere in either
    /// chain. The move itself is `tokio::fs::rename` — atomic within the
    /// root; failures (EXDEV across mounts, permissions) map through
    /// `FileError::io`, and no failure mutates the workspace.
    pub async fn rename(&self, path: &str, new_path: &str) -> Result<RenamedPath, FileError> {
        // Source: must exist; reject a symlink final component exactly like
        // `write_upload` does (defense in depth — `resolve` already refuses
        // to walk through symlinks).
        let (source, source_relative) = self.resolve(path, false).await?;
        if source_relative.as_os_str().is_empty() {
            return Err(FileError::invalid_path(path));
        }
        let source_metadata = tokio::fs::symlink_metadata(&source)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if source_metadata.file_type().is_symlink() {
            return Err(FileError::invalid_path(path));
        }

        // Destination: verify the parent chain without creating anything
        // (missing parent → not_found, file parent → path_not_directory),
        // then resolve the final component with the shared discipline.
        self.walk_parent_dirs(new_path, false).await?;
        let (destination, destination_relative) = self.resolve(new_path, true).await?;
        if destination_relative.as_os_str().is_empty() {
            return Err(FileError::invalid_path(new_path));
        }
        if let Ok(metadata) = tokio::fs::symlink_metadata(&destination).await {
            if metadata.file_type().is_symlink() {
                return Err(FileError::invalid_path(new_path));
            }
            return Err(FileError::new(
                "conflict",
                "The destination already exists.",
                Some(new_path.to_string()),
            ));
        }

        tokio::fs::rename(&source, &destination)
            .await
            .map_err(|e| FileError::io(e, Some(new_path.to_string())))?;
        Ok(RenamedPath {
            path: destination_relative.to_string_lossy().into_owned(),
        })
    }

    /// Delete a single regular file — or, with the opt-in `recursive` flag,
    /// a whole directory subtree — beneath the workspace root. The path
    /// goes through the exact same `resolve` containment discipline as the
    /// read/write methods: absolute paths, parent components and encoded
    /// traversal are rejected up front, and symbolic links anywhere in the
    /// chain — including the final component — are never traversed or
    /// operated on. Without the flag directories are the structured
    /// `path_not_file` error; with it they are removed via `remove_dir_all`,
    /// which deletes interior symlinks as links without following them, so
    /// targets outside the subtree always survive. Files ignore the flag. A
    /// missing path is `not_found`, and OS permission failures map to
    /// `permission_denied` via `FileError::io`.
    pub async fn delete_file(&self, path: &str, recursive: bool) -> Result<DeletedFile, FileError> {
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if metadata.is_dir() {
            if !recursive {
                return Err(FileError::new(
                    "path_not_file",
                    "The requested path is not a file.",
                    Some(path.to_string()),
                ));
            }
            tokio::fs::remove_dir_all(&full)
                .await
                .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        } else if metadata.is_file() {
            tokio::fs::remove_file(&full)
                .await
                .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        } else {
            return Err(FileError::new(
                "path_not_file",
                "The requested path is not a file.",
                Some(path.to_string()),
            ));
        }
        Ok(DeletedFile {
            path: relative.to_string_lossy().into_owned(),
        })
    }

    pub async fn file_path(&self, path: &str) -> Result<(PathBuf, FileMetadata), FileError> {
        let (full, relative) = self.resolve(path, false).await?;
        let metadata = tokio::fs::symlink_metadata(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        if !metadata.is_file() {
            return Err(FileError::new(
                "path_not_file",
                "The requested path is not a file.",
                Some(path.to_string()),
            ));
        }
        let entity_tag = hash_file(&full)
            .await
            .map_err(|e| FileError::io(e, Some(path.to_string())))?;
        let result = FileMetadata {
            path: relative.to_string_lossy().into_owned(),
            size: metadata.len(),
            mtime: format_time(metadata.modified().ok()),
            etag: entity_tag,
        };
        Ok((full, result))
    }

    pub fn parse_range(value: &str, size: u64) -> Result<ByteRange, FileError> {
        let value = value.strip_prefix("bytes=").ok_or(range_error())?;
        if value.contains(',') {
            return Err(range_error());
        }
        let (start, end) = value.split_once('-').ok_or(range_error())?;
        let (start, end) = if start.is_empty() {
            let suffix: u64 = end.parse().map_err(|_| range_error())?;
            if suffix == 0 {
                return Err(range_error());
            }
            (size.saturating_sub(suffix), size.saturating_sub(1))
        } else {
            let start: u64 = start.parse().map_err(|_| range_error())?;
            let end = if end.is_empty() {
                size.saturating_sub(1)
            } else {
                end.parse().map_err(|_| range_error())?
            };
            (start, end.min(size.saturating_sub(1)))
        };
        if size == 0 || start > end || start >= size {
            return Err(range_error());
        }
        Ok(ByteRange { start, end })
    }
}

pub(crate) async fn metadata_for(
    full: &Path,
    relative: &Path,
    bytes: &[u8],
) -> Result<FileMetadata, FileError> {
    let metadata = tokio::fs::symlink_metadata(full)
        .await
        .map_err(|e| FileError::io(e, None))?;
    Ok(FileMetadata {
        path: relative.to_string_lossy().into_owned(),
        size: metadata.len(),
        mtime: format_time(metadata.modified().ok()),
        etag: etag(bytes),
    })
}

pub(crate) async fn atomic_replace(
    path: &Path,
    bytes: &[u8],
    _old_size: u64,
) -> Result<(), FileError> {
    let parent = path
        .parent()
        .ok_or_else(|| FileError::new("bad_request", "The requested path is invalid.", None))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    let permissions = tokio::fs::symlink_metadata(path)
        .await
        .ok()
        .map(|metadata| metadata.permissions());
    let temporary = parent.join(format!(
        ".{}.ttyd-tmp-{}-{}",
        name,
        std::process::id(),
        nonce
    ));
    let result = async {
        let mut file = tokio::fs::File::create(&temporary).await?;
        file.write_all(bytes).await?;
        file.sync_all().await?;
        if let Some(permissions) = permissions {
            file.set_permissions(permissions).await?;
        }
        tokio::fs::rename(&temporary, path).await
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&temporary).await;
    }
    result.map_err(|e| FileError::io(e, None))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::FileService;

    static TEMP_ROOT_ID: AtomicU64 = AtomicU64::new(0);

    async fn temp_root_for(op: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-{op}-{}-{}",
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

    async fn temp_root() -> std::path::PathBuf {
        temp_root_for("file-delete").await
    }

    #[tokio::test]
    async fn delete_file_removes_existing_file_then_read_is_not_found() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("runs")).await.unwrap();
        tokio::fs::write(root.join("runs/run-1.ndjson"), b"{}\n")
            .await
            .unwrap();

        let deleted = service
            .delete_file("runs/run-1.ndjson", false)
            .await
            .unwrap();
        assert_eq!(deleted.path, "runs/run-1.ndjson");
        assert!(!root.join("runs/run-1.ndjson").exists());

        let error = service.read_text("runs/run-1.ndjson").await.unwrap_err();
        assert_eq!(error.code, "not_found");
        // Deleting again is a stable not_found, not a path-type error.
        let error = service
            .delete_file("runs/run-1.ndjson", false)
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn delete_file_rejects_directories_with_path_type_error() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("nested/child"))
            .await
            .unwrap();
        tokio::fs::write(root.join("nested/child/keep.txt"), b"x")
            .await
            .unwrap();

        for path in ["nested", "nested/child"] {
            let error = service.delete_file(path, false).await.unwrap_err();
            assert_eq!(error.code, "path_not_file", "{path}");
        }
        // Nothing was removed: the tree is fully intact.
        assert!(root.join("nested/child/keep.txt").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn delete_file_rejects_traversal_and_encoded_traversal() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        // A sibling file outside the workspace root that traversal would hit.
        let outside = root.parent().unwrap().join("ttyx-delete-escape.txt");
        tokio::fs::write(&outside, b"secret").await.unwrap();

        for path in [
            "../ttyx-delete-escape.txt",
            "%2e%2e/ttyx-delete-escape.txt",
            "a/%2e%2e/%2e%2e/ttyx-delete-escape.txt",
            "/etc/passwd",
            "a/./b",
        ] {
            let error = service.delete_file(path, false).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }
        assert!(outside.exists());

        let _ = tokio::fs::remove_file(&outside).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn delete_file_rejects_symlinks_without_following_them() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::write(root.join("real/keep.txt"), b"x")
            .await
            .unwrap();
        // Symlinked intermediate directory, and a symlink as the final
        // component: neither may be traversed or operated on.
        tokio::fs::symlink(root.join("real"), root.join("link"))
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real/keep.txt"), root.join("file-link"))
            .await
            .unwrap();

        for path in ["link/keep.txt", "link", "file-link"] {
            let error = service.delete_file(path, false).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }
        assert!(root.join("real/keep.txt").exists());
        assert!(std::fs::symlink_metadata(root.join("link"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(std::fs::symlink_metadata(root.join("file-link"))
            .unwrap()
            .file_type()
            .is_symlink());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn resolve_openable_file_accepts_a_workspace_file() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("src")).await.unwrap();
        tokio::fs::write(root.join("src/tool.py"), b"print(1)\n")
            .await
            .unwrap();

        let (full, relative) = service.resolve_openable_file("src/tool.py").await.unwrap();
        assert_eq!(relative, std::path::Path::new("src/tool.py"));
        assert_eq!(
            std::fs::canonicalize(full).unwrap(),
            std::fs::canonicalize(root.join("src/tool.py")).unwrap()
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn resolve_openable_file_rejects_directories_missing_and_escapes() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("dir")).await.unwrap();
        tokio::fs::write(root.join("missing.txt"), b"x")
            .await
            .unwrap();
        tokio::fs::remove_file(root.join("missing.txt"))
            .await
            .unwrap();
        let outside = root.parent().unwrap().join("ttyx-open-escape.txt");
        tokio::fs::write(&outside, b"secret").await.unwrap();
        tokio::fs::symlink(&outside, root.join("link.txt"))
            .await
            .unwrap();

        let error = service.resolve_openable_file("dir").await.unwrap_err();
        assert_eq!(error.code, "path_not_file");
        let error = service
            .resolve_openable_file("missing.txt")
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        for path in ["../ttyx-open-escape.txt", "/etc/passwd", "link.txt"] {
            let error = service.resolve_openable_file(path).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }

        let _ = tokio::fs::remove_file(&outside).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn delete_file_reports_missing_file_as_not_found() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        let error = service.delete_file("missing.txt", false).await.unwrap_err();
        assert_eq!(error.code, "not_found");
        let error = service
            .delete_file("missing/deep.txt", false)
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        // The opt-in flag does not resurrect missing paths either.
        let error = service.delete_file("missing.txt", true).await.unwrap_err();
        assert_eq!(error.code, "not_found");
        let error = service
            .delete_file("missing/deep.txt", true)
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn create_directory_creates_missing_chain_in_one_commit() {
        let root = temp_root_for("mkdir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        // Spec scenario: neither component exists, both are created.
        let created = service.create_directory("docs/plans").await.unwrap();
        assert_eq!(created.path, "docs/plans");
        assert!(root.join("docs/plans").is_dir());

        // A deeper chain works the same way, and a top-level directory too.
        let created = service.create_directory("a/b/c").await.unwrap();
        assert_eq!(created.path, "a/b/c");
        assert!(root.join("a/b/c").is_dir());
        let created = service.create_directory("single").await.unwrap();
        assert_eq!(created.path, "single");
        assert!(root.join("single").is_dir());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn create_directory_rejects_existing_target_with_conflict() {
        let root = temp_root_for("mkdir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("runs/inner"))
            .await
            .unwrap();
        tokio::fs::write(root.join("runs/inner/keep.txt"), b"x")
            .await
            .unwrap();
        tokio::fs::write(root.join("note.md"), b"# hi\n")
            .await
            .unwrap();

        // Existing directory: conflict, subtree untouched.
        let error = service.create_directory("runs").await.unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(root.join("runs/inner/keep.txt").exists());

        // Existing file: conflict, content untouched.
        let error = service.create_directory("note.md").await.unwrap_err();
        assert_eq!(error.code, "conflict");
        assert_eq!(
            tokio::fs::read(root.join("note.md")).await.unwrap(),
            b"# hi\n"
        );

        // The workspace root itself already exists: conflict, not a no-op.
        let error = service.create_directory("").await.unwrap_err();
        assert_eq!(error.code, "conflict");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn create_directory_rejects_traversal_absolute_and_encoded_paths() {
        let root = temp_root_for("mkdir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        for path in [
            "../escape",
            "../escape/deep",
            "%2e%2e/escape",
            "a/%2e%2e/%2e%2e/escape",
            "/etc/ttyx-mkdir-probe",
            "a/./b",
            "dir\\file",
            "C:\\dir",
        ] {
            let error = service.create_directory(path).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }
        // Nothing was created beside or above the root.
        assert!(!root.parent().unwrap().join("escape").exists());
        assert!(!root.join("a").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn create_directory_rejects_symlinks_and_file_intermediates() {
        let root = temp_root_for("mkdir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("real/inner"))
            .await
            .unwrap();
        tokio::fs::write(root.join("file.txt"), b"f").await.unwrap();
        // Symlinked intermediate directory and symlinked final component:
        // neither may be traversed nor created through.
        tokio::fs::symlink(root.join("real"), root.join("link"))
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real/inner"), root.join("dir-link"))
            .await
            .unwrap();

        for path in ["link/x", "link", "dir-link", "dir-link/x/y"] {
            let error = service.create_directory(path).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }
        // The symlink targets are intact and nothing was created inside them.
        assert!(root.join("real/inner").is_dir());
        assert!(!root.join("real/x").exists());
        assert!(!root.join("real/inner/x").exists());

        // A regular file as an intermediate component is path_not_directory.
        let error = service.create_directory("file.txt/x").await.unwrap_err();
        assert_eq!(error.code, "path_not_directory");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_moves_file_and_reports_new_path() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("a.txt"), b"content")
            .await
            .unwrap();

        let renamed = service.rename("a.txt", "b.txt").await.unwrap();
        assert_eq!(renamed.path, "b.txt");
        assert!(!root.join("a.txt").exists());
        assert_eq!(
            tokio::fs::read(root.join("b.txt")).await.unwrap(),
            b"content"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_carries_directory_subtree() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("docs/inner"))
            .await
            .unwrap();
        tokio::fs::write(root.join("docs/top.md"), b"top")
            .await
            .unwrap();
        tokio::fs::write(root.join("docs/inner/deep.md"), b"deep")
            .await
            .unwrap();

        // Spec scenario: docs → documentation carries the whole subtree.
        let renamed = service.rename("docs", "documentation").await.unwrap();
        assert_eq!(renamed.path, "documentation");
        assert!(!root.join("docs").exists());
        assert_eq!(
            tokio::fs::read(root.join("documentation/top.md"))
                .await
                .unwrap(),
            b"top"
        );
        assert_eq!(
            tokio::fs::read(root.join("documentation/inner/deep.md"))
                .await
                .unwrap(),
            b"deep"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_moves_file_across_folders() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("src")).await.unwrap();
        tokio::fs::create_dir_all(root.join("lib")).await.unwrap();
        tokio::fs::write(root.join("src/a.txt"), b"payload")
            .await
            .unwrap();

        let renamed = service.rename("src/a.txt", "lib/a.txt").await.unwrap();
        assert_eq!(renamed.path, "lib/a.txt");
        assert!(!root.join("src/a.txt").exists());
        assert_eq!(
            tokio::fs::read(root.join("lib/a.txt")).await.unwrap(),
            b"payload"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_missing_source_is_not_found() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("lib")).await.unwrap();

        let error = service.rename("gone.txt", "b.txt").await.unwrap_err();
        assert_eq!(error.code, "not_found");
        // A source under a missing intermediate is not_found as well, and
        // nothing was created at the destination.
        let error = service
            .rename("missing/gone.txt", "lib/gone.txt")
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        assert!(!root.join("lib/gone.txt").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_occupied_destination_is_conflict_and_touches_nothing() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("source.txt"), b"source")
            .await
            .unwrap();
        tokio::fs::write(root.join("target.txt"), b"target")
            .await
            .unwrap();
        tokio::fs::create_dir_all(root.join("target-dir/inner"))
            .await
            .unwrap();

        // Occupied by a file: conflict, both sides unchanged.
        let error = service
            .rename("source.txt", "target.txt")
            .await
            .unwrap_err();
        assert_eq!(error.code, "conflict");
        assert_eq!(
            tokio::fs::read(root.join("source.txt")).await.unwrap(),
            b"source"
        );
        assert_eq!(
            tokio::fs::read(root.join("target.txt")).await.unwrap(),
            b"target"
        );

        // Occupied by a directory: conflict as well.
        let error = service
            .rename("source.txt", "target-dir")
            .await
            .unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(root.join("source.txt").exists());
        assert!(root.join("target-dir/inner").is_dir());

        // A directory source onto an occupied destination behaves the same.
        tokio::fs::create_dir_all(root.join("source-dir"))
            .await
            .unwrap();
        let error = service
            .rename("source-dir", "target-dir")
            .await
            .unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(root.join("source-dir").is_dir());
        assert!(root.join("target-dir/inner").is_dir());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_rejects_traversal_absolute_and_encoded_paths() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("a.txt"), b"x").await.unwrap();
        // A sibling file outside the workspace root that traversal would hit.
        let outside = root.parent().unwrap().join("ttyx-rename-escape.txt");
        tokio::fs::write(&outside, b"secret").await.unwrap();

        // Bad source paths.
        for path in [
            "../ttyx-rename-escape.txt",
            "%2e%2e/ttyx-rename-escape.txt",
            "/etc/passwd",
            "a/./b",
            "dir\\file",
            "C:\\x",
            "",
        ] {
            let error = service.rename(path, "b.txt").await.unwrap_err();
            assert_eq!(error.code, "bad_request", "source {path}");
        }
        // Bad destination paths.
        for path in [
            "../ttyx-rename-moved.txt",
            "%2e%2e/ttyx-rename-moved.txt",
            "/tmp/ttyx-rename-moved.txt",
            "a/./b",
            "",
        ] {
            let error = service.rename("a.txt", path).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "destination {path}");
        }
        assert!(outside.exists());
        assert!(root.join("a.txt").exists());
        assert!(!root
            .parent()
            .unwrap()
            .join("ttyx-rename-moved.txt")
            .exists());

        let _ = tokio::fs::remove_file(&outside).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_rejects_symlinks_on_either_side() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::write(root.join("real/keep.txt"), b"x")
            .await
            .unwrap();
        tokio::fs::write(root.join("plain.txt"), b"p")
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real/keep.txt"), root.join("file-link"))
            .await
            .unwrap();
        tokio::fs::symlink(root.join("real"), root.join("dir-link"))
            .await
            .unwrap();

        // Symlink as the source, as the destination, and as an intermediate
        // on either side: all rejected, nothing moved or created.
        let cases = [
            ("file-link", "moved.txt"),
            ("dir-link", "moved-dir"),
            ("dir-link/keep.txt", "moved.txt"),
            ("plain.txt", "file-link"),
            ("plain.txt", "dir-link/keep.txt"),
            ("plain.txt", "dir-link/moved.txt"),
        ];
        for (source, destination) in cases {
            let error = service.rename(source, destination).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{source} -> {destination}");
        }
        assert!(root.join("real/keep.txt").exists());
        assert!(root.join("plain.txt").exists());
        assert!(!root.join("moved.txt").exists());
        assert!(!root.join("moved-dir").exists());
        assert!(!root.join("real/moved.txt").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn rename_rejects_bad_destination_parents() {
        let root = temp_root_for("rename").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("a.txt"), b"x").await.unwrap();
        tokio::fs::write(root.join("file.txt"), b"f").await.unwrap();

        // Missing destination parent: not_found, like an upload without mkdir.
        let error = service
            .rename("a.txt", "missing/dir/a.txt")
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        assert!(!root.join("missing").exists());
        assert!(root.join("a.txt").exists());

        // Destination parent that is a regular file: path_not_directory.
        let error = service.rename("a.txt", "file.txt/a.txt").await.unwrap_err();
        assert_eq!(error.code, "path_not_directory");
        assert!(root.join("a.txt").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn recursive_delete_removes_whole_subtree() {
        let root = temp_root_for("delete-recursive").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("tree/inner/deep"))
            .await
            .unwrap();
        tokio::fs::write(root.join("tree/top.txt"), b"t")
            .await
            .unwrap();
        tokio::fs::write(root.join("tree/inner/mid.txt"), b"m")
            .await
            .unwrap();
        tokio::fs::write(root.join("tree/inner/deep/leaf.txt"), b"l")
            .await
            .unwrap();
        tokio::fs::write(root.join("beside.txt"), b"b")
            .await
            .unwrap();

        let deleted = service.delete_file("tree", true).await.unwrap();
        assert_eq!(deleted.path, "tree");
        assert!(!root.join("tree").exists());
        // Unrelated content survives.
        assert!(root.join("beside.txt").exists());

        // With the flag a file delete is unchanged: files ignore recursion.
        let deleted = service.delete_file("beside.txt", true).await.unwrap();
        assert_eq!(deleted.path, "beside.txt");
        assert!(!root.join("beside.txt").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn recursive_delete_removes_interior_symlinks_without_following() {
        let root = temp_root_for("delete-recursive").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        // Targets living OUTSIDE the workspace root.
        let outside_dir = root
            .parent()
            .unwrap()
            .join(format!("ttyx-delete-outside-dir-{}", std::process::id()));
        let outside_file = root
            .parent()
            .unwrap()
            .join(format!("ttyx-delete-outside-file-{}", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&outside_dir).await;
        tokio::fs::create_dir_all(outside_dir.join("nested"))
            .await
            .unwrap();
        tokio::fs::write(outside_dir.join("nested/keep.txt"), b"keep")
            .await
            .unwrap();
        tokio::fs::write(&outside_file, b"secret").await.unwrap();

        tokio::fs::create_dir_all(root.join("tree/inner"))
            .await
            .unwrap();
        tokio::fs::write(root.join("tree/inner/plain.txt"), b"p")
            .await
            .unwrap();
        // Interior symlinks pointing outside the subtree and outside the root.
        tokio::fs::symlink(&outside_dir, root.join("tree/link-dir"))
            .await
            .unwrap();
        tokio::fs::symlink(&outside_file, root.join("tree/inner/link-file"))
            .await
            .unwrap();

        let deleted = service.delete_file("tree", true).await.unwrap();
        assert_eq!(deleted.path, "tree");
        assert!(!root.join("tree").exists());
        // The links were removed as links: every outside target keeps all of
        // its contents.
        assert!(outside_dir.join("nested/keep.txt").exists());
        assert_eq!(tokio::fs::read(&outside_file).await.unwrap(), b"secret");

        let _ = tokio::fs::remove_dir_all(&outside_dir).await;
        let _ = tokio::fs::remove_file(&outside_file).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn recursive_delete_still_rejects_escapes_and_symlinked_targets() {
        let root = temp_root_for("delete-recursive").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::write(root.join("real/keep.txt"), b"x")
            .await
            .unwrap();
        // A symlink as the final component is never a recursive-delete target.
        tokio::fs::symlink(root.join("real"), root.join("link"))
            .await
            .unwrap();
        let outside = root.parent().unwrap().join("ttyx-delete-recursive-escape");
        tokio::fs::create_dir_all(&outside).await.unwrap();

        let error = service.delete_file("link", true).await.unwrap_err();
        assert_eq!(error.code, "bad_request");
        let error = service
            .delete_file("../ttyx-delete-recursive-escape", true)
            .await
            .unwrap_err();
        assert_eq!(error.code, "bad_request");
        assert!(root.join("real/keep.txt").exists());
        assert!(std::fs::symlink_metadata(root.join("link"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(outside.exists());

        let _ = tokio::fs::remove_dir_all(&outside).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn resolve_openable_directory_accepts_workspace_directories() {
        let root = temp_root_for("openable-dir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("src/app"))
            .await
            .unwrap();

        let (full, relative) = service.resolve_openable_directory("src/app").await.unwrap();
        assert_eq!(relative, std::path::Path::new("src/app"));
        assert_eq!(
            std::fs::canonicalize(full).unwrap(),
            std::fs::canonicalize(root.join("src/app")).unwrap()
        );

        // The workspace root itself is an openable directory.
        let (full, relative) = service.resolve_openable_directory("").await.unwrap();
        assert_eq!(relative, std::path::Path::new(""));
        assert!(full.is_dir());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn resolve_openable_directory_rejects_files_missing_and_escapes() {
        let root = temp_root_for("openable-dir").await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("note.md"), b"x").await.unwrap();
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::symlink(root.join("real"), root.join("link"))
            .await
            .unwrap();
        let outside = root.parent().unwrap().join("ttyx-openable-dir-escape");
        tokio::fs::create_dir_all(&outside).await.unwrap();
        tokio::fs::symlink(&outside, root.join("outside-link"))
            .await
            .unwrap();

        let error = service
            .resolve_openable_directory("note.md")
            .await
            .unwrap_err();
        assert_eq!(error.code, "path_not_directory");
        let error = service
            .resolve_openable_directory("missing")
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        let error = service
            .resolve_openable_directory("missing/deep")
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        for path in [
            "../ttyx-openable-dir-escape",
            "%2e%2e/ttyx-openable-dir-escape",
            "/etc",
            "link",
            "outside-link",
            "link/../real",
        ] {
            let error = service.resolve_openable_directory(path).await.unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }

        let _ = tokio::fs::remove_dir_all(&outside).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }
}
