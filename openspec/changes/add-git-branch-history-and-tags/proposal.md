# Proposal

## Why

The Git panel's Branches tab is a flat, read-only card list: no commit history,
no branch actions, and tags are absent entirely. Everyday history browsing and
branch bookkeeping force a drop back to the terminal, even though the backend
already walks commit graphs (ahead/behind, reachable counts) and owns an
approved mutation path (the stash operation fallback). The explored shape
follows the GitLens Branches/Tags view model: refs as trees, commits as their
children, changed files as the leaves.

## What Changes

- **Branch tree view (GitLens-aligned)**: each branch expands to a paged commit
  list (short sha, summary, author, relative time); each commit expands to its
  changed files; clicking a file opens the dock diff surface showing the commit
  against its first parent. Commit paging uses an explicit "Load more"
  affordance driven by a cursor.
- **Branch actions**: create branch and switch branch, following the GitLens
  interaction model — a name prompt (dialog), plain `git switch` /
  `git switch -c` through the approved executable fallback, and git's natural
  failures (e.g. dirty tree) surfaced as errors without a pre-check. Actions
  appear on the expanded branch row (Switch, New Branch from) and at pane level
  (New Branch, refresh).
- **Current branch highlight**: the current branch carries a persistent marker
  (bold + status accent), visually distinct from transient row selection.
  Detached HEAD keeps its existing explicit state.
- **Tags view**: a new Tags tab lists tags (name, short commit, annotated
  message when present); each tag expands to the same paged commit list. Tags
  are read-only in this change.
- **New session-scoped API endpoints**: `GET /commits` (cursor-paged),
  `GET /commits/:id/files` (changed-file metadata), `GET /tags`,
  `POST /branch` (create/switch), and a new `"commit"` diff source on
  `GET /diff`. All additive; no existing endpoint or payload changes.
- **Frontend plumbing**: tags join the `GitQueryModel` load alongside branches
  and stashes; commits stay panel-owned lazy fetches (the `selectStash`
  precedent); `GitController` gains a `performBranch` action.

## Capabilities

### New Capabilities

(none — the change extends an existing capability boundary)

### Modified Capabilities

- `git-visual-manager`: adds branch-history browsing, commit listing, tag
  view/listing, branch create/switch operations, and current-branch indication
  requirements. The capability is introduced by `add-git-visual-manager`
  (complete, archive pending); this delta contributes **ADDED** requirements
  only, introducing no MODIFIED/REMOVED sections, so the two deltas compose in
  either archive order. If that change is archived first, this delta applies on
  top of the landed capability; if not, both deltas create/extend the same
  path cleanly.

## Impact

- **Backend** (`src/git_service/`): new `types.rs` contracts (`CommitEntry`,
  `CommitsResponse`, `CommitFileEntry`, `TagEntry`, `TagsResponse`,
  `BranchOperation*`), `service.rs` commits walk (gix `rev_walk` with a sha
  cursor and a hard cap), tag enumeration, commit-file metadata via the
  existing tree-diff machinery, and a branch operation sibling to
  `run_stash_process`; `http.rs` routes for `/commits`, `/commits/:id/files`,
  `/tags`, `/branch`, plus a `commit_id` field on `DiffRequest`.
- **Frontend API** (`packages/app/src/utils/gitApi.ts`): new types, parsers,
  fetchers, `runBranchOperation`, and parser unit tests.
- **State** (`GitQueryModel`, `GitController`): `tags` added to `GitData` and
  the parallel load; new `performBranch` action mirroring `performStash`.
- **UI** (`packages/app/src/components/git/GitPanel.tsx`): `BranchesView`
  rebuilt as an accordion tree with Local/Remote groups, commit rows, load-more
  paging, row actions, create-branch dialog (reusing the dialog/field
  primitives from `add-settings-dialog-sections`/`add-form-fields`), and the
  persistent current-branch marker; new `TagsView`; tab list grows to four
  (existing arrow-key roaming is count-agnostic).
- **Diff surface** (`GitDiffViewer.tsx`, `GitPanel.tsx` target codec):
  `GitDiffTarget` and `DiffSource` gain `"commit"` + `commitId`, passed
  straight through to `fetchFileDiff`.
- **Tests**: Rust service tests (temp-repo pattern in `service.rs`), TS parser
  tests (`utils/__tests__/gitApi.test.ts`), component tests
  (`components/git/__tests__/GitPanel.test.tsx`), and an extension of the
  existing Git manager browser spec.
- **Tooling**: no dependency or configuration changes; biome/cargo checks
  unchanged.
