# Design

## Context

Sessions are vt100-backed (`TermState` in `src/term_state.rs`). The styled visible grid is already extractable via `TermState::screen_snapshot()` → `ScreenSnapshot` (rows of `HistoryCell` with `fg/bg: TerminalColor`, bold/dim/italic/underline/inverse, plus `active_screen: Normal | Alternate`, title, cursor). Sessions are identified by name and mutated only through `SessionManager::with(name, closure)` under a single map mutex. `PtyHandle` retains the master (`Arc<Mutex<Box<dyn MasterPty + Send>>>`) and writer; portable-pty 0.8.1 implements `MasterPty::process_group_leader()` (unix) which returns the foreground process-group leader PID. The server has no persistent data dir today; HTTP routes live in `src/lib.rs` and are uniformly wrapped with `auth_middleware`. The frontend Info panel is a section registry (`registerInfoSection`); sections follow the active session and already poll (3 s pattern in `useProcessSnapshot`). Decisions from intake: open = new browser tab; deep mode is exposed in the UI but gated on eligibility; storage is a new `--snapshot-dir` flag defaulting to `~/.local/share/ttyx/snapshots`.

## Goals / Non-Goals

**Goals:**
- Static, self-contained, style-faithful HTML export of the visible grid (alt-aware).
- Server-driven deep capture for `more`/`man`/`htop` with stall detection and view restore.
- File-backed persistence with metadata derivable from the files themselves (no sidecar index).
- Minimal, convention-following additions: one server module, six routes, one API client, one Info section.

**Non-Goals:**
- Scrollback/history export of the normal screen beyond the visible grid (deep mode exists precisely for content beyond the grid; normal-screen scrollback HTML export is a separate feature).
- Video/asciinema-style replay, live updating snapshots, snapshot scheduling/retention policies.
- Extending the pager allowlist beyond `more`, `man`, `htop` (matching by foreground process name; e.g. setups where `man` execs `less` are intentionally out per the allowlist).
- Windows support for deep capture (foreground detection is unix-only; full snapshots work everywhere).

## Decisions

### 1. Render from the canonical cell grid, not ANSI bytes

HTML is generated from `ScreenSnapshot` cells (run-length grouped by identical style). Alternative — embedding `TermState::dump()` ANSI bytes with a JS terminal player — was rejected: not self-contained, replay ambiguities, and far heavier than static markup. Cell text is HTML-escaped (`& < > "`) so arbitrary terminal output cannot inject markup; named colors map to the app's palette, indexed colors to the standard xterm 256 table, RGB inline. Alternate-screen awareness is free: `parser.screen()` already reflects the active buffer and `screen_snapshot()` tags the frame with `active_screen`; capture just renders the currently visible grid.

### 2. Persistence layout: `<snapshot_dir>/<session>/<name>.html`, metadata embedded

Per-session subdirectory, one `.html` file per snapshot. `type` is stored as `<meta name="ttyx-snapshot:type" content="full|deep">` inside the document; listing reads the file head (first ~4 KiB) to recover it, takes `size` from fs metadata, `name` from the file stem, and a `created_at` from file mtime. No sidecar JSON/index file — it cannot desync and survives restarts by construction. `--snapshot-dir` is added to `Config` (clap, default `$XDG_DATA_HOME/ttyx/snapshots` or `~/.local/share/ttyx/snapshots`), stored on `AppState`, created lazily on first write. `bin/ttyx` needs no change (config.json `args` passes arbitrary flags).

### 3. Names: timestamp default, strict validation, atomic rename

Default name `YYYYMMDD-HHMMSS` (UTC), suffixed `-2`, `-3`… on collision. User names must match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` — no separators, no `..`, no leading dot — which makes path traversal impossible by construction (defense in depth: canonicalized paths must stay inside the session dir before serving). Rename is `fs::rename` within the same dir (atomic) after validating uniqueness.

### 4. API: resource under the session, eligibility piggybacked on list

New routes in `lib.rs` with the same `auth_middleware` layer as existing session routes, handlers in `api.rs` delegating to a new `src/snapshot/` module:

- `POST {base}/api/sessions/:name/snapshots?deep=0|1&name=<opt>` → 201 `{name, type, size}`; 404 unknown session; 409 deep-not-eligible; 422 invalid/duplicate name; 503 during an in-progress deep capture on that session.
- `GET {base}/api/sessions/:name/snapshots` → `{snapshots: [{name, type, size, createdAt}], deep: {eligible: bool, app: string|null}}`. Eligibility is volatile (foreground app changes), so it rides the list response the UI polls, instead of a separate endpoint.
- `GET {base}/api/sessions/:name/snapshots/:snap` → inline `text/html` (open in new tab).
- `GET {base}/api/sessions/:name/snapshots/:snap?download=1` → `Content-Disposition: attachment; filename="<name>.html"`.
- `PATCH {base}/api/sessions/:name/snapshots/:snap` `{name}` → rename.
- `DELETE {base}/api/sessions/:name/snapshots/:snap` → 204.

This nests cleanly beside the existing `DELETE /api/sessions/:name` (different path segments, no axum conflicts). Mutating routes get auth but, like the existing session DELETE, not the files/git origin check.

### 5. Deep capture engine: async task, scroll-key map, quiescence-based stall detection, overlap stitching

Implemented in `src/snapshot/deep.rs`, invoked from the create handler as an async routine (not a detached fire-and-forget) with a per-session capture lock (`HashMap<session, Arc<AtomicBool>>` or a flag on `Session`):

1. **Eligibility**: `pty_master.process_group_leader()` → `/proc/<pid>/comm` basename must be `more`, `man`, or `htop`. Requires `config.writable` (capture sends input to the user PTY).
2. **Snapshot the origin**: record the current grid (and for htop the scroll depth reached) for restore.
3. **Scroll loop**: send the app's page key — `more`/`man`: SPACE; `htop`: `PgDn` (`ESC [6~`) — then poll `screen_snapshot()` every ~75 ms until the frame hash quiesces (two consecutive equal polls) or a 1 s per-page timeout.
4. **Stall/end**: when the settled grid is identical to the previous settled grid, content is exhausted → stop. (`more` typically exits at EOF, returning to the shell; that same unchanged-settled-frame check terminates the loop.)
5. **Stitch**: each captured page is a full-screen redraw, so pages are merged by maximal suffix/prefix row overlap against the accumulated buffer; when no overlap is found (curses-style repaint), the page is appended as-is. Fidelity is best-effort and exported as `type: deep` regardless.
6. **Restore** (always, including failure paths — `Drop`-style guard): `man` (less-like): `g` to top; `htop`: `PgUp` × pages scrolled; `more`: no-op (exits at EOF by itself).
7. **Bounds**: hard caps — 512 pages and a 30 s overall timeout; on abort, restore still runs and the request fails with no file.

### 6. Frontend: `SnapshotsSection` following existing Info-section conventions

New `packages/app/src/utils/snapshotApi.ts` (modeled on `processApi.ts`: `apiUrl()`, runtime validators, typed error, abort signal). New `SnapshotsSection.tsx` (container + exported pure view, state ladder `no-session` → `loading` → `error` (`.info-stale`-style retention) → `empty` → list) registered via `registerInfoSection({ id: "snapshots", title: "Snapshots", order: 10 })` from a `registerSnapshotsSection()` called next to `registerProcessPortSections()` in `components/session/index.tsx`. Rows show name, type badge, size (kb); actions: download (`<a download>`), open (`<a target="_blank" rel="noreferrer">` → new browser tab), rename (inline input row, SessionList-create pattern), delete (two-tap `Del → Confirm`, SessionList pattern). Header has a create (full) button plus a deep button enabled only when `deep.eligible` (disabled button carries the reason as `title`). New lucide wrappers in `icons.tsx` (`Camera`, `Download`, `Pencil`, `Trash2`, `ExternalLink`, `ChevronDown`-free — plain buttons). Styling extends `info.scss` with BEM classes and existing CSS vars only. After create/delete/rename the section refreshes immediately rather than waiting for the poll.

## Risks / Trade-offs

- [Pager detection false negatives (e.g. `man` configured to exec `less`, or wrapper scripts)] → Matching is by foreground `comm` basename per the explicit allowlist; the list response reports the detected app so the UI can explain the disabled deep button; allowlist is a single constant, easy to extend later.
- [Stitching infidelity for full-redraw apps like htop] → Overlap stitching is best-effort; worst case the HTML shows repeated frames' content. Acceptable for an export artifact; type badge marks it `deep`.
- [User typing during a deep capture interleaves with scroll keys] → Per-session capture lock prevents concurrent captures; captures are short (caps: 512 pages / 30 s). Documented limitation; input interception is out of scope.
- [`more` cannot rewind after EOF] → Restore for `more` is a no-op because it exits to the shell at content end; spec phrases restore as "closest achievable equivalent" for exactly this reason.
- [Session names arrive untrusted from the wire and become directory names] → Session names are an existing trusted concept (created via the authenticated API); snapshot names are strictly validated (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`), and served paths must canonicalize inside the session snapshot dir.
- [List endpoint scans file heads every poll] → Reads are bounded (first 4 KiB), snapshot counts are small (manual creation); if it ever matters, an in-memory cache keyed by path+mtime can be added without API change.

## Migration Plan

Purely additive: new flag (defaults preserve current behavior), new routes, new UI section. No data migration; rollback is reverting the deploy (orphaned snapshot files on disk are harmless).

## Open Questions

- Whether deep capture should additionally record `htop`'s sort/filter state for the restore step (currently it only restores scroll depth) — deferrable without affecting specs or tasks.
