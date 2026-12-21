use crate::{
    file_service::{atomic_replace, error_response, etag, format_time, FileError},
    AppState,
};
use axum::{
    body::Bytes,
    http::HeaderMap,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    io,
    path::{Path, PathBuf},
};

const EMPTY_SETTINGS: &[u8] = b"{}\n";

#[derive(Serialize)]
struct SettingsFile {
    path: String,
    content: String,
    encoding: &'static str,
    size: u64,
    mtime: String,
    etag: String,
}

#[derive(Serialize)]
struct SettingsMetadata {
    path: String,
    size: u64,
    mtime: String,
    etag: String,
}

#[derive(Deserialize)]
struct ConfigureBody {
    #[serde(default)]
    settings: Map<String, Value>,
}

fn settings_path(state: &AppState) -> PathBuf {
    state
        .config
        .vscode_user_data_dir()
        .join("User")
        .join("settings.json")
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

async fn read_existing(path: &Path, limit: u64) -> Result<Option<Vec<u8>>, FileError> {
    match tokio::fs::read(path).await {
        Ok(bytes) => {
            if bytes.len() as u64 > limit {
                return Err(FileError::new(
                    "payload_too_large",
                    "The VS Code user settings file exceeds the configured size limit.",
                    Some(path_string(path)),
                ));
            }
            Ok(Some(bytes))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(FileError::io(error, Some(path_string(path)))),
    }
}

fn current_bytes(existing: &Option<Vec<u8>>) -> &[u8] {
    existing.as_deref().unwrap_or(EMPTY_SETTINGS)
}

async fn settings_file(path: &Path, limit: u64) -> Result<SettingsFile, FileError> {
    let existing = read_existing(path, limit).await?;
    let bytes = current_bytes(&existing);
    let content = std::str::from_utf8(bytes)
        .map_err(|_| {
            FileError::new(
                "unsupported_encoding",
                "The VS Code user settings file is not valid UTF-8.",
                Some(path_string(path)),
            )
        })?
        .to_string();
    let mtime = match existing {
        Some(_) => tokio::fs::metadata(path)
            .await
            .ok()
            .and_then(|metadata| metadata.modified().ok()),
        None => None,
    };
    Ok(SettingsFile {
        path: path_string(path),
        content,
        encoding: "utf-8",
        size: bytes.len() as u64,
        mtime: format_time(mtime),
        etag: etag(bytes),
    })
}

async fn write_settings(path: &Path, bytes: &[u8]) -> Result<(), FileError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| FileError::io(error, Some(path_string(path))))?;
    }
    atomic_replace(path, bytes, bytes.len() as u64).await
}

pub(crate) async fn read(state: &AppState) -> Response {
    let path = settings_path(state);
    match settings_file(&path, state.config.file_text_limit).await {
        Ok(file) => Json(file).into_response(),
        Err(error) => error_response(error),
    }
}

pub(crate) async fn save(state: &AppState, headers: HeaderMap, body: Bytes) -> Response {
    let path = settings_path(state);
    let display = path_string(&path);
    let Some(expected) = headers
        .get("if-match")
        .and_then(|value| value.to_str().ok())
    else {
        return error_response(FileError::new(
            "bad_request",
            "If-Match is required.",
            Some(display),
        ));
    };
    if body.len() as u64 > state.config.file_text_limit {
        return error_response(FileError::new(
            "payload_too_large",
            "The VS Code user settings file exceeds the configured size limit.",
            Some(display),
        ));
    }
    if std::str::from_utf8(&body).is_err() {
        return error_response(FileError::new(
            "unsupported_encoding",
            "The VS Code user settings file is not valid UTF-8.",
            Some(display),
        ));
    }
    let existing = match read_existing(&path, state.config.file_text_limit).await {
        Ok(existing) => existing,
        Err(error) => return error_response(error),
    };
    if etag(current_bytes(&existing)) != expected {
        return error_response(FileError::new(
            "file_changed",
            "The VS Code user settings changed since they were read.",
            Some(display),
        ));
    }
    if let Err(error) = write_settings(&path, &body).await {
        return error_response(error);
    }
    let mtime = tokio::fs::metadata(&path)
        .await
        .ok()
        .and_then(|metadata| metadata.modified().ok());
    Json(SettingsMetadata {
        path: display,
        size: body.len() as u64,
        mtime: format_time(mtime),
        etag: etag(&body),
    })
    .into_response()
}

pub(crate) async fn configure(state: &AppState, body: Bytes) -> Response {
    if body.len() as u64 > state.config.file_text_limit {
        return error_response(FileError::new(
            "payload_too_large",
            "The configure request exceeds the configured size limit.",
            None,
        ));
    }
    let request: ConfigureBody = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(_) => {
            return error_response(FileError::new(
                "bad_request",
                "The configure request must name its settings as a JSON object.",
                None,
            ))
        }
    };
    let path = settings_path(state);
    let display = path_string(&path);
    let existing = match read_existing(&path, state.config.file_text_limit).await {
        Ok(existing) => existing,
        Err(error) => return error_response(error),
    };
    let mut settings = match &existing {
        Some(bytes) => {
            let text = match std::str::from_utf8(bytes) {
                Ok(text) => text,
                Err(_) => {
                    return error_response(FileError::new(
                        "unsupported_encoding",
                        "The VS Code user settings file is not valid UTF-8.",
                        Some(display),
                    ))
                }
            };
            match serde_json::from_str::<Value>(text) {
                Ok(Value::Object(map)) => map,
                Ok(_) => {
                    return error_response(FileError::new(
                        "bad_request",
                        "The VS Code user settings file must contain a JSON object.",
                        Some(display),
                    ))
                }
                Err(_) => {
                    return error_response(FileError::new(
                        "bad_request",
                        "The VS Code user settings file is not valid JSON.",
                        Some(display),
                    ))
                }
            }
        }
        None => Map::new(),
    };
    let mut changed = false;
    for (key, value) in request.settings {
        if !settings.contains_key(&key) {
            settings.insert(key, value);
            changed = true;
        }
    }
    if changed {
        let mut text = match serde_json::to_string_pretty(&Value::Object(settings)) {
            Ok(text) => text,
            Err(_) => {
                return error_response(FileError::new(
                    "bad_request",
                    "The VS Code user settings could not be encoded.",
                    Some(display),
                ))
            }
        };
        text.push('\n');
        if let Err(error) = write_settings(&path, text.as_bytes()).await {
            return error_response(error);
        }
    }
    match settings_file(&path, state.config.file_text_limit).await {
        Ok(file) => Json(file).into_response(),
        Err(error) => error_response(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Config;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
        Router,
    };
    use serde_json::json;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tower::ServiceExt;

    struct Fixture {
        root: PathBuf,
        app: Router,
    }

    impl Fixture {
        async fn new() -> Self {
            let root = std::env::temp_dir().join(format!(
                "ttyx-vscode-user-settings-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            tokio::fs::create_dir_all(&root).await.unwrap();
            let mut config = Config::test_default();
            config.vscode_user_data_dir = Some(root.join("data"));
            let app = crate::build_app(config).await.unwrap();
            Self { root, app }
        }

        fn settings_file(&self) -> PathBuf {
            self.root.join("data/User/settings.json")
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    async fn call(
        app: &Router,
        method: &str,
        uri: &str,
        if_match: Option<&str>,
        body: &str,
    ) -> (StatusCode, Value) {
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .header("host", "localhost:7681");
        if let Some(value) = if_match {
            request = request.header("if-match", value);
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, value)
    }

    #[tokio::test]
    async fn reads_missing_settings_as_an_empty_object() {
        let fixture = Fixture::new().await;
        let (status, value) =
            call(&fixture.app, "GET", "/api/vscode/user-settings", None, "").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(value["content"], "{}\n");
        assert_eq!(value["encoding"], "utf-8");
        assert_eq!(
            value["path"],
            fixture.settings_file().to_string_lossy().as_ref()
        );
        assert!(value["etag"].as_str().unwrap().starts_with("sha256:"));
    }

    #[tokio::test]
    async fn configure_fills_missing_items_and_preserves_existing_values() {
        let fixture = Fixture::new().await;
        tokio::fs::create_dir_all(fixture.root.join("data/User"))
            .await
            .unwrap();
        tokio::fs::write(
            fixture.settings_file(),
            r#"{"acme.ui.color":"red","keep":1}"#,
        )
        .await
        .unwrap();
        let (status, value) = call(
            &fixture.app,
            "POST",
            "/api/vscode/user-settings/configure",
            None,
            &json!({
                "settings": {
                    "acme.ui.color": "blue",
                    "acme.ui.size": 12
                }
            })
            .to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let content: Value = serde_json::from_str(value["content"].as_str().unwrap()).unwrap();
        assert_eq!(content["acme.ui.color"], "red");
        assert_eq!(content["acme.ui.size"], 12);
        assert_eq!(content["keep"], 1);
        let on_disk = std::fs::read_to_string(fixture.settings_file()).unwrap();
        assert_eq!(on_disk, value["content"].as_str().unwrap());
    }

    #[tokio::test]
    async fn configure_rejects_unreadable_json_without_overwriting_it() {
        let fixture = Fixture::new().await;
        tokio::fs::create_dir_all(fixture.root.join("data/User"))
            .await
            .unwrap();
        tokio::fs::write(fixture.settings_file(), "{not json")
            .await
            .unwrap();
        let (status, value) = call(
            &fixture.app,
            "POST",
            "/api/vscode/user-settings/configure",
            None,
            &json!({ "settings": { "acme.ui.size": 12 } }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(value["error"], "bad_request");
        assert_eq!(
            std::fs::read_to_string(fixture.settings_file()).unwrap(),
            "{not json"
        );
    }

    #[tokio::test]
    async fn save_creates_the_file_and_checks_the_etag() {
        let fixture = Fixture::new().await;
        let (_, current) = call(&fixture.app, "GET", "/api/vscode/user-settings", None, "").await;
        let expected = current["etag"].as_str().unwrap().to_string();
        let (status, saved) = call(
            &fixture.app,
            "PUT",
            "/api/vscode/user-settings",
            Some(&expected),
            "{\"acme.ui.size\": 12}\n",
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            std::fs::read_to_string(fixture.settings_file()).unwrap(),
            "{\"acme.ui.size\": 12}\n"
        );
        assert_ne!(saved["etag"], expected);
        let (status, conflict) = call(
            &fixture.app,
            "PUT",
            "/api/vscode/user-settings",
            Some(&expected),
            "{}\n",
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(conflict["error"], "file_changed");
        assert_eq!(
            std::fs::read_to_string(fixture.settings_file()).unwrap(),
            "{\"acme.ui.size\": 12}\n"
        );
    }
}
