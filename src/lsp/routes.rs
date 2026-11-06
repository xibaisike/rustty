//! `GET /api/lsp/servers` — the browser's catalog view of the server-side LSP
//! registry (add-lsp-editor-integration task 2.1; spec "Catalog and PATH
//! detection endpoint", design D8/D10).
//!
//! Mounted unconditionally behind the shared auth middleware in
//! `crate::app_router`: without `--lsp-config` the registry is empty and this
//! route still answers `{"servers":[]}` (design Migration Plan). One request
//! performs the PATH detection for every preset — one `locate_in_path`
//! stat-walk each, cheap at the request frequencies involved (app start,
//! settings open) — and serializes the secret-free projection only: `env`
//! values and `max_memory_mb` have no wire representation at all.

use axum::{extract::State, Json};
use serde::Serialize;
use std::sync::Arc;

use crate::config::Config;
use crate::lsp::registry::LspServerInfo;
use crate::lsp::LspRegistry;

/// The `GET /api/lsp/servers` body.
#[derive(Debug, Serialize)]
pub struct ServersResponse {
    pub servers: Vec<LspServerInfo>,
}

/// Catalog + detection. `lsp_detect_path` is the test-only PATH seam
/// (mirroring `editor_path`); production uses the server's real `PATH`.
pub async fn list_servers(
    State(config): State<Arc<Config>>,
    State(lsp): State<Arc<LspRegistry>>,
) -> Json<ServersResponse> {
    let detect_path = config
        .lsp_detect_path
        .clone()
        .or_else(|| std::env::var_os("PATH"));
    Json(ServersResponse {
        servers: lsp.public_list(detect_path.as_deref()),
    })
}

#[cfg(test)]
mod tests {
    use crate::build_app;
    use crate::config::Config;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use axum::Router;
    use serde_json::{json, Value};
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tower::util::ServiceExt;

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-lsp-catalog-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn write_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"#!/bin/sh\n").unwrap();
        let mut permissions = std::fs::metadata(path).unwrap().permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(path, permissions).unwrap();
    }

    async fn write_lsp_document(dir: &Path, lsp: Value) -> PathBuf {
        let path = dir.join("config.json");
        tokio::fs::write(
            &path,
            json!({ "env": [], "args": [], "lsp": lsp }).to_string(),
        )
        .await
        .unwrap();
        path
    }

    async fn json_response(app: &Router, request: Request<Body>) -> (StatusCode, Value, String) {
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let text = String::from_utf8(body.to_vec()).unwrap();
        let json = serde_json::from_str(&text).unwrap_or(Value::Null);
        (status, json, text)
    }

    fn authed(request: Request<Body>, token: Option<&str>) -> Request<Body> {
        match token {
            Some(token) => {
                let (mut parts, body) = request.into_parts();
                parts.headers.insert(
                    header::AUTHORIZATION,
                    format!("Basic {token}").parse().unwrap(),
                );
                Request::from_parts(parts, body)
            }
            None => request,
        }
    }

    /// Build a full server (clap config -> registry load -> router -> auth)
    /// with a controlled `PATH` (the `lsp_detect_path` seam), so detection
    /// results never depend on the test machine's real PATH.
    async fn catalog_app(
        lsp: Option<Value>,
        detect_path: Option<PathBuf>,
        credential: Option<&str>,
        base_path: &str,
    ) -> (Router, PathBuf, Option<String>) {
        let dir = temp_dir("app");
        let mut config = Config::test_default();
        config.credential = credential.map(str::to_string);
        config.base_path = base_path.to_string();
        config.lsp_detect_path = detect_path.map(PathBuf::into_os_string);
        if let Some(lsp) = lsp {
            config.lsp_config = Some(write_lsp_document(&dir, lsp).await);
        }
        let token = config.encoded_credential();
        let app = build_app(config).await.expect("app builds");
        (app, dir, token)
    }

    fn catalog_entries() -> Value {
        json!({
            "found": {
                "name": "Found Server",
                "cmd": "found-ls",
                "args": ["--stdio"],
                "languages": { "rs": "rust", "toml": "toml" },
                "root_markers": ["Cargo.toml"],
                "initialization_options": { "slim": true },
                "install": {
                    "command": "install found-ls",
                    "docs_url": "https://example.test/found"
                },
                "env": { "FOUND_TOKEN": "${secret:TTYX_LSP_CATALOG_SECRET}" },
                "max_memory_mb": 2048
            },
            "missing": {
                "cmd": "missing-ls",
                "languages": { "py": "python" }
            }
        })
    }

    /// Task 2.1 headline: batched detection with a controlled PATH, the full
    /// camelCase projection, and no env/memory material anywhere in the
    /// response text (spec "Catalog and PATH detection endpoint").
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn catalog_reports_batched_detection_without_leaking_env_values() {
        let dir = temp_dir("detect");
        let bin = dir.join("bin");
        let found = bin.join("found-ls");
        #[cfg(unix)]
        write_executable(&found);
        #[cfg(not(unix))]
        {
            std::fs::create_dir_all(&bin).unwrap();
            std::fs::write(&found, b"x").unwrap();
        }
        let path_var = std::env::join_paths([bin.as_path()]).unwrap();
        let (app, config_dir, _) = catalog_app(
            Some(catalog_entries()),
            Some(PathBuf::from(path_var)),
            None,
            "",
        )
        .await;

        let request = Request::builder()
            .uri("/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let servers = json["servers"].as_array().expect("servers array");
        assert_eq!(servers.len(), 2);

        let found = servers.iter().find(|entry| entry["id"] == "found").unwrap();
        assert_eq!(found["name"], "Found Server");
        assert_eq!(found["languages"]["rs"], "rust");
        assert_eq!(found["initializationOptions"]["slim"], true);
        assert_eq!(found["install"]["command"], "install found-ls");
        assert_eq!(found["install"]["docsUrl"], "https://example.test/found");
        let detected = found["detected"].as_str().expect("found path");
        assert!(Path::new(detected).is_absolute(), "{detected}");
        assert!(detected.ends_with("found-ls"), "{detected}");

        let missing = servers
            .iter()
            .find(|entry| entry["id"] == "missing")
            .unwrap();
        assert!(missing["detected"].is_null());
        assert_eq!(missing["languages"]["py"], "python");
        // Pinned wire contract: optional blocks are present with `null`.
        assert!(missing.get("install").is_some(), "{missing}");
        assert!(missing["install"].is_null(), "{missing}");
        assert!(missing.get("initializationOptions").is_some(), "{missing}");
        assert!(missing["initializationOptions"].is_null(), "{missing}");

        // Spec "Env values never serialized": neither values, names, secret
        // references nor the server-side memory budget reach the wire.
        for forbidden in [
            "${secret:",
            "TTYX_LSP_CATALOG_SECRET",
            "FOUND_TOKEN",
            "max_memory_mb",
            "maxMemoryMb",
            "2048",
        ] {
            assert!(!text.contains(forbidden), "leaked {forbidden}: {text}");
        }
        // ...and the raw env map is not a key anywhere.
        assert!(!text.contains("\"env\""), "{text}");

        let _ = tokio::fs::remove_dir_all(&config_dir).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Empty-registry semantics (design Migration Plan): no `--lsp-config` at
    /// all still mounts the route behind auth and answers an empty list.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn empty_registry_answers_an_empty_server_list() {
        let (app, dir, _) = catalog_app(None, None, None, "").await;
        let request = Request::builder()
            .uri("/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert!(json["servers"].as_array().unwrap().is_empty());
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Unauthenticated caller rejected" + base-path awareness: exactly
    /// like every other authenticated API route.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn catalog_requires_authentication_and_honors_the_base_path() {
        let (app, dir, token) = catalog_app(
            Some(catalog_entries()),
            None,
            Some("user:pass"),
            "/mounted",
        )
        .await;
        let token = token.as_deref();

        // Unauthenticated: 401 under the mounted path.
        let request = Request::builder()
            .uri("/mounted/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        let (status, _, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Authenticated: 200 with both entries (nothing is installed here).
        let request = Request::builder()
            .uri("/mounted/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let servers = json["servers"].as_array().unwrap();
        assert_eq!(servers.len(), 2);
        assert!(servers.iter().all(|entry| entry["detected"].is_null()));

        // The unmounted path is not a route with a base path configured.
        let request = Request::builder()
            .uri("/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        let (status, _, _) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Invalid file fails startup": a named-but-invalid `--lsp-config`
    /// document fails `build_app` fast instead of silently serving an empty
    /// catalog.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn invalid_lsp_config_fails_startup() {
        let dir = temp_dir("invalid");
        let path = dir.join("config.json");
        tokio::fs::write(&path, r#"{ "lsp": { "bad": { "cmd": "" } } }"#)
            .await
            .unwrap();
        let mut config = Config::test_default();
        config.lsp_config = Some(path);
        let error = build_app(config).await.expect_err("startup rejects");
        assert!(
            error.to_string().contains("invalid lsp config"),
            "{error}"
        );

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
