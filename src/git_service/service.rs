use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsString,
    path::{Component, Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use crate::git_service::{
    BranchEntry, BranchOperation, BranchesResponse, ChangeEntry, ChangeState, ChangesOperation,
    ChangesResponse, CommitEntry, CommitFileEntry, CommitFilesResponse, CommitsResponse,
    DiffAvailability, DiffHunk, DiffLine, DiffLineKind, DiffSource, FileDiff, GitError,
    GitErrorCode, RepositoryContext, StashDetail, StashEntry, StashOperation, StashesResponse,
    TagEntry, TagsResponse, DEFAULT_LIST_LIMIT, MAX_DIFF_BYTES, MAX_LIST_LIMIT,
};
use gix_diff::blob::{
    unified_diff::{ConsumeHunk, ContextSize, DiffLineKind as GixDiffLineKind, HunkHeader},
    Algorithm, InternedInput, UnifiedDiff,
};

const MAX_REACHABLE_COMMITS: usize = 100_000;
const MAX_PROCESS_OUTPUT: usize = 64 * 1024;
const DEFAULT_PROCESS_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone)]
pub(crate) struct GitService {
    configured_root: PathBuf,
    workspace_root: PathBuf,
    git_executable: OsString,
    process_timeout: Duration,
}

impl GitService {
    pub(crate) async fn new(workspace_root: &Path) -> anyhow::Result<Self> {
        Ok(Self {
            configured_root: workspace_root.to_path_buf(),
            workspace_root: tokio::fs::canonicalize(workspace_root).await?,
            git_executable: OsString::from("git"),
            process_timeout: DEFAULT_PROCESS_TIMEOUT,
        })
    }

    pub(crate) async fn repository_context(
        &self,
        cwd: &Path,
    ) -> Result<RepositoryContext, GitError> {
        let Some(repository) = self.discover_repository(cwd).await? else {
            return Ok(RepositoryContext::NotARepository);
        };
        let worktree = repository
            .workdir()
            .expect("bare repositories are rejected");
        let relative = worktree.strip_prefix(&self.workspace_root).map_err(|_| {
            GitError::new(
                GitErrorCode::PermissionDenied,
                "The Git repository is outside the workspace.",
                None,
            )
        })?;
        let head = repository
            .head_name()
            .ok()
            .flatten()
            .map(|name| name.shorten().to_string());
        Ok(RepositoryContext::Ready {
            repository: relative.to_string_lossy().replace('\\', "/"),
            head,
        })
    }

    /// Resolve the current branch name and HEAD commit id for the session
    /// metadata broadcast. Any failure — not a repository, outside the
    /// workspace, or an unreadable repository — yields `(None, None)`; the
    /// caller keeps the previous metadata rather than surfacing an error.
    pub(crate) async fn session_head(&self, cwd: &Path) -> (Option<String>, Option<String>) {
        let repository = match self.discover_repository(cwd).await {
            Ok(Some(repository)) => repository,
            _ => return (None, None),
        };
        let branch = repository
            .head_name()
            .ok()
            .flatten()
            .map(|name| name.shorten().to_string());
        let commit = repository
            .head_commit()
            .ok()
            .map(|commit| commit.id().to_string());
        (branch, commit)
    }

    pub(crate) async fn changes(
        &self,
        cwd: &Path,
        limit: Option<usize>,
    ) -> Result<ChangesResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let platform = repository
            .status(gix::progress::Discard)
            .map_err(|_| status_error())?
            .untracked_files(gix::status::UntrackedFiles::Files);
        let iter = platform.into_iter(Vec::new()).map_err(|_| status_error())?;
        let mut entries = BTreeMap::<String, ChangeEntry>::new();
        let mut truncated = false;
        for item in iter {
            let item = item.map_err(|_| status_error())?;
            let path = String::from_utf8_lossy(item.location()).into_owned();
            // Each status item marks one side of the porcelain line: the
            // TREE→index diff letters the staged column, the index→worktree
            // comparison letters the working-tree column.
            let item = match item_marks(item) {
                Some(item) => item,
                None => continue,
            };
            if !entries.contains_key(&path) && entries.len() == limit {
                truncated = true;
                let largest = entries.last_key_value().map(|(path, _)| path.clone());
                if largest.as_ref().is_some_and(|largest| path < *largest) {
                    entries.pop_last();
                } else {
                    continue;
                }
            }
            let entry = entries.entry(path.clone()).or_insert_with(|| ChangeEntry {
                path,
                old_path: None,
                states: Vec::new(),
                index: None,
                working_dir: None,
            });
            if entry.old_path.is_none() {
                entry.old_path = item.old_path;
            }
            if !entry.states.contains(&item.state) {
                entry.states.push(item.state);
            }
            if let Some(letter) = item.index_letter {
                entry.index = Some(letter.to_string());
            }
            if let Some(letter) = item.working_dir_letter {
                entry.working_dir = Some(letter.to_string());
            }
        }
        let entries: Vec<_> = entries.into_values().collect();
        Ok(ChangesResponse {
            clean: entries.is_empty(),
            entries,
            truncated,
        })
    }

    pub(crate) async fn branches(
        &self,
        cwd: &Path,
        limit: Option<usize>,
    ) -> Result<BranchesResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let current = repository
            .head_name()
            .map_err(|_| branches_error())?
            .map(|name| name.to_string());
        let references = repository.references().map_err(|_| branches_error())?;
        let local = references
            .local_branches()
            .map_err(|_| branches_error())?
            .map(|reference| (reference, false));
        let references = repository.references().map_err(|_| branches_error())?;
        let remote = references
            .remote_branches()
            .map_err(|_| branches_error())?
            .map(|reference| (reference, true));
        let mut branches = BTreeMap::<String, BranchEntry>::new();
        let mut truncated = false;

        for (reference, remote) in local.chain(remote) {
            let mut reference = reference.map_err(|_| branches_error())?;
            let full_name = reference.name().to_string();
            let name = reference.name().shorten().to_string();
            let upstream = if remote {
                None
            } else {
                reference
                    .remote_tracking_ref_name(gix::remote::Direction::Fetch)
                    .and_then(Result::ok)
            };
            let commit_id = reference
                .peel_to_id()
                .map_err(|_| branches_error())?
                .detach();
            let reachable = reachable_commits(&repository, commit_id);
            let comparison = upstream.and_then(|name| {
                let mut upstream = repository.find_reference(name.as_ref()).ok()?;
                let upstream_id = upstream.peel_to_id().ok()?.detach();
                ahead_behind(&repository, commit_id, upstream_id)
            });
            if branches.len() == limit {
                truncated = true;
                let largest = branches.last_key_value().map(|(name, _)| name.clone());
                if largest.as_ref().is_some_and(|largest| name < *largest) {
                    branches.pop_last();
                } else {
                    continue;
                }
            }
            branches.insert(
                name.clone(),
                BranchEntry {
                    name,
                    remote,
                    current: current.as_deref() == Some(full_name.as_str()),
                    commit: commit_id.to_string(),
                    reachable_commits: reachable.as_ref().map(|commits| commits.len() as u64),
                    ahead: comparison.as_ref().map(|(ahead, _)| *ahead),
                    behind: comparison.as_ref().map(|(_, behind)| *behind),
                },
            );
        }

        Ok(BranchesResponse {
            branches: branches.into_values().collect(),
            truncated,
        })
    }

    pub(crate) async fn stashes(
        &self,
        cwd: &Path,
        limit: Option<usize>,
    ) -> Result<StashesResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let Some(reference) = repository
            .try_find_reference("refs/stash")
            .map_err(|_| stashes_error())?
        else {
            return Ok(StashesResponse {
                entries: Vec::new(),
                truncated: false,
            });
        };
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let mut platform = reference.log_iter();
        let Some(iter) = platform.rev().map_err(|_| stashes_error())? else {
            return Ok(StashesResponse {
                entries: Vec::new(),
                truncated: false,
            });
        };
        let mut entries = Vec::with_capacity(limit);
        let mut truncated = false;
        for line in iter {
            if entries.len() == limit {
                truncated = true;
                break;
            }
            let line = line.map_err(|_| stashes_error())?;
            entries.push(StashEntry {
                id: line.new_oid.to_string(),
                message: String::from_utf8_lossy(&line.message).into_owned(),
                created_at: Some(line.signature.time.seconds.to_string()),
            });
        }
        Ok(StashesResponse { entries, truncated })
    }

    /// One page of a ref's history, newest first. Paging is object-id based:
    /// the cursor is the page's last commit and the next walk starts at the
    /// cursor's parents, so commits appended to the ref between pages never
    /// shift or repeat entries. Walking is lazy, so a page costs O(limit).
    pub(crate) async fn commits(
        &self,
        cwd: &Path,
        reference_name: &str,
        limit: Option<usize>,
        cursor: Option<&str>,
    ) -> Result<CommitsResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let walk = match cursor {
            Some(cursor) => {
                let cursor = resolve_commit(&repository, cursor)?;
                let parents = cursor
                    .parent_ids()
                    .map(|parent| parent.detach())
                    .collect::<Vec<_>>();
                if parents.is_empty() {
                    // A root commit ends the ref's history.
                    return Ok(CommitsResponse {
                        commits: Vec::new(),
                        truncated: false,
                    });
                }
                repository.rev_walk(parents)
            }
            None => repository.rev_walk([resolve_reference_tip(&repository, reference_name)?]),
        };
        let walk = walk.sorting(gix::revision::walk::Sorting::ByCommitTime(
            gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
        ));
        let mut commits = Vec::with_capacity(limit);
        let mut truncated = false;
        for info in walk.all().map_err(|_| commits_error())? {
            let info = info.map_err(|_| commits_error())?;
            if commits.len() == limit {
                truncated = true;
                break;
            }
            let commit = info.object().map_err(|_| commits_error())?;
            let message = commit.message().map_err(|_| commits_error())?;
            commits.push(CommitEntry {
                id: info.id.to_string(),
                summary: message.summary().to_string(),
                author: String::from_utf8_lossy(commit.author().map_err(|_| commits_error())?.name)
                    .into_owned(),
                committed_at: commit.time().ok().map(|time| time.seconds.to_string()),
            });
        }
        Ok(CommitsResponse { commits, truncated })
    }

    /// The files a commit touched, metadata only: statuses plus the rename's
    /// origin, without loading any blob content. Like `git show`, a commit
    /// compares against its first parent — root commits read as all added,
    /// merges against the first parent only.
    pub(crate) async fn commit_files(
        &self,
        cwd: &Path,
        commit_id: &str,
        limit: Option<usize>,
    ) -> Result<CommitFilesResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let commit = resolve_commit(&repository, commit_id)?;
        let current = commit.tree().map_err(|_| diff_error())?;
        let mut old_entries = BTreeMap::new();
        if let Some(parent) = first_parent_tree(&commit)? {
            collect_tree_blobs(&parent, "", &mut old_entries)?;
        }
        let mut new_entries = BTreeMap::new();
        collect_tree_blobs(&current, "", &mut new_entries)?;
        let mut paths = old_entries
            .keys()
            .chain(new_entries.keys())
            .cloned()
            .collect::<Vec<_>>();
        paths.sort();
        paths.dedup();
        let mut files = Vec::new();
        for path in paths {
            let old_blob = old_entries.get(&path).copied();
            let new_blob = new_entries.get(&path).copied();
            let status = match (old_blob, new_blob) {
                (Some(_), None) => "D",
                (None, Some(_)) => "A",
                (Some(old), Some(new)) if old != new => "M",
                _ => continue,
            };
            files.push(CommitFileRow {
                path,
                old_path: None,
                status: status.to_string(),
                old_blob,
                new_blob,
            });
        }
        // Pair exact renames (same blob id deleted at one path and added at
        // another) so the diff surface can find the old blob through
        // `oldPath`. Sorted input keeps the pairing deterministic.
        let mut index = 0;
        while index < files.len() {
            if files[index].status == "A" {
                if let Some(deleted) = files.iter().position(|entry| {
                    entry.status == "D" && entry.old_blob == files[index].new_blob
                }) {
                    let was_before = deleted < index;
                    let deleted = files.remove(deleted);
                    if was_before {
                        index -= 1;
                    }
                    files[index].status = "R".to_string();
                    files[index].old_path = Some(deleted.path);
                }
            }
            index += 1;
        }
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let truncated = files.len() > limit;
        files.truncate(limit);
        Ok(CommitFilesResponse {
            files: files
                .into_iter()
                .map(|row| CommitFileEntry {
                    path: row.path,
                    old_path: row.old_path,
                    status: row.status,
                })
                .collect(),
            truncated,
        })
    }

    pub(crate) async fn tags(
        &self,
        cwd: &Path,
        limit: Option<usize>,
    ) -> Result<TagsResponse, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let references = repository.references().map_err(|_| tags_error())?;
        let mut tags = BTreeMap::<String, TagEntry>::new();
        let mut truncated = false;
        for reference in references.tags().map_err(|_| tags_error())? {
            let mut reference = reference.map_err(|_| tags_error())?;
            let name = reference.name().shorten().to_string();
            // The annotation must be read before peeling: `peel_to_id`
            // peels the reference in place, erasing the tag object.
            let message = annotation_message(&repository, &reference);
            let Ok(commit) = reference.peel_to_id() else {
                continue;
            };
            // Tags pointing anywhere but a commit (directly or through the
            // tag object) still list with their object id, but carry no
            // annotation: the commit list is where history browsing happens.
            let is_commit = repository
                .find_object(commit)
                .ok()
                .is_some_and(|object| object.kind.is_commit());
            let message = if is_commit { message } else { None };
            if tags.len() == limit {
                truncated = true;
                let largest = tags.last_key_value().map(|(name, _)| name.clone());
                if largest.as_ref().is_some_and(|largest| name < *largest) {
                    tags.pop_last();
                } else {
                    continue;
                }
            }
            tags.insert(
                name.clone(),
                TagEntry {
                    name,
                    commit: commit.detach().to_string(),
                    message,
                },
            );
        }
        Ok(TagsResponse {
            tags: tags.into_values().collect(),
            truncated,
        })
    }

    pub(crate) async fn file_diff(
        &self,
        cwd: &Path,
        path: &str,
        old_path: Option<&str>,
        source: DiffSource,
        stash_id: Option<&str>,
        commit_id: Option<&str>,
    ) -> Result<FileDiff, GitError> {
        validate_relative_path(path)?;
        if let Some(old_path) = old_path {
            validate_relative_path(old_path)?;
        }
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let (old, new) = match source {
            DiffSource::Staged => (
                head_blob(&repository, old_path.unwrap_or(path))?,
                index_blob(&repository, path)?,
            ),
            DiffSource::Unstaged => (
                index_blob(&repository, path)?,
                worktree_blob(&repository, path)?,
            ),
            DiffSource::Untracked => (None, worktree_blob(&repository, path)?),
            DiffSource::Stash => {
                let stash_id = stash_id.ok_or_else(invalid_stash_id)?;
                stash_blobs(&repository, stash_id, path)?
            }
            DiffSource::Commit => {
                let commit_id = commit_id.ok_or_else(invalid_commit_id)?;
                commit_blobs(&repository, commit_id, old_path.unwrap_or(path), path)?
            }
        };
        Ok(structured_diff(
            old_path.unwrap_or(path),
            path,
            old.as_deref(),
            new.as_deref(),
            true,
        ))
    }

    pub(crate) async fn stash_detail(
        &self,
        cwd: &Path,
        stash_id: &str,
        limit: Option<usize>,
    ) -> Result<StashDetail, GitError> {
        let repository = self
            .discover_repository(cwd)
            .await?
            .ok_or_else(not_a_repository)?;
        let commit = stash_commit(&repository, stash_id)?;
        let current = commit.tree().map_err(|_| diff_error())?;
        let parent_id = commit.parent_ids().next().ok_or_else(invalid_stash_id)?;
        let parent = parent_id
            .object()
            .map_err(|_| diff_error())?
            .try_into_commit()
            .map_err(|_| diff_error())?
            .tree()
            .map_err(|_| diff_error())?;
        let mut old_entries = BTreeMap::new();
        let mut new_entries = BTreeMap::new();
        collect_tree_blobs(&parent, "", &mut old_entries)?;
        collect_tree_blobs(&current, "", &mut new_entries)?;
        let mut paths = old_entries
            .keys()
            .chain(new_entries.keys())
            .cloned()
            .collect::<Vec<_>>();
        paths.sort();
        paths.dedup();
        paths.retain(|path| old_entries.get(path) != new_entries.get(path));
        let limit = limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
        let truncated = paths.len() > limit;
        let mut files = Vec::with_capacity(paths.len().min(limit));
        for path in paths.into_iter().take(limit) {
            let old = object_blob(&repository, old_entries.get(&path).copied())?;
            let new = object_blob(&repository, new_entries.get(&path).copied())?;
            files.push(structured_diff(
                &path,
                &path,
                old.as_deref(),
                new.as_deref(),
                false,
            ));
        }
        Ok(StashDetail {
            id: stash_id.to_string(),
            files,
            truncated,
        })
    }

    pub(crate) async fn stash_operation(
        &self,
        cwd: &Path,
        operation: StashOperation,
        stash_id: Option<&str>,
        message: Option<&str>,
    ) -> Result<(), GitError> {
        if operation == StashOperation::Rename {
            return self.stash_rename(cwd, stash_id, message).await;
        }
        let (repository_root, arguments) = {
            let repository = self
                .discover_repository(cwd)
                .await?
                .ok_or_else(not_a_repository)?;
            let repository_root = repository
                .workdir()
                .ok_or_else(not_a_repository)?
                .to_path_buf();
            let mut arguments = vec![OsString::from("stash")];
            match operation {
                StashOperation::Push | StashOperation::PushStaged => {
                    if stash_id.is_some()
                        || message
                            .is_some_and(|message| message.len() > 1024 || message.contains('\0'))
                    {
                        return Err(invalid_stash_operation());
                    }
                    arguments.push(OsString::from("push"));
                    if operation == StashOperation::PushStaged {
                        arguments.push(OsString::from("--staged"));
                    }
                    if let Some(message) = message {
                        arguments.push(OsString::from("-m"));
                        arguments.push(OsString::from(message));
                    }
                }
                StashOperation::Apply | StashOperation::Pop | StashOperation::Drop => {
                    if message.is_some() {
                        return Err(invalid_stash_operation());
                    }
                    let id = stash_id.ok_or_else(invalid_stash_id)?;
                    let selector = stash_selector(&repository, id)?;
                    arguments.push(OsString::from(match operation {
                        StashOperation::Apply => "apply",
                        StashOperation::Pop => "pop",
                        StashOperation::Drop => "drop",
                        StashOperation::Push
                        | StashOperation::PushStaged
                        | StashOperation::Rename => unreachable!(),
                    }));
                    arguments.push(OsString::from(selector));
                }
                StashOperation::Rename => unreachable!(),
            }
            (repository_root, arguments)
        };
        self.run_git_process(&repository_root, &arguments).await
    }

    /// Reflog messages are immutable, so a rename re-stores the entry's
    /// commit under the new message and removes the old entry. The commit
    /// itself never changes. Two shapes:
    /// - Top entry: `stash store` of the tip commit is a silent no-op, so
    ///   the old entry drops first and the store recreates it, still on top.
    /// - Deeper entry: the store prepends the renamed copy at stash@{0},
    ///   then the entry's prior slot — shifted one deeper — drops.
    async fn stash_rename(
        &self,
        cwd: &Path,
        stash_id: Option<&str>,
        message: Option<&str>,
    ) -> Result<(), GitError> {
        let id = stash_id.ok_or_else(invalid_stash_id)?;
        let new_message = match message {
            Some(message)
                if !message.is_empty() && message.len() <= 1024 && !message.contains('\0') =>
            {
                message
            }
            _ => return Err(invalid_stash_operation()),
        };
        let (repository_root, index) = {
            let repository = self
                .discover_repository(cwd)
                .await?
                .ok_or_else(not_a_repository)?;
            let repository_root = repository
                .workdir()
                .ok_or_else(not_a_repository)?
                .to_path_buf();
            let selector = stash_selector(&repository, id)?;
            let index: usize = selector
                .trim_start_matches("stash@{")
                .trim_end_matches('}')
                .parse()
                .map_err(|_| invalid_stash_id())?;
            (repository_root, index)
        };
        let store = [
            OsString::from("stash"),
            OsString::from("store"),
            OsString::from("-m"),
            OsString::from(new_message),
            OsString::from(id),
        ];
        let mut drop = |index: usize| {
            [
                OsString::from("stash"),
                OsString::from("drop"),
                OsString::from(format!("stash@{{{index}}}")),
            ]
        };
        if index == 0 {
            self.run_git_process(&repository_root, &drop(0)).await?;
            self.run_git_process(&repository_root, &store).await
        } else {
            self.run_git_process(&repository_root, &store).await?;
            self.run_git_process(&repository_root, &drop(index + 1))
                .await
        }
    }

    /// Whole-tree mutations behind the changes toolbar. Every argument
    /// vector here is fixed by the adapter — the operations target the
    /// working tree as a whole, so nothing path-shaped ever enters them.
    pub(crate) async fn changes_operation(
        &self,
        cwd: &Path,
        operation: ChangesOperation,
    ) -> Result<(), GitError> {
        let repository_root = {
            let repository = self
                .discover_repository(cwd)
                .await?
                .ok_or_else(not_a_repository)?;
            repository
                .workdir()
                .ok_or_else(not_a_repository)?
                .to_path_buf()
        };
        match operation {
            ChangesOperation::StageAll => {
                self.run_git_process(
                    &repository_root,
                    &[OsString::from("add"), OsString::from("-A")],
                )
                .await
            }
            ChangesOperation::DiscardAll => {
                // `--hard` resets index and worktree to HEAD — staged
                // additions leave the index too — and only then does
                // `clean` remove what stayed untracked. A refusal stops
                // the sequence before anything is deleted.
                self.run_git_process(
                    &repository_root,
                    &[
                        OsString::from("reset"),
                        OsString::from("--hard"),
                        OsString::from("HEAD"),
                    ],
                )
                .await?;
                self.run_git_process(
                    &repository_root,
                    &[OsString::from("clean"), OsString::from("-fd")],
                )
                .await
            }
        }
    }

    /// Branch creation and switching execute through the git executable: the
    /// working tree, index, and HEAD must mutate identically to the CLI, and
    /// gitoxide writes stay out of the repository. Git's own refusal (e.g. a
    /// dirty working tree on switch) is returned verbatim in the error
    /// message, so the client shows exactly what the CLI would print.
    /// Beyond creation and switching, the adapter composes git's own
    /// rename/delete/tag/pull/push verbs: validation stays frontend-shaped
    /// (names as ref components, never paths), and every refusal the
    /// executable reports — an unmerged branch on delete, a missing
    /// upstream on pull — reaches the client verbatim.
    pub(crate) async fn branch_operation(
        &self,
        cwd: &Path,
        operation: BranchOperation,
        name: Option<&str>,
        start_point: Option<&str>,
        new_name: Option<&str>,
    ) -> Result<(), GitError> {
        // Names must be valid ref components before anything else runs:
        // validation never depends on a repository or the executable, so a
        // rejected name provably never spawns a process.
        match operation {
            BranchOperation::Create | BranchOperation::Switch | BranchOperation::Delete => {
                branch_name(name)?;
                if operation == BranchOperation::Switch && start_point.is_some() {
                    return Err(GitError::new(
                        GitErrorCode::BadRequest,
                        "Switching branches does not take a start point.",
                        None,
                    ));
                }
                if operation != BranchOperation::Create && start_point.is_some()
                    || new_name.is_some()
                {
                    return Err(invalid_branch_operation());
                }
            }
            BranchOperation::Rename => {
                branch_name(name)?;
                branch_name(new_name)?;
                if start_point.is_some() {
                    return Err(invalid_branch_operation());
                }
            }
            BranchOperation::CreateTag => {
                branch_name(name)?;
                validate_tag_name(required_name(new_name)?)?;
                if start_point.is_some() {
                    return Err(invalid_branch_operation());
                }
            }
            BranchOperation::Pull | BranchOperation::Push => {
                if name.is_some() || start_point.is_some() || new_name.is_some() {
                    return Err(invalid_branch_operation());
                }
            }
        }
        let (repository_root, arguments) = {
            let repository = self
                .discover_repository(cwd)
                .await?
                .ok_or_else(not_a_repository)?;
            let repository_root = repository
                .workdir()
                .ok_or_else(not_a_repository)?
                .to_path_buf();
            let arguments: Vec<OsString> = match operation {
                BranchOperation::Switch => {
                    vec![OsString::from("switch"), OsString::from(name.unwrap())]
                }
                BranchOperation::Create => {
                    let mut arguments = vec![
                        OsString::from("switch"),
                        OsString::from("-c"),
                        OsString::from(name.unwrap()),
                    ];
                    if let Some(start_point) = start_point {
                        // Validate with gitoxide first so an unresolvable
                        // start point fails with a stable structured error
                        // instead of the executable's wording. The value must
                        // resolve to a commit already in this repository, so
                        // nothing beyond the repository reaches the process.
                        repository
                            .rev_parse_single(start_point)
                            .map_err(|_| invalid_branch_start_point())?
                            .object()
                            .map_err(|_| invalid_branch_start_point())?
                            .peel_to_commit()
                            .map_err(|_| invalid_branch_start_point())?;
                        arguments.push(OsString::from(start_point));
                    }
                    arguments
                }
                BranchOperation::Rename => vec![
                    OsString::from("branch"),
                    OsString::from("-m"),
                    OsString::from(name.unwrap()),
                    OsString::from(new_name.unwrap()),
                ],
                BranchOperation::Delete => vec![
                    OsString::from("branch"),
                    OsString::from("-d"),
                    OsString::from(name.unwrap()),
                ],
                BranchOperation::Pull => vec![OsString::from("pull")],
                BranchOperation::Push => vec![OsString::from("push")],
                BranchOperation::CreateTag => vec![
                    OsString::from("tag"),
                    OsString::from(new_name.unwrap()),
                    OsString::from(name.unwrap()),
                ],
            };
            (repository_root, arguments)
        };
        self.run_git_process(&repository_root, &arguments).await
    }

    async fn run_git_process(
        &self,
        repository_root: &Path,
        arguments: &[OsString],
    ) -> Result<(), GitError> {
        // Only the subcommands this adapter composes may run; defense in
        // depth against argument vectors that did not come from it.
        if !matches!(
            arguments.first().and_then(|value| value.to_str()),
            Some(
                "stash" | "switch" | "branch" | "tag" | "pull" | "push" | "add" | "reset" | "clean",
            )
        ) {
            return Err(GitError::new(
                GitErrorCode::CapabilityUnavailable,
                "The requested Git operation is unavailable.",
                None,
            ));
        }
        let mut child = tokio::process::Command::new(&self.git_executable)
            .args(arguments)
            .current_dir(repository_root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| {
                if error.kind() == std::io::ErrorKind::NotFound {
                    GitError::new(
                        GitErrorCode::CapabilityUnavailable,
                        "The Git executable is unavailable.",
                        None,
                    )
                } else {
                    process_error()
                }
            })?;
        let stdout = child.stdout.take().expect("stdout is piped");
        let stderr = child.stderr.take().expect("stderr is piped");
        let stdout = tokio::spawn(read_bounded(stdout));
        let stderr = tokio::spawn(read_bounded(stderr));
        let status = match tokio::time::timeout(self.process_timeout, child.wait()).await {
            Ok(Ok(status)) => status,
            Ok(Err(_)) => return Err(process_error()),
            Err(_) => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                let _ = stdout.await;
                let _ = stderr.await;
                return Err(GitError::new(
                    GitErrorCode::ProcessTimedOut,
                    "The Git operation timed out.",
                    None,
                ));
            }
        };
        let stdout = stdout
            .await
            .map_err(|_| process_error())?
            .map_err(|_| process_error())?;
        let stderr = stderr
            .await
            .map_err(|_| process_error())?
            .map_err(|_| process_error())?;
        if stdout.1 || stderr.1 {
            return Err(GitError::new(
                GitErrorCode::PayloadTooLarge,
                "The Git process output exceeded the limit.",
                None,
            ));
        }
        if !status.success() {
            return Err(process_failure(&stderr.0));
        }
        Ok(())
    }

    #[cfg(test)]
    fn with_process_config(mut self, executable: impl Into<OsString>, timeout: Duration) -> Self {
        self.git_executable = executable.into();
        self.process_timeout = timeout;
        self
    }

    async fn discover_repository(&self, cwd: &Path) -> Result<Option<gix::Repository>, GitError> {
        let cwd = self.validate_cwd(cwd).await?;
        if cwd == self.workspace_root {
            if !cwd.join(".git").exists() {
                return Ok(None);
            }
            return gix::open(cwd).map(Some).map_err(|_| {
                GitError::new(
                    GitErrorCode::InternalError,
                    "The Git repository could not be inspected.",
                    None,
                )
            });
        }
        let discovery = gix::discover::upwards::Options {
            ceiling_dirs: vec![self.workspace_root.clone()],
            ..Default::default()
        };
        let repository = match gix::discover_opts(cwd, discovery, gix::open::Options::default()) {
            Ok(repository) => repository,
            Err(gix::discover::Error::Discover(
                gix::discover::upwards::Error::NoGitRepositoryWithinCeiling { .. }
                | gix::discover::upwards::Error::NoGitRepository { .. },
            )) => return Ok(None),
            Err(_) => {
                return Err(GitError::new(
                    GitErrorCode::InternalError,
                    "The Git repository could not be inspected.",
                    None,
                ))
            }
        };
        let worktree = repository.workdir().ok_or_else(|| {
            GitError::new(
                GitErrorCode::NotARepository,
                "Bare repositories are not available.",
                None,
            )
        })?;
        let worktree = std::fs::canonicalize(worktree).map_err(|_| {
            GitError::new(
                GitErrorCode::InternalError,
                "The Git repository could not be inspected.",
                None,
            )
        })?;
        worktree.strip_prefix(&self.workspace_root).map_err(|_| {
            GitError::new(
                GitErrorCode::PermissionDenied,
                "The Git repository is outside the workspace.",
                None,
            )
        })?;
        Ok(Some(repository))
    }

    async fn validate_cwd(&self, cwd: &Path) -> Result<PathBuf, GitError> {
        if !cwd.is_absolute()
            || cwd
                .components()
                .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
        {
            return Err(invalid_cwd());
        }
        let relative = cwd
            .strip_prefix(&self.configured_root)
            .or_else(|_| cwd.strip_prefix(&self.workspace_root))
            .map_err(|_| invalid_cwd())?;
        let mut current = self.workspace_root.clone();
        for component in relative.components() {
            current.push(component.as_os_str());
            let metadata = tokio::fs::symlink_metadata(&current)
                .await
                .map_err(|_| invalid_cwd())?;
            if metadata.file_type().is_symlink() {
                return Err(invalid_cwd());
            }
        }
        let canonical = tokio::fs::canonicalize(cwd)
            .await
            .map_err(|_| invalid_cwd())?;
        if !canonical.starts_with(&self.workspace_root) {
            return Err(invalid_cwd());
        }
        Ok(canonical)
    }
}

async fn read_bounded<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
) -> std::io::Result<(Vec<u8>, bool)> {
    use tokio::io::AsyncReadExt;

    let mut retained = Vec::new();
    let mut buffer = [0u8; 8192];
    let mut exceeded = false;
    loop {
        let read = reader.read(&mut buffer).await?;
        if read == 0 {
            break;
        }
        let remaining = MAX_PROCESS_OUTPUT.saturating_sub(retained.len());
        retained.extend_from_slice(&buffer[..read.min(remaining)]);
        exceeded |= read > remaining;
    }
    Ok((retained, exceeded))
}

fn stash_selector(repository: &gix::Repository, stash_id: &str) -> Result<String, GitError> {
    stash_commit(repository, stash_id)?;
    let stash_id = gix::ObjectId::from_hex(stash_id.as_bytes()).map_err(|_| invalid_stash_id())?;
    let reference = repository
        .find_reference("refs/stash")
        .map_err(|_| invalid_stash_id())?;
    let mut platform = reference.log_iter();
    let iter = platform
        .rev()
        .map_err(|_| stashes_error())?
        .ok_or_else(invalid_stash_id)?;
    for (index, line) in iter.enumerate() {
        if line.map_err(|_| stashes_error())?.new_oid == stash_id {
            return Ok(format!("stash@{{{index}}}"));
        }
    }
    Err(invalid_stash_id())
}

fn invalid_stash_operation() -> GitError {
    GitError::new(
        GitErrorCode::BadRequest,
        "The stash operation request is invalid.",
        None,
    )
}

fn process_error() -> GitError {
    GitError::new(
        GitErrorCode::ProcessFailed,
        "The Git operation failed.",
        None,
    )
}

fn validate_relative_path(path: &str) -> Result<(), GitError> {
    let path = Path::new(path);
    if path.as_os_str().is_empty()
        || path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
        || path.to_string_lossy().contains('\\')
    {
        return Err(GitError::new(
            GitErrorCode::BadRequest,
            "The Git path is invalid.",
            None,
        ));
    }
    Ok(())
}

fn head_blob(repository: &gix::Repository, path: &str) -> Result<Option<Vec<u8>>, GitError> {
    let Ok(commit) = repository.head_commit() else {
        return Ok(None);
    };
    let tree = commit.tree().map_err(|_| diff_error())?;
    tree_blob(&tree, path)
}

fn tree_blob(tree: &gix::Tree<'_>, path: &str) -> Result<Option<Vec<u8>>, GitError> {
    let Some(entry) = tree.lookup_entry_by_path(path).map_err(|_| diff_error())? else {
        return Ok(None);
    };
    // Gitlink entries (submodules) hold the recorded commit id rather than
    // a blob; render them like `git diff` does, as a one-line pseudo-blob.
    if entry.mode().is_commit() {
        return Ok(Some(submodule_text(entry.object_id(), false)));
    }
    let blob = entry
        .object()
        .map_err(|_| diff_error())?
        .try_into_blob()
        .map_err(|_| diff_error())?;
    Ok(Some(blob.data.clone()))
}

fn index_blob(repository: &gix::Repository, path: &str) -> Result<Option<Vec<u8>>, GitError> {
    let index = repository.index_or_empty().map_err(|_| diff_error())?;
    let Some(entry) = index
        .entries()
        .iter()
        .find(|entry| entry.path(&index).iter().copied().eq(path.bytes()))
    else {
        return Ok(None);
    };
    if entry.mode.is_submodule() {
        return Ok(Some(submodule_text(entry.id, false)));
    }
    object_blob(repository, Some(entry.id))
}

fn worktree_blob(repository: &gix::Repository, path: &str) -> Result<Option<Vec<u8>>, GitError> {
    let root = repository.workdir().ok_or_else(not_a_repository)?;
    let mut current = root.to_path_buf();
    for component in Path::new(path).components() {
        current.push(component.as_os_str());
        let metadata = match std::fs::symlink_metadata(&current) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(diff_error()),
        };
        if metadata.file_type().is_symlink() {
            return Err(GitError::new(
                GitErrorCode::PermissionDenied,
                "The Git path is invalid.",
                Some(path.to_string()),
            ));
        }
    }
    if current.is_dir() {
        return submodule_worktree_blob(&current);
    }
    std::fs::read(current).map(Some).map_err(|_| diff_error())
}

/// The working-tree side of a submodule path: the checked-out commit, with
/// git's `-dirty` marker when the submodule carries uncommitted changes. An
/// unreadable (e.g. uninitialized) submodule reports no content, like one
/// side of an added or removed file.
fn submodule_worktree_blob(directory: &Path) -> Result<Option<Vec<u8>>, GitError> {
    if !directory.join(".git").exists() {
        return Err(diff_error());
    }
    let Ok(submodule) = gix::open(directory) else {
        return Ok(None);
    };
    let Ok(head) = submodule.head_commit() else {
        return Ok(None);
    };
    let dirty = submodule_dirty(&submodule)?;
    Ok(Some(submodule_text(head.id, dirty)))
}

fn submodule_dirty(repository: &gix::Repository) -> Result<bool, GitError> {
    let platform = repository
        .status(gix::progress::Discard)
        .map_err(|_| diff_error())?
        .untracked_files(gix::status::UntrackedFiles::Files);
    let iter = platform.into_iter(Vec::new()).map_err(|_| diff_error())?;
    for item in iter {
        let item = item.map_err(|_| diff_error())?;
        if item_marks(item).is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The pseudo-blob content git renders for each side of a submodule diff.
fn submodule_text(id: gix::ObjectId, dirty: bool) -> Vec<u8> {
    let mut text = format!("Subproject commit {id}");
    if dirty {
        text.push_str("-dirty");
    }
    text.push('\n');
    text.into_bytes()
}

fn stash_commit<'repo>(
    repository: &'repo gix::Repository,
    stash_id: &str,
) -> Result<gix::Commit<'repo>, GitError> {
    if stash_id.len() != repository.object_hash().len_in_hex()
        || !stash_id.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(invalid_stash_id());
    }
    let id = gix::ObjectId::from_hex(stash_id.as_bytes()).map_err(|_| invalid_stash_id())?;
    let Some(reference) = repository
        .try_find_reference("refs/stash")
        .map_err(|_| stashes_error())?
    else {
        return Err(invalid_stash_id());
    };
    let mut platform = reference.log_iter();
    let listed = platform
        .rev()
        .map_err(|_| stashes_error())?
        .map(|iter| iter.filter_map(Result::ok).any(|line| line.new_oid == id))
        .unwrap_or(false);
    if !listed {
        return Err(invalid_stash_id());
    }
    repository
        .find_object(id)
        .map_err(|_| invalid_stash_id())?
        .try_into_commit()
        .map_err(|_| invalid_stash_id())
}

type BlobPair = (Option<Vec<u8>>, Option<Vec<u8>>);

/// Resolves a full commit id the client passed, peeling annotated tags so
/// the annotated-tag case answers for its target commit.
fn resolve_commit<'repo>(
    repository: &'repo gix::Repository,
    id: &str,
) -> Result<gix::Commit<'repo>, GitError> {
    let id = gix::ObjectId::from_hex(id.as_bytes()).map_err(|_| invalid_commit_id())?;
    repository
        .find_object(id)
        .map_err(|_| invalid_commit_id())?
        .peel_to_commit()
        .map_err(|_| invalid_commit_id())
}

/// Resolves a branch-ish name — short branch, remote branch, or tag names,
/// full `refs/...` names, or `HEAD` — to the commit the ref points at.
fn resolve_reference_tip(
    repository: &gix::Repository,
    name: &str,
) -> Result<gix::ObjectId, GitError> {
    if name.is_empty() || name.bytes().any(|byte| byte < 0x20 || byte == 0x7f) {
        return Err(GitError::new(
            GitErrorCode::BadRequest,
            "The Git ref is invalid.",
            None,
        ));
    }
    for candidate in [
        format!("refs/heads/{name}"),
        format!("refs/remotes/{name}"),
        format!("refs/tags/{name}"),
        name.to_string(),
    ] {
        let Ok(Some(mut reference)) = repository.try_find_reference(&candidate) else {
            continue;
        };
        if let Ok(id) = reference.peel_to_id() {
            return Ok(id.detach());
        }
    }
    Err(GitError::new(
        GitErrorCode::NotFound,
        "The Git ref was not found.",
        None,
    ))
}

/// The commit's first parent's tree, when the commit has any parent. Root
/// commits compare against the empty tree for file lists and diffs.
fn first_parent_tree<'repo>(
    commit: &'repo gix::Commit<'repo>,
) -> Result<Option<gix::Tree<'repo>>, GitError> {
    commit
        .parent_ids()
        .next()
        .map(|parent| {
            parent
                .object()
                .map_err(|_| diff_error())?
                .try_into_commit()
                .map_err(|_| diff_error())?
                .tree()
                .map_err(|_| diff_error())
        })
        .transpose()
}

/// The blob of `new_path` in the commit against `old_path` in its first
/// parent — the same base the commit file list reports its statuses against,
/// so the rename's `oldPath` reaches the old side.
fn commit_blobs(
    repository: &gix::Repository,
    commit_id: &str,
    old_path: &str,
    new_path: &str,
) -> Result<BlobPair, GitError> {
    let commit = resolve_commit(repository, commit_id)?;
    let current = commit.tree().map_err(|_| diff_error())?;
    let old = first_parent_tree(&commit)?
        .map(|parent| tree_blob(&parent, old_path))
        .transpose()?
        .flatten();
    Ok((old, tree_blob(&current, new_path)?))
}

/// The annotated tag message's summary line; `None` for lightweight tags.
fn annotation_message(
    repository: &gix::Repository,
    reference: &gix::Reference<'_>,
) -> Option<String> {
    let object = repository.find_object(reference.target().try_id()?).ok()?;
    if !object.kind.is_tag() {
        return None;
    }
    let binding = object.try_into_tag().ok()?;
    let tag = binding.decode().ok()?;
    let message: &[u8] = tag.message.as_ref();
    let summary = message
        .split(|byte| *byte == b'\n')
        .next()
        .unwrap_or(message);
    let summary = String::from_utf8_lossy(summary).trim().to_string();
    (!summary.is_empty()).then_some(summary)
}

/// Row shared by the commit-file listing and its rename pairing; the blob
/// ids pair exact renames and then drop out of the response.
struct CommitFileRow {
    path: String,
    old_path: Option<String>,
    status: String,
    old_blob: Option<gix::ObjectId>,
    new_blob: Option<gix::ObjectId>,
}

/// Validates the branch name as a ref component before repository access or
/// process spawn, so a rejected name provably never reaches the executable.
/// The checks mirror `git check-ref-format` close enough for the names this
/// adapter accepts from its own UI; git remains the final authority.
fn validate_branch_name(name: &str) -> Result<(), GitError> {
    if invalid_ref_component(name) {
        return Err(GitError::new(
            GitErrorCode::BadRequest,
            "The branch name is invalid.",
            None,
        ));
    }
    Ok(())
}

fn validate_tag_name(name: &str) -> Result<(), GitError> {
    if invalid_ref_component(name) {
        return Err(GitError::new(
            GitErrorCode::BadRequest,
            "The tag name is invalid.",
            None,
        ));
    }
    Ok(())
}

fn invalid_ref_component(name: &str) -> bool {
    name.is_empty()
        || name.len() > 255
        || name == "@"
        || name.starts_with('-')
        || name.starts_with('.')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name.contains("..")
        || name.contains("@{")
        || name
            .bytes()
            .any(|byte| byte < 0x20 || byte == 0x7f || b" ~^:?*[\\".contains(&byte))
}

/// The operation's branch, present and ref-shaped; anything else fails the
/// request before a repository or a process is involved.
fn branch_name(name: Option<&str>) -> Result<&str, GitError> {
    let name = required_name(name)?;
    validate_branch_name(name)?;
    Ok(name)
}

fn required_name(name: Option<&str>) -> Result<&str, GitError> {
    name.ok_or_else(invalid_branch_operation)
}

fn invalid_branch_operation() -> GitError {
    GitError::new(
        GitErrorCode::BadRequest,
        "The branch operation request is invalid.",
        None,
    )
}

fn commits_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "Git commits could not be read.",
        None,
    )
}

fn tags_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "Git tags could not be read.",
        None,
    )
}

fn invalid_commit_id() -> GitError {
    GitError::new(GitErrorCode::NotFound, "The commit was not found.", None)
}

fn invalid_branch_start_point() -> GitError {
    GitError::new(
        GitErrorCode::BadRequest,
        "The branch start point is not a commit in this repository.",
        None,
    )
}

/// A non-zero exit carries the executable's own message, size-washed and
/// verbatim: the refusal (e.g. a dirty working tree on `git switch`) is the
/// actionable part of the result, and the client renders it as-is.
fn process_failure(stderr: &[u8]) -> GitError {
    let detail = String::from_utf8_lossy(stderr);
    let detail = detail.trim();
    if detail.is_empty() {
        return process_error();
    }
    let detail = detail.chars().take(4096).collect::<String>();
    GitError::new(GitErrorCode::ProcessFailed, detail, None)
}

fn stash_blobs(
    repository: &gix::Repository,
    stash_id: &str,
    path: &str,
) -> Result<BlobPair, GitError> {
    let commit = stash_commit(repository, stash_id)?;
    let current = commit.tree().map_err(|_| diff_error())?;
    let parent_id = commit.parent_ids().next().ok_or_else(invalid_stash_id)?;
    let parent = parent_id
        .object()
        .map_err(|_| diff_error())?
        .try_into_commit()
        .map_err(|_| diff_error())?
        .tree()
        .map_err(|_| diff_error())?;
    Ok((tree_blob(&parent, path)?, tree_blob(&current, path)?))
}

fn collect_tree_blobs(
    tree: &gix::Tree<'_>,
    prefix: &str,
    entries: &mut BTreeMap<String, gix::ObjectId>,
) -> Result<(), GitError> {
    for entry in tree.iter() {
        let entry = entry.map_err(|_| diff_error())?;
        let name = String::from_utf8_lossy(entry.filename()).into_owned();
        let path = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        if entry.mode().is_tree() {
            let child = entry.object().map_err(|_| diff_error())?.into_tree();
            collect_tree_blobs(&child, &path, entries)?;
        } else if entry.mode().is_blob() {
            entries.insert(path, entry.object_id());
        }
    }
    Ok(())
}

fn object_blob(
    repository: &gix::Repository,
    id: Option<gix::ObjectId>,
) -> Result<Option<Vec<u8>>, GitError> {
    id.map(|id| {
        repository
            .find_object(id)
            .map_err(|_| diff_error())?
            .try_into_blob()
            .map(|blob| blob.data.clone())
            .map_err(|_| diff_error())
    })
    .transpose()
}

struct HunkCollector {
    hunks: Vec<DiffHunk>,
    bytes: usize,
    truncated: bool,
}

impl ConsumeHunk for HunkCollector {
    type Out = Self;

    fn consume_hunk(
        &mut self,
        header: HunkHeader,
        lines: &[(GixDiffLineKind, &[u8])],
    ) -> std::io::Result<()> {
        if self.truncated {
            return Ok(());
        }
        let mut old_line = header.before_hunk_start;
        let mut new_line = header.after_hunk_start;
        let mut output = Vec::with_capacity(lines.len());
        for (kind, raw) in lines {
            if self.bytes.saturating_add(raw.len()) > MAX_DIFF_BYTES {
                self.truncated = true;
                break;
            }
            self.bytes += raw.len();
            let no_newline = !raw.ends_with(b"\n");
            let content = raw
                .strip_suffix(b"\n")
                .unwrap_or(raw)
                .strip_suffix(b"\r")
                .unwrap_or_else(|| raw.strip_suffix(b"\n").unwrap_or(raw));
            let (kind, old, new) = match kind {
                GixDiffLineKind::Context => {
                    let line = (DiffLineKind::Context, Some(old_line), Some(new_line));
                    old_line += 1;
                    new_line += 1;
                    line
                }
                GixDiffLineKind::Add => {
                    let line = (DiffLineKind::Addition, None, Some(new_line));
                    new_line += 1;
                    line
                }
                GixDiffLineKind::Remove => {
                    let line = (DiffLineKind::Deletion, Some(old_line), None);
                    old_line += 1;
                    line
                }
            };
            output.push(DiffLine {
                kind,
                old_line: old,
                new_line: new,
                content: String::from_utf8_lossy(content).into_owned(),
                no_newline,
            });
        }
        self.hunks.push(DiffHunk {
            header: format!(
                "@@ -{},{} +{},{} @@",
                header.before_hunk_start,
                header.before_hunk_len,
                header.after_hunk_start,
                header.after_hunk_len
            ),
            lines: output,
        });
        Ok(())
    }

    fn finish(self) -> Self::Out {
        self
    }
}

fn structured_diff(
    old_path: &str,
    new_path: &str,
    old: Option<&[u8]>,
    new: Option<&[u8]>,
    include_contents: bool,
) -> FileDiff {
    let old = old.unwrap_or_default();
    let new = new.unwrap_or_default();
    let paths = (Some(old_path.to_string()), Some(new_path.to_string()));
    if old.len() > MAX_DIFF_BYTES || new.len() > MAX_DIFF_BYTES {
        return unavailable_diff(paths, DiffAvailability::Oversized, true);
    }
    if old.iter().take(8192).any(|byte| *byte == 0) || new.iter().take(8192).any(|byte| *byte == 0)
    {
        return unavailable_diff(paths, DiffAvailability::Binary, false);
    }
    let (Ok(old), Ok(new)) = (std::str::from_utf8(old), std::str::from_utf8(new)) else {
        return unavailable_diff(paths, DiffAvailability::Unavailable, false);
    };
    let input = InternedInput::new(old, new);
    let diff = gix_diff::blob::diff_with_slider_heuristics(Algorithm::Histogram, &input);
    let collector = UnifiedDiff::new(
        &diff,
        &input,
        HunkCollector {
            hunks: Vec::new(),
            bytes: 0,
            truncated: false,
        },
        ContextSize::symmetrical(3),
    )
    .consume()
    .expect("in-memory hunk collection is infallible");
    FileDiff {
        old_path: paths.0,
        new_path: paths.1,
        availability: DiffAvailability::Text,
        hunks: collector.hunks,
        truncated: collector.truncated,
        old_text: include_contents.then(|| old.to_string()),
        new_text: include_contents.then(|| new.to_string()),
    }
}

fn unavailable_diff(
    paths: (Option<String>, Option<String>),
    availability: DiffAvailability,
    truncated: bool,
) -> FileDiff {
    FileDiff {
        old_path: paths.0,
        new_path: paths.1,
        availability,
        hunks: Vec::new(),
        truncated,
        old_text: None,
        new_text: None,
    }
}

fn invalid_stash_id() -> GitError {
    GitError::new(
        GitErrorCode::NotFound,
        "The stash entry was not found.",
        None,
    )
}

fn diff_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "The Git diff could not be read.",
        None,
    )
}

fn invalid_cwd() -> GitError {
    GitError::new(
        GitErrorCode::PermissionDenied,
        "The session directory is outside the workspace.",
        None,
    )
}

fn not_a_repository() -> GitError {
    GitError::new(
        GitErrorCode::NotARepository,
        "The session directory is not in a Git repository.",
        None,
    )
}

/// One status item's contribution to a change entry: the group the path
/// lands in, its porcelain letter, and the rename's origin when there is one.
struct ItemMarks {
    state: ChangeState,
    index_letter: Option<&'static str>,
    working_dir_letter: Option<&'static str>,
    old_path: Option<String>,
}

const fn marks(
    state: ChangeState,
    index_letter: Option<&'static str>,
    working_dir_letter: Option<&'static str>,
    old_path: Option<String>,
) -> ItemMarks {
    ItemMarks {
        state,
        index_letter,
        working_dir_letter,
        old_path,
    }
}

/// Maps a status item to its porcelain column letter. `None` (an index
/// bookkeeping event, not a change) drops the item.
fn item_marks(item: gix::status::Item) -> Option<ItemMarks> {
    match item {
        // HEAD → index: the staged column.
        gix::status::Item::TreeIndex(change) => {
            let old_path = match &change {
                gix::diff::index::Change::Rewrite {
                    source_location, ..
                } => Some(String::from_utf8_lossy(source_location).into_owned()),
                _ => None,
            };
            let letter = match change {
                gix::diff::index::Change::Addition { .. } => "A",
                gix::diff::index::Change::Deletion { .. } => "D",
                gix::diff::index::Change::Modification { .. } => "M",
                gix::diff::index::Change::Rewrite { copy, .. } => {
                    if copy {
                        "C"
                    } else {
                        "R"
                    }
                }
            };
            Some(marks(ChangeState::Staged, Some(letter), None, old_path))
        }
        // Index → worktree: the working-tree column.
        gix::status::Item::IndexWorktree(item) => match item {
            gix::status::index_worktree::Item::DirectoryContents { .. } => {
                Some(marks(ChangeState::Untracked, Some("?"), Some("?"), None))
            }
            gix::status::index_worktree::Item::Modification { status, .. } => {
                use gix::status::plumbing::index_as_worktree as iw;
                match status {
                    iw::EntryStatus::Change(change) => {
                        let letter = match change {
                            iw::Change::Removed => "D",
                            iw::Change::Type { .. } => "T",
                            iw::Change::Modification { .. }
                            | iw::Change::SubmoduleModification(_) => "M",
                        };
                        Some(marks(ChangeState::Unstaged, None, Some(letter), None))
                    }
                    iw::EntryStatus::Conflict { .. } => {
                        Some(marks(ChangeState::Unstaged, None, Some("U"), None))
                    }
                    // `git add -N`: the index holds no content yet.
                    iw::EntryStatus::IntentToAdd => {
                        Some(marks(ChangeState::Unstaged, None, Some("A"), None))
                    }
                    // Racy-clean stat refresh, not a change.
                    iw::EntryStatus::NeedsUpdate(_) => None,
                }
            }
            gix::status::index_worktree::Item::Rewrite { source, copy, .. } => {
                let old_path = match &source {
                    gix::status::index_worktree::RewriteSource::RewriteFromIndex {
                        source_rela_path,
                        ..
                    } => Some(String::from_utf8_lossy(source_rela_path).into_owned()),
                    gix::status::index_worktree::RewriteSource::CopyFromDirectoryEntry {
                        source_dirwalk_entry,
                        ..
                    } => {
                        Some(String::from_utf8_lossy(&source_dirwalk_entry.rela_path).into_owned())
                    }
                };
                let letter = if copy { "C" } else { "R" };
                Some(marks(ChangeState::Unstaged, None, Some(letter), old_path))
            }
        },
    }
}

fn status_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "Git status could not be read.",
        None,
    )
}

fn branches_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "Git branches could not be read.",
        None,
    )
}

fn stashes_error() -> GitError {
    GitError::new(
        GitErrorCode::InternalError,
        "Git stashes could not be read.",
        None,
    )
}

fn reachable_commits(
    repository: &gix::Repository,
    tip: gix::ObjectId,
) -> Option<HashSet<gix::ObjectId>> {
    let mut commits = HashSet::new();
    for commit in repository.rev_walk([tip]).all().ok()? {
        commits.insert(commit.ok()?.id);
        if commits.len() > MAX_REACHABLE_COMMITS {
            return None;
        }
    }
    Some(commits)
}

fn ahead_behind(
    repository: &gix::Repository,
    branch: gix::ObjectId,
    upstream: gix::ObjectId,
) -> Option<(u64, u64)> {
    let branch = reachable_commits(repository, branch)?;
    let upstream = reachable_commits(repository, upstream)?;
    Some((
        branch.difference(&upstream).count() as u64,
        upstream.difference(&branch).count() as u64,
    ))
}

#[cfg(test)]
mod tests {
    use std::{
        process::Command,
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    use super::*;

    static TEMP_ROOT_ID: AtomicU64 = AtomicU64::new(0);

    async fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "ttyx-git-service-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
                + u128::from(TEMP_ROOT_ID.fetch_add(1, Ordering::Relaxed))
        ));
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    fn git(repository: &Path, arguments: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(repository)
            .args(arguments)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn git_supports_staged_stash() -> bool {
        let output = Command::new("git").arg("--version").output().unwrap();
        let text = String::from_utf8_lossy(&output.stdout);
        let mut parts = text
            .split_whitespace()
            .find(|part| part.contains('.'))
            .unwrap_or("0")
            .split('.')
            .filter_map(|part| part.parse::<u32>().ok());
        let major = parts.next().unwrap_or(0);
        let minor = parts.next().unwrap_or(0);
        (major, minor) >= (2, 35)
    }

    async fn repository_with_commit(root: &Path) -> PathBuf {
        let repository = root.join("project");
        tokio::fs::create_dir_all(&repository).await.unwrap();
        gix::init(&repository).unwrap();
        git(&repository, &["config", "user.name", "Test User"]);
        git(&repository, &["config", "user.email", "test@example.com"]);
        tokio::fs::write(repository.join("tracked.txt"), "base\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        git(&repository, &["commit", "-m", "initial"]);
        repository
    }

    async fn commit_file(repository: &Path, path: &str, content: &str, message: &str) -> String {
        tokio::fs::write(repository.join(path), content)
            .await
            .unwrap();
        git(repository, &["add", path]);
        git(repository, &["commit", "-m", message]);
        let output = Command::new("git")
            .arg("-C")
            .arg(repository)
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    async fn repository_with_submodule(root: &Path) -> (PathBuf, PathBuf, String) {
        let child = root.join("child");
        tokio::fs::create_dir_all(&child).await.unwrap();
        gix::init(&child).unwrap();
        git(&child, &["config", "user.name", "Test User"]);
        git(&child, &["config", "user.email", "test@example.com"]);
        let first = commit_file(&child, "file.txt", "one\n", "child initial").await;

        let project = root.join("project");
        tokio::fs::create_dir_all(&project).await.unwrap();
        gix::init(&project).unwrap();
        git(&project, &["config", "user.name", "Test User"]);
        git(&project, &["config", "user.email", "test@example.com"]);
        git(
            &project,
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                child.to_str().unwrap(),
                "deps/sub",
            ],
        );
        git(&project, &["commit", "-m", "add submodule"]);
        (project, child, first)
    }

    fn configure_main_upstream(repository: &Path) {
        git(repository, &["remote", "add", "origin", "."]);
        git(
            repository,
            &["branch", "--set-upstream-to", "origin/main", "main"],
        );
    }

    #[tokio::test]
    async fn session_head_resolves_branch_and_commit() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        let (branch, commit) = service.session_head(&repository).await;
        assert_eq!(branch.as_deref(), Some("main"));
        let expected = Command::new("git")
            .arg("-C")
            .arg(&repository)
            .arg("rev-parse")
            .arg("HEAD")
            .output()
            .unwrap();
        let expected = String::from_utf8_lossy(&expected.stdout).trim().to_string();
        assert_eq!(commit.as_deref(), Some(expected.as_str()));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn session_head_resolves_from_nested_cwd() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let nested = repository.join("src");
        tokio::fs::create_dir_all(&nested).await.unwrap();
        let service = GitService::new(&root).await.unwrap();

        let (branch, _) = service.session_head(&nested).await;
        assert_eq!(branch.as_deref(), Some("main"));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn session_head_is_none_without_a_repository() {
        let root = temp_root().await;
        let plain = root.join("plain");
        tokio::fs::create_dir_all(&plain).await.unwrap();
        let service = GitService::new(&root).await.unwrap();

        assert_eq!(service.session_head(&plain).await, (None, None));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn session_head_is_none_outside_the_workspace() {
        let root = temp_root().await;
        let other = temp_root().await;
        let repository = repository_with_commit(&other).await;
        let service = GitService::new(&root).await.unwrap();

        assert_eq!(service.session_head(&repository).await, (None, None));

        tokio::fs::remove_dir_all(root).await.unwrap();
        tokio::fs::remove_dir_all(other).await.unwrap();
    }

    #[tokio::test]
    async fn session_head_reports_commit_without_branch_when_detached() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        git(&repository, &["checkout", "--detach"]);
        let service = GitService::new(&root).await.unwrap();

        let (branch, commit) = service.session_head(&repository).await;
        assert_eq!(branch, None);
        assert!(commit.is_some());

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn resolves_repository_from_nested_cwd() {
        let root = temp_root().await;
        let repository_root = root.join("project");
        let nested = repository_root.join("src");
        tokio::fs::create_dir_all(&nested).await.unwrap();
        gix::init(&repository_root).unwrap();
        let service = GitService::new(&root).await.unwrap();

        assert_eq!(
            service.repository_context(&nested).await.unwrap(),
            RepositoryContext::Ready {
                repository: "project".to_string(),
                head: Some("main".to_string()),
            }
        );

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn distinguishes_a_directory_without_a_repository() {
        let root = temp_root().await;
        let nested = root.join("plain");
        tokio::fs::create_dir_all(&nested).await.unwrap();
        let service = GitService::new(&root).await.unwrap();

        assert_eq!(
            service.repository_context(&nested).await.unwrap(),
            RepositoryContext::NotARepository
        );

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn rejects_unsafe_cwd_before_discovery() {
        let root = temp_root().await;
        let nested = root.join("nested");
        tokio::fs::create_dir_all(&nested).await.unwrap();
        let outside = temp_root().await;
        gix::init(&outside).unwrap();
        let service = GitService::new(&root).await.unwrap();

        for cwd in [
            outside,
            root.join("nested/../nested"),
            PathBuf::from("relative/repository"),
            PathBuf::from(r"C:\repository"),
        ] {
            let error = service.repository_context(&cwd).await.unwrap_err();
            assert_eq!(error.code, GitErrorCode::PermissionDenied);
            assert!(error.path.is_none());
        }

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn rejects_symlink_cwd_inside_workspace() {
        let root = temp_root().await;
        let repository_root = root.join("project");
        tokio::fs::create_dir_all(&repository_root).await.unwrap();
        gix::init(&repository_root).unwrap();
        tokio::fs::symlink(&repository_root, root.join("link"))
            .await
            .unwrap();
        let service = GitService::new(&root).await.unwrap();

        let error = service
            .repository_context(&root.join("link"))
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::PermissionDenied);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn reports_clean_staged_unstaged_and_untracked_changes() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        assert!(service.changes(&repository, None).await.unwrap().clean);

        tokio::fs::write(repository.join("staged.txt"), "staged\n")
            .await
            .unwrap();
        git(&repository, &["add", "staged.txt"]);
        tokio::fs::write(repository.join("tracked.txt"), "worktree\n")
            .await
            .unwrap();
        tokio::fs::write(repository.join("untracked.txt"), "new\n")
            .await
            .unwrap();
        let changes = service.changes(&repository, None).await.unwrap();

        assert!(!changes.clean);
        assert_eq!(changes.entries.len(), 3);
        assert_eq!(changes.entries[0].path, "staged.txt");
        assert_eq!(changes.entries[0].states, vec![ChangeState::Staged]);
        assert_eq!(changes.entries[0].index.as_deref(), Some("A"));
        assert_eq!(changes.entries[0].working_dir, None);
        assert_eq!(changes.entries[1].path, "tracked.txt");
        assert_eq!(changes.entries[1].states, vec![ChangeState::Unstaged]);
        assert_eq!(changes.entries[1].index, None);
        assert_eq!(changes.entries[1].working_dir.as_deref(), Some("M"));
        assert_eq!(changes.entries[2].path, "untracked.txt");
        assert_eq!(changes.entries[2].states, vec![ChangeState::Untracked]);
        assert_eq!(changes.entries[2].index.as_deref(), Some("?"));
        assert_eq!(changes.entries[2].working_dir.as_deref(), Some("?"));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn preserves_staged_and_unstaged_states_for_one_path() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        tokio::fs::write(repository.join("tracked.txt"), "staged\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        tokio::fs::write(repository.join("tracked.txt"), "unstaged\n")
            .await
            .unwrap();

        let changes = service.changes(&repository, None).await.unwrap();
        assert_eq!(changes.entries.len(), 1);
        assert_eq!(
            changes.entries[0].states,
            vec![ChangeState::Staged, ChangeState::Unstaged]
        );
        assert_eq!(changes.entries[0].index.as_deref(), Some("M"));
        assert_eq!(changes.entries[0].working_dir.as_deref(), Some("M"));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn bounds_changes_with_deterministic_truncation() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        for path in ["zeta.txt", "alpha.txt", "middle.txt"] {
            tokio::fs::write(repository.join(path), path).await.unwrap();
        }

        let changes = service.changes(&repository, Some(2)).await.unwrap();
        assert_eq!(
            changes
                .entries
                .iter()
                .map(|entry| entry.path.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha.txt", "middle.txt"]
        );
        assert!(changes.truncated);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn lists_local_and_remote_branches_with_current_branch() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        git(&repository, &["branch", "feature"]);
        git(
            &repository,
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
        );
        let service = GitService::new(&root).await.unwrap();

        let response = service.branches(&repository, None).await.unwrap();
        assert_eq!(response.branches.len(), 3);
        assert!(response
            .branches
            .iter()
            .any(|branch| branch.name == "feature" && !branch.remote));
        assert!(response
            .branches
            .iter()
            .any(|branch| branch.name == "main" && branch.current));
        assert!(response
            .branches
            .iter()
            .any(|branch| branch.name == "origin/main" && branch.remote));
        assert!(response
            .branches
            .iter()
            .all(|branch| !branch.commit.is_empty()));

        git(&repository, &["checkout", "--detach"]);
        let detached = service.branches(&repository, None).await.unwrap();
        assert!(detached.branches.iter().all(|branch| !branch.current));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn lists_repositories_without_remote_branches() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        let response = service.branches(&repository, None).await.unwrap();
        assert_eq!(response.branches.len(), 1);
        assert!(!response.branches[0].remote);
        assert!(response.branches[0].current);
        assert_eq!(response.branches[0].reachable_commits, Some(1));
        assert_eq!(response.branches[0].ahead, None);
        assert_eq!(response.branches[0].behind, None);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn computes_ahead_and_behind_from_the_configured_upstream() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let initial = Command::new("git")
            .arg("-C")
            .arg(&repository)
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();
        let initial = String::from_utf8(initial.stdout)
            .unwrap()
            .trim()
            .to_string();
        let service = GitService::new(&root).await.unwrap();
        let local_tip = commit_file(&repository, "local.txt", "local\n", "local").await;
        git(
            &repository,
            &["update-ref", "refs/remotes/origin/main", &initial],
        );
        configure_main_upstream(&repository);
        let ahead = service.branches(&repository, None).await.unwrap();
        let main = ahead
            .branches
            .iter()
            .find(|branch| branch.name == "main")
            .unwrap();
        assert_eq!((main.ahead, main.behind), (Some(1), Some(0)));

        git(&repository, &["checkout", "-b", "remote-work", &initial]);
        let remote_tip = commit_file(&repository, "remote.txt", "remote\n", "remote").await;
        git(&repository, &["checkout", "main"]);
        git(
            &repository,
            &["update-ref", "refs/remotes/origin/main", &remote_tip],
        );
        let diverged = service.branches(&repository, None).await.unwrap();
        let main = diverged
            .branches
            .iter()
            .find(|branch| branch.name == "main")
            .unwrap();
        assert_eq!((main.ahead, main.behind), (Some(1), Some(1)));

        git(&repository, &["reset", "--hard", &initial]);
        let behind = service.branches(&repository, None).await.unwrap();
        let main = behind
            .branches
            .iter()
            .find(|branch| branch.name == "main")
            .unwrap();
        assert_eq!((main.ahead, main.behind), (Some(0), Some(1)));
        assert_eq!(main.reachable_commits, Some(1));
        assert_ne!(main.commit, local_tip);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn lists_stashes_newest_first_with_stable_ids() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        let empty = service.stashes(&repository, None).await.unwrap();
        assert!(empty.entries.is_empty());
        assert!(!empty.truncated);

        tokio::fs::write(repository.join("tracked.txt"), "first\n")
            .await
            .unwrap();
        git(&repository, &["stash", "push", "-m", "first stash"]);
        tokio::fs::write(repository.join("tracked.txt"), "second\n")
            .await
            .unwrap();
        git(&repository, &["stash", "push", "-m", "second stash"]);

        let stashes = service.stashes(&repository, Some(1)).await.unwrap();
        assert_eq!(stashes.entries.len(), 1);
        assert!(stashes.entries[0].message.contains("second stash"));
        assert_eq!(stashes.entries[0].id.len(), 40);
        assert!(stashes.entries[0].created_at.is_some());
        assert!(stashes.truncated);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn returns_structured_diffs_for_each_change_source() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        tokio::fs::write(repository.join("tracked.txt"), "staged\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        let staged = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Staged,
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(staged.availability, DiffAvailability::Text);
        assert!(staged
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .any(|line| { line.kind == DiffLineKind::Addition && line.content == "staged" }));

        tokio::fs::write(repository.join("tracked.txt"), "unstaged")
            .await
            .unwrap();
        let unstaged = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Unstaged,
                None,
                None,
            )
            .await
            .unwrap();
        let addition = unstaged
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .find(|line| line.kind == DiffLineKind::Addition)
            .unwrap();
        assert_eq!((addition.old_line, addition.new_line), (None, Some(1)));
        assert!(addition.no_newline);

        tokio::fs::write(repository.join("untracked.txt"), "new\n")
            .await
            .unwrap();
        let untracked = service
            .file_diff(
                &repository,
                "untracked.txt",
                None,
                DiffSource::Untracked,
                None,
                None,
            )
            .await
            .unwrap();
        assert!(untracked
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .any(|line| { line.kind == DiffLineKind::Addition && line.content == "new" }));

        git(&repository, &["reset", "--hard", "HEAD"]);
        tokio::fs::write(repository.join("tracked.txt"), "stashed\n")
            .await
            .unwrap();
        git(&repository, &["stash", "push", "-m", "diff stash"]);
        let stash_id = service.stashes(&repository, None).await.unwrap().entries[0]
            .id
            .clone();
        let stashed = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Stash,
                Some(&stash_id),
                None,
            )
            .await
            .unwrap();
        assert!(stashed
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .any(|line| { line.kind == DiffLineKind::Addition && line.content == "stashed" }));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn renders_gitlink_diffs_for_submodule_changes() {
        let root = temp_root().await;
        let (project, child, first) = repository_with_submodule(&root).await;
        let submodule = project.join("deps/sub");
        let service = GitService::new(&root).await.unwrap();

        // Unstaged submodule move: the index keeps the recorded commit while
        // the worktree checks out a newer, still-clean one.
        let second = commit_file(&child, "file.txt", "two\n", "child update").await;
        git(&submodule, &["fetch", "origin"]);
        git(&submodule, &["checkout", "--detach", "origin/main"]);
        let unstaged = service
            .file_diff(&project, "deps/sub", None, DiffSource::Unstaged, None, None)
            .await
            .unwrap();
        assert_eq!(unstaged.availability, DiffAvailability::Text);
        let lines: Vec<_> = unstaged.hunks.iter().flat_map(|hunk| &hunk.lines).collect();
        assert!(lines.iter().any(|line| {
            line.kind == DiffLineKind::Deletion
                && line.content == format!("Subproject commit {first}")
        }));
        assert!(lines.iter().any(|line| {
            line.kind == DiffLineKind::Addition
                && line.content == format!("Subproject commit {second}")
        }));

        // Staged: the superproject records the new commit.
        git(&project, &["add", "deps/sub"]);
        let staged = service
            .file_diff(&project, "deps/sub", None, DiffSource::Staged, None, None)
            .await
            .unwrap();
        assert_eq!(staged.availability, DiffAvailability::Text);
        let lines: Vec<_> = staged.hunks.iter().flat_map(|hunk| &hunk.lines).collect();
        assert!(lines.iter().any(|line| {
            line.kind == DiffLineKind::Deletion
                && line.content == format!("Subproject commit {first}")
        }));
        assert!(lines.iter().any(|line| {
            line.kind == DiffLineKind::Addition
                && line.content == format!("Subproject commit {second}")
        }));

        // Dirty submodule content keeps the same commit and earns `-dirty`.
        tokio::fs::write(submodule.join("file.txt"), "dirty\n")
            .await
            .unwrap();
        let dirty = service
            .file_diff(&project, "deps/sub", None, DiffSource::Unstaged, None, None)
            .await
            .unwrap();
        assert_eq!(dirty.availability, DiffAvailability::Text);
        let lines: Vec<_> = dirty.hunks.iter().flat_map(|hunk| &hunk.lines).collect();
        assert!(lines.iter().any(|line| {
            line.kind == DiffLineKind::Addition
                && line.content == format!("Subproject commit {second}-dirty")
        }));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn inspects_only_listed_stashes_by_stable_oid() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        tokio::fs::write(repository.join("tracked.txt"), "stash content\n")
            .await
            .unwrap();
        git(&repository, &["stash", "push", "-m", "inspect me"]);
        let stash_id = service.stashes(&repository, None).await.unwrap().entries[0]
            .id
            .clone();

        let detail = service
            .stash_detail(&repository, &stash_id, None)
            .await
            .unwrap();
        assert_eq!(detail.id, stash_id);
        assert_eq!(detail.files.len(), 1);
        assert_eq!(detail.files[0].new_path.as_deref(), Some("tracked.txt"));
        assert!(!serde_json::to_string(&detail)
            .unwrap()
            .contains(root.to_str().unwrap()));

        for invalid in ["not-an-oid", "0000000000000000000000000000000000000000"] {
            let error = service
                .stash_detail(&repository, invalid, None)
                .await
                .unwrap_err();
            assert_eq!(error.code, GitErrorCode::NotFound);
            assert!(error.path.is_none());
        }

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn preserves_staged_rename_paths_when_available() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        git(&repository, &["mv", "tracked.txt", "renamed.txt"]);

        let changes = service.changes(&repository, None).await.unwrap();
        let renamed = changes
            .entries
            .iter()
            .find(|entry| entry.path == "renamed.txt")
            .unwrap();
        assert_eq!(renamed.old_path.as_deref(), Some("tracked.txt"));
        assert_eq!(renamed.index.as_deref(), Some("R"));
        let diff = service
            .file_diff(
                &repository,
                "renamed.txt",
                renamed.old_path.as_deref(),
                DiffSource::Staged,
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(diff.old_path.as_deref(), Some("tracked.txt"));
        assert_eq!(diff.new_path.as_deref(), Some("renamed.txt"));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn classifies_and_bounds_non_text_diffs() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        tokio::fs::write(repository.join("binary.bin"), [0, 1, 2, 3])
            .await
            .unwrap();
        let binary = service
            .file_diff(
                &repository,
                "binary.bin",
                None,
                DiffSource::Untracked,
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(binary.availability, DiffAvailability::Binary);
        assert!(binary.hunks.is_empty());

        tokio::fs::write(repository.join("invalid.txt"), [0xff, 0xfe])
            .await
            .unwrap();
        let unavailable = service
            .file_diff(
                &repository,
                "invalid.txt",
                None,
                DiffSource::Untracked,
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(unavailable.availability, DiffAvailability::Unavailable);

        tokio::fs::write(
            repository.join("oversized.txt"),
            vec![b'x'; MAX_DIFF_BYTES + 1],
        )
        .await
        .unwrap();
        let oversized = service
            .file_diff(
                &repository,
                "oversized.txt",
                None,
                DiffSource::Untracked,
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(oversized.availability, DiffAvailability::Oversized);
        assert!(oversized.truncated);

        let old = "old line\n".repeat(180_000);
        let new = "new line\n".repeat(180_000);
        let truncated = structured_diff(
            "large.txt",
            "large.txt",
            Some(old.as_bytes()),
            Some(new.as_bytes()),
            true,
        );
        assert_eq!(truncated.availability, DiffAvailability::Text);
        assert!(truncated.truncated);
        assert!(truncated
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .all(|line| { !line.content.contains('\0') }));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn runs_allowlisted_stash_push_and_refreshes_from_gitoxide() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        tokio::fs::write(repository.join("tracked.txt"), "to stash\n")
            .await
            .unwrap();

        service
            .stash_operation(
                &repository,
                StashOperation::Push,
                None,
                Some("from adapter"),
            )
            .await
            .unwrap();

        let stashes = service.stashes(&repository, None).await.unwrap();
        assert_eq!(stashes.entries.len(), 1);
        assert!(stashes.entries[0].message.contains("from adapter"));
        assert!(service.changes(&repository, None).await.unwrap().clean);
        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn maps_stash_process_failures_without_mutation() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        tokio::fs::write(repository.join("tracked.txt"), "keep me\n")
            .await
            .unwrap();

        let failed = GitService::new(&root)
            .await
            .unwrap()
            .with_process_config("/usr/bin/false", Duration::from_secs(1));
        let error = failed
            .stash_operation(&repository, StashOperation::Push, None, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::ProcessFailed);

        let missing = GitService::new(&root)
            .await
            .unwrap()
            .with_process_config(root.join("missing-git"), Duration::from_secs(1));
        let error = missing
            .stash_operation(&repository, StashOperation::Push, None, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::CapabilityUnavailable);

        let timed_out = GitService::new(&root)
            .await
            .unwrap()
            .with_process_config("/usr/bin/yes", Duration::from_millis(20));
        let error = timed_out
            .stash_operation(&repository, StashOperation::Push, None, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::ProcessTimedOut);

        let service = GitService::new(&root).await.unwrap();
        let error = service
            .stash_operation(
                &repository,
                StashOperation::Push,
                Some("0000000000000000000000000000000000000000"),
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::BadRequest);
        assert!(service
            .stashes(&repository, None)
            .await
            .unwrap()
            .entries
            .is_empty());
        assert!(!service.changes(&repository, None).await.unwrap().clean);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    fn git_with_env(repository: &Path, arguments: &[&str], envs: &[(&str, &str)]) {
        let mut command = Command::new("git");
        command.arg("-C").arg(repository).args(arguments);
        for (key, value) in envs {
            command.env(key, value);
        }
        let output = command.output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn rev_parse(repository: &Path, reference: &str) -> String {
        let output = Command::new("git")
            .arg("-c")
            .arg("safe.bareRepository=all")
            .arg("-C")
            .arg(repository)
            .args(["rev-parse", reference])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    /// Commits created seconds apart need distinct committer dates for the
    /// newest-first walk order to be deterministic.
    async fn commit_file_at(
        repository: &Path,
        path: &str,
        content: &str,
        message: &str,
        date: &str,
    ) -> String {
        tokio::fs::write(repository.join(path), content)
            .await
            .unwrap();
        git(repository, &["add", path]);
        git_with_env(
            repository,
            &["commit", "-m", message],
            &[("GIT_AUTHOR_DATE", date), ("GIT_COMMITTER_DATE", date)],
        );
        rev_parse(repository, "HEAD")
    }

    #[tokio::test]
    async fn walks_commit_pages_from_a_stable_cursor() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        let second = commit_file_at(
            &repository,
            "second.txt",
            "2\n",
            "second",
            "@1717236100 +0000",
        )
        .await;
        let third = commit_file_at(
            &repository,
            "third.txt",
            "3\n",
            "third",
            "@1717236200 +0000",
        )
        .await;

        let page = service
            .commits(&repository, "main", Some(2), None)
            .await
            .unwrap();
        assert!(page.truncated);
        assert_eq!(page.commits.len(), 2);
        assert_eq!(page.commits[0].id, third);
        assert_eq!(page.commits[1].id, second);
        assert_eq!(page.commits[0].summary, "third");
        assert_eq!(page.commits[0].author, "Test User");
        assert!(page.commits[0].committed_at.is_some());

        let cursor = page.commits.last().unwrap().id.clone();
        // Commits appended to the ref between pages never shift or repeat
        // entries: the walk resumes at the cursor's parents.
        commit_file_at(
            &repository,
            "fourth.txt",
            "4\n",
            "fourth",
            "@1717236300 +0000",
        )
        .await;
        let page = service
            .commits(&repository, "main", Some(2), Some(&cursor))
            .await
            .unwrap();
        assert!(!page.truncated);
        assert_eq!(page.commits.len(), 1);
        assert_eq!(page.commits[0].summary, "initial");

        // A root-commit cursor ends the history: an empty page, not an error.
        let root_cursor = page.commits.last().unwrap().id.clone();
        let page = service
            .commits(&repository, "main", Some(2), Some(&root_cursor))
            .await
            .unwrap();
        assert!(page.commits.is_empty());
        assert!(!page.truncated);

        let error = service
            .commits(&repository, "no/such-ref", None, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);
        let error = service
            .commits(&repository, "main", None, Some("not-a-commit-id"))
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);
        let error = service
            .commits(
                &repository,
                "main",
                None,
                Some("0000000000000000000000000000000000000000"),
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn resumes_a_merge_cursor_from_all_parents() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        git(&repository, &["switch", "-c", "side"]);
        commit_file_at(
            &repository,
            "side.txt",
            "s\n",
            "side change",
            "@1717236100 +0000",
        )
        .await;
        git(&repository, &["switch", "main"]);
        commit_file_at(
            &repository,
            "main.txt",
            "m\n",
            "main change",
            "@1717236200 +0000",
        )
        .await;
        git_with_env(
            &repository,
            &["merge", "--no-ff", "-m", "merge side", "side"],
            &[
                ("GIT_AUTHOR_DATE", "@1717236300 +0000"),
                ("GIT_COMMITTER_DATE", "@1717236300 +0000"),
            ],
        );
        let merge = rev_parse(&repository, "HEAD");

        let page = service
            .commits(&repository, "main", Some(1), None)
            .await
            .unwrap();
        assert!(page.truncated);
        assert_eq!(page.commits.len(), 1);
        assert_eq!(page.commits[0].id, merge);

        // A merge cursor resumes at every parent, so page two contains both
        // parent lines and never repeats the merge itself.
        let cursor = page.commits[0].id.clone();
        let page = service
            .commits(&repository, "main", Some(10), Some(&cursor))
            .await
            .unwrap();
        assert_eq!(page.commits.len(), 3);
        assert!(page.commits.iter().all(|commit| commit.id != merge));
        assert!(page
            .commits
            .iter()
            .any(|commit| commit.summary == "side change"));
        assert!(page
            .commits
            .iter()
            .any(|commit| commit.summary == "main change"));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn lists_commit_files_against_the_first_parent() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        commit_file(&repository, "victim.txt", "bye\n", "add victim").await;

        tokio::fs::write(repository.join("tracked.txt"), "base\nmore\n")
            .await
            .unwrap();
        tokio::fs::write(repository.join("added.txt"), "new\n")
            .await
            .unwrap();
        tokio::fs::remove_file(repository.join("victim.txt"))
            .await
            .unwrap();
        git(&repository, &["add", "-A"]);
        git(&repository, &["commit", "-m", "mixed changes"]);
        let mixed = rev_parse(&repository, "HEAD");

        let files = service
            .commit_files(&repository, &mixed, None)
            .await
            .unwrap();
        assert!(!files.truncated);
        let by_path = |path: &str| {
            files
                .files
                .iter()
                .find(|entry| entry.path == path)
                .map(|entry| entry.status.as_str())
        };
        assert_eq!(by_path("tracked.txt"), Some("M"));
        assert_eq!(by_path("added.txt"), Some("A"));
        assert_eq!(by_path("victim.txt"), Some("D"));
        assert_eq!(files.files.len(), 3);

        // A root commit's parent is the empty tree: everything reads as added.
        let initial = rev_parse(&repository, "HEAD~2");
        let files = service
            .commit_files(&repository, &initial, None)
            .await
            .unwrap();
        assert_eq!(files.files.len(), 1);
        assert!(files.files.iter().all(|entry| entry.status == "A"));

        // An exact rename pairs into one row carrying the origin path.
        git(&repository, &["mv", "added.txt", "renamed.txt"]);
        git(&repository, &["commit", "-m", "rename"]);
        let rename = rev_parse(&repository, "HEAD");
        let files = service
            .commit_files(&repository, &rename, None)
            .await
            .unwrap();
        assert_eq!(files.files.len(), 1);
        assert_eq!(files.files[0].status, "R");
        assert_eq!(files.files[0].path, "renamed.txt");
        assert_eq!(files.files[0].old_path.as_deref(), Some("added.txt"));

        // A merge compares against its first parent only.
        git(&repository, &["switch", "-c", "side", &initial]);
        commit_file(&repository, "side.txt", "s\n", "side change").await;
        git(&repository, &["switch", "main"]);
        git(
            &repository,
            &["merge", "--no-ff", "-m", "merge side", "side"],
        );
        let merge = rev_parse(&repository, "HEAD");
        let files = service
            .commit_files(&repository, &merge, None)
            .await
            .unwrap();
        assert_eq!(files.files.len(), 1);
        assert_eq!(files.files[0].status, "A");
        assert_eq!(files.files[0].path, "side.txt");

        let files = service
            .commit_files(&repository, &mixed, Some(1))
            .await
            .unwrap();
        assert!(files.truncated);
        assert_eq!(files.files.len(), 1);

        let error = service
            .commit_files(
                &repository,
                "0000000000000000000000000000000000000000",
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn diffs_commit_files_against_the_first_parent() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        tokio::fs::write(repository.join("tracked.txt"), "changed\n")
            .await
            .unwrap();
        tokio::fs::write(repository.join("blob.bin"), &[0u8, 159, 146, 0, 150])
            .await
            .unwrap();
        git(&repository, &["add", "-A"]);
        git(&repository, &["commit", "-m", "diff me"]);
        let commit = rev_parse(&repository, "HEAD");

        let diff = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Commit,
                None,
                Some(&commit),
            )
            .await
            .unwrap();
        assert_eq!(diff.availability, DiffAvailability::Text);
        assert!(diff
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .any(|line| line.kind == DiffLineKind::Deletion && line.content == "base"));
        assert!(diff
            .hunks
            .iter()
            .flat_map(|hunk| &hunk.lines)
            .any(|line| line.kind == DiffLineKind::Addition && line.content == "changed"));

        let binary = service
            .file_diff(
                &repository,
                "blob.bin",
                None,
                DiffSource::Commit,
                None,
                Some(&commit),
            )
            .await
            .unwrap();
        assert_eq!(binary.availability, DiffAvailability::Binary);
        assert!(binary.hunks.is_empty());

        // An added file diffs its whole content against the empty old side.
        git(&repository, &["mv", "tracked.txt", "renamed.txt"]);
        git(&repository, &["commit", "-m", "rename"]);
        let rename = rev_parse(&repository, "HEAD");
        let diff = service
            .file_diff(
                &repository,
                "renamed.txt",
                Some("tracked.txt"),
                DiffSource::Commit,
                None,
                Some(&rename),
            )
            .await
            .unwrap();
        assert_eq!(diff.availability, DiffAvailability::Text);
        assert!(diff.hunks.is_empty(), "identical rename has no hunks");

        let error = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Commit,
                None,
                Some("0000000000000000000000000000000000000000"),
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);
        let error = service
            .file_diff(
                &repository,
                "tracked.txt",
                None,
                DiffSource::Commit,
                None,
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::NotFound);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn lists_tags_with_annotations_and_skips_non_commit_targets() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();
        let second = commit_file(&repository, "two.txt", "2\n", "second").await;
        let first = rev_parse(&repository, "HEAD~1");
        git(&repository, &["tag", "uploaded"]);
        git(&repository, &["tag", "-a", "v1.0", "-m", "release one"]);
        git(&repository, &["tag", "-a", "v0.1", &first, "-m", "wip"]);
        // A tag whose target is a blob still lists with its object id, but
        // carries no annotation: history browsing stays for commit targets.
        tokio::fs::write(repository.join("blob-source.txt"), "blob\n")
            .await
            .unwrap();
        let blob = rev_parse(&repository, "HEAD:tracked.txt");
        git(&repository, &["tag", "weird", &blob]);

        let tags = service.tags(&repository, None).await.unwrap();
        assert!(!tags.truncated);
        assert_eq!(tags.tags.len(), 4);
        let names: Vec<&str> = tags.tags.iter().map(|tag| tag.name.as_str()).collect();
        assert_eq!(names, ["uploaded", "v0.1", "v1.0", "weird"]);
        let by_name = |name: &str| tags.tags.iter().find(|tag| tag.name == name).unwrap();
        assert_eq!(by_name("uploaded").commit, second);
        assert_eq!(by_name("uploaded").message, None);
        assert_eq!(by_name("v1.0").commit, second);
        assert_eq!(by_name("v1.0").message.as_deref(), Some("release one"));
        assert_eq!(by_name("v0.1").commit, first);
        assert_eq!(by_name("v0.1").message.as_deref(), Some("wip"));
        assert_eq!(by_name("weird").commit, blob);
        assert_eq!(by_name("weird").message, None);

        let tags = service.tags(&repository, Some(1)).await.unwrap();
        assert!(tags.truncated);
        assert_eq!(tags.tags.len(), 1);
        assert_eq!(tags.tags[0].name, "uploaded");

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn branch_operations_create_switch_and_surface_refusals() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        // Creating a branch checks it out, like `git switch -c` and the
        // GitLens-style create-branch flow it mirrors.
        service
            .branch_operation(
                &repository,
                BranchOperation::Create,
                Some("side"),
                None,
                None,
            )
            .await
            .unwrap();
        let context = service.repository_context(&repository).await.unwrap();
        let RepositoryContext::Ready { head, .. } = context else {
            panic!("expected a repository context");
        };
        assert_eq!(head.as_deref(), Some("side"));
        let branches = service.branches(&repository, None).await.unwrap();
        assert!(branches
            .branches
            .iter()
            .any(|branch| branch.name == "side" && branch.current));
        git(&repository, &["switch", "main"]);

        // A start point pins the new branch to that commit.
        let second = commit_file(&repository, "two.txt", "2\n", "second").await;
        let first = rev_parse(&repository, "HEAD~1");
        service
            .branch_operation(
                &repository,
                BranchOperation::Create,
                Some("pinned"),
                Some("HEAD~1"),
                None,
            )
            .await
            .unwrap();
        let branches = service.branches(&repository, None).await.unwrap();
        let pinned = branches
            .branches
            .iter()
            .find(|branch| branch.name == "pinned")
            .unwrap();
        assert_eq!(pinned.commit, first);
        let branches = service.branches(&repository, None).await.unwrap();
        let main = branches
            .branches
            .iter()
            .find(|branch| branch.name == "main")
            .unwrap();
        assert_eq!(main.commit, second);
        let context = service.repository_context(&repository).await.unwrap();
        let RepositoryContext::Ready { head, .. } = context else {
            panic!("expected a repository context");
        };
        assert_eq!(head.as_deref(), Some("pinned"));

        // A dirty working tree that conflicts with the switch keeps the
        // repository untouched and returns git's refusal verbatim.
        git(&repository, &["switch", "pinned"]);
        tokio::fs::write(repository.join("tracked.txt"), "different on pinned\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        git(&repository, &["commit", "-m", "pinned change"]);
        git(&repository, &["switch", "main"]);
        tokio::fs::write(repository.join("tracked.txt"), "local edit\n")
            .await
            .unwrap();
        let error = service
            .branch_operation(
                &repository,
                BranchOperation::Switch,
                Some("pinned"),
                None,
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::ProcessFailed);
        assert!(error.message.contains("tracked.txt"), "{}", error.message);
        let context = service.repository_context(&repository).await.unwrap();
        let RepositoryContext::Ready { head, .. } = context else {
            panic!("expected a repository context");
        };
        assert_eq!(head.as_deref(), Some("main"));
        assert!(service
            .changes(&repository, None)
            .await
            .unwrap()
            .entries
            .iter()
            .any(|change| change.path == "tracked.txt"
                && change.states.contains(&ChangeState::Unstaged)));

        // Once the conflict is gone the same switch succeeds.
        git(&repository, &["checkout", "--", "tracked.txt"]);
        service
            .branch_operation(
                &repository,
                BranchOperation::Switch,
                Some("pinned"),
                None,
                None,
            )
            .await
            .unwrap();
        let context = service.repository_context(&repository).await.unwrap();
        let RepositoryContext::Ready { head, .. } = context else {
            panic!("expected a repository context");
        };
        assert_eq!(head.as_deref(), Some("pinned"));

        // Structured input errors never reach the executable.
        let error = service
            .branch_operation(
                &repository,
                BranchOperation::Create,
                Some("nope"),
                Some("refs/heads/missing"),
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::BadRequest);
        let error = service
            .branch_operation(
                &repository,
                BranchOperation::Switch,
                Some("pinned"),
                Some("main"),
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::BadRequest);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn branch_operations_validate_names_before_spawning() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        // A stub executable that would fail the test if it ever ran: every
        // invalid name must be rejected before the process spawn.
        let service = GitService::new(&root)
            .await
            .unwrap()
            .with_process_config(root.join("missing-git"), Duration::from_secs(1));
        for name in [
            "", "-bad", "a..b", "a b", "a\\b", ".hidden", "a.lock", "a~b", "a@{", "@",
        ] {
            let error = service
                .branch_operation(&repository, BranchOperation::Create, Some(name), None, None)
                .await
                .unwrap_err();
            assert_eq!(error.code, GitErrorCode::BadRequest, "{name:?}");
        }
        // With a valid name validation passes and the missing executable is
        // what fails — proof the request reached the spawn step.
        let error = service
            .branch_operation(
                &repository,
                BranchOperation::Create,
                Some("feature/x"),
                None,
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::CapabilityUnavailable);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn branch_operations_rename_delete_and_tag() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        service
            .branch_operation(
                &repository,
                BranchOperation::Create,
                Some("old-name"),
                None,
                None,
            )
            .await
            .unwrap();
        // Renaming while checked out moves the current branch too.
        service
            .branch_operation(
                &repository,
                BranchOperation::Rename,
                Some("old-name"),
                None,
                Some("new-name"),
            )
            .await
            .unwrap();
        let context = service.repository_context(&repository).await.unwrap();
        let RepositoryContext::Ready { head, .. } = context else {
            panic!("expected a repository context");
        };
        assert_eq!(head.as_deref(), Some("new-name"));
        let branches = service.branches(&repository, None).await.unwrap();
        assert!(branches
            .branches
            .iter()
            .any(|branch| branch.name == "new-name"));
        assert!(!branches
            .branches
            .iter()
            .any(|branch| branch.name == "old-name"));

        // A merged branch deletes once it is not checked out; the
        // checked-out one refuses verbatim.
        service
            .branch_operation(
                &repository,
                BranchOperation::Switch,
                Some("main"),
                None,
                None,
            )
            .await
            .unwrap();
        service
            .branch_operation(
                &repository,
                BranchOperation::Delete,
                Some("new-name"),
                None,
                None,
            )
            .await
            .unwrap();
        let branches = service.branches(&repository, None).await.unwrap();
        assert!(!branches
            .branches
            .iter()
            .any(|branch| branch.name == "new-name"));
        let error = service
            .branch_operation(
                &repository,
                BranchOperation::Delete,
                Some("main"),
                None,
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::ProcessFailed);

        // Tagging pins the current branch tip under the tag name.
        let tip = rev_parse(&repository, "HEAD");
        service
            .branch_operation(
                &repository,
                BranchOperation::CreateTag,
                Some("main"),
                None,
                Some("v1.0"),
            )
            .await
            .unwrap();
        let tags = service.tags(&repository, None).await.unwrap();
        assert_eq!(tags.tags.len(), 1);
        assert_eq!(tags.tags[0].name, "v1.0");
        assert_eq!(tags.tags[0].commit, tip);

        // Missing or misplaced names fail before the executable runs.
        for (operation, name, new_name) in [
            (BranchOperation::Rename, Some("main"), None),
            (BranchOperation::Delete, None, None),
            (BranchOperation::CreateTag, Some("main"), Some("a..b")),
            (BranchOperation::Pull, Some("main"), None),
        ] {
            let error = service
                .branch_operation(&repository, operation, name, None, new_name)
                .await
                .unwrap_err();
            assert_eq!(error.code, GitErrorCode::BadRequest, "{operation:?}");
        }

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn branch_pull_and_push_use_the_checked_out_upstream() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        // A local bare remote: the flow is exercised end-to-end with no
        // network and no credentials involved.
        let remote = root.join("remote.git");
        git(&root, &["init", "--bare", remote.to_str().unwrap()]);
        git(
            &repository,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        // `push.autoSetupRemote` needs git >= 2.37, so the upstream is set
        // explicitly and a second commit gives the service push real work.
        git(&repository, &["push", "-u", "origin", "main"]);
        commit_file(&repository, "tracked.txt", "second\n", "second").await;
        let service = GitService::new(&root).await.unwrap();

        service
            .branch_operation(&repository, BranchOperation::Push, None, None, None)
            .await
            .unwrap();
        assert_eq!(
            rev_parse(&remote, "refs/heads/main"),
            rev_parse(&repository, "HEAD")
        );
        // Up to date: pull exits 0 and leaves HEAD untouched.
        service
            .branch_operation(&repository, BranchOperation::Pull, None, None, None)
            .await
            .unwrap();

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn changes_operations_stage_and_discard_everything() {
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        tokio::fs::write(repository.join("tracked.txt"), "edited\n")
            .await
            .unwrap();
        tokio::fs::write(repository.join("loose.txt"), "untracked\n")
            .await
            .unwrap();

        service
            .changes_operation(&repository, ChangesOperation::StageAll)
            .await
            .unwrap();
        let changes = service.changes(&repository, None).await.unwrap();
        assert_eq!(changes.entries.len(), 2);
        assert!(changes
            .entries
            .iter()
            .all(|change| change.states.contains(&ChangeState::Staged)));

        tokio::fs::write(repository.join("tracked.txt"), "edited again\n")
            .await
            .unwrap();
        service
            .changes_operation(&repository, ChangesOperation::DiscardAll)
            .await
            .unwrap();
        let changes = service.changes(&repository, None).await.unwrap();
        assert!(changes.clean);
        assert!(!repository.join("loose.txt").exists());
        assert_eq!(
            tokio::fs::read_to_string(repository.join("tracked.txt"))
                .await
                .unwrap(),
            "base\n"
        );

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn stash_operations_push_staged_and_rename_entry() {
        if !git_supports_staged_stash() {
            eprintln!("skipping: `git stash push --staged` requires git >= 2.35");
            return;
        }
        let root = temp_root().await;
        let repository = repository_with_commit(&root).await;
        let service = GitService::new(&root).await.unwrap();

        tokio::fs::write(repository.join("tracked.txt"), "staged edit\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        tokio::fs::write(repository.join("other.txt"), "unstaged\n")
            .await
            .unwrap();

        service
            .stash_operation(
                &repository,
                StashOperation::PushStaged,
                None,
                Some("only the index"),
            )
            .await
            .unwrap();
        let stashes = service.stashes(&repository, None).await.unwrap();
        assert_eq!(stashes.entries.len(), 1);
        assert!(stashes.entries[0].message.contains("only the index"));
        // Only the staged change left the index; the unstaged file stays.
        let changes = service.changes(&repository, None).await.unwrap();
        assert_eq!(changes.entries.len(), 1);
        assert_eq!(changes.entries[0].path, "other.txt");

        let id = stashes.entries[0].id.clone();
        service
            .stash_operation(
                &repository,
                StashOperation::Rename,
                Some(&id),
                Some("better name"),
            )
            .await
            .unwrap();
        let stashes = service.stashes(&repository, None).await.unwrap();
        assert_eq!(stashes.entries.len(), 1);
        // The commit is untouched; only the message moved.
        assert_eq!(stashes.entries[0].id, id);
        assert_eq!(stashes.entries[0].message, "better name");

        let error = service
            .stash_operation(&repository, StashOperation::Rename, Some(&id), None)
            .await
            .unwrap_err();
        assert_eq!(error.code, GitErrorCode::BadRequest);

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn validates_branch_name_shapes() {
        for name in ["main", "feature/x", "x.y-v1", "UP-SNAKE"] {
            validate_branch_name(name).unwrap();
        }
        for name in [
            "",
            "-x",
            "a..b",
            "a b",
            "a~b",
            "a^b",
            "a:b",
            "a?b",
            "a*b",
            "a[b",
            "a\\b",
            "x.lock",
            ".x",
            "x.",
            "x/",
            "/x",
            "@",
            "a@{b",
            "\u{0007}x",
        ] {
            assert!(
                validate_branch_name(name).is_err(),
                "{name:?} must be rejected"
            );
        }
    }
}
