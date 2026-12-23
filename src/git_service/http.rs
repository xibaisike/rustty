use std::{path::Path, sync::Arc};

use axum::{
    extract::{
        rejection::{JsonRejection, QueryRejection},
        Path as AxumPath, Query, State,
    },
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;

use crate::{
    git_service::{
        error_response, BranchOperationRequest, BranchOperationResponse, ChangesOperationRequest,
        ChangesOperationResponse, DiffRequest, GitError, GitErrorCode, GitService,
        StashOperationRequest, StashOperationResponse,
    },
    AppState,
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitQuery {
    cwd: String,
    session_id: String,
    limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitsQuery {
    cwd: String,
    session_id: String,
    limit: Option<usize>,
    #[serde(rename = "ref")]
    reference: String,
    cursor: Option<String>,
}

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/context", get(context_handler))
        .route(
            "/changes",
            get(changes_handler).post(changes_operation_handler),
        )
        .route("/branches", get(branches_handler))
        .route("/stashes", get(stashes_handler))
        .route("/stashes/:id", get(stash_detail_handler))
        .route("/commits", get(commits_handler))
        .route("/commits/:id/files", get(commit_files_handler))
        .route("/tags", get(tags_handler))
        .route("/diff", get(diff_handler))
        .route("/stash", post(stash_operation_handler))
        .route("/branch", post(branch_operation_handler))
}

/// The Git service of the project that owns the request's working
/// directory: the repository is read relative to that project's root.
#[allow(clippy::result_large_err)]
async fn service(state: &AppState, cwd: &str) -> Result<Arc<GitService>, Response> {
    let registry = state.projects.clone().ok_or_else(|| {
        error_response(GitError::new(
            GitErrorCode::NotFound,
            "The Git service is not enabled.",
            None,
        ))
    })?;
    registry
        .project_for_path(Path::new(cwd))
        .await
        .map(|project| project.git.clone())
        .ok_or_else(|| {
            error_response(GitError::new(
                GitErrorCode::PermissionDenied,
                "The working directory is outside every registered project.",
                None,
            ))
        })
}

#[allow(clippy::result_large_err)]
fn validate_request(state: &AppState, session_id: &str, cwd: &str) -> Result<(), Response> {
    if session_id.is_empty() || cwd.is_empty() {
        return Err(error_response(GitError::new(
            GitErrorCode::BadRequest,
            "A session and working directory are required.",
            None,
        )));
    }
    if !state.sessions.exists(session_id) {
        return Err(error_response(GitError::new(
            GitErrorCode::NotFound,
            "The terminal session was not found.",
            None,
        )));
    }
    Ok(())
}

#[allow(clippy::result_large_err)]
fn query<T>(query: Result<Query<T>, QueryRejection>) -> Result<T, Response> {
    query.map(|Query(value)| value).map_err(|_| {
        error_response(GitError::new(
            GitErrorCode::BadRequest,
            "The Git request is invalid.",
            None,
        ))
    })
}

async fn context_handler(
    State(state): State<AppState>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service.repository_context(Path::new(&query.cwd)).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn changes_handler(
    State(state): State<AppState>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service.changes(Path::new(&query.cwd), query.limit).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn branches_handler(
    State(state): State<AppState>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service.branches(Path::new(&query.cwd), query.limit).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn stashes_handler(
    State(state): State<AppState>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service.stashes(Path::new(&query.cwd), query.limit).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn stash_detail_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service
        .stash_detail(Path::new(&query.cwd), &id, query.limit)
        .await
    {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn commits_handler(
    State(state): State<AppState>,
    query_value: Result<Query<CommitsQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service
        .commits(
            Path::new(&query.cwd),
            &query.reference,
            query.limit,
            query.cursor.as_deref(),
        )
        .await
    {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn commit_files_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service
        .commit_files(Path::new(&query.cwd), &id, query.limit)
        .await
    {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn tags_handler(
    State(state): State<AppState>,
    query_value: Result<Query<GitQuery>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service.tags(Path::new(&query.cwd), query.limit).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn diff_handler(
    State(state): State<AppState>,
    query_value: Result<Query<DiffRequest>, QueryRejection>,
) -> Response {
    let query = match query(query_value) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let service = match service(&state, &query.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &query.session_id, &query.cwd) {
        return response;
    }
    match service
        .file_diff(
            Path::new(&query.cwd),
            &query.path,
            query.old_path.as_deref(),
            query.source,
            query.stash_id.as_deref(),
            query.commit_id.as_deref(),
        )
        .await
    {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(error),
    }
}

async fn stash_operation_handler(
    State(state): State<AppState>,
    body: Result<Json<StashOperationRequest>, JsonRejection>,
) -> Response {
    let request = match body {
        Ok(Json(value)) => value,
        Err(_) => {
            return error_response(GitError::new(
                GitErrorCode::BadRequest,
                "The stash operation request is invalid.",
                None,
            ))
        }
    };
    let service = match service(&state, &request.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &request.session_id, &request.cwd) {
        return response;
    }
    if let Err(error) = service
        .stash_operation(
            Path::new(&request.cwd),
            request.operation,
            request.stash_id.as_deref(),
            request.message.as_deref(),
        )
        .await
    {
        return error_response(error);
    }
    let stashes = match service.stashes(Path::new(&request.cwd), None).await {
        Ok(value) => value,
        Err(error) => return error_response(error),
    };
    let changes = match service.changes(Path::new(&request.cwd), None).await {
        Ok(value) => value,
        Err(error) => return error_response(error),
    };
    Json(StashOperationResponse { stashes, changes }).into_response()
}

async fn changes_operation_handler(
    State(state): State<AppState>,
    body: Result<Json<ChangesOperationRequest>, JsonRejection>,
) -> Response {
    let request = match body {
        Ok(Json(value)) => value,
        Err(_) => {
            return error_response(GitError::new(
                GitErrorCode::BadRequest,
                "The changes operation request is invalid.",
                None,
            ))
        }
    };
    let service = match service(&state, &request.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &request.session_id, &request.cwd) {
        return response;
    }
    if let Err(error) = service
        .changes_operation(Path::new(&request.cwd), request.operation)
        .await
    {
        return error_response(error);
    }
    match service.changes(Path::new(&request.cwd), None).await {
        Ok(changes) => Json(ChangesOperationResponse { changes }).into_response(),
        Err(error) => error_response(error),
    }
}

async fn branch_operation_handler(
    State(state): State<AppState>,
    body: Result<Json<BranchOperationRequest>, JsonRejection>,
) -> Response {
    let request = match body {
        Ok(Json(value)) => value,
        Err(_) => {
            return error_response(GitError::new(
                GitErrorCode::BadRequest,
                "The branch operation request is invalid.",
                None,
            ))
        }
    };
    let service = match service(&state, &request.cwd).await {
        Ok(value) => value,
        Err(response) => return response,
    };
    if let Err(response) = validate_request(&state, &request.session_id, &request.cwd) {
        return response;
    }
    if let Err(error) = service
        .branch_operation(
            Path::new(&request.cwd),
            request.operation,
            request.name.as_deref(),
            request.start_point.as_deref(),
            request.new_name.as_deref(),
        )
        .await
    {
        return error_response(error);
    }
    let branches = match service.branches(Path::new(&request.cwd), None).await {
        Ok(value) => value,
        Err(error) => return error_response(error),
    };
    let context = match service.repository_context(Path::new(&request.cwd)).await {
        Ok(value) => value,
        Err(error) => return error_response(error),
    };
    Json(BranchOperationResponse { branches, context }).into_response()
}

#[cfg(test)]
mod tests {
    use std::{
        path::{Path, PathBuf},
        process::Command,
        str,
        sync::{
            atomic::{AtomicU64, Ordering},
            Arc,
        },
        time::{SystemTime, UNIX_EPOCH},
    };

    use axum::{
        body::Body,
        http::{Request, StatusCode},
        Router,
    };
    use serde_json::{json, Value};
    use tower::util::ServiceExt;

    use crate::{
        agent::AgentManager,
        config::{Config, EngineRegistry},
        file_service::FileService,
        git_service::GitService,
        session::SessionManager,
        AppState,
    };

    static TEMP_ROOT_ID: AtomicU64 = AtomicU64::new(0);

    async fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-git-http-e2e-{}-{}",
            std::process::id(),
            TEMP_ROOT_ID.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = tokio::fs::remove_dir_all(&root).await;
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    fn git(root: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(args)
            .env("GIT_AUTHOR_DATE", "@1700000000 +0000")
            .env("GIT_COMMITTER_DATE", "@1700000000 +0000")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?} failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    struct Fixture {
        app: Router,
        root: PathBuf,
        /// Oldest-to-newest commit ids, c1..c4.
        commits: [String; 4],
        _session_manager: Arc<SessionManager>,
    }

    async fn fixture() -> Fixture {
        let root = temp_root().await;
        git(&root, &["init", "-b", "main"]);
        git(&root, &["config", "user.name", "Ada"]);
        git(&root, &["config", "user.email", "ada@example.test"]);
        let mut commits = Vec::new();
        for index in 1..=4 {
            let file = format!("c{index}.txt");
            tokio::fs::write(root.join(&file), format!("content {index}\n"))
                .await
                .unwrap();
            git(&root, &["add", "."]);
            git(&root, &["commit", "-m", &format!("commit {index}")]);
            commits.push(git(&root, &["rev-parse", "HEAD"]));
        }
        // A second ref pointing at the second commit, an annotated tag on it
        // too: tags and non-head branches prove the walk resolves any ref.
        git(&root, &["branch", "feature", &commits[1]]);
        git(
            &root,
            &["tag", "-a", "v1.0", "-m", "first stable", &commits[1]],
        );

        let mut config = Config::test_default();
        config.file_root = Some(root.clone());
        let projects = Some(Arc::new(
            crate::projects::ProjectRegistry::new(
                &root,
                std::path::Path::new("/"),
                1024 * 1024,
                1024 * 1024,
            )
            .await
            .unwrap(),
        ));
        let sessions = SessionManager::new(
            1000,
            Some(root.to_string_lossy().into_owned()),
            projects.clone(),
        );
        assert!(sessions.create_with_argv_and_cwd(
            "e2e",
            80,
            24,
            None,
            Some(root.to_string_lossy().into_owned())
        ));
        let state = AppState {
            snapshot_dir: root.join("snapshots"),
            config: Arc::new(config.clone()),
            captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                sessions.clone(),
            )),
            sessions: sessions.clone(),
            hostname: "test".to_string(),
            projects,
            theme_catalog: None,
            agents: Arc::new(AgentManager::new(
                EngineRegistry::from_config_value(&json!({})).unwrap(),
                root.join("logs"),
            )),
            lsp: Arc::new(crate::lsp::LspRegistry::default()),
            vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: Arc::new(crate::WatchRegistry::new()),
        };
        Fixture {
            app: crate::app_router(Arc::new(config), state),
            root,
            commits: [
                commits[0].clone(),
                commits[1].clone(),
                commits[2].clone(),
                commits[3].clone(),
            ],
            _session_manager: sessions,
        }
    }

    async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
        let request = Request::builder()
            .method("GET")
            .uri(uri)
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    async fn post(app: &Router, uri: &str, body: Value) -> (StatusCode, Value) {
        let request = Request::builder()
            .method("POST")
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn cwd_query(root: &Path) -> String {
        format!("sessionId=e2e&cwd={}", root.to_string_lossy())
    }

    /// Task 11.3: the full UI contract end to end — context resolution,
    /// branch creation, ref-scoped commit walks with paging, commit file
    /// lists, commit diffs, tags, a dirty-tree switch refusal surfaced
    /// verbatim, and an invalid name rejected before any process runs.
    #[tokio::test]
    async fn wires_context_branches_commits_files_diffs_and_tags() {
        let fixture = fixture().await;
        let app = fixture.app;
        let query = cwd_query(&fixture.root);
        let cwd = fixture.root.to_string_lossy().to_string();
        let [c1, c2, c3, c4] = &fixture.commits;

        // 1. Context resolves from the workspace and identifies the head.
        let (status, context) = get(&app, &format!("/api/git/context?{query}")).await;
        assert_eq!(status, StatusCode::OK, "{context}");
        assert_eq!(context["state"], "ready");
        assert_eq!(context["head"], "main");

        // 2. Branch creation switches onto the new branch and returns the
        //    enriched pair in one round-trip.
        let (status, operation) = post(
            &app,
            "/api/git/branch",
            json!({
                "sessionId": "e2e",
                "cwd": cwd,
                "operation": "create",
                "name": "alpha",
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{operation}");
        assert_eq!(operation["context"]["head"], "alpha");
        let names: Vec<&str> = operation["branches"]["branches"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|branch| branch["name"].as_str())
            .collect();
        assert!(names.contains(&"alpha"), "{names:?}");

        // 3. Ref-scoped commit walks page deterministically from the cursor.
        let (status, page_one) =
            get(&app, &format!("/api/git/commits?{query}&ref=alpha&limit=2")).await;
        assert_eq!(status, StatusCode::OK, "{page_one}");
        assert_eq!(page_one["truncated"], true);
        assert_eq!(page_one["commits"][0]["id"], *c4);
        assert_eq!(page_one["commits"][1]["id"], *c3);

        let (status, page_two) = get(
            &app,
            &format!("/api/git/commits?{query}&ref=alpha&limit=2&cursor={c3}"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{page_two}");
        assert_eq!(page_two["truncated"], false);
        assert_eq!(page_two["commits"][0]["id"], *c2);
        assert_eq!(page_two["commits"][1]["id"], *c1);

        // A non-head ref walks itself, not the head (tags likewise).
        let (_, feature_page) = get(
            &app,
            &format!("/api/git/commits?{query}&ref=feature&limit=2"),
        )
        .await;
        assert_eq!(feature_page["commits"][0]["id"], *c2);
        let (_, tag_page) = get(&app, &format!("/api/git/commits?{query}&ref=v1.0")).await;
        assert_eq!(tag_page["commits"][0]["id"], *c2);

        // 4. Commit file lists carry the porcelain-style status letters.
        let (status, files) = get(&app, &format!("/api/git/commits/{c3}/files?{query}")).await;
        assert_eq!(status, StatusCode::OK, "{files}");
        assert_eq!(files["files"].as_array().unwrap().len(), 1);
        assert_eq!(files["files"][0]["path"], "c3.txt");
        assert_eq!(files["files"][0]["status"], "A");

        // 5. Commit diffs come through /diff with the commit scoping.
        let (status, diff) = get(
            &app,
            &format!("/api/git/diff?{query}&path=c3.txt&source=commit&commitId={c3}"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{diff}");
        assert_eq!(diff["availability"], "text");
        assert!(
            diff["hunks"]
                .as_array()
                .unwrap()
                .iter()
                .any(|line| line.to_string().contains("content 3")),
            "{diff}"
        );

        // 6. Tags list with their messages and targets.
        let (status, tags) = get(&app, &format!("/api/git/tags?{query}")).await;
        assert_eq!(status, StatusCode::OK, "{tags}");
        let tag = &tags["tags"][0];
        assert_eq!(tag["name"], "v1.0");
        assert_eq!(tag["commit"], *c2);
        assert_eq!(tag["message"], "first stable");

        // 7. A dirty tree refuses a switch with git's text verbatim.
        tokio::fs::write(fixture.root.join("c4.txt"), "dirty bytes\n")
            .await
            .unwrap();
        let (status, refusal) = post(
            &app,
            "/api/git/branch",
            json!({
                "sessionId": "e2e",
                "cwd": cwd,
                "operation": "switch",
                "name": "feature",
            }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{refusal}");
        assert_eq!(refusal["error"], "process_failed");
        assert!(
            refusal["message"]
                .as_str()
                .unwrap()
                .contains("would be overwritten"),
            "{refusal}"
        );
        // The failed mutation left the repository exactly where it was.
        let (_, branches_after) = get(&app, &format!("/api/git/branches?{query}")).await;
        assert_eq!(
            branches_after["branches"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|branch| branch["current"] == true)
                .count(),
            1
        );

        // 8. An invalid name never reaches the git process.
        let (status, invalid) = post(
            &app,
            "/api/git/branch",
            json!({
                "sessionId": "e2e",
                "cwd": cwd,
                "operation": "create",
                "name": "bad..name",
            }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}");
        assert_eq!(invalid["error"], "bad_request");

        tokio::fs::remove_dir_all(&fixture.root).await.ok();
    }
}
