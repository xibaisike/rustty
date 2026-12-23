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
//!
//! When ttyx's VS Code server is running and the facade extension is
//! installed, the reserved `vscode` entry is prepended
//! (add-vscode-language-facade task 5.2; design decision 5). Its language map
//! is built here from the installed extensions' manifests, so the entry only
//! claims file types some extension actually serves; an empty map omits the
//! entry, because the browser's catalog parser rejects an empty one.

use axum::{extract::State, Json};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::config::Config;
use crate::lsp::registry::LspServerInfo;
use crate::lsp::toolchain::augmented_path;
use crate::lsp::LspRegistry;
use crate::vscode::{Manager, ServerState, Status};

/// The reserved entry's id; a registry preset may never claim a file for it.
const VSCODE_ID: &str = "vscode";
/// Display name of the reserved entry in the settings UI.
const VSCODE_NAME: &str = "VS Code extensions";
/// The facade extension's id. Without it the backend serves nothing, so the
/// entry is not offered.
const FACADE_ID: &str = "ttyx.language-facade";
/// Bound on one extension manifest read from the extensions directory.
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;

/// The `GET /api/lsp/servers` body.
#[derive(Debug, Serialize)]
pub struct ServersResponse {
    pub servers: Vec<LspServerInfo>,
}

/// Catalog + detection. `lsp_detect_path` is the test-only PATH seam
/// (mirroring `editor_path`); production uses the server's real `PATH`
/// extended with the toolchain directories, so a desktop-launched server
/// still finds `rust-analyzer`.
pub async fn list_servers(
    State(config): State<Arc<Config>>,
    State(lsp): State<Arc<LspRegistry>>,
    State(vscode): State<Arc<Manager>>,
) -> Json<ServersResponse> {
    let detect_path = match &config.lsp_detect_path {
        Some(path) => path.clone(),
        None => augmented_path(std::env::var_os("PATH").as_deref()),
    };
    let mut servers = Vec::new();
    if let Some(entry) = vscode_entry(&vscode.status()).await {
        servers.push(entry);
    }
    servers.extend(lsp.public_list(Some(&detect_path)));
    Json(ServersResponse { servers })
}

/// The reserved entry, or `None` when the backend cannot serve a session: the
/// VS Code server is not running, the facade is not installed, or no installed
/// extension contributes a language.
async fn vscode_entry(status: &Status) -> Option<LspServerInfo> {
    if status.state != ServerState::Running {
        return None;
    }
    let installed = installed_manifests(&status.extensions_dir).await;
    let facade = installed.iter().find(|(_, manifest)| {
        extension_id(manifest).is_some_and(|id| id.eq_ignore_ascii_case(FACADE_ID))
    })?;
    let mut languages = BTreeMap::new();
    for (_, manifest) in &installed {
        claim_languages(manifest, &mut languages);
    }
    if languages.is_empty() {
        return None;
    }
    Some(LspServerInfo {
        id: VSCODE_ID.to_string(),
        name: VSCODE_NAME.to_string(),
        languages,
        initialization_options: None,
        install: None,
        // The backend is available: report where its facade was found.
        detected: Some(facade.0.to_string_lossy().into_owned()),
    })
}

/// Every installed extension's directory and manifest, in directory order —
/// the order that decides which extension wins a contested file type. An
/// unreadable or unparsable manifest is skipped, never fatal.
async fn installed_manifests(extensions_dir: &Path) -> Vec<(PathBuf, Value)> {
    let Ok(mut entries) = tokio::fs::read_dir(extensions_dir).await else {
        return Vec::new();
    };
    let mut directories = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        if entry
            .file_type()
            .await
            .map(|kind| kind.is_dir())
            .unwrap_or(false)
        {
            directories.push(entry.path());
        }
    }
    directories.sort();
    let mut installed = Vec::new();
    for directory in directories {
        if let Some(manifest) = read_manifest(&directory.join("package.json")).await {
            installed.push((directory, manifest));
        }
    }
    installed
}

async fn read_manifest(path: &Path) -> Option<Value> {
    let metadata = tokio::fs::metadata(path).await.ok()?;
    if !metadata.is_file() || metadata.len() > MAX_MANIFEST_BYTES {
        return None;
    }
    serde_json::from_str(&tokio::fs::read_to_string(path).await.ok()?).ok()
}

fn extension_id(manifest: &Value) -> Option<String> {
    let publisher = manifest.get("publisher")?.as_str()?;
    let name = manifest.get("name")?.as_str()?;
    Some(format!("{publisher}.{name}"))
}

/// Claim every file extension and filename a manifest's contributed languages
/// declare, keeping the first claim on a contested key.
fn claim_languages(manifest: &Value, languages: &mut BTreeMap<String, String>) {
    let Some(contributed) = manifest
        .pointer("/contributes/languages")
        .and_then(Value::as_array)
    else {
        return;
    };
    for language in contributed {
        let Some(id) = language
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        else {
            continue;
        };
        for field in ["extensions", "filenames"] {
            let Some(keys) = language.get(field).and_then(Value::as_array) else {
                continue;
            };
            for key in keys.iter().filter_map(Value::as_str) {
                let key = key.trim_start_matches('.');
                if key.is_empty() {
                    continue;
                }
                languages
                    .entry(key.to_string())
                    .or_insert_with(|| id.to_string());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::build_app;
    use crate::config::Config;
    use crate::vscode::{Manager, ServerState, Status};
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use axum::Router;
    use serde_json::{json, Value};
    use std::path::{Path, PathBuf};
    use std::sync::Arc;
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
        let (app, dir, token) =
            catalog_app(Some(catalog_entries()), None, Some("user:pass"), "/mounted").await;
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
        assert!(error.to_string().contains("invalid lsp config"), "{error}");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    // --- the reserved `vscode` entry (add-vscode-language-facade task 5.2) --

    /// A server whose VS Code manager is frozen on `status`, so the catalog
    /// route sees a backend state without a supervisor.
    async fn vscode_app(lsp: Option<Value>, status: Status) -> (Router, PathBuf, Option<String>) {
        let dir = temp_dir("vscode-app");
        let mut config = Config::test_default();
        if let Some(lsp) = lsp {
            config.lsp_config = Some(write_lsp_document(&dir, lsp).await);
        }
        let token = config.encoded_credential();
        let app = crate::build_app_with_manager(config, Arc::new(Manager::stub(status)))
            .await
            .expect("app builds");
        (app, dir, token)
    }

    fn backend(state: ServerState, extensions_dir: &Path) -> Status {
        Status {
            configured: true,
            state,
            pid: Some(1),
            base_url: Some("http://127.0.0.1:1".into()),
            relay_address: Some("127.0.0.1:2".into()),
            pipe_address: None,
            restarts: 0,
            last_error: None,
            extensions_dir: extensions_dir.to_path_buf(),
            builtin_extensions_dir: None,
            vsix_dir: None,
            install_results: Vec::new(),
            browser_extension_host: false,
            gallery_url: crate::config::DEFAULT_GALLERY_URL.to_string(),
        }
    }

    async fn write_extension(extensions_dir: &Path, directory: &str, manifest: Value) {
        let path = extensions_dir.join(directory);
        tokio::fs::create_dir_all(&path).await.unwrap();
        tokio::fs::write(path.join("package.json"), manifest.to_string())
            .await
            .unwrap();
    }

    async fn write_facade(extensions_dir: &Path) {
        write_extension(
            extensions_dir,
            "ttyx.language-facade-1.103.0",
            json!({ "publisher": "ttyx", "name": "language-facade", "version": "1.103.0" }),
        )
        .await;
    }

    async fn catalog(app: &Router) -> (StatusCode, Value, String) {
        let request = Request::builder()
            .uri("/api/lsp/servers")
            .body(Body::empty())
            .unwrap();
        json_response(app, request).await
    }

    /// Task 5.2: the entry is listed first, its language map comes from the
    /// installed extensions' manifests (extensions and filenames), a contested
    /// file type goes to the directory that sorts first, an unreadable
    /// manifest is skipped, and the registry presets follow unchanged.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_reserved_entry_is_first_and_maps_installed_extension_languages() {
        let dir = temp_dir("manifests");
        let extensions = dir.join("extensions");
        write_extension(
            &extensions,
            "aaa.claimant-1.0.0",
            json!({
                "publisher": "aaa",
                "name": "claimant",
                "contributes": { "languages": [{ "id": "claimant-rust", "extensions": [".rs"] }] }
            }),
        )
        .await;
        write_extension(
            &extensions,
            "rust-lang.rust-analyzer-0.3.2836",
            json!({
                "publisher": "rust-lang",
                "name": "rust-analyzer",
                "contributes": {
                    "languages": [{
                        "id": "rust",
                        "extensions": [".rs", ".rlib"],
                        "filenames": ["Cargo.lock"]
                    }]
                }
            }),
        )
        .await;
        write_facade(&extensions).await;
        // An unparsable manifest never breaks the entry.
        tokio::fs::create_dir_all(extensions.join("broken.extension-1.0.0"))
            .await
            .unwrap();
        tokio::fs::write(
            extensions.join("broken.extension-1.0.0/package.json"),
            "{ not json",
        )
        .await
        .unwrap();

        let (app, config_dir, _) = vscode_app(
            Some(catalog_entries()),
            backend(ServerState::Running, &extensions),
        )
        .await;
        let (status, json, text) = catalog(&app).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let servers = json["servers"].as_array().expect("servers array");
        assert_eq!(servers.len(), 3, "{text}");

        let entry = &servers[0];
        assert_eq!(entry["id"], "vscode", "{text}");
        assert_eq!(entry["name"], "VS Code extensions");
        // `aaa.claimant-1.0.0` sorts first, so it keeps `.rs`.
        assert_eq!(entry["languages"]["rs"], "claimant-rust", "{text}");
        assert_eq!(entry["languages"]["rlib"], "rust");
        assert_eq!(entry["languages"]["Cargo.lock"], "rust");
        assert!(entry["initializationOptions"].is_null(), "{text}");
        assert!(entry["install"].is_null(), "{text}");
        assert_eq!(
            entry["detected"],
            extensions
                .join("ttyx.language-facade-1.103.0")
                .to_string_lossy()
                .as_ref()
        );

        // The registry presets follow, in their own order.
        assert_eq!(servers[1]["id"], "found");
        assert_eq!(servers[2]["id"], "missing");

        let _ = tokio::fs::remove_dir_all(&config_dir).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.2: the entry is omitted while the VS Code server is not
    /// running, whatever the extensions directory holds.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_reserved_entry_is_omitted_while_the_server_is_not_running() {
        let dir = temp_dir("not-running");
        let extensions = dir.join("extensions");
        write_facade(&extensions).await;
        write_extension(
            &extensions,
            "rust-lang.rust-analyzer-0.3.2836",
            json!({
                "publisher": "rust-lang",
                "name": "rust-analyzer",
                "contributes": { "languages": [{ "id": "rust", "extensions": [".rs"] }] }
            }),
        )
        .await;

        for state in [
            ServerState::NotConfigured,
            ServerState::Starting,
            ServerState::Failed,
        ] {
            let (app, config_dir, _) =
                vscode_app(Some(catalog_entries()), backend(state, &extensions)).await;
            let (_, json, text) = catalog(&app).await;
            let servers = json["servers"].as_array().expect("servers array");
            assert_eq!(servers.len(), 2, "{state:?}: {text}");
            assert!(
                servers.iter().all(|entry| entry["id"] != "vscode"),
                "{state:?}: {text}"
            );
            let _ = tokio::fs::remove_dir_all(&config_dir).await;
        }

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.2: a running backend without the facade extension serves
    /// nothing, so the entry is omitted.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_reserved_entry_is_omitted_without_the_facade_extension() {
        let dir = temp_dir("no-facade");
        let extensions = dir.join("extensions");
        write_extension(
            &extensions,
            "rust-lang.rust-analyzer-0.3.2836",
            json!({
                "publisher": "rust-lang",
                "name": "rust-analyzer",
                "contributes": { "languages": [{ "id": "rust", "extensions": [".rs"] }] }
            }),
        )
        .await;

        let (app, config_dir, _) = vscode_app(
            Some(catalog_entries()),
            backend(ServerState::Running, &extensions),
        )
        .await;
        let (_, json, text) = catalog(&app).await;
        let servers = json["servers"].as_array().expect("servers array");
        assert_eq!(servers.len(), 2, "{text}");
        assert!(
            servers.iter().all(|entry| entry["id"] != "vscode"),
            "{text}"
        );

        let _ = tokio::fs::remove_dir_all(&config_dir).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.2: an empty language map is omitted — the browser's catalog
    /// parser rejects an entry that claims nothing.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_reserved_entry_is_omitted_when_no_extension_contributes_a_language() {
        let dir = temp_dir("no-languages");
        let extensions = dir.join("extensions");
        write_facade(&extensions).await;
        write_extension(
            &extensions,
            "some.theme-1.0.0",
            json!({ "publisher": "some", "name": "theme", "contributes": { "themes": [] } }),
        )
        .await;

        let (app, config_dir, _) = vscode_app(
            Some(catalog_entries()),
            backend(ServerState::Running, &extensions),
        )
        .await;
        let (_, json, text) = catalog(&app).await;
        let servers = json["servers"].as_array().expect("servers array");
        assert_eq!(servers.len(), 2, "{text}");
        assert!(
            servers.iter().all(|entry| entry["id"] != "vscode"),
            "{text}"
        );

        let _ = tokio::fs::remove_dir_all(&config_dir).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Registry-only behavior is unchanged": a server without a VS Code
    /// backend answers exactly the registry catalog.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_server_without_a_backend_answers_only_the_registry() {
        let dir = temp_dir("registry-only");
        let extensions = dir.join("extensions");
        write_facade(&extensions).await;
        let (app, config_dir, _) = vscode_app(
            Some(catalog_entries()),
            backend(ServerState::NotConfigured, &extensions),
        )
        .await;
        let (_, json, text) = catalog(&app).await;
        let servers = json["servers"].as_array().expect("servers array");
        assert_eq!(servers.len(), 2, "{text}");
        assert_eq!(servers[0]["id"], "found");
        assert_eq!(servers[1]["id"], "missing");

        let _ = tokio::fs::remove_dir_all(&config_dir).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
