# Design

## Context

See `proposal.md` for motivation and `specs/git-visual-manager/spec.md` for the observable contract. The server is an Axum application shared by the web client and Tauri desktop shell. File operations are being introduced through a configured `file_root` with root-relative validation and shared authentication. The frontend registers sidebar panels through `SidebarRegistry` and renders them through the existing activity-bar and dock structure. The planned `support-workspace-file-watch` change provides bounded workspace-relative notifications, but its events are hints and normal reads remain authoritative.

## Goals / Non-Goals

**Goals:**

- Resolve the repository from the active session cwd while enforcing the configured `file_root` boundary before any Git object or filesystem access.
- Use gitoxide as the primary repository reader for status, branch metadata, history counts, stash inspection, and text diffs.
- Keep unsupported stash actions behind an explicit, argument-based `git` process fallback with structured capability and process errors.
- Expose stable repository-relative DTOs through authenticated HTTP APIs and register one Git panel with changes, branches, stashes, and diff subviews.
- Reconcile watcher notifications through fresh Git reads and support inline and side-by-side diff layouts without leaking absolute paths.

**Non-Goals:**

- Git commits, branch switching, merge/rebase, push/pull, remote configuration, or credential management.
- Arbitrary repository paths, repositories outside `file_root`, symlink-following access, or host-wide repository discovery.
- Durable Git event history, filesystem watching implemented by this change, or replacing the file watcher as a source of file-tree events.

## Decisions

### 1. Use the configured workspace boundary for repository resolution

Treat the session cwd as a user-provided repository context, validate it with the existing root-scoped file service rules, and resolve the containing repository only after the path is proven to remain inside `file_root`. Normalize all response paths relative to the repository root and never serialize the canonical host path.

The alternative is to let Git accept any local absolute cwd, which would be convenient for terminal sessions but would bypass the file service's authorization boundary. A separate Git root configuration would avoid that ambiguity but would create a second workspace security model, so it is rejected.

### 2. Add a Rust Git service with gitoxide-first reads

Create a service boundary that owns repository discovery, status classification, branch/ref traversal, stash inspection, and diff extraction. Keep HTTP handlers focused on request validation, DTO conversion, and errors. Select gitoxide APIs that expose repository objects and revision traversal directly; keep the exact crate version and API adaptation inside this service so the rest of the application does not depend on gitoxide types.

Shell fallback is limited to stash operations that the selected gitoxide version cannot perform. Invoke `git` with `tokio::process::Command` and an argument vector, set the validated repository directory explicitly, avoid shell interpolation, bound output and execution time, and translate exit status/stderr into structured errors. The fallback must not become a general Git command endpoint.

The alternative is to use the Git executable for every operation. That would reduce initial Rust API work but would add a runtime dependency for normal read-only views and make output parsing the primary contract. Using git2 was also considered, but it adds native library packaging concerns that gitoxide avoids.

### 3. Use separate read endpoints with shared repository context

Expose authenticated endpoints under the existing API/base-path routing for repository context, changes, branches, stashes, and selected diffs. Each request carries the active session context and a root-confined cwd representation; responses contain repository-relative paths, stable identifiers, and structured error codes. Keep list responses bounded with explicit limits for branches, stashes, and diff payloads.

The alternative is one polymorphic Git endpoint. Separate resources make authorization, caching, frontend refresh, and targeted tests clearer, and allow a watcher event to refresh only the affected view while still permitting a full resync.

### 4. Keep diff rendering in the frontend data model

Return normalized diff hunks and line states rather than HTML. The client owns the presentation toggle and renders the same model as inline rows or aligned old/new rows. Start with the existing React and Sass stack; introduce a diff parsing/rendering dependency only if gitoxide output normalization cannot provide the required hunk model without duplicating complex parsing logic.

The alternative is server-generated HTML or a full editor dependency. HTML would couple the API to one presentation and complicate sanitization. A full editor would add bundle size and interaction complexity for a read-only first version.

### 5. Treat watcher events as refresh triggers

Subscribe the Git panel to the planned workspace watcher. On relevant events, cwd changes, resync-required signals, or completed fallback operations, invalidate the appropriate Git query and fetch authoritative data again. Do not attempt to mutate the Git view directly from an event path, because watcher delivery is bounded and may lose detail.

The alternative is polling Git status on a timer. That would duplicate filesystem work and still require a full read after races, so it remains a recovery fallback only if the watch stream is unavailable.

### 6. Register one activity-bar panel with internal views

Register a Git sidebar panel through `SidebarRegistry`, use the existing activity-bar selection behavior, and keep Changes, Branches, and Stashes as compact internal tabs or segmented views. Open a selected diff in the panel's main content region using the same dock conventions already used by the application.

Separate activity-bar entries for each Git feature were considered, but one Git entry better matches the feature's shared repository context and avoids multiplying top-level navigation controls.

## Risks / Trade-offs

- **gitoxide API coverage varies by version** -> Keep the service adapter narrow, pin a compatible version, and use the constrained shell fallback only for explicitly unsupported stash actions.
- **A client-reported cwd could be stale or malformed** -> Validate it on every request, require it to remain under `file_root`, and return repository-relative paths only.
- **Large repositories can make status, history counts, or diffs expensive** -> Bound response sizes, paginate or limit branch/stash data, and return explicit truncation or unavailable metadata.
- **Watcher events can be lost or duplicated** -> Treat every event as an invalidation hint and rebuild affected data through normal Git reads after resync signals.
- **Text diff rendering can misalign unusual files or binary data** -> Preserve hunk/line states from the service, detect binary content, and show an unavailable state instead of guessing.
- **Fallback process behavior differs across platforms** -> Avoid shell syntax, use explicit arguments and timeouts, and test the fallback only when a Git executable is present.

## Migration Plan

1. Complete `add-file-server-api` so the configured `file_root`, validation, and API authentication boundary are available.
2. Complete `support-workspace-file-watch` so the Git panel can subscribe to bounded workspace events; Git reads remain usable without the stream.
3. Add and test the gitoxide-backed service and authenticated read endpoints, then add the narrowly scoped stash fallback.
4. Register the frontend Git panel, changes/branches/stashes views, diff layouts, and watcher-driven invalidation.
5. Roll back by removing the Git routes and panel registration; existing terminal and file APIs remain unchanged.
