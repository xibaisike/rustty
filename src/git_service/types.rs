use serde::{Deserialize, Serialize};

pub(crate) const DEFAULT_LIST_LIMIT: usize = 60;
pub(crate) const MAX_LIST_LIMIT: usize = 1000;
pub(crate) const MAX_DIFF_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub(crate) enum RepositoryContext {
    Ready {
        repository: String,
        head: Option<String>,
    },
    NotARepository,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ChangeState {
    Staged,
    Unstaged,
    Untracked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DiffSource {
    Staged,
    Unstaged,
    Untracked,
    Stash,
    /// The file's state in a commit compared against its first parent.
    Commit,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffRequest {
    pub(crate) cwd: String,
    pub(crate) session_id: String,
    pub(crate) path: String,
    pub(crate) old_path: Option<String>,
    pub(crate) source: DiffSource,
    pub(crate) stash_id: Option<String>,
    /// Required when `source` is `commit`: the commit to diff against its
    /// first parent.
    pub(crate) commit_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangeEntry {
    pub(crate) path: String,
    pub(crate) old_path: Option<String>,
    pub(crate) states: Vec<ChangeState>,
    /// Porcelain index column (HEAD → index): the status letter for the
    /// staged side of the change (`A`, `M`, `D`, `R`, `C`, or `?` for
    /// untracked). Absent when the path carries no staged or untracked state.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) index: Option<String>,
    /// Porcelain working-tree column (index → working tree): the status
    /// letter for the unstaged side (`M`, `D`, `T`, `U` for unmerged, `A`
    /// for intent-to-add, `R`/`C` for detected rewrites, `?` for untracked).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) working_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangesResponse {
    pub(crate) entries: Vec<ChangeEntry>,
    pub(crate) clean: bool,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchEntry {
    pub(crate) name: String,
    pub(crate) remote: bool,
    pub(crate) current: bool,
    pub(crate) commit: String,
    pub(crate) reachable_commits: Option<u64>,
    pub(crate) ahead: Option<u64>,
    pub(crate) behind: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchesResponse {
    pub(crate) branches: Vec<BranchEntry>,
    pub(crate) truncated: bool,
}

/// One commit in a ref's history page, newest first. `committed_at` is the
/// committer time in seconds since the epoch, matching the stash list's
/// timestamp shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommitEntry {
    pub(crate) id: String,
    pub(crate) summary: String,
    pub(crate) author: String,
    pub(crate) committed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommitsResponse {
    pub(crate) commits: Vec<CommitEntry>,
    pub(crate) truncated: bool,
}

/// One changed file of a commit, metadata only: the diff content stays on
/// the `/diff` route so expanding a commit never forces its hunks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommitFileEntry {
    pub(crate) path: String,
    pub(crate) old_path: Option<String>,
    /// Porcelain-style letter: `A`, `M`, `D`, or `R` for an exact rename.
    pub(crate) status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommitFilesResponse {
    pub(crate) files: Vec<CommitFileEntry>,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TagEntry {
    pub(crate) name: String,
    pub(crate) commit: String,
    /// The annotated tag's summary line; absent for lightweight tags.
    pub(crate) message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TagsResponse {
    pub(crate) tags: Vec<TagEntry>,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum BranchOperation {
    Create,
    Switch,
    /// Renames `name` to `new_name` (`git branch -m`).
    Rename,
    /// Safe delete (`git branch -d`): git refuses unmerged or checked-out
    /// branches, and the refusal reaches the client verbatim.
    Delete,
    /// `git pull` / `git push` act on the checked-out branch's upstream; no
    /// branch name applies.
    Pull,
    Push,
    /// Tags `name` (the branch) as `new_name` (`git tag`).
    CreateTag,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchOperationRequest {
    pub(crate) cwd: String,
    pub(crate) session_id: String,
    pub(crate) operation: BranchOperation,
    /// The branch the operation acts on; absent for `pull` / `push`, which
    /// git resolves from the checked-out branch's upstream.
    pub(crate) name: Option<String>,
    /// For `create`: the commit-ish the branch starts at; the service
    /// resolves it to a commit in the repository before invoking git.
    pub(crate) start_point: Option<String>,
    /// For `rename`: the branch's replacement name. For `createTag`: the
    /// tag to create at the branch's tip.
    pub(crate) new_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchOperationResponse {
    pub(crate) branches: BranchesResponse,
    pub(crate) context: RepositoryContext,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StashEntry {
    pub(crate) id: String,
    pub(crate) message: String,
    pub(crate) created_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StashesResponse {
    pub(crate) entries: Vec<StashEntry>,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StashDetail {
    pub(crate) id: String,
    pub(crate) files: Vec<FileDiff>,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DiffLineKind {
    Context,
    Addition,
    Deletion,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffLine {
    pub(crate) kind: DiffLineKind,
    pub(crate) old_line: Option<u32>,
    pub(crate) new_line: Option<u32>,
    pub(crate) content: String,
    pub(crate) no_newline: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffHunk {
    pub(crate) header: String,
    pub(crate) lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DiffAvailability {
    Text,
    Binary,
    Oversized,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileDiff {
    pub(crate) old_path: Option<String>,
    pub(crate) new_path: Option<String>,
    pub(crate) availability: DiffAvailability,
    pub(crate) hunks: Vec<DiffHunk>,
    pub(crate) truncated: bool,
    pub(crate) old_text: Option<String>,
    pub(crate) new_text: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum StashOperation {
    Push,
    Apply,
    Pop,
    Drop,
    /// `git stash push --staged` (git ≥ 2.35): stashes only the index.
    PushStaged,
    /// Rewrites a stash entry's message (store-under-new-message + drop).
    Rename,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StashOperationRequest {
    pub(crate) cwd: String,
    pub(crate) session_id: String,
    pub(crate) operation: StashOperation,
    pub(crate) stash_id: Option<String>,
    pub(crate) message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StashOperationResponse {
    pub(crate) stashes: StashesResponse,
    pub(crate) changes: ChangesResponse,
}

/// Whole-working-tree mutations the changes toolbar offers: they compose
/// fixed argument vectors, so nothing path-shaped ever enters them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ChangesOperation {
    /// `git add -A` — every change (incl. untracked) lands in the index.
    StageAll,
    /// Restores tracked paths (`git checkout -- .`) and removes untracked
    /// files (`git clean -fd`); ignored paths stay untouched. The client's
    /// confirmation dialog owns the destructiveness.
    DiscardAll,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangesOperationRequest {
    pub(crate) cwd: String,
    pub(crate) session_id: String,
    pub(crate) operation: ChangesOperation,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangesOperationResponse {
    pub(crate) changes: ChangesResponse,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_service::{error::GitErrorBody, GitError, GitErrorCode};

    #[test]
    fn commits_serializes_frontend_shapes() {
        let value = serde_json::to_value(&CommitsResponse {
            commits: vec![CommitEntry {
                id: "94366508d5f29297a94ce8d86e70651881e73190".to_string(),
                summary: "add git history view".to_string(),
                author: "A U Thor".to_string(),
                committed_at: Some("1749532800".to_string()),
            }],
            truncated: false,
        })
        .unwrap();
        assert_eq!(value["truncated"], false);
        assert_eq!(
            value["commits"][0]["id"],
            "94366508d5f29297a94ce8d86e70651881e73190"
        );
        assert_eq!(value["commits"][0]["author"], "A U Thor");
        assert_eq!(value["commits"][0]["committedAt"], "1749532800");

        let value = serde_json::to_value(&CommitFilesResponse {
            files: vec![CommitFileEntry {
                path: "src/new.rs".to_string(),
                old_path: Some("src/old.rs".to_string()),
                status: "R".to_string(),
            }],
            truncated: true,
        })
        .unwrap();
        assert_eq!(value["files"][0]["oldPath"], "src/old.rs");
        assert_eq!(value["files"][0]["status"], "R");
        assert_eq!(value["truncated"], true);

        let value = serde_json::to_value(&TagsResponse {
            tags: vec![TagEntry {
                name: "v1.0".to_string(),
                commit: "94366508d5f29297a94ce8d86e70651881e73190".to_string(),
                message: Some("release v1.0".to_string()),
            }],
            truncated: false,
        })
        .unwrap();
        assert_eq!(value["tags"][0]["name"], "v1.0");
        assert_eq!(value["tags"][0]["message"], "release v1.0");

        let request: BranchOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "create",
            "name": "feature/x",
            "startPoint": "HEAD",
        }))
        .unwrap();
        assert_eq!(request.operation, BranchOperation::Create);
        assert_eq!(request.start_point.as_deref(), Some("HEAD"));

        let request: BranchOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "switch",
            "name": "main",
        }))
        .unwrap();
        assert_eq!(request.operation, BranchOperation::Switch);
        assert_eq!(request.start_point, None);

        // The extended operations: rename carries its replacement name,
        // createTag the tag name, pull/push no name at all.
        let request: BranchOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "rename",
            "name": "feature/x",
            "newName": "feature/y",
        }))
        .unwrap();
        assert_eq!(request.operation, BranchOperation::Rename);
        assert_eq!(request.name.as_deref(), Some("feature/x"));
        assert_eq!(request.new_name.as_deref(), Some("feature/y"));

        let request: BranchOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "pull",
        }))
        .unwrap();
        assert_eq!(request.operation, BranchOperation::Pull);
        assert_eq!(request.name, None);

        let request: ChangesOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "discardAll",
        }))
        .unwrap();
        assert_eq!(request.operation, ChangesOperation::DiscardAll);

        let request: StashOperationRequest = serde_json::from_value(serde_json::json!({
            "cwd": "/repo",
            "sessionId": "s",
            "operation": "pushStaged",
            "message": "wip",
        }))
        .unwrap();
        assert_eq!(request.operation, StashOperation::PushStaged);
    }

    #[test]
    fn serializes_only_repository_relative_paths() {
        let response = ChangesResponse {
            entries: vec![ChangeEntry {
                path: "src/main.rs".to_string(),
                old_path: None,
                states: vec![ChangeState::Staged, ChangeState::Unstaged],
                index: Some("M".to_string()),
                working_dir: Some("M".to_string()),
            }],
            clean: false,
            truncated: false,
        };
        let json = serde_json::to_string(&response).unwrap();
        assert!(json.contains("src/main.rs"));
        assert!(!json.contains("/Users/"));
        assert!(!json.contains("workspaceRoot"));
    }

    #[test]
    fn serializes_stable_error_codes_without_host_context() {
        let body = GitErrorBody::from(GitError::new(
            GitErrorCode::NotARepository,
            "The session directory is not in a Git repository.",
            Some("src".to_string()),
        ));
        let value = serde_json::to_value(body).unwrap();
        assert_eq!(value["error"], "not_a_repository");
        assert_eq!(value["path"], "src");
        assert!(value.get("repositoryRoot").is_none());
    }
}
