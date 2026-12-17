use super::{process, WORKER_PACKAGE};
use crate::AppState;
use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use std::path::{Path as FsPath, PathBuf};

/// The shipped worker bundle, relative to the runtime package root.
const WORKER_BUNDLE: &str = "out/vs/workbench/api/worker/extensionHostWorkerMain.js";

/// One file of one installed extension, addressed as
/// `<extensions dir>/<extension directory>/<path>`. The directory is served
/// only when it is an installed extension — a directory directly under the
/// configured extensions directory with a readable `package.json` — so the
/// route is not a general file server. The resolved path must stay inside the
/// canonical extensions directory, which refuses traversal and symbolic links
/// that leave it.
pub(crate) async fn extension_resource(
    State(state): State<AppState>,
    Path(path): Path<String>,
) -> Response {
    let Ok(root) = tokio::fs::canonicalize(state.config.vscode_extensions_dir()).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut segments = path.splitn(2, '/');
    let directory = segments.next().unwrap_or_default();
    let rest = segments.next().unwrap_or_default();
    let Ok(extension) = installed_extension(&root, directory).await else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(resolved) = tokio::fs::canonicalize(extension.join(rest)).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !resolved.starts_with(&root) || !resolved.starts_with(&extension) {
        return StatusCode::FORBIDDEN.into_response();
    }
    serve(resolved).await
}

/// The worker bundle the web-worker kind runs, served from the configured VS
/// Code package.
pub(crate) async fn worker_bundle(State(state): State<AppState>) -> Response {
    let Ok(Some(launcher)) = state.config.vscode_launcher() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    serve(
        process::working_directory(&launcher)
            .join(WORKER_PACKAGE)
            .join(WORKER_BUNDLE),
    )
    .await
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
        vscode::{Manager, ServerState, Status},
        Config,
    };
    use axum::{body::Body, http::Request, Router};
    use std::sync::Arc;
    use tower::ServiceExt;

    struct Fixture {
        root: PathBuf,
        extensions: PathBuf,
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

            let mut config = Config::test_default();
            config.vscode_extensions_dir = Some(extensions.clone());
            config.credential = Some("user:pass".into());
            config.browser_extension_host = true;
            Self {
                root,
                extensions,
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
                vsix_dir: None,
                install_results: Vec::new(),
                browser_extension_host: self.config.browser_extension_host,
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
        let mut request = Request::builder().uri(uri).header("host", "localhost:7681");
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
            "/ext/installed.extension-1.0.0/out/main.js",
            Some(&fixture.token()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, b"module.exports = 1;");
        assert_eq!(cache, "private");
    }

    #[tokio::test]
    async fn traversal_a_symlink_escape_and_a_non_installed_directory_are_refused() {
        let fixture = Fixture::new().await;
        let app = fixture.app().await;
        let token = fixture.token();
        for uri in [
            "/ext/installed.extension-1.0.0/../../outside/secret.txt",
            "/ext/installed.extension-1.0.0/%2e%2e/%2e%2e/outside/secret.txt",
            "/ext/installed.extension-1.0.0/escape.txt",
            "/ext/not-an-extension/secret.txt",
            "/ext/not-an-extension/../outside/secret.txt",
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
            "/ext/installed.extension-1.0.0/out/main.js",
            "/ext-host/extensionHostWorkerMain.js",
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
    async fn nothing_is_served_without_the_browser_extension_host_opt_in() {
        let mut fixture = Fixture::new().await;
        fixture.config.browser_extension_host = false;
        let app = fixture.app().await;
        let (status, body, _) = get(
            &app,
            "/ext/installed.extension-1.0.0/out/main.js",
            Some(&fixture.token()),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn the_worker_bundle_is_served_from_the_configured_package() {
        let mut fixture = Fixture::new().await;
        let package = fixture.root.join("vscode");
        let bundle = package
            .join(WORKER_PACKAGE)
            .join("out/vs/workbench/api/worker");
        tokio::fs::create_dir_all(&bundle).await.unwrap();
        tokio::fs::write(bundle.join("extensionHostWorkerMain.js"), "worker")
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
        let (status, body, cache) = get(
            &app,
            "/ext-host/extensionHostWorkerMain.js",
            Some(&fixture.token()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, b"worker");
        assert_eq!(cache, "private");
    }
}
