//! `/api/agent/*` HTTP lifecycle routes (add-agent-notebook-mvp task 6.3).
//!
//! Mounted in `lib.rs` behind the SAME shared auth middleware as every other
//! route, so unauthenticated callers are rejected before any handler runs
//! (spec "Authenticated agent-run access"): nothing is spawned, listed, or
//! killed without valid credentials.
//!
//! Route map (relative to the configured base path):
//! - `GET    /api/agent/engines`    — public registry listing (names and
//!   non-secret template fields only; env VALUES never serialize).
//! - `PUT    /api/agent/engines`    — validated whole-registry replacement
//!   (409 `editing_unavailable` when the server has no engines config).
//! - `GET    /api/agent/skills`     — sanitized skill listing (ids, names,
//!   descriptions, labels; never a host path or manifest body).
//! - `POST   /api/agent/runs`       — create `{engine, cwd, prompt, sessionId?}`;
//!   the engine is a registry NAME — clients never send argv.
//! - `GET    /api/agent/runs`       — list id/engine/state/exitCode (+logLen).
//! - `GET    /api/agent/runs/:id`   — one run, including `logLen` (the byte
//!   offset a reconnecting WS client validates `since_bytes` against).
//! - `DELETE /api/agent/runs/:id`   — terminate the child and report its exit.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

use crate::agent::engines::{registry_from, validate_document, EnginesBody, FieldError};
use crate::agent::skills::SkillListing;
use crate::agent::spawn::{AgentManager, Run, RunRequest, SpawnError, KILL_GRACE};
use crate::config::EnginePublicInfo;

/// Wire shape of one run. `state` is `"running"` until the exit report is
/// published, then `"exited"` with `exitCode`/`exitSignal` filled in
/// (signal death — including our DELETE kill — leaves `exitCode` null).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunReport {
    pub id: String,
    pub engine: String,
    pub state: &'static str,
    pub exit_code: Option<i32>,
    pub exit_signal: Option<i32>,
    pub created_at: u64,
    pub cwd: String,
    /// Authoritative stdout-log byte length: the client's `since_bytes`
    /// for a WS attach must never exceed it.
    pub log_len: u64,
}

fn report(run: &Run) -> RunReport {
    let progress = run.progress();
    RunReport {
        id: run.id.clone(),
        engine: run.engine.clone(),
        state: if progress.exit.is_some() {
            "exited"
        } else {
            "running"
        },
        exit_code: progress.exit.and_then(|exit| exit.code),
        exit_signal: progress.exit.and_then(|exit| exit.signal),
        created_at: run.created_at,
        cwd: run.cwd.to_string_lossy().into_owned(),
        log_len: progress.log_len,
    }
}

#[derive(Serialize)]
pub struct EnginesResponse {
    pub engines: Vec<EnginePublicInfo>,
}

#[derive(Serialize)]
pub struct RunsResponse {
    pub runs: Vec<RunReport>,
}

/// Run-creation request (design D4): `{engine, cwd, prompt, sessionId?}` —
/// an engine NAME plus data, never a command line.
#[derive(Debug, Deserialize)]
pub struct CreateRunBody {
    pub engine: String,
    pub cwd: String,
    pub prompt: String,
    #[serde(rename = "sessionId", alias = "session_id", default)]
    pub session_id: Option<String>,
    /// Optional model; validated against the engine's `models`.
    #[serde(default)]
    pub model: Option<String>,
    /// Enabled skill ids; resolved server-side before the prompt is built.
    #[serde(default)]
    pub skills: Vec<String>,
}

fn error_response(status: StatusCode, code: &str, message: String) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": code, "message": message })),
    )
        .into_response()
}

pub async fn list_engines(State(agents): State<Arc<AgentManager>>) -> Json<EnginesResponse> {
    Json(EnginesResponse {
        engines: agents.engines().public_list(),
    })
}

#[derive(Debug, Serialize)]
pub struct SkillsResponse {
    pub skills: Vec<SkillListing>,
}

/// The listing is recomputed per request (cheap, always current) and contains
/// only the sanitized projection — no paths, no manifest text.
pub async fn list_skills(State(agents): State<Arc<AgentManager>>) -> Json<SkillsResponse> {
    Json(SkillsResponse {
        skills: agents.skills().listing(),
    })
}

/// PUT = validated whole-registry replacement. The route reads the body as
/// raw bytes so a deserialization failure is the same shaped 400 as a
/// validation failure.
pub async fn replace_engines(
    State(state): State<crate::AppState>,
    body: axum::body::Bytes,
) -> Response {
    let Some(path) = state.config.engines_config.clone() else {
        return error_response(
            StatusCode::CONFLICT,
            "editing_unavailable",
            "This server was started without --engines-config.".to_string(),
        );
    };

    let parsed: EnginesBody =
        match serde_json::from_slice(&body) {
            Ok(parsed) => parsed,
            Err(error) => return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "error": "invalid_body",
                    "message": error.to_string(),
                    "fields": [FieldError { field: "engines".into(), message: error.to_string() }],
                })),
            )
                .into_response(),
        };
    let templates = match validate_document(&parsed) {
        Ok(templates) => templates,
        Err(fields) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "error": "invalid_engines",
                    "message": "One or more engine fields are invalid.",
                    "fields": fields,
                })),
            )
                .into_response()
        }
    };

    if let Err(message) = crate::agent::engines::write_engines_document(&path, &templates).await {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "write_failed", message);
    }
    // Swap only after the file is durable: a failed write never changes what
    // new runs spawn.
    state
        .agents
        .replace_engines(Arc::new(registry_from(templates)));
    Json(EnginesResponse {
        engines: state.agents.engines().public_list(),
    })
    .into_response()
}

pub async fn list_runs(State(agents): State<Arc<AgentManager>>) -> Json<RunsResponse> {
    Json(RunsResponse {
        runs: agents.list().iter().map(|run| report(run)).collect(),
    })
}

pub async fn create_run(
    State(agents): State<Arc<AgentManager>>,
    Json(body): Json<CreateRunBody>,
) -> Response {
    let request = RunRequest {
        engine: &body.engine,
        cwd: &body.cwd,
        prompt: &body.prompt,
        session_id: body.session_id.as_deref(),
        model: body.model.as_deref(),
        skills: &body.skills,
        extra_env: Default::default(),
    };
    match agents.create_run(request).await {
        Ok(run) => (StatusCode::CREATED, Json(report(&run))).into_response(),
        // Spec "Unknown engine rejected": a 400 with nothing spawned.
        Err(SpawnError::UnknownModel(model)) => error_response(
            StatusCode::BAD_REQUEST,
            "unknown_model",
            format!("model `{model}` is not offered by this engine"),
        ),
        Err(SpawnError::UnknownSkills(ids)) => error_response(
            StatusCode::BAD_REQUEST,
            "unknown_skill",
            format!("Unknown skill id(s): {}.", ids.join(", ")),
        ),
        Err(SpawnError::Plan(reason)) => {
            error_response(StatusCode::BAD_REQUEST, "bad_engine_request", reason)
        }
        Err(SpawnError::UnknownEngine(name)) => error_response(
            StatusCode::BAD_REQUEST,
            "unknown_engine",
            format!("engine `{name}` is not in the registry"),
        ),
        Err(SpawnError::SecretMissing(name)) => error_response(
            // Server-side configuration problem; the message names the
            // reference only — never a value.
            StatusCode::INTERNAL_SERVER_ERROR,
            "engine_secret_missing",
            format!("engine environment references unset secret `{name}`"),
        ),
        Err(SpawnError::BadCwd(cwd)) => error_response(
            StatusCode::BAD_REQUEST,
            "bad_cwd",
            format!("`{cwd}` is not an existing directory"),
        ),
        Err(SpawnError::Io(e)) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "spawn_failed",
            e.to_string(),
        ),
    }
}

pub async fn get_run(State(agents): State<Arc<AgentManager>>, Path(id): Path<String>) -> Response {
    match agents.get(&id) {
        Some(run) => Json(report(&run)).into_response(),
        None => error_response(
            StatusCode::NOT_FOUND,
            "run_not_found",
            format!("run `{id}` is unknown"),
        ),
    }
}

/// DELETE = terminate + exit report (spec "Killing a run"). Idempotent: an
/// already-exited run simply reports its exit again. The run stays listed
/// afterwards (state `exited`) and its log stays replayable — MVP ships
/// without auto-GC (design Risks).
pub async fn delete_run(
    State(agents): State<Arc<AgentManager>>,
    Path(id): Path<String>,
) -> Response {
    let Some(run) = agents.get(&id) else {
        return error_response(
            StatusCode::NOT_FOUND,
            "run_not_found",
            format!("run `{id}` is unknown"),
        );
    };
    if run.progress().exit.is_none() {
        run.request_kill();
        // Bounded wait so the answer carries the exit report; on the
        // (pathological) timeout the last known state is returned instead.
        run.wait_for_exit(KILL_GRACE).await;
    }
    Json(report(&run)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::build_app;
    use crate::config::Config;
    use axum::body::Body;
    use axum::http::{header, Request};
    use axum::Router;
    use serde_json::Value;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tower::util::ServiceExt;

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-agent-routes-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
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

    /// A full server (`build_app`) over a generated engines file: exercises
    /// the real wiring — clap config → registry load → router → auth.
    async fn agent_app(
        engines: Option<Value>,
        credential: Option<&str>,
        base_path: &str,
    ) -> (Router, PathBuf, Option<String>) {
        let dir = temp_dir("app").await;
        let mut config = Config::test_default();
        config.credential = credential.map(str::to_string);
        config.base_path = base_path.to_string();
        config.agent_log_dir = Some(dir.join("logs"));
        if let Some(engines) = engines {
            let path = dir.join("engines.json");
            tokio::fs::write(&path, serde_json::json!({ "engines": engines }).to_string())
                .await
                .unwrap();
            config.engines_config = Some(path);
        }
        let token = config.encoded_credential();
        let app = build_app(config).await.expect("app builds");
        (app, dir, token)
    }

    fn probe_engines() -> Value {
        serde_json::json!({
            "probe": {
                "cmd": "/bin/sh",
                "args": ["-c", "printf 'line1\\nline2\\n'"],
                "env": { "K": "${secret:TTYX_ROUTES_ABSENT_SECRET_63}" },
                "prompt_via": "stdin"
            },
            "argv-probe": {
                "cmd": "/bin/sh",
                "args": ["-c", "for a in \"$@\"; do printf 'ARG=%s\\n' \"$a\"; done", "p0"],
                "prompt_via": "argv-last",
                "resume_flag": ["--session-id", "{sessionId}"]
            },
            "sleeper": { "cmd": "/bin/sh", "args": ["-c", "exec sleep 30"] }
        })
    }

    fn create_body(engine: &str, extra: Value) -> Body {
        let mut body = serde_json::Map::new();
        body.insert("engine".into(), engine.into());
        body.insert("cwd".into(), "/tmp".into());
        body.insert("prompt".into(), "hello".into());
        if let Value::Object(map) = extra {
            for (key, value) in map {
                body.insert(key, value);
            }
        }
        Body::from(Value::Object(body).to_string())
    }

    async fn run_detail(app: &Router, token: Option<&str>, id: &str) -> (StatusCode, Value) {
        let request = Request::builder()
            .uri(format!("/api/agent/runs/{id}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(app, authed(request, token)).await;
        (status, json)
    }

    /// Poll the detail route until the run reports `exited` (or time out).
    async fn wait_exited(app: &Router, token: Option<&str>, id: &str) -> Value {
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                let (_, json) = run_detail(app, token, id).await;
                if json["state"] == "exited" {
                    return json;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .expect("run exits within 15s")
    }

    /// Spec "Authenticated agent-run access": every agent route 401s without
    /// credentials, and no run is created by the rejected POST.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn agent_routes_require_authentication() {
        let (app, dir, token) = agent_app(Some(probe_engines()), Some("user:pass"), "").await;
        let token = token.as_deref();

        let post = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("probe", Value::Null))
            .unwrap();
        for request in [
            Request::builder()
                .uri("/api/agent/engines")
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri("/api/agent/runs")
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri("/api/agent/runs/run-x")
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .method("DELETE")
                .uri("/api/agent/runs/run-x")
                .body(Body::empty())
                .unwrap(),
            post,
        ] {
            let method = request.method().clone();
            let uri = request.uri().clone();
            let (status, _, _) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
        }

        // The rejected POST spawned nothing.
        let (status, json, _) = json_response(
            &app,
            authed(
                Request::builder()
                    .uri("/api/agent/runs")
                    .body(Body::empty())
                    .unwrap(),
                token,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["runs"].as_array().unwrap().len(), 0);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Secrets stay server-side" over HTTP: the engines listing carries
    /// names and non-secret fields only, and a run whose secret is unset
    /// fails with a name-only 500 — the resolved value never exists.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn engine_listing_and_errors_never_expose_secrets() {
        let (app, dir, token) = agent_app(Some(probe_engines()), None, "").await;

        let request = Request::builder()
            .uri("/api/agent/engines")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        let engines = json["engines"].as_array().unwrap();
        assert_eq!(engines.len(), 3);
        let probe = engines.iter().find(|e| e["name"] == "probe").unwrap();
        assert_eq!(probe["cmd"], "/bin/sh");
        assert_eq!(probe["promptVia"], "stdin");
        assert_eq!(probe["envNames"][0], "K");
        assert!(probe.get("env").is_none(), "env values must not serialize");
        assert!(!text.contains("${secret:"), "{text}");
        assert!(!text.contains("TTYX_ROUTES_ABSENT_SECRET_63"), "{text}");

        // Creating a run for `probe` fails on the unset secret — server-side
        // configuration error, message names the reference only.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("probe", Value::Null))
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(json["error"], "engine_secret_missing");
        assert!(json["message"]
            .as_str()
            .unwrap()
            .contains("TTYX_ROUTES_ABSENT_SECRET_63"));

        // ...and nothing was registered.
        let (_, json, _) = json_response(
            &app,
            Request::builder()
                .uri("/api/agent/runs")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(json["runs"].as_array().unwrap().len(), 0);
        let _ = token;

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Unknown engine rejected" + empty-registry semantics (design
    /// Migration Plan): endpoints stay mounted and well-behaved with no
    /// engines configured at all; unknown names never spawn anything.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn unknown_engine_and_empty_registry_reject_without_spawning() {
        // Empty registry: no --engines-config at all.
        let (app, dir, _) = agent_app(None, None, "").await;
        let (status, json, _) = json_response(
            &app,
            Request::builder()
                .uri("/api/agent/engines")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["engines"].as_array().unwrap().len(), 0);

        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("anything", Value::Null))
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "unknown_engine");

        let (status, json, _) = json_response(
            &app,
            Request::builder()
                .uri("/api/agent/runs")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["runs"].as_array().unwrap().len(), 0);
        let _ = tokio::fs::remove_dir_all(&dir).await;

        // Unknown name against a populated registry: same rejection, and the
        // log directory stays empty — nothing spawned.
        let (app, dir, _) = agent_app(Some(probe_engines()), None, "").await;
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("ghost", Value::Null))
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "unknown_engine");
        let logs = dir.join("logs");
        let created = std::fs::read_dir(&logs).map(|e| e.count()).unwrap_or(0);
        assert_eq!(created, 0, "rejected run must not create a log");

        // A broken engines file fails server startup fast, not silently.
        let broken = temp_dir("broken").await;
        let path = broken.join("engines.json");
        tokio::fs::write(&path, "{not json").await.unwrap();
        let mut config = Config::test_default();
        config.engines_config = Some(path);
        config.agent_log_dir = Some(broken.join("logs"));
        assert!(build_app(config).await.is_err());

        let _ = tokio::fs::remove_dir_all(&dir).await;
        let _ = tokio::fs::remove_dir_all(&broken).await;
    }

    /// Full authenticated CRUD: create → list → detail (logLen!) → exit →
    /// delete-idempotent, sessionId reaching the child argv, cwd validation,
    /// and DELETE terminating a live run with an exit report.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn run_crud_lifecycle_and_kill_report() {
        let engines = serde_json::json!({
            "echo": { "cmd": "/bin/sh", "args": ["-c", "printf 'line1\\nline2\\n'"] },
            "argv-probe": probe_engines()["argv-probe"].clone(),
            "sleeper": probe_engines()["sleeper"].clone()
        });
        let (app, dir, token) = agent_app(Some(engines), Some("user:pass"), "").await;
        let token = token.as_deref();

        // Create.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("echo", Value::Null))
            .unwrap();
        let (status, json, text) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let id = json["id"].as_str().unwrap().to_string();
        assert!(id.starts_with("run-"), "{id}");
        assert_eq!(json["engine"], "echo");
        assert!(json["state"] == "running" || json["state"] == "exited");
        // The pump races the response build; the log can only be a prefix.
        assert!(json["logLen"].as_u64().unwrap() <= 12);

        // List shows id/engine/state/exitCode.
        let (status, json, _) = json_response(
            &app,
            authed(
                Request::builder()
                    .uri("/api/agent/runs")
                    .body(Body::empty())
                    .unwrap(),
                token,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let runs = json["runs"].as_array().unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0]["id"], id);
        assert_eq!(runs[0]["engine"], "echo");
        assert!(runs[0]["state"] == "running" || runs[0]["state"] == "exited");

        // Detail gains the authoritative log length once exited.
        let exited = wait_exited(&app, token, &id).await;
        assert_eq!(exited["exitCode"], 0);
        assert!(exited["exitSignal"].is_null());
        assert_eq!(exited["logLen"], 12, "line1\\nline2\\n == 12 bytes");
        let logged = tokio::fs::read(dir.join("logs").join(format!("{id}.log")))
            .await
            .unwrap();
        assert_eq!(logged, b"line1\nline2\n");

        // DELETE on an exited run is idempotent and reports the exit.
        let request = Request::builder()
            .method("DELETE")
            .uri(format!("/api/agent/runs/{id}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["state"], "exited");
        assert_eq!(json["exitCode"], 0);

        // Unknown ids: 404 on both verbs.
        for method in ["GET", "DELETE"] {
            let request = Request::builder()
                .method(method)
                .uri("/api/agent/runs/run-does-not-exist")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, authed(request, token)).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
            assert_eq!(json["error"], "run_not_found");
        }

        // sessionId rides the camelCase body into the resume flag.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body(
                "argv-probe",
                serde_json::json!({ "sessionId": "sess-77" }),
            ))
            .unwrap();
        let (status, json, _) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::CREATED);
        let argv_id = json["id"].as_str().unwrap().to_string();
        wait_exited(&app, token, &argv_id).await;
        let logged = tokio::fs::read(dir.join("logs").join(format!("{argv_id}.log")))
            .await
            .unwrap();
        assert_eq!(logged, b"ARG=--session-id\nARG=sess-77\nARG=hello\n");

        // cwd validation: missing or relative directories are 400s.
        for cwd in ["/nonexistent-ttyx-cwd-63", "relative/path"] {
            let request = Request::builder()
                .method("POST")
                .uri("/api/agent/runs")
                .header(header::CONTENT_TYPE, "application/json")
                .body(create_body("echo", serde_json::json!({ "cwd": cwd })))
                .unwrap();
            let (status, json, _) = json_response(&app, authed(request, token)).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{cwd}");
            assert_eq!(json["error"], "bad_cwd");
        }

        // DELETE terminates a LIVE run and reports the signal exit.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("sleeper", Value::Null))
            .unwrap();
        let (status, json, _) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::CREATED);
        let sleeper_id = json["id"].as_str().unwrap().to_string();

        let request = Request::builder()
            .method("DELETE")
            .uri(format!("/api/agent/runs/{sleeper_id}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, authed(request, token)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(json["state"], "exited");
        assert!(json["exitCode"].is_null(), "SIGKILL has no exit code");
        #[cfg(unix)]
        assert_eq!(json["exitSignal"], 9);

        // The killed run stays listed as exited (registry keeps history).
        let (status, json) = run_detail(&app, token, &sleeper_id).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["state"], "exited");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    fn put_request(uri: &str, body: &str) -> Request<Body> {
        Request::builder()
            .method("PUT")
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    }

    fn post_run(engine: &str, extra: Value) -> Request<Body> {
        Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body(engine, extra))
            .unwrap()
    }

    async fn get_engines(app: &Router, token: Option<&str>) -> Value {
        let request = Request::builder()
            .uri("/api/agent/engines")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(app, authed(request, token)).await;
        assert_eq!(status, StatusCode::OK);
        json
    }

    /// Task 8.4 rollback: a document written before the settings sections
    /// existed is readable, editable, and still valid after the save.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_legacy_engines_document_can_be_read_and_edited() {
        let legacy = serde_json::json!({
            "probe": {
                "cmd": "/bin/sh",
                "args": ["-c", "printf 'hi\\n'"],
                "prompt_via": "stdin"
            }
        });
        let (app, dir, token) = agent_app(Some(legacy), None, "").await;

        // Read: the old entry projects with empty/new optional fields.
        let listing = get_engines(&app, token.as_deref()).await;
        let engines = listing["engines"].as_array().expect("engines array");
        assert_eq!(engines.len(), 1);
        assert_eq!(engines[0]["name"], "probe");
        assert_eq!(engines[0]["models"].as_array().unwrap().len(), 0);
        assert!(engines[0]["baseUrl"].is_null());
        assert!(engines[0]["apiKeyEnv"].is_null());
        assert_eq!(engines[0]["apiKeySet"], false);

        // Edit: add the new fields through the route and keep the old shape.
        let body = serde_json::json!({
            "engines": {
                "probe": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "printf 'hi\\n'"],
                    "promptVia": "stdin",
                    "models": ["legacy-model"],
                    "baseUrl": "https://legacy.example.test"
                }
            }
        });
        let (status, _, text) = json_response(
            &app,
            authed(
                put_request("/api/agent/engines", &body.to_string()),
                token.as_deref(),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");

        // The written document still loads as a registry, and a restart reads
        // it back unchanged.
        let written: Value = serde_json::from_str(
            &tokio::fs::read_to_string(dir.join("engines.json"))
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(written["engines"]["probe"]["models"][0], "legacy-model");
        let registry = crate::config::EngineRegistry::from_config_value(&written)
            .expect("saved document parses");
        assert_eq!(registry.public_list_with(&|_| false).len(), 1);
    }

    /// Task 5.3/5.5: a valid save replaces the registry document (keeping
    /// unrelated top-level keys) and the listing reflects it immediately.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn saving_engines_replaces_the_registry_and_keeps_other_document_keys() {
        let (app, dir, token) = agent_app(Some(probe_engines()), None, "").await;
        let path = dir.join("engines.json");
        // Add an unrelated top-level key the route must preserve.
        let mut document: Value =
            serde_json::from_str(&tokio::fs::read_to_string(&path).await.unwrap()).unwrap();
        document["theme"] = Value::String("dark".into());
        tokio::fs::write(&path, document.to_string()).await.unwrap();

        let body = serde_json::json!({
            "engines": {
                "saved": {
                    "cmd": "/bin/echo",
                    "args": ["{model}"],
                    "models": ["m1", "m2"],
                    "baseUrl": "https://api.example.test",
                    "env": { "KEY": "${secret:TTYX_SAVED_KEY}" },
                    "promptVia": "argv-last"
                }
            }
        });
        let (status, json, text) = json_response(
            &app,
            authed(
                put_request("/api/agent/engines", &body.to_string()),
                token.as_deref(),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let engines = json["engines"].as_array().expect("engines array");
        assert_eq!(engines.len(), 1);
        assert_eq!(engines[0]["name"], "saved");
        assert_eq!(engines[0]["models"][1], "m2");
        assert_eq!(engines[0]["apiKeyEnv"], "KEY");
        assert!(
            !text.contains("TTYX_SAVED_KEY"),
            "secret name leaked: {text}"
        );

        // Unrelated keys survive; the replaced engine is gone.
        let written: Value =
            serde_json::from_str(&tokio::fs::read_to_string(&path).await.unwrap()).unwrap();
        assert_eq!(written["theme"], "dark");
        assert!(written["engines"].get("probe").is_none());
        assert_eq!(written["engines"]["saved"]["cmd"], "/bin/echo");

        // The listing is served from the swapped in-memory registry.
        let listing = get_engines(&app, token.as_deref()).await;
        assert_eq!(listing["engines"].as_array().unwrap().len(), 1);
        assert_eq!(listing["engines"][0]["name"], "saved");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.2/5.5: an invalid save is a 400 with per-field messages and
    /// touches neither the file nor the live registry.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn invalid_engine_save_is_rejected_without_side_effects() {
        let (app, dir, token) = agent_app(Some(probe_engines()), None, "").await;
        let path = dir.join("engines.json");
        let before = tokio::fs::read_to_string(&path).await.unwrap();

        let body = serde_json::json!({
            "engines": {
                "fine": { "cmd": "/bin/echo" },
                "bad name": { "cmd": "  " },
                "modelly": { "cmd": "x", "models": ["a", "a"] },
                "urlly": { "cmd": "x", "baseUrl": "ftp://nope" },
                "envly": { "cmd": "x", "env": { "K": "${secret:}" } }
            }
        });
        let (status, json, text) = json_response(
            &app,
            authed(
                put_request("/api/agent/engines", &body.to_string()),
                token.as_deref(),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["error"], "invalid_engines");
        let fields: Vec<&str> = json["fields"]
            .as_array()
            .unwrap()
            .iter()
            .map(|field| field["field"].as_str().unwrap())
            .collect();
        assert!(fields.contains(&"engines.bad name"), "{fields:?}");
        assert!(fields.contains(&"engines.bad name.cmd"), "{fields:?}");
        assert!(fields.contains(&"engines.modelly.models"), "{fields:?}");
        assert!(fields.contains(&"engines.urlly.baseUrl"), "{fields:?}");
        assert!(fields.contains(&"engines.envly.env.K"), "{fields:?}");
        // Every field error has a readable message.
        for field in json["fields"].as_array().unwrap() {
            assert!(field["message"].as_str().unwrap().len() > 3, "{field}");
        }

        assert_eq!(tokio::fs::read_to_string(&path).await.unwrap(), before);
        let listing = get_engines(&app, token.as_deref()).await;
        assert_eq!(listing["engines"].as_array().unwrap().len(), 3);

        // Malformed JSON (and an unknown field) are also plain 400s.
        let (status, json, _) = json_response(
            &app,
            authed(
                put_request("/api/agent/engines", "{ not json"),
                token.as_deref(),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "invalid_body");

        let (status, json, _) = json_response(
            &app,
            authed(
                put_request(
                    "/api/agent/engines",
                    &serde_json::json!({ "engines": { "x": { "cmd": "y", "modles": [] } } })
                        .to_string(),
                ),
                token.as_deref(),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "invalid_body");

        assert_eq!(tokio::fs::read_to_string(&path).await.unwrap(), before);
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// A server started without `--engines-config` cannot persist engine
    /// edits, so the write route is a 409 (the listing still works).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn saving_engines_without_a_config_file_is_conflict() {
        let (app, dir, token) = agent_app(None, None, "").await;
        let body = serde_json::json!({ "engines": {} }).to_string();
        let (status, json, text) = json_response(
            &app,
            authed(put_request("/api/agent/engines", &body), token.as_deref()),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{text}");
        assert_eq!(json["error"], "editing_unavailable");

        let listing = get_engines(&app, token.as_deref()).await;
        assert_eq!(listing["engines"].as_array().unwrap().len(), 0);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.6: a model the engine does not offer is rejected before any
    /// child exists; an offered one reaches the child's argv.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn run_requests_carry_a_validated_model() {
        let (app, dir, token) = agent_app(
            Some(serde_json::json!({
                "modeled": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "printf 'MODEL=%s\\n' \"$0\"", "{model}"],
                    "prompt_via": "stdin",
                    "models": ["fast", "slow"]
                },
                "unmodeled": { "cmd": "/bin/sh", "args": ["-c", "printf 'x'"] }
            })),
            None,
            "",
        )
        .await;

        let request = post_run("modeled", serde_json::json!({ "model": "unknown" }));
        let (status, json, text) = json_response(&app, authed(request, token.as_deref())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["error"], "unknown_model");

        let request = Request::builder()
            .uri("/api/agent/runs")
            .body(Body::empty())
            .unwrap();
        let (_, json, _) = json_response(&app, authed(request, token.as_deref())).await;
        assert!(
            json["runs"].as_array().unwrap().is_empty(),
            "rejection must not register a run: {json}"
        );

        // An engine with no models rejects a requested model too.
        let request = post_run("unmodeled", serde_json::json!({ "model": "fast" }));
        let (status, json, _) = json_response(&app, authed(request, token.as_deref())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "unknown_model");

        let request = post_run("modeled", serde_json::json!({ "model": "slow" }));
        let (status, json, text) = json_response(&app, authed(request, token.as_deref())).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let id = json["id"].as_str().expect("run id");
        let detail = wait_exited(&app, token.as_deref(), id).await;
        assert_eq!(detail["state"], "exited");
        let log = tokio::fs::read_to_string(dir.join("logs").join(format!("{id}.log")))
            .await
            .unwrap();
        assert_eq!(log, "MODEL=slow\n");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 7.2: the skills route lists project and user skills, needs auth,
    /// and never leaks a host path or manifest body.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn skills_route_lists_project_and_user_skills_without_paths() {
        let dir = temp_dir("skills").await;
        let workspace = dir.join("workspace");
        let home = dir.join("home");
        let project_skill = workspace.join(".pi/skills/openspec-propose");
        let user_skill = home.join(".agents/skills/impeccable");
        tokio::fs::create_dir_all(&project_skill).await.unwrap();
        tokio::fs::create_dir_all(&user_skill).await.unwrap();
        tokio::fs::write(
            project_skill.join("SKILL.md"),
            "---\nname: OpenSpec Propose\ndescription: Draft a change\n---\n\nSECRET BODY\n",
        )
        .await
        .unwrap();
        tokio::fs::write(
            user_skill.join("SKILL.md"),
            "---\nname: Impeccable\ndescription: Design review\n---\n\nSECRET BODY\n",
        )
        .await
        .unwrap();

        let mut config = Config::test_default();
        config.credential = Some("user:pass".to_string());
        config.file_root = Some(workspace.clone());
        config.agent_home = Some(home.clone());
        config.agent_log_dir = Some(dir.join("logs"));
        let token = config.encoded_credential();
        let app = build_app(config).await.expect("app builds");

        // Unauthenticated requests are rejected like every other agent route.
        let request = Request::builder()
            .uri("/api/agent/skills")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let request = Request::builder()
            .uri("/api/agent/skills")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, authed(request, token.as_deref())).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let skills = json["skills"].as_array().expect("skills array");
        assert_eq!(skills.len(), 2, "{text}");
        assert_eq!(skills[0]["id"], "project:.pi:openspec-propose");
        assert_eq!(skills[0]["source"], "project");
        assert_eq!(skills[0]["name"], "OpenSpec Propose");
        assert_eq!(skills[1]["source"], "user");
        assert!(!text.contains("SECRET BODY"), "{text}");
        assert!(!text.contains(workspace.to_str().unwrap()), "{text}");
        assert!(!text.contains(home.to_str().unwrap()), "{text}");
        assert!(!text.contains("SKILL.md"), "{text}");
        for entry in skills {
            assert_eq!(entry.as_object().unwrap().len(), 5, "{entry}");
        }

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 7.2: without a file root the project roots contribute nothing but
    /// the user roots still list (and an empty machine is an empty list, not
    /// an error).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn skills_route_without_a_workspace_lists_only_user_skills() {
        let dir = temp_dir("skills-no-workspace").await;
        let home = dir.join("home");
        let user_skill = home.join(".claude/skills/impeccable");
        tokio::fs::create_dir_all(&user_skill).await.unwrap();
        tokio::fs::write(
            user_skill.join("SKILL.md"),
            "---\nname: Impeccable\ndescription: Design review\n---\n",
        )
        .await
        .unwrap();

        let mut config = Config::test_default();
        config.file_root = None;
        config.agent_home = Some(home.clone());
        config.agent_log_dir = Some(dir.join("logs"));
        let app = build_app(config).await.expect("app builds");
        let request = Request::builder()
            .uri("/api/agent/skills")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(json["skills"].as_array().unwrap().len(), 1);
        assert_eq!(json["skills"][0]["id"], "user:.claude:impeccable");

        // No roots at all: fewer skills, still a 200.
        let mut empty_config = Config::test_default();
        empty_config.file_root = None;
        empty_config.agent_home = Some(dir.join("nobody"));
        empty_config.agent_log_dir = Some(dir.join("logs"));
        let empty_app = build_app(empty_config).await.expect("app builds");
        let request = Request::builder()
            .uri("/api/agent/skills")
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&empty_app, request).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert!(json["skills"].as_array().unwrap().is_empty());

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 7.5: a run carries resolved ids into the prompt index; an unknown
    /// or vanished id is rejected before spawning.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn runs_prepend_the_skills_index_and_reject_unknown_ids() {
        let dir = temp_dir("skills-run").await;
        let workspace = dir.join("workspace");
        let home = dir.join("home");
        let skill_dir = workspace.join(".pi/skills/openspec-propose");
        tokio::fs::create_dir_all(&skill_dir).await.unwrap();
        tokio::fs::create_dir_all(&home).await.unwrap();
        tokio::fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: OpenSpec Propose\ndescription: Draft a change\n---\n",
        )
        .await
        .unwrap();

        let mut config = Config::test_default();
        config.file_root = Some(workspace.clone());
        config.agent_home = Some(home.clone());
        config.agent_log_dir = Some(dir.join("logs"));
        let mut engines = serde_json::Map::new();
        engines.insert(
            "echo".to_string(),
            serde_json::json!({
                "cmd": "/bin/sh",
                "args": ["-c", "cat", "p0"],
                "prompt_via": "stdin"
            }),
        );
        let path = dir.join("engines.json");
        tokio::fs::write(&path, serde_json::json!({ "engines": engines }).to_string())
            .await
            .unwrap();
        config.engines_config = Some(path);
        let app = build_app(config).await.expect("app builds");

        let id = "project:.pi:openspec-propose";
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body(
                "echo",
                serde_json::json!({ "prompt": "compose me", "skills": [id] }),
            ))
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let run_id = json["id"].as_str().unwrap();
        wait_exited(&app, None, run_id).await;
        let log = tokio::fs::read_to_string(dir.join("logs").join(format!("{run_id}.log")))
            .await
            .unwrap();
        assert!(log.starts_with("## Available skills\n"), "{log}");
        assert!(
            log.contains("- OpenSpec Propose — Draft a change (manifest: "),
            "{log}"
        );
        assert!(log.ends_with("\n\ncompose me"), "{log}");

        // Unknown id: 400 naming it, nothing spawned.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body(
                "echo",
                serde_json::json!({ "skills": ["user:.pi:ghost"] }),
            ))
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["error"], "unknown_skill");
        assert!(text.contains("user:.pi:ghost"), "{text}");
        let request = Request::builder()
            .uri("/api/agent/runs")
            .body(Body::empty())
            .unwrap();
        let (_, json, _) = json_response(&app, request).await;
        assert_eq!(json["runs"].as_array().unwrap().len(), 1, "{json}");

        // Vanished manifest: the same rejection, still without spawning.
        tokio::fs::remove_file(skill_dir.join("SKILL.md"))
            .await
            .unwrap();
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body("echo", serde_json::json!({ "skills": [id] })))
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(json["error"], "unknown_skill");

        // No ids: the prompt reaches the engine unchanged.
        let request = Request::builder()
            .method("POST")
            .uri("/api/agent/runs")
            .header(header::CONTENT_TYPE, "application/json")
            .body(create_body(
                "echo",
                serde_json::json!({ "prompt": "plain prompt" }),
            ))
            .unwrap();
        let (status, json, text) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let plain_id = json["id"].as_str().unwrap();
        wait_exited(&app, None, plain_id).await;
        let log = tokio::fs::read_to_string(dir.join("logs").join(format!("{plain_id}.log")))
            .await
            .unwrap();
        assert_eq!(log, "plain prompt");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Routes honor the reverse-proxy base path exactly like the session API.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn agent_routes_mount_under_base_path() {
        let (app, dir, token) =
            agent_app(Some(probe_engines()), Some("user:pass"), "/mounted").await;

        let request = Request::builder()
            .uri("/mounted/api/agent/engines")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, authed(request, token.as_deref())).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["engines"].as_array().unwrap().len(), 3);

        let request = Request::builder()
            .uri("/api/agent/engines")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        // Unprefixed paths fall through to the static handler / 401, never
        // to the agent API.
        assert_ne!(response.status(), StatusCode::OK);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
