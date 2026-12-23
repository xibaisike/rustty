use std::{path::PathBuf, sync::Arc};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::{
    projects::{error_response, ProjectError, ProjectInfo, ProjectRegistry},
    AppState,
};

/// Request body of `POST /api/projects`: the absolute path to register.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegisterBody {
    path: String,
}

/// Success body of `POST /api/projects`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RegisteredProject {
    id: String,
    path: String,
    #[serde(rename = "default")]
    is_default: bool,
}

/// Success body of `GET /api/projects`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectList {
    projects: Vec<ProjectInfo>,
    default_id: String,
}

fn registry(state: &AppState) -> Result<Arc<ProjectRegistry>, Response> {
    state.projects.clone().ok_or_else(|| {
        error_response(ProjectError::new(
            "not_found",
            "The project registry is not enabled.",
            None,
        ))
    })
}

/// `GET /api/projects` — every registered project, in registration order.
pub(crate) async fn list_handler(State(state): State<AppState>) -> Response {
    let registry = match registry(&state) {
        Ok(value) => value,
        Err(response) => return response,
    };
    Json(ProjectList {
        projects: registry.list(),
        default_id: registry.default_id().to_string(),
    })
    .into_response()
}

/// `POST /api/projects` — register a client-supplied path as a project.
pub(crate) async fn register_handler(
    State(state): State<AppState>,
    Json(body): Json<RegisterBody>,
) -> Response {
    let registry = match registry(&state) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match registry.register(&PathBuf::from(&body.path)).await {
        Ok(project) => {
            let registered = RegisteredProject {
                id: project.id.clone(),
                path: project.root.to_string_lossy().into_owned(),
                is_default: project.id == registry.default_id(),
            };
            (StatusCode::CREATED, Json(registered)).into_response()
        }
        Err(error) => error_response(error),
    }
}

/// `DELETE /api/projects/:id` — drop a registered project.
pub(crate) async fn remove_handler(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    let registry = match registry(&state) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match registry.remove(&id) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => error_response(error),
    }
}

#[cfg(test)]
mod tests {
    use std::{path::PathBuf, sync::Arc};

    use axum::{
        body::Body,
        http::{Request, StatusCode},
        routing::{delete, get},
        Json, Router,
    };
    use serde_json::Value;
    use tower::util::ServiceExt;

    use crate::{
        agent::AgentManager, config::EngineRegistry, projects::ProjectRegistry,
        session::SessionManager, AppState, Config,
    };

    async fn temp_dir(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-projects-routes-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = tokio::fs::remove_dir_all(&root).await;
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    async fn app(root: &PathBuf) -> Router {
        let projects = Arc::new(
            ProjectRegistry::new(root, std::path::Path::new("/"), 1024, 1024)
                .await
                .unwrap(),
        );
        let sessions = SessionManager::new(1000, None, None);
        let state = AppState {
            config: Arc::new(Config::test_default()),
            sessions,
            hostname: "test".to_string(),
            projects: Some(projects),
            theme_catalog: None,
            snapshot_dir: root.join("snapshots"),
            agents: Arc::new(AgentManager::new(
                EngineRegistry::from_config_value(&serde_json::json!({})).unwrap(),
                root.join("logs"),
            )),
            lsp: Arc::new(crate::lsp::LspRegistry::default()),
            vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: Arc::new(crate::WatchRegistry::new()),
            captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                SessionManager::new(1000, None, None),
            )),
        };
        Router::new()
            .route(
                "/api/projects",
                get(super::list_handler).post(super::register_handler),
            )
            .route("/api/projects/:id", delete(super::remove_handler))
            .with_state(state)
    }

    #[tokio::test]
    async fn the_listing_carries_every_project() {
        let root = temp_dir("list").await;
        let second = root.join("second");
        tokio::fs::create_dir_all(&second).await.unwrap();
        let app = app(&root).await;

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/projects")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body: Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), 64 * 1024)
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(body["defaultId"], "default");
        assert_eq!(body["projects"].as_array().unwrap().len(), 1);
        assert_eq!(body["projects"][0]["id"], "default");
        assert_eq!(body["projects"][0]["default"], true);

        // A registered project joins the listing.
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/projects")
                    .header("content-type", "application/json")
                    .body(Body::from(format!(
                        "{{\"path\":\"{}\"}}",
                        second.to_string_lossy()
                    )))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CREATED);

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/projects")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), 64 * 1024)
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(body["projects"].as_array().unwrap().len(), 2);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_refused_registration_answers_a_structured_error() {
        let root = temp_dir("refused").await;
        let app = app(&root).await;

        let response = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/projects")
                    .header("content-type", "application/json")
                    .body(Body::from("{\"path\":\"/definitely/not/a/directory\"}"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body: Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), 64 * 1024)
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(body["error"], "not_found");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }
}
