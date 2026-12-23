mod content;
mod error;
mod http;
mod pattern;
mod search;
mod service;
mod types;
mod util;

pub(crate) use service::atomic_replace;
pub(crate) use util::{etag, format_time};
mod watch;

#[allow(unused_imports)]
pub use content::{content_replace_handler, content_search_handler};
#[allow(unused_imports)]
pub use error::{error_response, ApiErrorBody, FileError};
#[allow(unused_imports)]
pub use http::{
    delete_handler, download_handler, mkdir_handler, navigation_handler, rename_handler,
    root_handler, text_get_handler, text_put_handler, tree_handler, upload_handler,
};
#[allow(unused_imports)]
pub use pattern::add_pruned_dir_name;
#[allow(unused_imports)]
pub use search::search_handler;
#[allow(unused_imports)]
pub use service::FileService;
#[allow(unused_imports)]
pub use types::{
    ByteRange, ContentMatch, ContentSearchFile, ContentSearchPage, ContentSearchQuery,
    CreatedDirectory, DeletedFile, FileMetadata, FileQuery, FileRoot, NavigationResult, RenameBody,
    RenamedPath, ReplaceBody, ReplaceEdit, ReplaceFileEdit, ReplaceResponse, ReplaceResult,
    SearchFile, SearchPage, TextFile, TreeEntry, TreePage,
};
#[allow(unused_imports)]
pub use watch::{watch_handler, WatchRegistry};

#[cfg(test)]
mod tests {
    use std::{
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    use bytes::Bytes;

    use super::{ByteRange, FileService, NavigationResult};

    static TEMP_ROOT_ID: AtomicU64 = AtomicU64::new(0);

    #[test]
    fn rejects_traversal_and_platform_paths() {
        for path in [
            "../secret",
            "/etc/passwd",
            r"dir\file",
            "C:\\file",
            "a/./b",
            "a/%2e%2e/b",
            "a/%2F/b",
        ] {
            assert!(FileService::relative_path(path).is_err(), "{path}");
        }
    }

    #[tokio::test]
    async fn resolves_cwd_against_canonical_workspace_root() {
        let root = temp_root().await;
        let nested = root.join("nested");
        tokio::fs::create_dir_all(nested.join("child"))
            .await
            .unwrap();
        tokio::fs::symlink(&nested, root.join("link"))
            .await
            .unwrap();
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        assert_eq!(
            service.resolve_navigation(&root).await,
            NavigationResult::WorkspaceRoot {
                path: String::new()
            }
        );
        assert_eq!(
            service.resolve_navigation(&nested.join("child")).await,
            NavigationResult::InWorkspace {
                path: "nested/child".to_string()
            }
        );
        assert_eq!(
            service.resolve_navigation(&root.join("missing")).await,
            NavigationResult::OutsideWorkspace
        );
        assert_eq!(
            service.resolve_navigation(&root.join("link")).await,
            NavigationResult::OutsideWorkspace
        );
        assert_eq!(
            service
                .resolve_navigation(std::path::Path::new("relative/cwd"))
                .await,
            NavigationResult::OutsideWorkspace
        );

        let outside = temp_root().await;
        assert_eq!(
            service.resolve_navigation(&outside).await,
            NavigationResult::OutsideWorkspace
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
        let _ = tokio::fs::remove_dir_all(&outside).await;
    }

    #[test]
    fn parses_single_ranges() {
        assert_eq!(
            FileService::parse_range("bytes=2-4", 10).unwrap(),
            ByteRange { start: 2, end: 4 }
        );
        assert_eq!(
            FileService::parse_range("bytes=5-", 10).unwrap(),
            ByteRange { start: 5, end: 9 }
        );
        assert_eq!(
            FileService::parse_range("bytes=-3", 10).unwrap(),
            ByteRange { start: 7, end: 9 }
        );
        assert!(FileService::parse_range("bytes=1-2,4-5", 10).is_err());
    }

    async fn temp_root() -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-file-service-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
                + u128::from(TEMP_ROOT_ID.fetch_add(1, Ordering::Relaxed))
        ));
        let _ = tokio::fs::remove_dir_all(&root).await;
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    #[tokio::test]
    async fn list_and_read_text_round_trip() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        let dir = root.join("nested");
        tokio::fs::create_dir_all(&dir).await.unwrap();
        tokio::fs::write(dir.join("alpha.txt"), b"hello")
            .await
            .unwrap();
        tokio::fs::write(root.join("beta.txt"), b"world")
            .await
            .unwrap();

        let page = service.list("", 10, None).await.unwrap();
        assert_eq!(page.entries.len(), 2);
        assert!(page.entries.iter().any(|entry| entry.name == "beta.txt"));
        assert!(page.entries.iter().any(|entry| entry.name == "nested"));

        let file = service.read_text("beta.txt").await.unwrap();
        assert_eq!(file.content, "world");
        assert_eq!(file.path, "beta.txt");

        let updated = service
            .save_text("beta.txt", &file.etag, Bytes::from_static(b"updated"))
            .await
            .unwrap();
        assert_eq!(updated.size, 7);
        assert_eq!(
            service.read_text("beta.txt").await.unwrap().content,
            "updated"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn upload_rejects_existing_file_when_create_only() {
        let root = temp_root().await;
        let service = FileService::new(&root, 2048, 2048).await.unwrap();

        service
            .write_upload("hello.txt", Bytes::from_static(b"first"), false, false)
            .await
            .unwrap();

        let conflict = service
            .write_upload("hello.txt", Bytes::from_static(b"second"), true, false)
            .await;
        assert!(conflict.is_err());
        assert_eq!(conflict.unwrap_err().code, "conflict");

        let file = service.read_text("hello.txt").await.unwrap();
        assert_eq!(file.content, "first");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// `mkdir=1` (task: file-service directory-ensure): nested parents are
    /// created inside the root, top-level creates stay a no-op, overwrites
    /// and create-only conflicts keep their semantics.
    #[tokio::test]
    async fn upload_with_mkdir_creates_nested_parent_dirs() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        let metadata = service
            .write_upload(
                "notes/runs/run-1.ndjson",
                Bytes::from_static(b"{}\n"),
                false,
                true,
            )
            .await
            .unwrap();
        assert_eq!(metadata.path, "notes/runs/run-1.ndjson");
        let on_disk = tokio::fs::read(root.join("notes/runs/run-1.ndjson"))
            .await
            .unwrap();
        assert_eq!(on_disk, b"{}\n");

        // Top-level file: nothing to create, still succeeds.
        service
            .write_upload("book.md", Bytes::from_static(b"# b"), false, true)
            .await
            .unwrap();
        assert_eq!(service.read_text("book.md").await.unwrap().content, "# b");

        // Re-upload over the created tree overwrites (not create-only).
        let second = service
            .write_upload(
                "notes/runs/run-1.ndjson",
                Bytes::from_static(b"{}\n{}\n"),
                false,
                true,
            )
            .await
            .unwrap();
        assert_eq!(second.size, 6);

        // mkdir + create-only still conflicts on an existing destination.
        let conflict = service
            .write_upload(
                "notes/runs/run-1.ndjson",
                Bytes::from_static(b"x"),
                true,
                true,
            )
            .await;
        assert_eq!(conflict.unwrap_err().code, "conflict");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Without the opt-in param, a missing parent still fails exactly as
    /// before — no default behavior change to the upload endpoint.
    #[tokio::test]
    async fn upload_without_mkdir_keeps_rejecting_missing_parents() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        let error = service
            .write_upload(
                "missing/dir/file.txt",
                Bytes::from_static(b"x"),
                false,
                false,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, "not_found");
        assert!(!root.join("missing").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Containment: mkdir never escapes the workspace root — traversal and
    /// platform paths are rejected up front, symlinked chain components are
    /// refused, and a file as an intermediate component is path_not_directory.
    #[tokio::test]
    async fn mkdir_rejects_escapes_symlinks_and_file_intermediates() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();

        for path in [
            "../escape/x.md",
            "/etc/ttyx-mkdir-probe.md",
            "a/../../b.md",
            "dir\\file.md",
            "C:\\x.md",
            "a/%2e%2e/b.md",
        ] {
            let error = service
                .write_upload(path, Bytes::from_static(b"x"), false, true)
                .await
                .unwrap_err();
            assert_eq!(error.code, "bad_request", "{path}");
        }

        // Symlinked intermediate directory in the chain.
        tokio::fs::create_dir_all(root.join("real")).await.unwrap();
        tokio::fs::symlink(root.join("real"), root.join("link"))
            .await
            .unwrap();
        let error = service
            .write_upload("link/x.md", Bytes::from_static(b"x"), false, true)
            .await
            .unwrap_err();
        assert_eq!(error.code, "bad_request");

        // Intermediate component that is a regular file.
        tokio::fs::write(root.join("file.txt"), b"f").await.unwrap();
        let error = service
            .write_upload("file.txt/x/y.md", Bytes::from_static(b"x"), false, true)
            .await
            .unwrap_err();
        assert_eq!(error.code, "path_not_directory");

        // Nothing leaked beside or above the root.
        assert!(!root.parent().unwrap().join("escape").exists());
        assert!(!root.join("link/x.md").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: the opt-in param rides the EXISTING upload route behind
    /// the shared auth middleware — unauthenticated requests are rejected
    /// without creating anything, and the param-less default still 404s on a
    /// missing parent.
    #[tokio::test]
    async fn upload_mkdir_route_requires_authentication() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let request = |auth: Option<&str>| {
            let mut builder = Request::builder()
                .method("POST")
                .uri("/api/files/upload?path=notes%2Fbook.md&mkdir=1");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder.body(Body::from("---\nbook\n")).unwrap()
        };

        let response = app.clone().oneshot(request(None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert!(
            !root.join("notes").exists(),
            "a rejected request must not create anything"
        );

        let response = app.clone().oneshot(request(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["path"], "notes/book.md");
        assert_eq!(
            tokio::fs::read(root.join("notes/book.md")).await.unwrap(),
            b"---\nbook\n"
        );

        // Default behavior without the param: missing parent still fails.
        let plain = Request::builder()
            .method("POST")
            .uri("/api/files/upload?path=other%2Fbook.md")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::from("x"))
            .unwrap();
        let response = app.clone().oneshot(plain).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(!root.join("other").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: `DELETE /api/files/text?path=` rides the existing text
    /// route behind the shared auth middleware — unauthenticated deletes are
    /// rejected without removing anything, an authenticated delete returns
    /// the deleted path and removes the file (a later read is a structured
    /// not-found), and a missing file is the structured 404 body.
    #[tokio::test]
    async fn delete_route_requires_authentication_and_removes_file() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::create_dir_all(root.join("runs")).await.unwrap();
        tokio::fs::write(root.join("runs/run-1.ndjson"), b"{}\n")
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let request = |auth: Option<&str>| {
            let mut builder = Request::builder()
                .method("DELETE")
                .uri("/api/files/text?path=runs%2Frun-1.ndjson");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder.body(Body::empty()).unwrap()
        };

        let response = app.clone().oneshot(request(None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert!(
            root.join("runs/run-1.ndjson").exists(),
            "a rejected request must not remove anything"
        );

        let response = app.clone().oneshot(request(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["path"], "runs/run-1.ndjson");
        assert!(!root.join("runs/run-1.ndjson").exists());

        // A subsequent read of the deleted path is the structured not-found.
        let read = Request::builder()
            .uri("/api/files/text?path=runs%2Frun-1.ndjson")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(read).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"], "not_found");

        // Deleting a missing file: structured 404 with a stable error code.
        let missing = Request::builder()
            .method("DELETE")
            .uri("/api/files/text?path=runs%2Fgone.ndjson")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(missing).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"], "not_found");
        assert_eq!(json["path"], "runs/gone.ndjson");

        // A directory target is the structured path-type error.
        let directory = Request::builder()
            .method("DELETE")
            .uri("/api/files/text?path=runs")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(directory).await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"], "path_not_file");
        assert!(root.join("runs").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Same-origin checking for mutations lives in the shared auth
    /// middleware (any non-GET under `/api/files/`): with `--check-origin`
    /// active, a cross-origin DELETE is rejected before reaching the
    /// handler and a same-origin one succeeds — exactly the put/upload
    /// treatment.
    #[tokio::test]
    async fn delete_route_rejects_cross_origin_mutations() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("note.md"), b"x").await.unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        config.check_origin = true;
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let request = |origin: &str| {
            Request::builder()
                .method("DELETE")
                .uri("/api/files/text?path=note.md")
                .header(header::AUTHORIZATION, format!("Basic {token}"))
                .header(header::HOST, "example.com")
                .header(header::ORIGIN, origin)
                .body(Body::empty())
                .unwrap()
        };

        let response = app
            .clone()
            .oneshot(request("http://evil.example"))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert!(
            root.join("note.md").exists(),
            "a cross-origin rejection must not change workspace content"
        );

        let response = app
            .clone()
            .oneshot(request("http://example.com"))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(!root.join("note.md").exists());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: the new mutation routes ride the shared auth middleware
    /// beside the existing `/api/files/*` routes — unauthenticated mkdir and
    /// rename requests are rejected without touching the workspace,
    /// authenticated ones succeed with the structured success bodies, and
    /// with `--check-origin` active a cross-origin mutation is refused
    /// before reaching the handler (same treatment as delete/put/upload).
    #[tokio::test]
    async fn mkdir_and_rename_routes_require_authentication_and_same_origin() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("a.txt"), b"alpha")
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        config.check_origin = true;
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let mkdir = |auth: Option<&str>, origin: Option<&str>| {
            let mut builder = Request::builder()
                .method("POST")
                .uri("/api/files/mkdir?path=docs%2Fplans");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            if let Some(origin) = origin {
                builder = builder
                    .header(header::HOST, "example.com")
                    .header(header::ORIGIN, origin);
            }
            builder.body(Body::empty()).unwrap()
        };
        let rename = |auth: Option<&str>| {
            let mut builder = Request::builder()
                .method("POST")
                .uri("/api/files/rename")
                .header("content-type", "application/json");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder
                .body(Body::from(r#"{"path":"a.txt","newPath":"b.txt"}"#))
                .unwrap()
        };

        // Unauthenticated: rejected, nothing created or moved.
        let response = app.clone().oneshot(mkdir(None, None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let response = app.clone().oneshot(rename(None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert!(!root.join("docs").exists());
        assert!(root.join("a.txt").exists());

        // Cross-origin with --check-origin: refused before the handler.
        let response = app
            .clone()
            .oneshot(mkdir(Some(&token), Some("http://evil.example")))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert!(!root.join("docs").exists());

        // Same-origin + authenticated mkdir: 200 with the created path.
        let response = app
            .clone()
            .oneshot(mkdir(Some(&token), Some("http://example.com")))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["path"], "docs/plans");
        assert!(root.join("docs/plans").is_dir());

        // Authenticated rename: 200 with the new path.
        let response = app.clone().oneshot(rename(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["path"], "b.txt");
        assert!(!root.join("a.txt").exists());
        assert_eq!(tokio::fs::read(root.join("b.txt")).await.unwrap(), b"alpha");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn searches_files_by_basename_with_deterministic_pagination() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join("nested"))
            .await
            .unwrap();
        tokio::fs::write(root.join("alpha.rs"), b"a").await.unwrap();
        tokio::fs::write(root.join("nested/beta.rs"), b"bb")
            .await
            .unwrap();
        tokio::fs::write(root.join("nested/readme.txt"), b"r")
            .await
            .unwrap();

        let first = service.search("*.rs", "", 1, None).await.unwrap();
        assert_eq!(first.files.len(), 1);
        assert!(!first.complete);
        let second = service
            .search("*.rs", "", 10, first.next_cursor.as_deref())
            .await
            .unwrap();
        assert_eq!(second.files.len(), 1);
        assert!(second.complete);
        assert_ne!(first.files[0].path, second.files[0].path);

        let nested = service.search("read", "nested", 10, None).await.unwrap();
        assert_eq!(nested.files[0].path, "nested/readme.txt");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn list_and_search_exclude_hidden_entries_by_default() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::create_dir_all(root.join(".hidden"))
            .await
            .unwrap();
        tokio::fs::write(root.join(".hidden/secret.rs"), b"secret")
            .await
            .unwrap();
        tokio::fs::write(root.join(".env"), b"secret")
            .await
            .unwrap();
        tokio::fs::write(root.join("visible.rs"), b"visible")
            .await
            .unwrap();

        let page = service.list("", 10, None).await.unwrap();
        assert_eq!(page.entries.len(), 1);
        assert_eq!(page.entries[0].name, "visible.rs");

        let page = service.search("*.rs", "", 10, None).await.unwrap();
        assert_eq!(page.files.len(), 1);
        assert_eq!(page.files[0].path, "visible.rs");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn search_rejects_empty_queries_and_mismatched_cursors() {
        let root = temp_root().await;
        let service = FileService::new(&root, 1024, 1024).await.unwrap();
        tokio::fs::write(root.join("alpha.txt"), b"a")
            .await
            .unwrap();
        let page = service.search("alpha", "", 1, None).await.unwrap();
        let cursor = page.next_cursor.unwrap();
        assert!(service.search("beta", "", 1, Some(&cursor)).await.is_err());
        assert!(service
            .search("alpha", "nested", 1, Some(&cursor))
            .await
            .is_err());
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: the content-search and verified-replace routes ride the
    /// shared auth middleware inside the conditional file router —
    /// unauthenticated requests are rejected before any traversal, and both
    /// endpoints honor the configured base path. Without a file root the
    /// routes are not mounted at all.
    #[tokio::test]
    async fn content_routes_require_authentication_and_honor_base_path() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("note.txt"), b"needle\n")
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        config.base_path = "/mounted".to_string();
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let search = |auth: Option<&str>| {
            let mut builder =
                Request::builder().uri("/mounted/api/files/content/search?query=needle");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder.body(Body::empty()).unwrap()
        };
        let replace = |auth: Option<&str>| {
            let mut builder = Request::builder()
                .method("POST")
                .uri("/mounted/api/files/content/replace")
                .header("content-type", "application/json");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder.body(Body::from(r#"{"files":[]}"#)).unwrap()
        };

        for request in [search(None), replace(None)] {
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        }
        let response = app.clone().oneshot(search(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        // Empty batch is the structured bad_request once authorized.
        let response = app.clone().oneshot(replace(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"], "bad_request");

        // Without a file root the routes are not mounted at all: the GET
        // falls through to the static catch-all (404), the POST matches it
        // only by path and is refused by method (405) — both unavailable.
        let mut config = crate::config::Config::test_default();
        config.file_root = None;
        let app: Router = crate::build_app(config).await.unwrap();
        let request = Request::builder()
            .uri("/api/files/content/search?query=needle")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let request = Request::builder()
            .method("POST")
            .uri("/api/files/content/replace")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"files":[]}"#))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: grouped end-to-end results — every pinned field of the
    /// response shape is present with the right casing, the byte offsets
    /// slice the file back to the matched text, and the aggregate skip
    /// counters report files that could not be searched.
    #[tokio::test]
    async fn content_search_route_returns_grouped_results_and_skipped_counts() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("note.txt"), b"logger\nlog one\nlog two\n")
            .await
            .unwrap();
        tokio::fs::write(root.join("binary.bin"), [0xff, 0x00, 0xfe, b'x'])
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/files/content/search?query=log")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["files"].as_array().unwrap().len(), 1);
        let group = &json["files"][0];
        assert_eq!(group["path"], "note.txt");
        assert!(
            group["etag"].as_str().unwrap().starts_with("sha256:"),
            "the etag tags the scanned content bytes"
        );
        assert_eq!(group["totalMatches"], 3);
        assert_eq!(group["truncated"], false);
        let first = &group["matches"][0];
        assert_eq!(first["line"], 1);
        assert_eq!(first["column"], 1);
        assert_eq!(first["match"], "log");
        assert_eq!(first["lineText"], "logger");
        // The absolute byte offsets slice the raw file back to the match.
        let bytes = std::fs::read(root.join("note.txt")).unwrap();
        let (start, end) = (
            first["start"].as_u64().unwrap() as usize,
            first["end"].as_u64().unwrap() as usize,
        );
        assert_eq!(&bytes[start..end], b"log");
        // Completed searches carry no cursor but always carry the counters.
        assert_eq!(json["complete"], true);
        assert!(json.get("nextCursor").is_none());
        assert_eq!(json["skippedBinary"], 1);
        assert_eq!(json["skippedLarge"], 0);

        // Flags ride the same string-flag convention as the other routes:
        // whole-word excludes `logger`, match-case narrows case-insensitively.
        let request = Request::builder()
            .uri("/api/files/content/search?query=log&wholeWord=1")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["files"][0]["totalMatches"], 2);
        let request = Request::builder()
            .uri("/api/files/content/search?query=LOG&matchCase=true")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["files"].as_array().unwrap().len(), 0);
        assert_eq!(json["complete"], true);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: bad parameters are rejected as structured errors before
    /// any traversal, and error bodies never disclose host paths.
    #[tokio::test]
    async fn content_search_route_rejects_bad_params_without_disclosing_paths() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("note.txt"), b"needle\n")
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let probe = |uri: &str| {
            Request::builder()
                .uri(uri)
                .header(header::AUTHORIZATION, format!("Basic {token}"))
                .body(Body::empty())
                .unwrap()
        };
        let cases = [
            (
                "/api/files/content/search",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=%28unclosed&regex=1",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=needle&cursor=%%%",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=needle&path=..",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=needle&path=%2e%2e%2fnote.txt",
                StatusCode::BAD_REQUEST,
                "bad_request",
            ),
            (
                "/api/files/content/search?query=needle&path=missing",
                StatusCode::NOT_FOUND,
                "not_found",
            ),
        ];
        for (uri, status, code) in cases {
            let response = app.clone().oneshot(probe(uri)).await.unwrap();
            assert_eq!(response.status(), status, "{uri}");
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let text = String::from_utf8(body.to_vec()).unwrap();
            let json: serde_json::Value = serde_json::from_str(&text).unwrap();
            assert_eq!(json["error"], code, "{uri}");
            assert!(!text.contains(root.to_str().unwrap()), "{uri}: {text}");
        }

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: the verified replace batch reports per-file outcomes —
    /// replaced with the new entity tag, conflict for stale tags, and a
    /// structured per-file error — while the file API's same-origin check
    /// refuses cross-origin posts before any file is touched. Host paths
    /// never leak into bodies.
    #[tokio::test]
    async fn content_replace_route_reports_outcomes_and_enforces_same_origin() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        tokio::fs::write(root.join("a.txt"), b"hello\n")
            .await
            .unwrap();
        tokio::fs::write(root.join("b.txt"), b"world\n")
            .await
            .unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(root.clone());
        config.credential = Some("user:pass".to_string());
        config.check_origin = true;
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let read_etag = |app: &Router, token: &str, path: &str| {
            let request = Request::builder()
                .uri(format!("/api/files/text?path={path}"))
                .header(header::AUTHORIZATION, format!("Basic {token}"))
                .body(Body::empty())
                .unwrap();
            let app = app.clone();
            async move {
                let response = app.oneshot(request).await.unwrap();
                let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                    .await
                    .unwrap();
                let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
                json["etag"].as_str().unwrap().to_string()
            }
        };
        let replace = |auth: Option<&str>, origin: Option<&str>, body: String| {
            let mut builder = Request::builder()
                .method("POST")
                .uri("/api/files/content/replace")
                .header("content-type", "application/json");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            if let Some(origin) = origin {
                builder = builder
                    .header(header::HOST, "example.com")
                    .header(header::ORIGIN, origin);
            }
            builder.body(Body::from(body)).unwrap()
        };

        // Cross-origin posts are refused before any file is touched.
        let etag_a = read_etag(&app, &token, "a.txt").await;
        let stale_b = read_etag(&app, &token, "b.txt").await;
        let batch = |etag_a: &str, etag_b: &str| {
            serde_json::json!({
                "files": [
                    { "path": "a.txt", "etag": etag_a,
                      "edits": [ { "start": 0, "end": 5, "replacement": "bye" } ] },
                    { "path": "b.txt", "etag": etag_b,
                      "edits": [ { "start": 0, "end": 5, "replacement": "bye" } ] },
                    { "path": "missing.txt", "etag": "sha256:whatever",
                      "edits": [ { "start": 0, "end": 0, "replacement": "x" } ] }
                ]
            })
            .to_string()
        };
        let response = app
            .clone()
            .oneshot(replace(
                Some(&token),
                Some("http://evil.example"),
                batch(&etag_a, "x"),
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            tokio::fs::read(root.join("a.txt")).await.unwrap(),
            b"hello\n"
        );

        // Same-origin mixed batch: replaced + conflict + structured error.
        tokio::fs::write(root.join("b.txt"), b"changed\n")
            .await
            .unwrap();
        let response = app
            .clone()
            .oneshot(replace(
                Some(&token),
                Some("http://example.com"),
                batch(&etag_a, &stale_b),
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let text = String::from_utf8(body.to_vec()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        let results = json["results"].as_array().unwrap();
        assert_eq!(results.len(), 3);
        assert_eq!(results[0]["status"], "replaced");
        assert!(results[0]["etag"].as_str().unwrap().starts_with("sha256:"));
        assert!(results[0].get("code").is_none());
        assert_eq!(results[1]["status"], "conflict");
        assert!(results[1].get("etag").is_none());
        assert_eq!(results[2]["status"], "error");
        assert_eq!(results[2]["code"], "not_found");
        assert_eq!(results[2]["path"], "missing.txt");
        assert!(!text.contains(root.to_str().unwrap()), "{text}");
        // Only the verified file changed; the stale one is untouched.
        assert_eq!(tokio::fs::read(root.join("a.txt")).await.unwrap(), b"bye\n");
        assert_eq!(
            tokio::fs::read(root.join("b.txt")).await.unwrap(),
            b"changed\n"
        );

        // Whole-request failures reject the batch before any file is read:
        // an invalid regex never expands anything.
        let etag_a = read_etag(&app, &token, "a.txt").await;
        let body = serde_json::json!({
            "query": "(unclosed",
            "regex": true,
            "files": [ { "path": "a.txt", "etag": etag_a,
                "edits": [ { "start": 0, "end": 3, "replacement": "x" } ] } ]
        })
        .to_string();
        let response = app
            .clone()
            .oneshot(replace(Some(&token), None, body))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"], "bad_request");
        assert_eq!(tokio::fs::read(root.join("a.txt")).await.unwrap(), b"bye\n");

        // A regex batch expands capture references server-side ($1).
        let etag_a = read_etag(&app, &token, "a.txt").await;
        let body = serde_json::json!({
            "query": "b(y)e", "matchCase": true, "regex": true,
            "files": [ { "path": "a.txt", "etag": etag_a,
                "edits": [ { "start": 0, "end": 3, "replacement": "b$1$1" } ] } ]
        })
        .to_string();
        let response = app
            .clone()
            .oneshot(replace(Some(&token), None, body))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["results"][0]["status"], "replaced");
        assert_eq!(tokio::fs::read(root.join("a.txt")).await.unwrap(), b"byy\n");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Route level: `GET /api/files/root` answers the canonical file root
    /// behind the shared auth middleware — an unauthenticated request is
    /// rejected, and a configured symlink is answered with the directory it
    /// resolves to, which is the path the browser extension host authors its
    /// workspace folder from.
    #[tokio::test]
    async fn root_route_reports_the_canonical_root_and_requires_authentication() {
        use axum::{
            body::Body,
            http::{header, Request, StatusCode},
            Router,
        };
        use tower::util::ServiceExt;

        let root = temp_root().await;
        let parent = temp_root().await;
        let link = parent.join("link");
        tokio::fs::symlink(&root, &link).await.unwrap();
        let mut config = crate::config::Config::test_default();
        config.file_root = Some(link.clone());
        config.credential = Some("user:pass".to_string());
        let token = config.encoded_credential().unwrap();
        let app: Router = crate::build_app(config).await.unwrap();

        let request = |auth: Option<&str>| {
            let mut builder = Request::builder().uri("/api/files/root");
            if let Some(token) = auth {
                builder = builder.header(header::AUTHORIZATION, format!("Basic {token}"));
            }
            builder.body(Body::empty()).unwrap()
        };

        let response = app.clone().oneshot(request(None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let response = app.clone().oneshot(request(Some(&token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        let canonical = tokio::fs::canonicalize(&root).await.unwrap();
        assert_eq!(json["path"], canonical.to_str().unwrap());

        let _ = tokio::fs::remove_dir_all(&root).await;
        let _ = tokio::fs::remove_dir_all(&parent).await;
    }
}
