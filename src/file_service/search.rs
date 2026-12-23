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
        service::FileService,
        types::{FileQuery, SearchFile, SearchPage},
        util::format_time,
    },
    matcher::NameMatcher,
    AppState,
};

const SEARCH_DEFAULT_LIMIT: usize = 100;
const SEARCH_MAX_LIMIT: usize = 1000;
const SEARCH_ENTRY_BUDGET: usize = 5000;
const SEARCH_MAX_CURSOR: usize = 64 * 1024;
const SEARCH_MAX_DEPTH: usize = 256;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SearchFrame {
    path: String,
    last: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SearchCursor {
    version: u8,
    name: String,
    path: String,
    stack: Vec<SearchFrame>,
}

fn search_cursor_error() -> FileError {
    FileError::new("bad_request", "The continuation cursor is invalid.", None)
}

fn encode_search_cursor(cursor: &SearchCursor) -> Result<String, FileError> {
    let bytes = serde_json::to_vec(cursor).map_err(|_| search_cursor_error())?;
    let encoded = URL_SAFE_NO_PAD.encode(bytes);
    if encoded.len() > SEARCH_MAX_CURSOR {
        return Err(search_cursor_error());
    }
    Ok(encoded)
}

fn decode_search_cursor(value: &str, name: &str, path: &str) -> Result<SearchCursor, FileError> {
    if value.is_empty() || value.len() > SEARCH_MAX_CURSOR {
        return Err(search_cursor_error());
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(value)
        .map_err(|_| search_cursor_error())?;
    let cursor: SearchCursor = serde_json::from_slice(&bytes).map_err(|_| search_cursor_error())?;
    if cursor.version != 1
        || cursor.name != name
        || cursor.path != path
        || cursor.stack.is_empty()
        || cursor.stack.len() > SEARCH_MAX_DEPTH
        || cursor.stack.iter().any(|frame| {
            FileService::relative_path(&frame.path).is_err()
                || frame.path.split('/').count() > SEARCH_MAX_DEPTH
                || frame
                    .last
                    .as_deref()
                    .is_some_and(|last| last.is_empty() || last.contains('/'))
        })
    {
        return Err(search_cursor_error());
    }
    Ok(cursor)
}

pub async fn search_handler(
    State(state): State<AppState>,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let name = match query.name.as_deref() {
        Some(name) if !name.is_empty() => name,
        _ => {
            return error_response(FileError::new(
                "bad_request",
                "A non-empty file name query is required.",
                None,
            ))
        }
    };
    let path = query.path.as_deref().unwrap_or("");
    match service
        .search(
            name,
            path,
            query.limit.unwrap_or(SEARCH_DEFAULT_LIMIT),
            query.cursor.as_deref(),
        )
        .await
    {
        Ok(page) => Json(page).into_response(),
        Err(error) => error_response(error),
    }
}

impl FileService {
    pub async fn search(
        &self,
        name: &str,
        path: &str,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<SearchPage, FileError> {
        if name.is_empty() {
            return Err(FileError::new(
                "bad_request",
                "A non-empty file name query is required.",
                None,
            ));
        }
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
            .map(|value| decode_search_cursor(value, name, &normalized_path))
            .transpose()?
            .unwrap_or_else(|| SearchCursor {
                version: 1,
                name: name.to_string(),
                path: normalized_path.clone(),
                stack: vec![SearchFrame {
                    path: normalized_path.clone(),
                    last: None,
                }],
            });
        let matcher = NameMatcher::new(name);
        let page_limit = limit.clamp(1, SEARCH_MAX_LIMIT);
        let mut files = Vec::new();
        let mut examined = 0;

        while !cursor.stack.is_empty() && files.len() < page_limit && examined < SEARCH_ENTRY_BUDGET
        {
            let frame_index = cursor.stack.len() - 1;
            let frame = &mut cursor.stack[frame_index];
            let frame_full = if frame.path.is_empty() {
                self.root.clone()
            } else {
                self.root
                    .join(Self::relative_path(&frame.path).map_err(|_| search_cursor_error())?)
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
                if cursor.stack.len() >= SEARCH_MAX_DEPTH {
                    return Err(FileError::new(
                        "internal_error",
                        "The workspace directory tree is too deep to search.",
                        None,
                    ));
                }
                cursor.stack.push(SearchFrame {
                    path: entry_relative,
                    last: None,
                });
            } else if entry_metadata.is_file() && matcher.is_match(&entry_name) {
                files.push(SearchFile {
                    path: entry_relative,
                    name: entry_name,
                    size: entry_metadata.len(),
                    mtime: format_time(entry_metadata.modified().ok()),
                });
            }
        }

        let complete = cursor.stack.is_empty();
        let next_cursor = (!complete)
            .then(|| encode_search_cursor(&cursor))
            .transpose()?;
        Ok(SearchPage {
            files,
            complete,
            next_cursor,
        })
    }
}
