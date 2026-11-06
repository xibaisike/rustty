# Proposal

## Why

Terminal sessions are ephemeral: once scrollback is lost or an alternate-screen app redraws, users cannot preserve what they saw. Users want to freeze a session's current state as a portable, self-contained HTML file for sharing, auditing, or later review — including the full content of pagers (`more`, `man`, `htop`) that live in the alternate screen.

## What Changes

- Add HTML snapshot capture for terminal sessions:
  - **Default (full) mode**: visible-grid snapshot, alternate-screen aware — whatever the user currently sees (normal screen or alternate screen) is exported with cell styles (colors, bold, italic, underline, etc.) as a self-contained HTML document.
  - **Deep mode**: opt-in via `?deep=1`, restricted to a pager allowlist (`more`, `man`, `htop`). The server drives the pager with scroll keys, uses stall-detection to know when the content ends, then restores the pager view before finishing.
- Persist snapshots server-side in a new `--snapshot-dir` directory (default `~/.local/share/ttyx/snapshots`), organized per session, with metadata per snapshot: `name` (default `{timestamp}`), `type` (`full` | `deep`), `size` (kb).
- Add an authenticated snapshot management API: create, list, open (inline HTML), download (attachment), rename, delete.
- Add a **Snapshots** section to the right-rail Info panel (via its section registry) listing the active session's snapshots with per-item actions (download, open in new browser tab, delete, rename) and a **create snapshot** button; the section also exposes deep capture, enabled only when the session's foreground app is in the pager allowlist.
- Snapshot names are unique per session and filesystem-safe; rename enforces the same rules.

## Capabilities

### New Capabilities

- `session-html-snapshots`: Capture, persist, manage, and render HTML snapshots of terminal session state — visible-grid (alt-aware) and pager deep capture — exposed through an authenticated API and an Info panel section.

### Modified Capabilities

None.

## Impact

- Rust server: new `snapshot` capture/export module (vt100 grid → HTML), snapshot storage under `--snapshot-dir`, new `/api/sessions/:name/snapshots*` routes in `lib.rs`, deep-capture driver that injects scroll keys into the session PTY and reads screen state (requires `writable`-style PTY access), new CLI flag in `config.rs` (and `bin/ttyx` / `config.json` wiring).
- Frontend: new `SnapshotsSection` in the Info panel registry, `utils/snapshotApi.ts`, new icons in `icons.tsx`, two-tap delete and inline rename per existing UI conventions, deep-capture affordance gated on pager eligibility.
- Tests: Rust route + HTML rendering tests; frontend section tests (list, create, actions, eligibility states); existing process/port polling pattern reused for eligibility/refresh.
