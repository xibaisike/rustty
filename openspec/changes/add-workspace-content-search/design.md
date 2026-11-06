# Design

## Context

See `proposal.md` for motivation and `specs/workspace-content-search/spec.md` / `specs/file-explorer/spec.md` for observable behavior.

The server already provides, through `src/file_service/`, a root-scoped `FileService`, the filename search traversal and cursor machinery of `search.rs`, the shared `NameMatcher` in `src/matcher.rs`, the structured `FileError` envelope, and a text read/save API whose responses carry an entity tag used with `If-Match` for optimistic-concurrency saves. The web app already registers a `search` side bar surface (`FileSearchPanel`) with debounced queries, include/exclude fields, and `openFile(path)` navigation via the surface zones; it has a hotkeys chord system, a Monaco editor surface for text files, and per-file routing to alternate editors.

Constraints carried over: search must never escape the configured `file_root`, disclose host paths, or follow symbolic links; each request must stay bounded (the filename search already enforces a 1000-result clamp and a 5000-entry traversal budget); the file API lives behind a conditional router with authentication and same-origin checks for mutations.

## Goals / Non-Goals

**Goals:**

- Single-traversal content search that reads each candidate file at most once and matches literal, case/word-adjusted, or regular-expression queries line by line.
- Reuse the filename search's traversal, cursor, and error machinery rather than a parallel implementation.
- Per-file entity tags captured during search so replace can verify freshness without a separate read round-trip.
- Verified, atomic, per-file replace with explicit per-file outcomes.
- A search panel that keeps query state and result navigation stable while the user opens matches across many files.
- A global command palette that launches commands and filename lookup from any surface without disturbing the side bar's panel state.

**Non-Goals:**

- Persistent index, watcher-driven search cache, ranking, or fuzzy scoring (consistent with the filename search non-goals).
- `.gitignore`/ignore-file semantics or repository awareness beyond include/exclude patterns.
- Binary file searching, more-than-kb streaming regex across line boundaries, or multiline matches.
- Diff-style replace preview; review is match-list-based.
- Changes to tree browsing, watch, upload/download, or editor save semantics.
- Fuzzy filename matching in the palette (the filename endpoint's substring/wildcard contract is reused verbatim), a recent-files history store, and command execution with arguments or multi-step flows.

## Decisions

### 1. One endpoint, two search families, shared traversal

Add `GET {base_path}/api/files/content/search` as a sibling of the filename search route inside the same conditional, authenticated router. It reuses `FileService` traversal primitives and the same root-relative path rules; only the per-file evaluation differs: instead of matching the basename, the traversal opens each regular, non-excluded file, sniffs UTF-8 validity and a server-defined size cap, and streams decoded lines through a matcher.

**Alternatives considered:**

- Extend the existing `/api/files/search` route with a content flag: rejected because the two responses differ (flat file list with wildcard semantics vs. grouped line matches with entity tags) and one route would accumulate incompatible fields.
- A separate filesystem walk outside `FileService`: rejected — it would sidestep the root confinement, no-follow, and host-path protections both changes depend on.

### 2. Line-oriented matching with an upfront regex compile

Matching is line-oriented: a match is (line number, column, matched text, full line). The literal path lowercases both sides for case-insensitive default behavior and wraps `caseSensitive`/`wholeWord` around the literal needly; the regex path compiles once per request with the project's existing `regex` crate and rejects the query before any traversal on compile failure. Whole-word is expressed by wrapping the escaped literal in a boundary pattern so literal and regex paths share one execution engine. Line-oriented matching keeps per-file memory O(line) and matches the spec's single-line preview model.

**Alternatives considered:**

- Whole-file multiline regex: rejected because it multiplies memory and preview complexity for marginal UX value; VS Code itself bounds the default experience around line results.
- A second regex engine crate: rejected — `regex` is already a dependency and its linear-time guarantee caps worst-case cost on hostile patterns.

### 3. Budgets, caps, and cursor continuity

Clamp `limit` like the filename search (default ~100 files' worth, max 1000), cap matches per file (e.g., 10) so one hot file cannot drown a page, and enforce the existing examined-entry traversal budget plus a new matched-match budget. Reuse the versioned, URL-safe, query-bound cursor scheme, extending the bound parameter set to include query, toggles, and include/exclude patterns; mismatch yields the existing invalid-cursor error. Each returned file group carries the file's current entity tag, read from the same metadata path the text endpoint uses, so the client can submit verified replaces without re-reading every file.

**Alternatives considered:**

- Continuation inside a half-read file: rejected — the cursor resumes at file granularity, so a capped file's tail is unreachable in later pages; accepted and surfaced as "results may be partial" on the group, matching the per-file cap semantics.
- Omitting per-file caps: rejected — monorepo build outputs and lockfiles would otherwise fill every page.

### 4. Verified replace through the text endpoint's concurrency model

Add `POST {base_path}/api/files/content/replace` taking a batch of `{ path, etag, edits: [{ start, end, replacement }] }` with `start`/`end` as absolute byte offsets in the captured content. For each file: verify current etag equals the supplied one (equivalent to the text endpoint's `If-Match`), apply edits in descending offset order to an in-memory copy, then write through the same atomic path as text save. Per-file results report `replaced` with the new etag, `conflict`, or an error; a failed file never receives partial edits. Regex searches let the client send pattern-based replacements; expansion happens server-side from the stored match coordinates. The endpoint inherits the file API's same-origin mutation check.

**Alternatives considered:**

- Client-side replace via the existing save API: rejected — between search and save the file content or caret offsets can shift; only server verification resolves the coordination safely.
- A global transaction across the batch: rejected as cross-file atomicity is unnecessary for independent files and complicates partial-success reporting that the UI needs for refresh-and-retry.

### 5. Panel state lives outside the view; reveal intent rides the surface seam

Follow the project's model/controller practice for non-trivial frontend state: a `WorkspaceSearchController` owns mode (content | filename), query/toggles/patterns, debounce, abort, pagination, group expansion, replace review selection, and per-file replace outcomes; the panel view subscribes to it. This keeps the result list alive while the editor surface opens matches. Content search is the default mode; the existing folder-scope intent ("Find in Folder..." and filename behavior) continues to switch the panel into filename mode with its scope prefilled.

Extend the existing file-open seam with position intent: `openFile(path, { reveal: { line, column } })` — the surface zones already carry per-instance payload state, so the intent flows with the editor instance; the Monaco-backed file editor consumes a pending reveal on load (`revealLineInCenter` + `setPosition`), and non-text editors ignore it, scaling down to plain open-file behavior. Result rows in the panel are buttons with keyboard focus, preserving the current accessibility pattern.

**Alternatives considered:**

- Local `useState` in the panel: rejected — panel state is unmounted or crowded when users navigate; cross-surface state belongs in the controller, and the filename panel already pushes state outward (search scope, watchers).
- Post-message-based reveal to the editor component: rejected in favor of the existing payload seam used by other surfaces.

### 6. Shortcut registration through the existing chord system

Register `Ctrl+Shift+F` (Cmd+Shift+F on macOS) in the hotkeys chord system as a global binding that reveals the search surface zone and focuses the query input, and confirm `Ctrl+F` stays scoped to the Monaco editor's own find widget so the two chords never compete. Scope the binding to fire regardless of which surface has focus, since the purpose is a fast path from anywhere.

**Alternatives considered:**

- A raw `keydown` listener in the panel: rejected — panel code unmounts; the hotkeys store already exists for global chords with capture and display conventions.

### 7. Global command palette with filename fallback

Mount a `CommandPalette` overlay once at the app shell, above the surface zones. It is stateless between openings: opening resets to an empty input, and every keystroke re-queries. A small `CommandRegistry` (id → title → action) backs command mode; the initial seeds are the search commands ("Find in Files" → reveal the Search panel in content mode, "Find Files by Name" → reveal it in filename mode), surface navigation entries (Files/Explorer, Settings), and nothing else — later features register their own commands without touching the palette. Mode selection is purely lexical: a leading `>` strips into command mode (case-insensitive title substring over the registry); anything else runs the debounced filename fallback against `/api/files/search` (limit ~50, same substring/wildcard contract as the panel, no fuzzy scoring) rendering `workspace-relative` paths that open through the existing `openFile` seam. The chord is registered in the hotkeys store like `Ctrl+Shift+F`; focus management uses a restore-on-dismiss pattern, and the overlay exposes combobox/listbox roles with active-descendant tracking.

**Alternatives considered:**

- Quick-Open-only palette (files, no command mode): rejected — the user chose full command-palette behavior; command mode costs little beyond a registry and keeps the surface future-proof.
- Client-side fuzzy scoring over fetched filenames: rejected — endpoint pages are incomplete views of the tree, so client scoring would rank a partial set; consistent substring/wildcard semantics across panel and palette are preferable to cleverness that's wrong for large trees.
- A dedicated recents history store: rejected for this change — the spec shows existing editor state when available and hints otherwise, avoiding new persistence.

## Risks / Trade-offs

- **[Pathological regexes on large trees burn CPU]** → the `regex` crate's linear-time guarantee contains compilation but not scan volume; rely on traversal/match budgets and per-file caps to bound per-request work, and document that broad patterns over huge workspaces remain many-request operations.
- **[Files mutate between search and replace]** → etag verification makes the failure explicit per file with a refresh affordance; accepted risk is a stale result list, mitigated by conflict feedback and in-place refresh.
- **[Per-file caps hide matches]** → visible per-group truncation indicator plus "load more" pagination; accepted because it keeps scans scannable.
- **[Cursor resumes at file granularity]** → a capped file's remaining matches need a refined query, not a later page; documented as part of the partial-results UX.
- **[Skipped binary/oversized files surprise users]** → aggregate skipped counts return with each page and surface in the panel's feedback area.
- **[Regex-replace capture syntax can diverge from editor expectations]** → adopt the `$1`/`${name}` syntax of the `regex` crate and document it in the replace field placeholder and capability spec.
- **[Some platforms reserve Ctrl+Shift+P]** → notably Firefox binds it to a new private window, so the palette must register both Ctrl and Cmd variants, document the reservation, and keep the hotkeys store's rebinding path available for users who need a different chord.
- **[Palette and panel can report different results for the same query]** → both consume the same filename endpoint with the same semantics; the palette shows nothing when the endpoint is unavailable while the panel shows its existing offline notice, and this parallel behavior is covered in tests.

## Migration Plan

1. Land the backend endpoint, replace endpoint, and tests behind the existing file-API router; deploy is additive and inert until clients call it.
2. Ship the frontend controller and upgraded panel in the same release as the backend, with content mode defaulting on only when the endpoint responds (the existing 404 "unavailable" notice path is already specified).
3. Existing filename-mode behavior, folder-scope intent, and open-file routing remain unchanged; rollback removes the route registration and the panel's content mode.
4. Ship the command palette with its seeded commands and chord in the same release; rollback removes the overlay mount and chord registration without touching panel state.

## Open Questions

- Exact default per-file match cap and page size may be tuned during implementation without changing the spec, since the spec only mandates boundedness and truncation feedback.
- Whether regex capture-group replace ships in the same increment as literal replace can be decided during task 4 of implementation; the endpoint contract already supports both.
