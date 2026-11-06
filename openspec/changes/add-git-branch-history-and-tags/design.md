# Design

## Context

See proposal.md — Why. The moving parts this design coordinates:

- **Backend** (`src/git_service/`, Rust/axum/gix): seven routes today, all
  session+cwd validated in `http.rs` and re-validated against `file_root` via
  `validate_cwd`; reads through gix (`rev_walk` already powers
  `reachable_commits`/`ahead_behind`); one mutation (`POST /stash`) shells out
  to the git executable with bounded output and structured error codes.
- **Frontend** (`packages/app/`): `gitApi.ts` typed fetchers + parsers;
  `GitQueryModel` fans one `load()` into context+changes+branches+stashes;
  `GitPanel.tsx` owns lazy per-row detail state (`selectStash` precedent) and
  renders caller panes into the kit `GitView` diff region; the dock diff
  surface decodes a `GitDiffTarget` from the surface content id and calls
  `fetchFileDiff(source, stashId?)`.
- **Spec contract**:
  `openspec/changes/add-git-branch-history-and-tags/specs/git-visual-manager/spec.md`.

## Goals / Non-Goals

**Goals:**

- Ref-scoped history browsing: branch/tag → paged commits → changed files →
  first-parent diff, entirely session-scoped and repository-relative.
- Two branch mutations (create, switch) that inherit every existing guardrail:
  auth, session/cwd validation, `file_root` confinement, bounded process
  output, structured errors.
- O(page) backend cost per history page regardless of walk depth.
- UI consistency: reuse the stash accordion pattern and the kit's read-only
  `GitChangesPanel` for commit files; no new tree widget family.

**Non-Goals:**

- Push/pull/fetch, branch delete/rename, tag creation/deletion, merge, rebase.
- A commit-graph visualization or a full commit-details pane.
- Virtualized/infinite-scroll commit lists (pages stay explicit and modest).
- Renaming the stash detail's eager-hunk payload (noted as precedent to avoid,
  not to fix here).

## Decisions

### 1. Commit paging walks from the cursor's parents, not from the tip

`GET /commits?…&ref=<ref>&limit=<n>&cursor=<sha>`: without a cursor the walk
starts at the ref; with one it starts at the cursor commit's parents.

- **Why**: a `skip`/offset scheme re-walks the prefix on every page (page 100
  of a 100k history costs 100k iteration steps), and it corrupts when the tip
  moves between pages. Resuming at the cursor's parents is O(limit) per page
  and immune to tip movement — the cursor sha is resolved, so an unmoved walk
  yields exactly the commits after the cursor.
- **Merge cursors**: a merge has two parents; the walk resumes at both, and
  gix's `rev_walk` ordering dedupes shared ancestors, keeping newest-first
  order without repeats.
- **Truncation**: `truncated: true` when the walk produced more than the page;
  the cursor is always the page's last sha. Additionally a hard iteration
  budget (same spirit as `MAX_REACHABLE_COMMITS`) aborts pathological walks.
- **Alternative considered**: server-side continuation tokens caching a walk
  iterator — rejected: stateful, leaks server resources between requests.

### 2. Commit files are metadata; diff content stays on `/diff`

`GET /commits/:id/files` returns `{oldPath, newPath, status}`-style entries
(tree-vs-first-parent comparison via the existing `collect_tree_blobs`
machinery; renames detected as delete+add pairs sharing a blob id, collapsed
to `R`). File content arrives through the existing `/diff` route with a new
`DiffSource::Commit` and a `commit_id` on `DiffRequest`.

- **Why**: mirrors the changes-tab flow (list is metadata; content on demand)
  and keeps the first expand cheap. The stash detail bundles full hunks into
  its list payload — an outlier this design deliberately does not repeat.
- **Alternative considered**: clone `stash_detail` for commits — rejected for
  the payload-bloat reason above.

### 3. Branch mutations go through the git executable, like stash

`POST /branch {cwd, sessionId, operation: create|switch, name, startPoint?}`
runs `git switch -c <name> [startPoint]` / `git switch <name>` in the
validated repository, reusing `run_stash_process`'s process wrapper (bounded
output, timeout, capability error when no executable).

- **Why**: gix does not write working trees; the fallback precedent is already
  spec'd ("approved repository-local fallback") and carries the process
  guardrails.
- **Injection safety**: names must pass ref-format validation
  (non-empty, no `..`/control/space/~ ^ : ? * [ \ -sequences, not a path
  ending in `.lock`, no leading `-`) and are passed after `--` where the CLI
  accepts it; `startPoint` must resolve to a commit in this repository before
  invocation.
- **No dirty-tree pre-check** (GitLens-aligned): the executable's own refusal
  is authoritative and is surfaced verbatim as the operation error.
- **Response shape**: refreshed `branches` + `context` in the body
  (stash-operation style); the frontend still runs a full model refresh
  (`performStash` precedent) because a switch also invalidates changes and
  watcher state.

### 4. Tags join the model load; commits stay panel-owned

`GitQueryModel.load()` gains a `tags` fetch in its `Promise.all`, making tags
a first-class `GitData` member like branches and stashes. Commit pages and
commit-file lists are *not* model state: `GitPanelView` holds them per expanded
ref in local state (a `Map<ref, {entries, cursor, truncated}>` plus per-commit
file lists), exactly how `selectedStash`/`stashFiles` work today.

- **Why**: tags are cheap and refresh with everything else; commit pages are
  per-ref, lazy, and ephemeral — putting them in the shared model invites
  unbounded retention keyed by ref.
- **Refresh semantics**: full refresh (header, watcher invalidate, context
  change, successful branch operation) drops loaded pages and collapses
  expansions, since the tip may have moved; pages refetch lazily on re-expand.

### 5. UI follows the stash accordion precedent, not a new tree role

Branch/tag rows and commit rows are buttons with `aria-expanded`, indented
groups with a border guide — the exact mechanics of the stashes pane. Local
and Remote render as two section headers (the changes panel's group-header
visual). Current branch: persistent style (medium weight + status-success
marker + "Current" micro-label) independent of the transient
`bg-interactive-selection` row state.

- **Why**: `role="tree"` adds roving-tabindex/selection semantics the codebase
  doesn't practice anywhere in this panel; consistency wins.
- **Create-branch dialog**: the app already owns dialog + field primitives
  (settings dialog, form fields); GitLens' input-box analog is a small dialog,
  not an inline row editor, because inline editing fights the accordion
  keyboard model.

### 6. The diff target codec grows additively

`GitDiffTarget` gains `source: "commit"` and an optional `commitId`;
`DiffSource`/`DiffRequest` gain the matching variant/field. Old encoded
targets (staged/unstaged/untracked/stash) decode unchanged — new fields are
absent, not null-typed. `GitDiffViewer` passes `commitId` through to
`fetchFileDiff` untouched.

### 7. Root commits and annotated tags are peeled deliberately

Tag and ref resolution peels annotated tags to commits (gix `peel_to_id`);
a ref peeling to a non-commit object answers the spec's unresolvable-ref
error. A parentless commit answers the all-additions diff (file list computed
against an empty tree map), keeping the UI free of special cases.

## Risks / Trade-offs

- [Switch rewrites the working tree under a live terminal session] →
  Acceptable and GitLens-aligned; the watcher's 80 ms coalesce absorbs the
  event burst into one refresh, and open diff surfaces naturally reload on
  their next request.
- [User expects stash-style safety on switch and loses context on refusal] →
  The refusal text is shown verbatim at the point of action; nothing is
  stashed or discarded implicitly, matching GitLens.
- [Deep histories make many sequential pages expensive] → Decision 1 keeps
  each page O(limit); the iteration budget caps pathological repos; the UI
  shows load-more only while the backend reports truncation.
- [Rename detection parity with `git status`] → Blob-id pairing detects exact
  renames only; similarity-based renames surface as add+delete pairs. Accepted:
  the metadata list is a browsing aid; the diff content remains exact.
- [A second mutation endpoint widens the attack surface] → It inherits the
  full validation chain (auth, session existence, cwd/`file_root`, ref-format
  name rules, bounded process output); tests cover invalid names, missing
  executable, and cwd escape attempts.

## Migration Plan

Purely additive rollout: new routes, new enum variants, new optional fields.
No data migration; existing encoded diff targets and API clients keep working.
Rollback is removing the routes and the tab — no persisted state.

## Open Questions

- Icon set coverage for a tag glyph (and possibly a commit glyph) in the
  app's icon catalog; fallback is the existing `GitIcon`/text micro-labels.
  Doesn't change the specs, structure, or task breakdown.
