use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use serde::Serialize;

use crate::{file_service::FileService, git_service::GitService, projects::error::ProjectError};

/// The identifier the configured file root is registered under. A client
/// that names no project gets this one.
pub(crate) const DEFAULT_PROJECT_ID: &str = "default";

/// One workspace root: the project's canonical path and the services that
/// answer for it.
pub(crate) struct Project {
    pub id: String,
    /// The canonical path the project serves.
    pub root: PathBuf,
    pub files: Arc<FileService>,
    pub git: Arc<GitService>,
}

impl std::fmt::Debug for Project {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Project")
            .field("id", &self.id)
            .field("root", &self.root)
            .finish()
    }
}

/// The public shape of a project: the identifier a client names and the
/// path the server pinned for it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectInfo {
    pub id: String,
    pub path: String,
    /// Whether this project answers requests that name no project.
    #[serde(rename = "default")]
    pub is_default: bool,
}

#[derive(Default)]
struct RegistryState {
    projects: HashMap<String, Arc<Project>>,
    /// Registration order, so the listing is stable.
    order: Vec<String>,
    /// Monotonic counter behind the generated identifiers, so a removed
    /// project's id is never handed out again.
    next_id: u64,
}

/// The registered projects, the default project, and the area a
/// client-registered path may live in.
pub(crate) struct ProjectRegistry {
    state: Mutex<RegistryState>,
    default_id: String,
    permitted_parent: PathBuf,
    text_limit: u64,
    upload_limit: u64,
}

impl ProjectRegistry {
    /// Build the registry with the configured file root as its default
    /// project. The permitted parent is the area a client-registered path
    /// may live in.
    pub(crate) async fn new(
        default_root: &Path,
        permitted_parent: &Path,
        text_limit: u64,
        upload_limit: u64,
    ) -> anyhow::Result<Self> {
        // A permitted parent that does not exist cannot canonicalize; keep
        // the literal path, which then matches no real directory.
        let permitted = match tokio::fs::canonicalize(permitted_parent).await {
            Ok(path) => path,
            Err(_) => permitted_parent.to_path_buf(),
        };
        let project = Self::build(
            DEFAULT_PROJECT_ID.to_string(),
            default_root,
            text_limit,
            upload_limit,
        )
        .await?;
        let mut state = RegistryState::default();
        state.projects.insert(project.id.clone(), project.clone());
        state.order.push(project.id.clone());
        Ok(Self {
            state: Mutex::new(state),
            default_id: project.id.clone(),
            permitted_parent: permitted,
            text_limit,
            upload_limit,
        })
    }

    async fn build(
        id: String,
        root: &Path,
        text_limit: u64,
        upload_limit: u64,
    ) -> Result<Arc<Project>, ProjectError> {
        let files = FileService::new(root, text_limit, upload_limit)
            .await
            .map_err(|error| {
                ProjectError::new(
                    "bad_request",
                    format!("The project path is not usable: {error}"),
                    Some(root.to_string_lossy().into_owned()),
                )
            })?;
        let git = GitService::new(root).await.map_err(|error| {
            ProjectError::new(
                "bad_request",
                format!("The project path is not usable: {error}"),
                Some(root.to_string_lossy().into_owned()),
            )
        })?;
        let canonical = files.root.clone();
        Ok(Arc::new(Project {
            id,
            root: canonical,
            files: Arc::new(files),
            git: Arc::new(git),
        }))
    }

    /// The identifier the default project is registered under.
    pub(crate) fn default_id(&self) -> &str {
        &self.default_id
    }

    /// The project a request names. An absent or empty id names the
    /// default project; an unknown one is an error, never a fallback.
    pub(crate) fn get(&self, id: Option<&str>) -> Result<Arc<Project>, ProjectError> {
        let state = self.state.lock().unwrap();
        let id = id
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .unwrap_or(self.default_id.as_str());
        state.projects.get(id).cloned().ok_or_else(|| {
            ProjectError::new(
                "unknown_project",
                format!("The project `{id}` is not registered."),
                None,
            )
        })
    }

    /// Every registered project, in registration order.
    pub(crate) fn list(&self) -> Vec<ProjectInfo> {
        let state = self.state.lock().unwrap();
        state
            .order
            .iter()
            .filter_map(|id| state.projects.get(id))
            .map(|project| ProjectInfo {
                id: project.id.clone(),
                path: project.root.to_string_lossy().into_owned(),
                is_default: project.id == self.default_id,
            })
            .collect()
    }

    /// Register a client-supplied path as a project. The path must name an
    /// existing directory that, after canonicalization, lies at or under the
    /// permitted parent; the canonical path is then pinned as the project's
    /// root.
    pub(crate) async fn register(&self, path: &Path) -> Result<Arc<Project>, ProjectError> {
        if !path.is_absolute() {
            return Err(ProjectError::new(
                "bad_request",
                "A project path must be absolute.",
                Some(path.to_string_lossy().into_owned()),
            ));
        }
        let canonical = tokio::fs::canonicalize(path).await.map_err(|_| {
            ProjectError::new(
                "not_found",
                "The project path does not name an existing directory.",
                Some(path.to_string_lossy().into_owned()),
            )
        })?;
        if !canonical.starts_with(&self.permitted_parent) {
            return Err(ProjectError::new(
                "permission_denied",
                "The project path is outside the permitted parent directory.",
                Some(path.to_string_lossy().into_owned()),
            ));
        }
        let metadata = tokio::fs::symlink_metadata(&canonical)
            .await
            .map_err(|error| {
                ProjectError::new(
                    "not_found",
                    format!("The project path could not be read: {error}"),
                    Some(path.to_string_lossy().into_owned()),
                )
            })?;
        if !metadata.is_dir() {
            return Err(ProjectError::new(
                "bad_request",
                "The project path is not a directory.",
                Some(path.to_string_lossy().into_owned()),
            ));
        }
        // A path already registered keeps its identity.
        let existing = {
            let state = self.state.lock().unwrap();
            state
                .order
                .iter()
                .find(|id| {
                    state
                        .projects
                        .get(*id)
                        .map(|project| project.root == canonical)
                        .unwrap_or(false)
                })
                .cloned()
        };
        if let Some(id) = existing {
            return self.get(Some(&id));
        }
        let id = {
            let mut state = self.state.lock().unwrap();
            state.next_id += 1;
            format!("project-{}", state.next_id)
        };
        let project =
            Self::build(id.clone(), &canonical, self.text_limit, self.upload_limit).await?;
        let mut state = self.state.lock().unwrap();
        state.projects.insert(id.clone(), project.clone());
        state.order.push(id);
        Ok(project)
    }

    /// Drop a registered project. The default project stays: it is the
    /// configured file root, not a client-registered one.
    pub(crate) fn remove(&self, id: &str) -> Result<(), ProjectError> {
        if id == self.default_id {
            return Err(ProjectError::new(
                "conflict",
                "The default project cannot be removed.",
                None,
            ));
        }
        let mut state = self.state.lock().unwrap();
        if state.projects.remove(id).is_none() {
            return Err(ProjectError::new(
                "not_found",
                format!("The project `{id}` is not registered."),
                None,
            ));
        }
        state.order.retain(|entry| entry != id);
        Ok(())
    }

    /// The project that owns `path`: the registered project whose root
    /// contains it, preferring the most specific (deepest) root.
    pub(crate) async fn project_for_path(&self, path: &Path) -> Option<Arc<Project>> {
        let canonical = match tokio::fs::canonicalize(path).await {
            Ok(canonical) => canonical,
            Err(_) => path.to_path_buf(),
        };
        let state = self.state.lock().unwrap();
        let mut candidates: Vec<&Arc<Project>> = state
            .order
            .iter()
            .filter_map(|id| state.projects.get(id))
            .filter(|project| canonical.starts_with(&project.root))
            .collect();
        candidates.sort_by_key(|project| std::cmp::Reverse(project.root.components().count()));
        candidates.first().map(|project| (*project).clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A temporary directory that removes itself when the test ends.
    async fn temp_dir(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-projects-{name}-{}-{}",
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

    async fn registry(root: &Path, parent: &Path) -> ProjectRegistry {
        ProjectRegistry::new(root, parent, 1024, 1024)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn the_default_project_answers_an_unnamed_lookup() {
        let root = temp_dir("default").await;
        let registry = registry(&root, Path::new("/")).await;

        assert_eq!(registry.get(None).unwrap().id, DEFAULT_PROJECT_ID);
        assert_eq!(registry.get(Some("")).unwrap().id, DEFAULT_PROJECT_ID);
        assert_eq!(
            registry.get(Some(DEFAULT_PROJECT_ID)).unwrap().id,
            DEFAULT_PROJECT_ID
        );
        // The default project's root is the configured file root.
        assert_eq!(
            registry.get(None).unwrap().root,
            tokio::fs::canonicalize(&root).await.unwrap()
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn an_unknown_project_is_refused_rather_than_falling_back() {
        let root = temp_dir("unknown").await;
        let registry = registry(&root, Path::new("/")).await;

        let error = registry.get(Some("nope")).unwrap_err();
        assert_eq!(error.code, "unknown_project");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_registered_path_becomes_its_own_project() {
        let root = temp_dir("register").await;
        let second = root.join("second");
        tokio::fs::create_dir_all(&second).await.unwrap();
        let registry = registry(&root, Path::new("/")).await;

        let project = registry.register(&second).await.unwrap();
        assert_ne!(project.id, DEFAULT_PROJECT_ID);
        assert_eq!(
            project.root,
            tokio::fs::canonicalize(&second).await.unwrap()
        );

        // The registered project answers a lookup by its id.
        assert_eq!(registry.get(Some(&project.id)).unwrap().root, project.root);
        // And it is listed after the default project.
        let listed = registry.list();
        assert_eq!(listed.len(), 2);
        assert!(listed[0].is_default);
        assert_eq!(listed[1].id, project.id);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_path_outside_the_permitted_parent_is_refused() {
        let root = temp_dir("outside").await;
        let allowed = root.join("allowed");
        tokio::fs::create_dir_all(&allowed).await.unwrap();
        let outside = temp_dir("outside-target").await;
        // The parent is narrowed to the allowed subtree.
        let registry = registry(&root, &allowed).await;

        let error = registry.register(&outside).await.unwrap_err();
        assert_eq!(error.code, "permission_denied");
        // The refused registration left no project behind.
        assert_eq!(registry.list().len(), 1);

        let _ = tokio::fs::remove_dir_all(&root).await;
        let _ = tokio::fs::remove_dir_all(&outside).await;
    }

    #[tokio::test]
    async fn a_path_that_names_no_directory_is_refused() {
        let root = temp_dir("missing").await;
        let registry = registry(&root, Path::new("/")).await;

        let error = registry.register(&root.join("nope")).await.unwrap_err();
        assert_eq!(error.code, "not_found");

        // A regular file is not a project either.
        let file = root.join("file.txt");
        tokio::fs::write(&file, b"x").await.unwrap();
        let error = registry.register(&file).await.unwrap_err();
        assert_eq!(error.code, "bad_request");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_symlink_resolving_outside_the_parent_is_refused() {
        let root = temp_dir("symlink").await;
        let allowed = root.join("allowed");
        tokio::fs::create_dir_all(&allowed).await.unwrap();
        let outside = temp_dir("symlink-target").await;
        let link = allowed.join("link");
        #[cfg(unix)]
        tokio::fs::symlink(&outside, &link).await.unwrap();
        let registry = registry(&root, &allowed).await;

        // The symlink resolves to the target, which lies outside the parent.
        let error = registry.register(&link).await.unwrap_err();
        assert_eq!(error.code, "permission_denied");

        let _ = tokio::fs::remove_dir_all(&root).await;
        let _ = tokio::fs::remove_dir_all(&outside).await;
    }

    #[tokio::test]
    async fn a_relative_path_is_refused() {
        let root = temp_dir("relative").await;
        let registry = registry(&root, Path::new("/")).await;

        let error = registry
            .register(Path::new("relative/dir"))
            .await
            .unwrap_err();
        assert_eq!(error.code, "bad_request");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_registered_project_keeps_its_identity() {
        let root = temp_dir("identity").await;
        let second = root.join("second");
        tokio::fs::create_dir_all(&second).await.unwrap();
        let registry = registry(&root, Path::new("/")).await;

        let first = registry.register(&second).await.unwrap();
        let again = registry.register(&second).await.unwrap();
        assert_eq!(first.id, again.id);
        assert_eq!(registry.list().len(), 2);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn the_default_project_cannot_be_removed() {
        let root = temp_dir("remove").await;
        let registry = registry(&root, Path::new("/")).await;

        let error = registry.remove(DEFAULT_PROJECT_ID).unwrap_err();
        assert_eq!(error.code, "conflict");

        let second = root.join("second");
        tokio::fs::create_dir_all(&second).await.unwrap();
        let project = registry.register(&second).await.unwrap();
        registry.remove(&project.id).unwrap();
        assert_eq!(registry.list().len(), 1);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn the_owning_project_is_found_by_path() {
        let root = temp_dir("owner").await;
        let second = root.join("second");
        tokio::fs::create_dir_all(&second).await.unwrap();
        let registry = registry(&root, Path::new("/")).await;
        let project = registry.register(&second).await.unwrap();

        let owner = registry
            .project_for_path(&second.join("nested"))
            .await
            .unwrap();
        assert_eq!(owner.id, project.id);

        // A path outside every project has no owner.
        let outside = temp_dir("owner-outside").await;
        assert!(registry.project_for_path(&outside).await.is_none());

        let _ = tokio::fs::remove_dir_all(&root).await;
        let _ = tokio::fs::remove_dir_all(&outside).await;
    }
}
