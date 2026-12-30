use super::{builtin_extensions_dir, process, worker_package, BUILTIN_ROOT, GLOBAL_ROOT};
use crate::{AppState, Config};
use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use std::path::{Path as FsPath, PathBuf};

/// The shipped worker bundle, relative to the runtime package root.
const WORKER_BUNDLE: &str = "out/vs/workbench/api/worker/extensionHostWorkerMain.js";

/// The worker bundle's localized messages, which it looks up by numeric id
/// while it evaluates.
const NLS_MESSAGES: &str = "out/nls.messages.json";

/// One file of one installed extension, addressed as
/// `<root marker>/<extension directory>/<path>`. The directory is served only
/// when it is an installed extension — a directory directly under the named
/// root with a readable `package.json` — so the route is not a general file
/// server. The resolved path must stay inside the canonical root, which
/// refuses traversal and symbolic links that leave it.
pub(crate) async fn extension_resource(
    State(state): State<AppState>,
    Path(path): Path<String>,
) -> Response {
    let Some((root, rest)) = root_of(&state.config, &path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(root) = tokio::fs::canonicalize(root).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut segments = rest.splitn(2, '/');
    let directory = segments.next().unwrap_or_default();
    let tail = segments.next().unwrap_or_default();
    let Ok(extension) = installed_extension(&root, directory).await else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(resolved) = tokio::fs::canonicalize(extension.join(tail)).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !resolved.starts_with(&root) || !resolved.starts_with(&extension) {
        return StatusCode::FORBIDDEN.into_response();
    }
    serve(resolved).await
}

/// The root a resource path names and the path beneath it. A path that names
/// no marker is addressed under the operator-installed extensions, which is
/// where the route was keyed before the built-in root was admitted.
fn root_of<'a>(config: &Config, path: &'a str) -> Option<(PathBuf, &'a str)> {
    let (marker, rest) = path.split_once('/').unwrap_or((path, ""));
    match marker {
        GLOBAL_ROOT => Some((config.vscode_extensions_dir(), rest)),
        BUILTIN_ROOT => builtin_extensions_dir(config).map(|root| (root, rest)),
        _ => Some((config.vscode_extensions_dir(), path)),
    }
}

/// The worker bundle the web-worker kind runs, served from the configured VS
/// Code package.
pub(crate) async fn worker_bundle(State(state): State<AppState>) -> Response {
    runtime_file(&state, WORKER_BUNDLE).await
}

/// The localized message table the worker bundle reads while it evaluates.
pub(crate) async fn nls_messages(State(state): State<AppState>) -> Response {
    runtime_file(&state, NLS_MESSAGES).await
}

async fn runtime_file(state: &AppState, relative: &str) -> Response {
    let Ok(Some(launcher)) = state.config.vscode_launcher() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    serve(worker_package(process::working_directory(&launcher)).join(relative)).await
}

/// The canonical path of an installed extension directory, or the refusal the
/// route answers with.
async fn installed_extension(root: &FsPath, directory: &str) -> Result<PathBuf, StatusCode> {
    if directory.is_empty() {
        return Err(StatusCode::FORBIDDEN);
    }
    let candidate = tokio::fs::canonicalize(root.join(directory))
        .await
        .map_err(|_| StatusCode::FORBIDDEN)?;
    if !candidate.starts_with(root) {
        return Err(StatusCode::FORBIDDEN);
    }
    let manifest = tokio::fs::metadata(candidate.join("package.json"))
        .await
        .map_err(|_| StatusCode::FORBIDDEN)?;
    if !manifest.is_file() {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(candidate)
}

/// Extension code is per-session content under an authenticated surface, so it
/// is never cached by a shared cache.
async fn serve(path: PathBuf) -> Response {
    match tokio::fs::read(&path).await {
        Ok(content) => (
            [
                (
                    header::CONTENT_TYPE,
                    mime_guess::from_path(&path)
                        .first_or_octet_stream()
                        .to_string(),
                ),
                (header::CACHE_CONTROL, "private".to_string()),
            ],
            content,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        vscode::{Manager, ServerState, Status, WORKER_PACKAGE},
        Config,
    };
    use axum::{
        body::Body,
        http::{Method, Request},
        Router,
    };
    use std::sync::Arc;
    use tower::ServiceExt;

    struct Fixture {
        root: PathBuf,
        extensions: PathBuf,
        builtins: PathBuf,
        config: Config,
    }

    impl Fixture {
        async fn new() -> Self {
            let root = std::env::temp_dir().join(format!(
                "ttyx-ext-resources-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let extensions = root.join("extensions");
            tokio::fs::create_dir_all(&extensions).await.unwrap();
            tokio::fs::create_dir_all(root.join("outside"))
                .await
                .unwrap();
            tokio::fs::write(root.join("outside/secret.txt"), "outside")
                .await
                .unwrap();
            tokio::fs::create_dir_all(extensions.join("installed.extension-1.0.0/out"))
                .await
                .unwrap();
            tokio::fs::write(
                extensions.join("installed.extension-1.0.0/package.json"),
                r#"{"publisher":"installed","name":"extension","version":"1.0.0"}"#,
            )
            .await
            .unwrap();
            tokio::fs::write(
                extensions.join("installed.extension-1.0.0/out/main.js"),
                "module.exports = 1;",
            )
            .await
            .unwrap();
            tokio::fs::create_dir_all(extensions.join("not-an-extension"))
                .await
                .unwrap();
            tokio::fs::write(
                extensions.join("not-an-extension/secret.txt"),
                "not installed",
            )
            .await
            .unwrap();
            #[cfg(unix)]
            tokio::fs::symlink(
                root.join("outside/secret.txt"),
                extensions.join("installed.extension-1.0.0/escape.txt"),
            )
            .await
            .unwrap();

            // The runtime package the launcher sits in, with the built-in
            // extensions the worker package carries.
            let package = root.join("vscode");
            let builtins = package.join(WORKER_PACKAGE).join("extensions");
            tokio::fs::create_dir_all(builtins.join("builtin.extension-1.0.0/out"))
                .await
                .unwrap();
            tokio::fs::write(
                builtins.join("builtin.extension-1.0.0/package.json"),
                r#"{"publisher":"builtin","name":"extension","version":"1.0.0"}"#,
            )
            .await
            .unwrap();
            tokio::fs::write(
                builtins.join("builtin.extension-1.0.0/out/main.js"),
                "module.exports = 2;",
            )
            .await
            .unwrap();
            tokio::fs::create_dir_all(&package).await.unwrap();
            tokio::fs::write(package.join("server.mjs"), "launcher")
                .await
                .unwrap();

            let mut config = Config::test_default();
            config.vscode_extensions_dir = Some(extensions.clone());
            config.vscode_server = Some(root.clone());
            config.credential = Some("user:pass".into());
            config.browser_extension_host = true;
            Self {
                root,
                extensions,
                builtins,
                config,
            }
        }

        async fn app(&self) -> Router {
            let status = Status {
                configured: false,
                state: ServerState::NotConfigured,
                pid: None,
                base_url: None,
                relay_address: None,
                pipe_address: None,
                restarts: 0,
                last_error: None,
                extensions_dir: self.extensions.clone(),
                builtin_extensions_dir: Some(self.builtins.clone()),
                vsix_dir: None,
                install_results: Vec::new(),
                browser_extension_host: self.config.browser_extension_host,
                gallery_url: crate::config::DEFAULT_GALLERY_URL.to_string(),
            };
            crate::build_app_with_manager(self.config.clone(), Arc::new(Manager::stub(status)))
                .await
                .unwrap()
        }

        fn token(&self) -> String {
            self.config.encoded_credential().unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    async fn get(app: &Router, uri: &str, auth: Option<&str>) -> (StatusCode, Vec<u8>, String) {
        call(app, Method::GET, uri, auth).await
    }

    async fn call(
        app: &Router,
        method: Method,
        uri: &str,
        auth: Option<&str>,
    ) -> (StatusCode, Vec<u8>, String) {
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .header("host", "localhost:7681");
        if let Some(auth) = auth {
            request = request.header("authorization", format!("Basic {auth}"));
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let cache = response
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string();
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec();
        (status, bytes, cache)
    }

    #[tokio::test]
    async fn an_installed_extension_file_is_served_privately() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let (status, body, cache) = get(
            &app,
            "/api/vscode/ext/installed.extension-1.0.0/out/main.js",
            Some(&fixture.token()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, b"module.exports = 1;");
        assert_eq!(cache, "private");
    }

    #[tokio::test]
    async fn a_marked_path_is_served_from_the_root_it_names() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let token = fixture.token();
        for (uri, expected) in [
            (
                "/api/vscode/ext/$GLOBAL/installed.extension-1.0.0/out/main.js",
                &b"module.exports = 1;"[..],
            ),
            (
                "/api/vscode/ext/$BUILTIN/builtin.extension-1.0.0/out/main.js",
                &b"module.exports = 2;"[..],
            ),
        ] {
            let (status, body, cache) = get(&app, uri, Some(&token)).await;
            assert_eq!(status, StatusCode::OK, "{uri}");
            assert_eq!(body, expected, "{uri}");
            assert_eq!(cache, "private");
        }
    }

    #[tokio::test]
    async fn a_marked_path_stays_inside_the_root_it_names() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let token = fixture.token();
        for uri in [
            "/api/vscode/ext/$GLOBAL/../outside/secret.txt",
            "/api/vscode/ext/$BUILTIN/../../outside/secret.txt",
            "/api/vscode/ext/$GLOBAL/builtin.extension-1.0.0/out/main.js",
            "/api/vscode/ext/$BUILTIN/installed.extension-1.0.0/out/main.js",
        ] {
            let (status, body, _) = get(&app, uri, Some(&token)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{uri}");
            assert!(body.is_empty(), "{uri}");
        }
    }

    #[tokio::test]
    async fn traversal_a_symlink_escape_and_a_non_installed_directory_are_refused() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let token = fixture.token();
        for uri in [
            "/api/vscode/ext/installed.extension-1.0.0/../../outside/secret.txt",
            "/api/vscode/ext/installed.extension-1.0.0/%2e%2e/%2e%2e/outside/secret.txt",
            "/api/vscode/ext/installed.extension-1.0.0/escape.txt",
            "/api/vscode/ext/not-an-extension/secret.txt",
            "/api/vscode/ext/not-an-extension/../outside/secret.txt",
        ] {
            let (status, body, _) = get(&app, uri, Some(&token)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{uri}");
            assert!(body.is_empty(), "{uri}");
        }
    }

    #[tokio::test]
    async fn an_unauthenticated_resource_request_is_refused() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        for uri in [
            "/api/vscode/ext/installed.extension-1.0.0/out/main.js",
            "/api/vscode/ext-host/extensionHostWorkerMain.js",
            "/api/vscode/ext-host/nls.messages.json",
        ] {
            assert_eq!(
                get(&app, uri, None).await.0,
                StatusCode::UNAUTHORIZED,
                "{uri}"
            );
            assert_eq!(
                get(&app, uri, Some("wrong")).await.0,
                StatusCode::UNAUTHORIZED,
                "{uri}"
            );
        }
    }

    #[tokio::test]
    async fn an_extension_file_is_served_without_the_browser_extension_host_opt_in() {
        let mut fixture = Fixture::new().await;
        fixture.config.browser_extension_host = false;
        let app = fixture.app().await;
        let (status, body, cache) = get(
            &app,
            "/api/vscode/ext/installed.extension-1.0.0/out/main.js",
            Some(&fixture.token()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, b"module.exports = 1;");
        assert_eq!(cache, "private");
    }

    #[tokio::test]
    async fn the_inventory_and_sync_routes_still_answer_next_to_the_resource_route() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let token = fixture.token();
        for (method, uri) in [
            (Method::GET, "/api/vscode/extensions"),
            (Method::POST, "/api/vscode/extensions/sync"),
        ] {
            let (status, body, _) = call(&app, method, uri, Some(&token)).await;
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{uri}");
            assert!(
                String::from_utf8_lossy(&body).contains("vscode_not_configured"),
                "{uri}: {}",
                String::from_utf8_lossy(&body)
            );
        }
    }

    #[tokio::test]
    async fn the_worker_bundle_and_nls_messages_are_served_from_the_configured_package() {
        let mut fixture = Fixture::new().await;
        let package = fixture.root.join("vscode");
        let worker = package.join(WORKER_PACKAGE);
        let bundle = worker.join("out/vs/workbench/api/worker");
        tokio::fs::create_dir_all(&bundle).await.unwrap();
        tokio::fs::write(bundle.join("extensionHostWorkerMain.js"), "worker")
            .await
            .unwrap();
        tokio::fs::write(worker.join(NLS_MESSAGES), r#"["message"]"#)
            .await
            .unwrap();
        tokio::fs::create_dir_all(package.join("server"))
            .await
            .unwrap();
        tokio::fs::write(package.join("server/server.mjs"), "launcher")
            .await
            .unwrap();
        fixture.config.vscode_server = Some(package.join("server/server.mjs"));
        let app = fixture.app().await;
        let token = fixture.token();
        let (status, body, cache) = get(
            &app,
            "/api/vscode/ext-host/extensionHostWorkerMain.js",
            Some(&token),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, b"worker");
        assert_eq!(cache, "private");
        let (status, body, cache) =
            get(&app, "/api/vscode/ext-host/nls.messages.json", Some(&token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, br#"["message"]"#);
        assert_eq!(cache, "private");
    }
}
