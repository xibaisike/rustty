# Tasks

Spec: `specs/git-visual-manager/spec.md` — Design: `design.md` (decisions D1–D7 are referenced below).

## 1. Backend — commit listing API

- [x] 1.1 Add `CommitEntry { id, summary, author, committedAt: String | None }`, `CommitsResponse { commits, truncated }` to `src/git_service/types.rs` with camelCase serde; verify a serialization test (alongside the existing types tests) round-trips the names
- [x] 1.2 Implement `GitService::commits(cwd, ref, limit, cursor)` in `src/git_service/service.rs` per D1: resolve `ref` (branch, `refs/heads/` short name, or tag) via `peel_to_id`, walk newest-first, resume at the cursor commit's parents, clamp limit via `DEFAULT_LIST_LIMIT`/`MAX_LIST_LIMIT`, enforce the iteration budget; verify new temp-repo unit tests pass: two-page walk has no repeats, cursor survives a new tip commit, merge-commit cursor resumes at both parents, unresolvable ref returns a structured `GitError`
- [x] 1.3 Wire `GET /commits` in `src/git_service/http.rs` with the shared query validation plus `ref` and `cursor` params; verify `cargo build` passes and a manual `curl` against the dev server on a scratch repo returns a paged response (final e2e covers it end-to-end)

## 2. Backend — commit files and commit diff source

- [x] 2.1 Add `CommitFileEntry { path, oldPath, status }`/`CommitFilesResponse { files, truncated }` types, a `Commit` variant on `DiffSource`, and `commit_id: Option<String>` on `DiffRequest`; verify types tests cover the new variant/field and existing diff-request parsing still passes
- [x] 2.2 Implement `GitService::commit_files(cwd, id, limit)` per D2/D7: compare the commit's tree against its first parent's (empty map for root commits) using the `collect_tree_blobs` machinery, pair identical blob ids into renames; verify unit tests: added/modified/deleted statuses, root commit all-added, merge commit diffs first parent only, exact rename collapses to `R`
- [x] 2.3 Extend `GitService::file_diff` so `DiffSource::Commit` + `commit_id` diffs the path's blob in the commit against the first parent's, honoring existing binary/oversized/size guards; verify unit tests: content matches `git show` for a text file, binary file reports `binary`, unknown commit or path errors
- [x] 2.4 Wire `GET /commits/:id/files` in `http.rs`; verify `cargo build` + `curl` smoke on a scratch repo (final e2e covers it)

## 3. Backend — tag listing API

- [x] 3.1 Add `TagEntry { name, commit, message: Option<String> }`/`TagsResponse { tags, truncated }` and `GitService::tags(cwd, limit)` over `references().tags()`, peeling annotated tags to their target id and capturing the annotation's summary as `message`; verify unit tests: annotated and lightweight tags both list, a tag pointing at a non-commit object still lists with its object id and no message, ordering is stable
- [x] 3.2 Wire `GET /tags` in `http.rs`; verify `cargo build` + `curl` smoke

## 4. Backend — branch operations API

- [x] 4.1 Add `BranchOperation { Create, Switch }`, `BranchOperationRequest { cwd, sessionId, operation, name, startPoint? }`, `BranchOperationResponse { branches, context }` to `types.rs`; verify serde test matches the frontend body shape in 5.4 (agree names now)
- [x] 4.2 Add a ref-format validator per D3 (non-empty, no leading `-`, no `..`/space/`~^:?*[\`/control, no `.lock` suffix); verify unit tests accept `feature/x` and reject each invalid class
- [x] 4.3 Implement `GitService::branch_operation` per D3: pre-validate `startPoint` to a commit in this repository, run `git switch -c`/`git switch` through the bounded process wrapper used by `run_stash_process` (extract the shared runner if needed), map non-zero exits to a `GitError` carrying the bounded stderr message; verify temp-repo unit tests: create-at-head appears in `branches()`, create-from-startPoint points at that commit, switch updates `head_name`, a dirty-conflict switch fails with the refusal text and leaves state unchanged, invalid names never spawn a process, a missing executable yields the capability error
- [x] 4.4 Wire `POST /branch` in `http.rs`, returning fresh `branches` + `context` after success (stash-operation precedent); verify `cargo build` + `curl` smoke

## 5. Frontend — gitApi client

- [x] 5.1 Add `CommitEntry`, `CommitsResponse`, `CommitFileEntry`, `CommitFilesResponse`, `TagEntry`, `TagsResponse`, `BranchOperation` types and parsers to `packages/app/src/utils/gitApi.ts` in the existing parser style; verify `vitest run packages/app/src/utils/__tests__/gitApi.test.ts` passes with new cases including malformed-payload rejection
- [x] 5.2 Add `fetchCommits(context, { ref, limit, cursor }, signal)` and `fetchCommitFiles(context, id, signal, limit)`; verify tests assert the URL query encodes `ref`/`cursor` (slashes in branch names survive)
- [x] 5.3 Extend `fetchFileDiff`'s request with `commitId` (sent only for `source: "commit"`) and `DiffSource` with `"commit"`; verify a test asserts `commitId` serialization
- [x] 5.4 Add `runBranchOperation(context, operation, { name, startPoint }, signal)` POSTing to `/branch`; verify a test asserts the request body matches the backend contract fixed in 4.1

## 6. Frontend — model and controller

- [x] 6.1 Add `tags` to `GitQueryClient`, `defaultClient`, and `GitData` in `packages/app/src/models/GitQueryModel.ts`, fetched in the same `Promise.all` per D4; verify model tests (extend the existing suite or add `packages/app/src/models/__tests__/GitQueryModel.test.ts`) show a ready snapshot carrying tags and a tag-fetch failure failing the load like a branches failure does
- [x] 6.2 Add `performBranch(operation, { name, startPoint })` to the model (run operation, then full refresh — the `performStash` precedent) and expose it from `packages/app/src/controller/GitController.ts`; verify a test with a mocked client sees the refresh follow a successful operation and the error propagate on failure

## 7. Frontend — diff target and viewer wiring

- [x] 7.1 Extend `GitDiffTarget` in `packages/app/src/components/git/GitPanel.tsx` with `source: "commit"` + optional `commitId` per D6; verify a codec round-trip test and that previously encoded targets (no `commitId`) still decode
- [x] 7.2 Pass `commitId` through in `packages/app/src/components/git/GitDiffViewer.tsx`; verify a viewer test asserts `fetchFileDiff` receives `commitId` for a commit target

## 8. Frontend — branch history tree

- [x] 8.1 Add panel-local history state in `GitPanelView` per D4: `Map<ref, { entries, cursor, truncated }>` plus per-commit file lists, reset on session/cwd change, dropped on full refresh; verify `packages/app/src/components/git/__tests__/GitPanel.test.tsx` cases for reset and collapse rules
- [x] 8.2 Rebuild `BranchesView` as the accordion tree: Local/Remote section headers, chevron rows with `aria-expanded`, remote/local badges, the existing detached-HEAD note, and the persistent current-branch marker (medium weight + status accent + "Current" label) independent of row selection per D5; verify tests assert grouping, `aria-expanded` toggling, the current marker surviving other-row selection, and no marker when detached
- [x] 8.3 Lazy-fetch `fetchCommits` on branch expand and render commit rows (short sha, summary, author, relative time) with a Load-more control shown only while `truncated`; verify tests page twice without repeats and hide the control on the last page
- [x] 8.4 On commit expand, `fetchCommitFiles` into the kit's read-only `GitChangesPanel` (stash precedent), and map file selection to `openSurface(DIFF_SURFACE_ID, …)` with `source: "commit"` + `commitId`; verify a test asserts the encoded diff-target fields

## 9. Frontend — tags view

- [x] 9.1 Resolve the icon-catalog question (design, Open Questions): add a `TagIcon` (and commit marker if available) to `packages/app/src/components/icons.tsx`, else reuse `GitIcon`; verify the chosen glyphs render in the rows
- [x] 9.2 Add the `tags` tab and `TagsView`: name, short commit, annotated message when present, explicit empty state; verify tests for populated and empty repositories
- [x] 9.3 Expand a tag into the same commit list and paging state keyed by the tag ref; verify a test that tag expansion requests commits for the tag ref and shares 8.3's rendering

## 10. Frontend — branch actions

- [x] 10.1 Add the branches-pane toolbar: New Branch button and a pane refresh control reusing the header's `onRefresh`; verify tests render and invoke both
- [x] 10.2 Add expanded-row actions: Switch (local branches that are not current only) and New Branch from (local and remote rows, `startPoint` = the row's ref); verify tests for visibility rules and wiring into the dialog
- [x] 10.3 Add the create-branch dialog from the app's existing dialog/field primitives: name input with empty-name inline error, busy state, and the operation's failure text surfaced in the pane's error slot; verify tests cover the submitted `runBranchOperation` arguments, a surfaced refusal message, and the post-success refresh

## 11. Integration verification

- [x] 11.1 `cargo test` green for the git service suites and `cargo clippy` clean on the changed crates; verify both exit zero
- [x] 11.2 `vitest run` green for the touched app suites and `biome check` clean on changed files; verify both exit zero
- [x] 11.3 Extend the existing Git manager browser spec (the suite behind `packages/app/test-results/git-manager-*`) with: branch expands → commit expands → file diff opens; load-more appends a page; tags tab lists and expands; create/switch round-trip against the spec's backend stub; verify the Playwright run passes
- [x] 11.4 Manual smoke on the dev server against a scratch repo with 60+ commits, several branches (one detached state), and tags: confirm paging order, load-more exhaustion, current-branch highlight, switch refusal messaging on a dirty tree, and the detached view; verify each checklist item is observed and noted in the change summary

## Workflow follow-up

- Archive this change after implementation and review; note that `add-git-visual-manager` is complete but unarchived, and archive it first so its capability lands in the main specs.
- After both archives, verify the composed `git-visual-manager` capability in `openspec/specs/`.
