use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

use crate::{
    editor,
    file_service::FileService,
    matcher::NameMatcher,
    processes::{collect_snapshot, ProcessSnapshot},
    projects::Project,
    session::SessionManager,
    AppState,
};

// Most api handlers only need sessions, so they accept Arc<SessionManager>
// directly (wired with `.with_state(state.sessions.clone())`). `create_session`
// takes the whole AppState: a vim session needs the file service, the
// workspace writability flag, and the session registry.

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(rename = "pageSize")]
    pub page_size: Option<usize>,
    #[serde(rename = "pageNumber")]
    pub page_number: Option<usize>,
    pub name: Option<String>,
}

#[derive(Serialize)]
pub struct ListResponse {
    sessions: Vec<crate::session::SessionInfo>,
    total: usize,
    #[serde(rename = "pageSize")]
    page_size: usize,
    #[serde(rename = "pageNumber")]
    page_number: usize,
}

fn matches_name_filter(name: &str, filter: &str) -> bool {
    if filter.is_empty() {
        return true;
    }

    NameMatcher::new(filter).is_match(name)
}

pub async fn list_sessions(
    State(sessions): State<Arc<SessionManager>>,
    Query(q): Query<ListQuery>,
) -> Json<ListResponse> {
    let page_size = q.page_size.unwrap_or(20).max(1);
    let page_number = q.page_number.unwrap_or(1).max(1);

    let mut all = sessions.list_info_with_projects().await;
    if let Some(ref filter) = q.name {
        all.retain(|s| matches_name_filter(&s.name, filter));
    }
    let total = all.len();
    let skip = (page_number - 1) * page_size;
    let page: Vec<_> = all.into_iter().skip(skip).take(page_size).collect();

    Json(ListResponse {
        sessions: page,
        total,
        page_size,
        page_number,
    })
}

/// All-session process and listener snapshot. Rooted at the retained PTY
/// root PIDs rather than client-supplied PIDs, so no arbitrary host process
/// can be probed. `/proc` traversal runs off the async worker and never
/// under the session map lock.
#[cfg_attr(not(target_os = "linux"), allow(unused_variables))]
pub async fn list_session_processes(
    State(sessions): State<Arc<SessionManager>>,
) -> Json<ProcessSnapshot> {
    let roots = sessions.process_roots();
    let snapshot = tokio::task::spawn_blocking(move || collect_snapshot(&roots))
        .await
        .unwrap_or_else(|_| ProcessSnapshot::unavailable());
    Json(snapshot)
}

#[cfg(test)]
mod tests {
    use super::matches_name_filter;

    #[test]
    fn supports_plain_name_search() {
        assert!(matches_name_filter("api-test-1", "test"));
        assert!(!matches_name_filter("api-test-1", "prod"));
    }

    #[test]
    fn supports_wildcard_name_search() {
        assert!(matches_name_filter("api-test-1", "*test*"));
        assert!(matches_name_filter("api-test-1", "api-*"));
        assert!(matches_name_filter("api-test-1", "a?i-*"));
        assert!(!matches_name_filter("api-test-1", "prod-*"));
    }

    mod create_session_route {
        use crate::agent::AgentManager;
        use crate::config::{Config, EngineRegistry};
        use crate::file_service::FileService;
        use crate::session::SessionManager;
        use crate::AppState;
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use axum::Router;
        use serde_json::{json, Value};
        use std::path::{Path, PathBuf};
        use std::sync::Arc;
        use tower::util::ServiceExt;

        struct Fixture {
            app: Router,
            sessions: Arc<SessionManager>,
            root: PathBuf,
        }

        async fn fixture(writable: bool, with_files: bool) -> Fixture {
            fixture_with(writable, with_files, None).await
        }

        /// A temp directory containing an executable `vim` stub, used as the
        /// server's editor lookup path. No process-global `PATH` mutation:
        /// these tests can run in parallel with everything else.
        async fn fake_vim_dir(tag: &str) -> PathBuf {
            let dir = std::env::temp_dir().join(format!(
                "ttyx-fake-vim-{tag}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            tokio::fs::create_dir_all(&dir).await.unwrap();
            let program = dir.join("vim");
            tokio::fs::write(&program, b"#!/bin/sh\nexit 0\n")
                .await
                .unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = tokio::fs::metadata(&program).await.unwrap().permissions();
                perms.set_mode(0o755);
                tokio::fs::set_permissions(&program, perms).await.unwrap();
            }
            dir
        }

        async fn fixture_with(
            writable: bool,
            with_files: bool,
            editor_path: Option<PathBuf>,
        ) -> Fixture {
            let root = std::env::temp_dir().join(format!(
                "ttyx-create-session-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let _ = tokio::fs::remove_dir_all(&root).await;
            tokio::fs::create_dir_all(root.join("notes")).await.unwrap();
            tokio::fs::write(root.join("notes/today.md"), b"# hi\n")
                .await
                .unwrap();

            let mut config = Config::test_default();
            config.writable = writable;
            config.editor_path = editor_path.map(PathBuf::into_os_string);
            if with_files {
                config.file_root = Some(root.clone());
            }
            let sessions = SessionManager::new(1000, None, None);
            let mut state = AppState {
                snapshot_dir: root.join("snapshots"),
                config: Arc::new(config.clone()),
                captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                    sessions.clone(),
                )),
                sessions,
                hostname: "test".to_string(),
                projects: None,
                theme_catalog: None,
                agents: Arc::new(AgentManager::new(
                    EngineRegistry::from_config_value(&json!({})).unwrap(),
                    root.join("logs"),
                )),
                lsp: Arc::new(crate::lsp::LspRegistry::default()),
                vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                watch_registry: Arc::new(crate::WatchRegistry::new()),
            };
            if with_files {
                state.projects = Some(Arc::new(
                    crate::projects::ProjectRegistry::new(
                        &root,
                        std::path::Path::new("/"),
                        1024 * 1024,
                        1024 * 1024,
                    )
                    .await
                    .unwrap(),
                ));
            }
            Fixture {
                app: crate::app_router(Arc::new(config), state.clone()),
                sessions: state.sessions.clone(),
                root,
            }
        }

        async fn post(app: &Router, body: Value) -> (StatusCode, Value) {
            let request = Request::builder()
                .method("POST")
                .uri("/api/sessions")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            (status, value)
        }

        fn argv_of(fixture: &Fixture, name: &str) -> Option<Vec<String>> {
            fixture
                .sessions
                .with(name, |s| s.spawn_argv.clone())
                .flatten()
        }

        fn strip_read_only(argv: &[String]) -> Vec<String> {
            argv.iter()
                .filter(|arg| arg.as_str() != "-R")
                .cloned()
                .collect()
        }

        async fn cleanup(fixture: Fixture) {
            let _ = tokio::fs::remove_dir_all(&fixture.root).await;
        }

        async fn cleanup_dir(dir: &Path) {
            let _ = tokio::fs::remove_dir_all(dir).await;
        }

        #[tokio::test]
        async fn creates_a_writable_vim_session_without_the_read_only_flag() {
            let vim_dir = fake_vim_dir("writable").await;
            let fixture = fixture_with(true, true, Some(vim_dir.clone())).await;
            let (status, body) = post(
                &fixture.app,
                json!({ "name": "vim-1", "editor": "vim", "path": "notes/today.md" }),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            assert_eq!(body["name"], "vim-1");

            let argv = argv_of(&fixture, "vim-1").expect("vim argv");
            assert_eq!(argv.len(), 2, "{argv:?}");
            assert!(argv[0].ends_with("vim"), "{argv:?}");
            assert_eq!(
                std::fs::canonicalize(&argv[1]).unwrap(),
                std::fs::canonicalize(fixture.root.join("notes/today.md")).unwrap()
            );

            cleanup(fixture).await;
            cleanup_dir(&vim_dir).await;
        }

        #[tokio::test]
        async fn a_read_only_server_passes_the_read_only_flag() {
            let vim_dir = fake_vim_dir("read-only").await;
            let fixture = fixture_with(false, true, Some(vim_dir.clone())).await;
            let (status, body) = post(
                &fixture.app,
                json!({ "name": "vim-ro", "editor": "vim", "path": "notes/today.md" }),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");

            let argv = argv_of(&fixture, "vim-ro").expect("vim argv");
            assert_eq!(argv.len(), 3, "{argv:?}");
            assert_eq!(argv[1], "-R");
            assert_eq!(
                strip_read_only(&argv),
                vec![argv[0].clone(), argv[2].clone()]
            );

            cleanup(fixture).await;
            cleanup_dir(&vim_dir).await;
        }

        #[tokio::test]
        async fn rejects_a_missing_editor_without_creating_a_session() {
            let empty = fake_vim_dir("missing").await;
            tokio::fs::remove_file(empty.join("vim")).await.unwrap();
            let fixture = fixture_with(true, true, Some(empty.clone())).await;
            let (status, body) = post(
                &fixture.app,
                json!({ "name": "vim-none", "editor": "vim", "path": "notes/today.md" }),
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "editor_unavailable");
            assert!(!fixture.sessions.exists("vim-none"));

            cleanup_dir(&empty).await;
            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn a_disabled_file_api_rejects_editor_sessions() {
            let fixture = fixture(true, false).await;
            let (status, body) = post(
                &fixture.app,
                json!({ "name": "vim-off", "editor": "vim", "path": "notes/today.md" }),
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "file_editing_unavailable");
            assert!(!fixture.sessions.exists("vim-off"));
            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn rejects_each_bad_path_with_the_file_api_code() {
            let vim_dir = fake_vim_dir("bad-paths").await;
            let fixture = fixture_with(true, true, Some(vim_dir.clone())).await;
            tokio::fs::create_dir_all(fixture.root.join("notes/dir"))
                .await
                .unwrap();
            tokio::fs::symlink(
                fixture.root.join("notes/today.md"),
                fixture.root.join("notes/link.md"),
            )
            .await
            .unwrap();

            let cases = [
                ("notes/missing.md", StatusCode::NOT_FOUND, "not_found"),
                ("notes/dir", StatusCode::BAD_REQUEST, "path_not_file"),
                ("../escape.md", StatusCode::BAD_REQUEST, "bad_request"),
                ("/etc/passwd", StatusCode::BAD_REQUEST, "bad_request"),
                ("notes/link.md", StatusCode::BAD_REQUEST, "bad_request"),
            ];
            for (index, (path, expected_status, expected_code)) in cases.iter().enumerate() {
                let name = format!("vim-bad-{index}");
                let (status, body) = post(
                    &fixture.app,
                    json!({ "name": name, "editor": "vim", "path": path }),
                )
                .await;
                assert_eq!(status, *expected_status, "{path}: {body}");
                assert_eq!(body["error"], *expected_code, "{path}");
                assert!(!fixture.sessions.exists(&name), "{path}");
            }
            cleanup(fixture).await;
            cleanup_dir(&vim_dir).await;
        }

        #[tokio::test]
        async fn rejects_mismatched_editor_and_path_pairs() {
            let fixture = fixture(true, true).await;
            let cases = [
                (json!({ "name": "a", "editor": "vim" }), "missing_path"),
                (
                    json!({ "name": "b", "path": "notes/today.md" }),
                    "missing_editor",
                ),
                (
                    json!({ "name": "c", "editor": "nano", "path": "notes/today.md" }),
                    "unsupported_editor",
                ),
            ];
            for (body, expected) in cases {
                let (status, response) = post(&fixture.app, body).await;
                assert_eq!(status, StatusCode::BAD_REQUEST, "{expected}");
                assert_eq!(response["error"], expected);
            }
            assert!(!fixture.sessions.exists("a"));
            assert!(!fixture.sessions.exists("b"));
            assert!(!fixture.sessions.exists("c"));
            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn a_plain_session_still_has_no_spawn_argv() {
            let fixture = fixture(true, true).await;
            let (status, _body) = post(&fixture.app, json!({ "name": "plain" })).await;
            assert_eq!(status, StatusCode::CREATED);
            assert_eq!(argv_of(&fixture, "plain"), None);
            // The fixture manager has no spawn cwd: a plain creation seeds no
            // cwd override, exactly as before the field existed.
            let cwd = cwd_of(&fixture, "plain");
            assert_eq!(cwd, None);
            cleanup(fixture).await;
        }

        fn cwd_of(fixture: &Fixture, name: &str) -> Option<String> {
            fixture
                .sessions
                .with(name, |s| s.session_metadata.cwd.clone())
                .flatten()
        }

        #[tokio::test]
        async fn a_session_created_with_cwd_is_seeded_with_the_absolute_directory() {
            let fixture = fixture(true, true).await;
            tokio::fs::create_dir_all(fixture.root.join("work/sub"))
                .await
                .unwrap();
            let (status, body) =
                post(&fixture.app, json!({ "name": "cwd-1", "cwd": "work/sub" })).await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            assert_eq!(body["name"], "cwd-1");

            // The seeded cwd is the canonicalized absolute directory under
            // the workspace root; the shell spawn and the Git enricher key
            // off this value.
            let expected = std::fs::canonicalize(fixture.root.join("work/sub"))
                .unwrap()
                .to_string_lossy()
                .into_owned();
            assert_eq!(cwd_of(&fixture, "cwd-1"), Some(expected));
            // Still a plain shell session — no argv was requested.
            assert_eq!(argv_of(&fixture, "cwd-1"), None);

            cleanup(fixture).await;
        }

        /// Register a project and return its identifier.
        async fn register_project(app: &Router, path: &Path) -> String {
            let request = Request::builder()
                .method("POST")
                .uri("/api/projects")
                .header("content-type", "application/json")
                .body(Body::from(format!("{{\"path\":\"{}\"}}", path.display())))
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::CREATED);
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let value: Value = serde_json::from_slice(&bytes).unwrap();
            value["id"].as_str().unwrap().to_string()
        }

        #[tokio::test]
        async fn a_session_created_in_a_project_uses_that_projects_root() {
            let fixture = fixture(true, true).await;
            let second = std::env::temp_dir().join(format!(
                "ttyx-session-project-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            tokio::fs::create_dir_all(second.join("work"))
                .await
                .unwrap();
            let project = register_project(&fixture.app, &second).await;

            // The working directory is validated against the named project.
            let (status, body) = post(
                &fixture.app,
                json!({ "name": "proj-1", "cwd": "work", "project": project }),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            let expected = std::fs::canonicalize(second.join("work"))
                .unwrap()
                .to_string_lossy()
                .into_owned();
            assert_eq!(cwd_of(&fixture, "proj-1"), Some(expected));
            // The session records the project it was created in.
            assert_eq!(
                fixture.sessions.project_of("proj-1").as_deref(),
                Some(project.as_str())
            );

            // The same working directory does not exist in the default
            // project: the request is refused and leaves no session behind.
            let (status, _body) = post(
                &fixture.app,
                json!({ "name": "proj-2", "cwd": "work", "project": "default" }),
            )
            .await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            assert!(!fixture.sessions.exists("proj-2"));

            // An unknown project is refused as well.
            let (status, _body) = post(
                &fixture.app,
                json!({ "name": "proj-3", "cwd": "work", "project": "nope" }),
            )
            .await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            assert!(!fixture.sessions.exists("proj-3"));

            let _ = tokio::fs::remove_dir_all(&second).await;
            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn cwd_rejections_leave_no_session_behind() {
            let fixture = fixture(true, true).await;
            tokio::fs::write(fixture.root.join("note.md"), b"x")
                .await
                .unwrap();
            tokio::fs::create_dir_all(fixture.root.join("real"))
                .await
                .unwrap();
            tokio::fs::symlink(fixture.root.join("real"), fixture.root.join("link"))
                .await
                .unwrap();

            let cases = [
                ("missing", StatusCode::NOT_FOUND, "not_found"),
                ("real/missing/deep", StatusCode::NOT_FOUND, "not_found"),
                ("note.md", StatusCode::BAD_REQUEST, "path_not_directory"),
                ("../escape", StatusCode::BAD_REQUEST, "bad_request"),
                ("%2e%2e/escape", StatusCode::BAD_REQUEST, "bad_request"),
                ("/etc", StatusCode::BAD_REQUEST, "bad_request"),
                ("link", StatusCode::BAD_REQUEST, "bad_request"),
            ];
            for (index, (cwd, expected_status, expected_code)) in cases.iter().enumerate() {
                let name = format!("cwd-bad-{index}");
                let (status, body) = post(&fixture.app, json!({ "name": name, "cwd": cwd })).await;
                assert_eq!(status, *expected_status, "{cwd}: {body}");
                assert_eq!(body["error"], *expected_code, "{cwd}");
                assert!(!fixture.sessions.exists(&name), "{cwd}");
            }
            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn a_disabled_file_api_rejects_cwd_sessions() {
            let fixture = fixture(true, false).await;
            let (status, body) =
                post(&fixture.app, json!({ "name": "cwd-off", "cwd": "notes" })).await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "file_editing_unavailable");
            assert!(!fixture.sessions.exists("cwd-off"));
            cleanup(fixture).await;
        }
    }

    /// Route-level coverage for `GET /api/sessions`: every listed session
    /// carries the project that owns it — the deepest root containing its
    /// working directory, the project it was created in when it has
    /// reported none, and `null` when neither applies.
    mod list_sessions_route {
        use crate::agent::AgentManager;
        use crate::config::{Config, EngineRegistry};
        use crate::projects::ProjectRegistry;
        use crate::session::SessionManager;
        use crate::AppState;
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use axum::Router;
        use serde_json::{json, Value};
        use std::path::{Path, PathBuf};
        use std::sync::Arc;
        use tower::util::ServiceExt;

        struct Fixture {
            app: Router,
            root: PathBuf,
            outside: PathBuf,
            inner_id: String,
        }

        async fn fixture() -> Fixture {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir()
                .join(format!("ttyx-list-sessions-{}-{stamp}", std::process::id()));
            let _ = tokio::fs::remove_dir_all(&root).await;
            tokio::fs::create_dir_all(root.join("notes")).await.unwrap();
            tokio::fs::create_dir_all(root.join("inner/deep"))
                .await
                .unwrap();
            // The registry pins canonical roots, so compare canonical paths.
            let root = tokio::fs::canonicalize(&root).await.unwrap();
            let outside = std::env::temp_dir().join(format!(
                "ttyx-list-sessions-outside-{}-{stamp}",
                std::process::id()
            ));
            let _ = tokio::fs::remove_dir_all(&outside).await;
            tokio::fs::create_dir_all(&outside).await.unwrap();
            let outside = tokio::fs::canonicalize(&outside).await.unwrap();

            let registry = Arc::new(
                ProjectRegistry::new(&root, Path::new("/"), 1024 * 1024, 1024 * 1024)
                    .await
                    .unwrap(),
            );
            let inner = registry.register(&root.join("inner")).await.unwrap();

            let mut config = Config::test_default();
            config.file_root = Some(root.clone());
            let sessions = SessionManager::new(1000, None, Some(registry.clone()));
            let state = AppState {
                snapshot_dir: root.join("snapshots"),
                config: Arc::new(config.clone()),
                captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                    sessions.clone(),
                )),
                sessions: sessions.clone(),
                hostname: "test".to_string(),
                projects: Some(registry),
                theme_catalog: None,
                agents: Arc::new(AgentManager::new(
                    EngineRegistry::from_config_value(&json!({})).unwrap(),
                    root.join("logs"),
                )),
                lsp: Arc::new(crate::lsp::LspRegistry::default()),
                vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                watch_registry: Arc::new(crate::WatchRegistry::new()),
            };

            // Sessions are created without a spawn cwd — which also skips
            // the Git probe the enricher schedules — and their working
            // directory is then set directly, the way an OSC 7 report does.
            let set_cwd = |name: &str, cwd: &Path| {
                sessions.with(name, |session| {
                    session.session_metadata.cwd = Some(cwd.to_string_lossy().into_owned());
                });
            };

            // A working directory inside the default project only.
            sessions.create_with_argv_cwd_and_project("in-default", 80, 24, None, None, None);
            set_cwd("in-default", &root.join("notes"));
            // A working directory inside both roots: the deepest one owns it.
            sessions.create_with_argv_cwd_and_project("in-inner", 80, 24, None, None, None);
            set_cwd("in-inner", &root.join("inner/deep"));
            // No working directory, created in the second project.
            sessions.create_with_argv_cwd_and_project(
                "no-cwd",
                80,
                24,
                None,
                None,
                Some(inner.id.clone()),
            );
            // A working directory outside every registered project.
            sessions.create_with_argv_cwd_and_project("outside", 80, 24, None, None, None);
            set_cwd("outside", &outside);

            Fixture {
                app: crate::app_router(Arc::new(config), state),
                root,
                outside,
                inner_id: inner.id.clone(),
            }
        }

        async fn list(app: &Router) -> Vec<Value> {
            let request = Request::builder()
                .method("GET")
                .uri("/api/sessions?pageSize=100&pageNumber=1")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            body["sessions"].as_array().unwrap().clone()
        }

        fn project_of(sessions: &[Value], name: &str) -> Value {
            sessions
                .iter()
                .find(|session| session["name"] == name)
                .unwrap_or_else(|| panic!("no session named {name}"))["project"]
                .clone()
        }

        #[tokio::test]
        async fn every_listed_session_reports_the_project_that_owns_it() {
            let fixture = fixture().await;
            let sessions = list(&fixture.app).await;

            assert_eq!(project_of(&sessions, "in-default"), json!("default"));
            assert_eq!(project_of(&sessions, "in-inner"), json!(fixture.inner_id));
            assert_eq!(project_of(&sessions, "no-cwd"), json!(fixture.inner_id));
            assert_eq!(project_of(&sessions, "outside"), Value::Null);

            let _ = tokio::fs::remove_dir_all(&fixture.root).await;
            let _ = tokio::fs::remove_dir_all(&fixture.outside).await;
        }
    }

    /// Route-level coverage for the new file-mutation surface, mirroring the
    /// `create_session_route` fixtures: mkdir 200/409, rename 200/404/409,
    /// recursive delete 200 with the unchanged directory rejection, and all
    /// of it absent when the file service is disabled.
    mod file_mutation_routes {
        use crate::agent::AgentManager;
        use crate::config::{Config, EngineRegistry};
        use crate::file_service::FileService;
        use crate::session::SessionManager;
        use crate::AppState;
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use axum::Router;
        use serde_json::{json, Value};
        use std::path::PathBuf;
        use std::sync::Arc;
        use tower::util::ServiceExt;

        struct Fixture {
            app: Router,
            root: PathBuf,
        }

        async fn fixture(with_files: bool) -> Fixture {
            let root = std::env::temp_dir().join(format!(
                "ttyx-file-mutation-routes-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let _ = tokio::fs::remove_dir_all(&root).await;
            tokio::fs::create_dir_all(root.join("docs")).await.unwrap();
            tokio::fs::write(root.join("docs/a.txt"), b"alpha")
                .await
                .unwrap();
            tokio::fs::create_dir_all(root.join("tree/inner"))
                .await
                .unwrap();
            tokio::fs::write(root.join("tree/inner/b.txt"), b"beta")
                .await
                .unwrap();

            let mut config = Config::test_default();
            if with_files {
                config.file_root = Some(root.clone());
            }
            let sessions = SessionManager::new(1000, None, None);
            let mut state = AppState {
                snapshot_dir: root.join("snapshots"),
                config: Arc::new(config.clone()),
                captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                    sessions.clone(),
                )),
                sessions,
                hostname: "test".to_string(),
                projects: None,
                theme_catalog: None,
                agents: Arc::new(AgentManager::new(
                    EngineRegistry::from_config_value(&json!({})).unwrap(),
                    root.join("logs"),
                )),
                lsp: Arc::new(crate::lsp::LspRegistry::default()),
                vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                watch_registry: Arc::new(crate::WatchRegistry::new()),
            };
            if with_files {
                state.projects = Some(Arc::new(
                    crate::projects::ProjectRegistry::new(
                        &root,
                        std::path::Path::new("/"),
                        1024 * 1024,
                        1024 * 1024,
                    )
                    .await
                    .unwrap(),
                ));
            }
            Fixture {
                app: crate::app_router(Arc::new(config), state),
                root,
            }
        }

        async fn send(
            app: &Router,
            method: &str,
            uri: &str,
            body: Option<Value>,
        ) -> (StatusCode, Value) {
            let mut builder = Request::builder().method(method).uri(uri);
            let body = match body {
                Some(value) => {
                    builder = builder.header("content-type", "application/json");
                    Body::from(value.to_string())
                }
                None => Body::empty(),
            };
            let response = app
                .clone()
                .oneshot(builder.body(body).unwrap())
                .await
                .unwrap();
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            (status, value)
        }

        async fn cleanup(fixture: Fixture) {
            let _ = tokio::fs::remove_dir_all(&fixture.root).await;
        }

        #[tokio::test]
        async fn mkdir_route_reports_created_path_then_conflict() {
            let fixture = fixture(true).await;

            // Spec scenario: docs/plans with neither component existing.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/mkdir?path=docs%2Fplans",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["path"], "docs/plans");
            assert!(fixture.root.join("docs/plans").is_dir());

            // Existing target: 409 conflict, entry untouched.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/mkdir?path=docs%2Fplans",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "conflict");
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/mkdir?path=docs%2Fa.txt",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "conflict");
            assert_eq!(
                tokio::fs::read(fixture.root.join("docs/a.txt"))
                    .await
                    .unwrap(),
                b"alpha"
            );

            // Structured rejections: traversal and a missing path param.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/mkdir?path=..%2Fescape",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
            assert_eq!(body["error"], "bad_request");
            assert!(!fixture.root.parent().unwrap().join("escape").exists());
            let (status, body) = send(&fixture.app, "POST", "/api/files/mkdir", None).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
            assert_eq!(body["error"], "bad_request");

            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn rename_route_moves_paths_and_reports_structured_errors() {
            let fixture = fixture(true).await;

            // 200: file move reports the new relative path.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/rename",
                Some(json!({ "path": "docs/a.txt", "newPath": "docs/b.txt" })),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["path"], "docs/b.txt");
            assert!(!fixture.root.join("docs/a.txt").exists());
            assert_eq!(
                tokio::fs::read(fixture.root.join("docs/b.txt"))
                    .await
                    .unwrap(),
                b"alpha"
            );

            // 404: missing source.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/rename",
                Some(json!({ "path": "docs/gone.txt", "newPath": "docs/c.txt" })),
            )
            .await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
            assert_eq!(body["error"], "not_found");

            // 409: occupied destination, both sides unchanged.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/rename",
                Some(json!({ "path": "docs/b.txt", "newPath": "docs" })),
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"], "conflict");
            assert!(fixture.root.join("docs/b.txt").exists());
            assert!(fixture.root.join("docs").is_dir());

            // 400: traversal on either side.
            let (status, body) = send(
                &fixture.app,
                "POST",
                "/api/files/rename",
                Some(json!({ "path": "docs/b.txt", "newPath": "../escape.txt" })),
            )
            .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
            assert_eq!(body["error"], "bad_request");
            assert!(fixture.root.join("docs/b.txt").exists());

            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn delete_route_recursive_flag_removes_directory_subtrees() {
            let fixture = fixture(true).await;

            // Without the flag directories are still rejected, unchanged.
            let (status, body) =
                send(&fixture.app, "DELETE", "/api/files/text?path=tree", None).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
            assert_eq!(body["error"], "path_not_file");
            assert!(fixture.root.join("tree/inner/b.txt").exists());

            // recursive=1 removes the whole subtree and reports the path.
            let (status, body) = send(
                &fixture.app,
                "DELETE",
                "/api/files/text?path=tree&recursive=1",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["path"], "tree");
            assert!(!fixture.root.join("tree").exists());

            // Files ignore the flag: plain delete behavior.
            let (status, body) = send(
                &fixture.app,
                "DELETE",
                "/api/files/text?path=docs%2Fa.txt&recursive=true",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["path"], "docs/a.txt");
            assert!(!fixture.root.join("docs/a.txt").exists());

            // A missing path stays the structured 404 with the flag too.
            let (status, body) = send(
                &fixture.app,
                "DELETE",
                "/api/files/text?path=tree&recursive=1",
                None,
            )
            .await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
            assert_eq!(body["error"], "not_found");

            cleanup(fixture).await;
        }

        #[tokio::test]
        async fn mutation_routes_are_absent_without_the_file_service() {
            let fixture = fixture(false).await;

            let mkdir = send(&fixture.app, "POST", "/api/files/mkdir?path=x", None).await;
            let rename = send(
                &fixture.app,
                "POST",
                "/api/files/rename",
                Some(json!({ "path": "a", "newPath": "b" })),
            )
            .await;
            let delete = send(
                &fixture.app,
                "DELETE",
                "/api/files/text?path=x&recursive=1",
                None,
            )
            .await;
            // No file routes are registered: nothing succeeds and nothing is
            // created or removed.
            for (status, _) in [&mkdir, &rename, &delete] {
                assert!(
                    *status == StatusCode::NOT_FOUND || *status == StatusCode::METHOD_NOT_ALLOWED,
                    "unexpected status {status}"
                );
            }

            cleanup(fixture).await;
        }
    }

    #[cfg(unix)]
    mod process_api {
        use crate::api::list_session_processes;
        use crate::pty;
        use crate::session::SessionManager;
        use axum::extract::State;
        use std::time::Duration;

        fn spawn_shell(sessions: &std::sync::Arc<SessionManager>, name: &str, argv: Vec<String>) {
            assert!(sessions.create(name, 80, 24));
            let handle = pty::spawn(
                name.to_string(),
                argv,
                None,
                "xterm-256color".to_string(),
                80,
                24,
                sessions.clone(),
                15,
            )
            .expect("spawn");
            // Like the WebSocket ensure_pty path: the handle lives on the
            // session for the PTY's lifetime.
            sessions.with(name, |s| s.pty = Some(std::sync::Arc::new(handle)));
        }

        async fn wait_for<F>(mut condition: F)
        where
            F: FnMut() -> bool,
        {
            tokio::time::timeout(Duration::from_secs(5), async move {
                while !condition() {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("condition within 5s");
        }

        /// A spawned session reports its own PTY tree; the snapshot never
        /// leaks the server or unrelated host processes into another group.
        #[cfg(target_os = "linux")]
        #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
        async fn snapshot_groups_processes_by_owning_session() {
            let sessions = SessionManager::new(100, None, None);
            spawn_shell(&sessions, "alpha", vec!["/bin/sh".to_string()]);
            spawn_shell(&sessions, "beta", vec!["/bin/sh".to_string()]);
            assert!(sessions.create("idle", 80, 24));

            let snapshot = list_session_processes(State(sessions.clone())).await.0;
            assert_eq!(snapshot.state, "ready");
            assert_eq!(snapshot.sessions.len(), 3);

            let own_pid = std::process::id();
            for name in ["alpha", "beta"] {
                let group = snapshot
                    .sessions
                    .iter()
                    .find(|g| g.name == name)
                    .expect("group present");
                assert_eq!(group.state, "running");
                let root = sessions.with(name, |s| s.pty_root_pid).unwrap().unwrap();
                let pids: Vec<u32> = group.processes.iter().map(|p| p.pid).collect();
                assert!(pids.contains(&root), "{name} owns its root: {pids:?}");
                assert!(!pids.contains(&own_pid), "server process never leaks");
                let root_record = group.processes.iter().find(|p| p.pid == root).unwrap();
                assert!(
                    root_record.command.contains("sh"),
                    "{}",
                    root_record.command
                );
            }
            // Trees are disjoint across sessions.
            let alpha: std::collections::HashSet<u32> = snapshot
                .sessions
                .iter()
                .find(|g| g.name == "alpha")
                .unwrap()
                .processes
                .iter()
                .map(|p| p.pid)
                .collect();
            let beta: std::collections::HashSet<u32> = snapshot
                .sessions
                .iter()
                .find(|g| g.name == "beta")
                .unwrap()
                .processes
                .iter()
                .map(|p| p.pid)
                .collect();
            assert!(alpha.is_disjoint(&beta));

            let idle = snapshot.sessions.iter().find(|g| g.name == "idle").unwrap();
            assert_eq!(idle.state, "notStarted");
            assert!(idle.processes.is_empty());
            assert!(idle.listeners.is_empty());

            // A listener owned by the *server* process is outside every
            // session tree and must not appear in any group.
            let server_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = server_listener.local_addr().unwrap().port();
            let snapshot = list_session_processes(State(sessions.clone())).await.0;
            for group in &snapshot.sessions {
                assert!(
                    group.listeners.iter().all(|l| l.local_port != port),
                    "server-owned listener leaked into {}",
                    group.name
                );
            }
        }

        /// A session-owned listening socket appears under its session; an
        /// exited root degrades to the explicit unavailable state.
        #[cfg(target_os = "linux")]
        #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
        async fn session_owned_listener_appears_then_root_exit_is_unavailable() {
            let sessions = SessionManager::new(100, None, None);
            spawn_shell(
                &sessions,
                "svc",
                vec![
                    "/bin/sh".to_string(),
                    "-c".to_string(),
                    "exec python3 -m http.server 18327 --bind 127.0.0.1".to_string(),
                ],
            );

            let snapshot = list_session_processes(State(sessions.clone())).await.0;
            let group = &snapshot.sessions[0];
            assert_eq!(group.state, "running");
            wait_for_listener(&sessions).await;
            let snapshot = list_session_processes(State(sessions.clone())).await.0;
            let group = &snapshot.sessions[0];
            let listener = group
                .listeners
                .iter()
                .find(|l| l.local_port == 18327)
                .expect("session-owned listener");
            assert_eq!(listener.protocol, "tcp");
            assert_eq!(listener.local_address, "127.0.0.1");
            assert!(listener
                .command
                .as_deref()
                .unwrap_or("")
                .contains("http.server"));

            async fn wait_for_listener(sessions: &std::sync::Arc<SessionManager>) {
                wait_for(|| {
                    // Poll the real collector until python binds its socket.
                    let roots = sessions.process_roots();
                    let snapshot = crate::processes::collect_snapshot(&roots);
                    snapshot.sessions[0]
                        .listeners
                        .iter()
                        .any(|l| l.local_port == 18327)
                })
                .await;
            }

            // Shut the server down: the retained root clears on exit and the
            // session degrades to unavailable rather than fabricating data.
            let root = sessions.with("svc", |s| s.pty_root_pid).unwrap().unwrap();
            unsafe {
                libc_kill(root as i32);
            }
            wait_for(|| sessions.with("svc", |s| s.pty_root_pid).unwrap().is_none()).await;
            let snapshot = list_session_processes(State(sessions.clone())).await.0;
            assert_eq!(snapshot.sessions[0].state, "unavailable");
            assert!(snapshot.sessions[0].processes.is_empty());
        }

        unsafe fn libc_kill(pid: i32) {
            extern "C" {
                fn kill(pid: i32, sig: i32) -> i32;
            }
            kill(pid, 15);
        }
    }
}

#[derive(Deserialize)]
pub struct CreateBody {
    pub name: String,
    pub columns: Option<u16>,
    pub rows: Option<u16>,
    /// `Some("vim")` opens `path` in a new PTY running vim.
    pub editor: Option<String>,
    /// Workspace-relative file to open; required with `editor`.
    pub path: Option<String>,
    /// Optional workspace-relative directory the new session's shell starts
    /// in. Validated through the file service's directory containment
    /// discipline before any session exists; absent keeps the server's
    /// configured spawn directory.
    pub cwd: Option<String>,
    /// The project the request applies to; the working directory is
    /// validated against that project's root. Absent names the default
    /// project.
    pub project: Option<String>,
}

#[derive(Serialize)]
pub struct CreateResponse {
    name: String,
    state: &'static str,
    created_at: u64,
}

#[derive(Serialize)]
pub struct ErrorBody {
    error: &'static str,
}

/// Error for `POST /api/sessions`. `error` stays the stable machine code the
/// existing routes return; `message` is the human sentence.
#[derive(Serialize)]
pub struct CreateErrorBody {
    error: &'static str,
    message: String,
}

impl CreateErrorBody {
    fn new(error: &'static str, message: impl Into<String>) -> Self {
        Self {
            error,
            message: message.into(),
        }
    }
}

/// The file service of the project the request names. An absent project
/// names the default one; an unknown one is refused.
fn project_of(
    state: &AppState,
    project: Option<&str>,
) -> Result<Option<Arc<Project>>, (StatusCode, Json<CreateErrorBody>)> {
    let Some(registry) = state.projects.clone() else {
        return Ok(None);
    };
    registry.get(project).map(Some).map_err(|error| {
        (
            StatusCode::NOT_FOUND,
            Json(CreateErrorBody::new("unknown_project", error.message)),
        )
    })
}

/// The file service of the project the request names, when the workspace
/// file API is enabled at all.
fn project_files(
    state: &AppState,
    project: Option<&str>,
) -> Result<Arc<FileService>, (StatusCode, Json<CreateErrorBody>)> {
    match project_of(state, project)? {
        Some(project) => Ok(project.files.clone()),
        None => Err((
            StatusCode::CONFLICT,
            Json(CreateErrorBody::new(
                "file_editing_unavailable",
                "The workspace file API is disabled on this server.",
            )),
        )),
    }
}

pub async fn create_session(
    State(state): State<AppState>,
    Json(body): Json<CreateBody>,
) -> Result<(StatusCode, Json<CreateResponse>), (StatusCode, Json<CreateErrorBody>)> {
    let fail = |status: StatusCode, error: &'static str, message: &'static str| {
        (status, Json(CreateErrorBody::new(error, message)))
    };

    if body.name.is_empty() {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "empty_name",
            "A session name is required.",
        ));
    }
    if state.sessions.exists(&body.name) {
        return Err(fail(
            StatusCode::CONFLICT,
            "session_exists",
            "A session with that name already exists.",
        ));
    }

    // The project the request applies to: the editor path and the
    // working directory are validated against that project's root, and the
    // session records the project it was created in.
    let project = project_of(&state, body.project.as_deref())?;

    // Everything about the editor request is validated before a session
    // exists, so a rejected request never leaves an empty session behind.
    let spawn_argv = match (body.editor.as_deref(), body.path.as_deref()) {
        (None, None) => None,
        (Some("vim"), Some(path)) => {
            let files = match project.as_ref() {
                Some(project) => project.files.clone(),
                None => {
                    return Err(fail(
                        StatusCode::CONFLICT,
                        "file_editing_unavailable",
                        "File editing is disabled on this server.",
                    ));
                }
            };
            let (absolute, _relative) = files
                .resolve_openable_file(path)
                .await
                .map_err(|e| (e.status(), Json(CreateErrorBody::new(e.code, e.message))))?;
            let path_var = state
                .config
                .editor_path
                .clone()
                .or_else(|| std::env::var_os("PATH"));
            let Some(program) = editor::locate_in_path(path_var.as_deref(), editor::VIM) else {
                return Err(fail(
                    StatusCode::CONFLICT,
                    "editor_unavailable",
                    "vim was not found on the server.",
                ));
            };
            Some(editor::vim_argv(
                &program,
                &absolute,
                !state.config.writable,
            ))
        }
        (Some("vim"), None) => {
            return Err(fail(
                StatusCode::BAD_REQUEST,
                "missing_path",
                "Opening vim requires a file path.",
            ))
        }
        (None, Some(_)) => {
            return Err(fail(
                StatusCode::BAD_REQUEST,
                "missing_editor",
                "A file path needs an editor.",
            ))
        }
        (Some(_), _) => {
            return Err(fail(
                StatusCode::BAD_REQUEST,
                "unsupported_editor",
                "Only the vim editor can be requested.",
            ))
        }
    };

    // An explicit working directory is validated exactly like the editor
    // path: the file service must be enabled, and the directory must pass
    // the workspace containment discipline (exists, is a directory, no
    // symlinks) BEFORE any session exists — a rejected request never leaves
    // an empty session behind. Creations without `cwd` skip this entirely
    // and are byte-identical to the pre-cwd behavior.
    let spawn_cwd = match body.cwd.as_deref() {
        Some(cwd) => {
            let files = match project.as_ref() {
                Some(project) => project.files.clone(),
                None => {
                    return Err(fail(
                        StatusCode::CONFLICT,
                        "file_editing_unavailable",
                        "The workspace file API is disabled on this server.",
                    ));
                }
            };
            let (absolute, _relative) = files
                .resolve_openable_directory(cwd)
                .await
                .map_err(|e| (e.status(), Json(CreateErrorBody::new(e.code, e.message))))?;
            Some(absolute.to_string_lossy().into_owned())
        }
        None => None,
    };

    // The project the request named; a session created without a working
    // directory still belongs to it.
    let project_id = project.as_ref().map(|project| project.id.clone());

    let cols = body.columns.unwrap_or(80);
    let rows = body.rows.unwrap_or(24);
    state.sessions.create_with_argv_cwd_and_project(
        &body.name, cols, rows, spawn_argv, spawn_cwd, project_id,
    );

    let created_at = state
        .sessions
        .with(&body.name, |s| s.created_at)
        .unwrap_or(0);
    Ok((
        StatusCode::CREATED,
        Json(CreateResponse {
            name: body.name,
            state: "running",
            created_at,
        }),
    ))
}

#[derive(Serialize)]
pub struct OkBody {
    status: &'static str,
}

pub async fn delete_session(
    State(sessions): State<Arc<SessionManager>>,
    Path(name): Path<String>,
) -> Result<Json<OkBody>, (StatusCode, Json<ErrorBody>)> {
    if !sessions.exists(&name) {
        return Err((
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                error: "session not found",
            }),
        ));
    }
    sessions.with(&name, |s| s.close_all(1000));
    sessions.remove(&name);
    Ok(Json(OkBody { status: "ok" }))
}
