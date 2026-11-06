# Proposal

## Why

Long-running agent sessions accumulate megabytes of retained terminal history, and today there is no way to find a keyword in it: the UI has no search at all (no Ctrl+F, no `@xterm/addon-search`), and the client only lazily holds the pages it has scrolled through. Users must scroll manually and visually scan to locate earlier output. They need a find-in-session experience: search the whole retained history, jump between matches with next/previous.

## What Changes

- Add a find bar overlay in the terminal surface, opened with Ctrl+F (Cmd+F on macOS), that searches the **entire retained session history** (the server-side authoritative `TermState` rows), not just what the client has loaded.
- Add a backend search over retained history reachable over the existing WebSocket protocol: a search request (query with case-sensitive, whole-word, and regex options) returns ordered match locations (display-row, column, length, generation) and a total count, subject to the same generation invalidation rules as history paging.
- Find-bar navigation: Next/Previous cycle through all matches in history order; jumping to a match whose row is not loaded pages that history range in through the existing on-demand history machinery, then scrolls it into view.
- All matches in the currently loaded buffer are highlighted while the find bar is open; the active match is emphasized; closing the bar (Escape) clears highlights and returns focus to the terminal.
- Match options (case-sensitive, whole-word, regex) with an invalid-regex error state, and a match counter (e.g. `3/47`) with a no-results state.

Non-goals: cross-session/global search, persisted on-disk history search, alt-screen (full-screen apps) content, search inside file/editor panes.

## Capabilities

### New Capabilities

- `terminal-history-search`: Searching a session's retained terminal history from the client — query semantics and options, match-location results with generation safety, next/previous navigation that pages unloaded rows in, and find-bar highlighting behavior.

### Modified Capabilities

- None. `terminal-history-replay` (in-flight change `add-on-demand-terminal-history`) owns paging/generation rules; this capability consumes them without changing its requirements. `terminal-workspace` requirements are unchanged (the find bar is an overlay within the terminal surface).

## Impact

- Backend (Rust): `src/term_state.rs` / `src/session.rs` — search over `TermState` history rows; `src/ws.rs` — new client->server search request and server match-results message; regex handling crate choice (design).
- Frontend: `packages/app/src/components/terminal/` — new find-bar overlay component; `packages/app/src/components/terminal/xterm/index.ts` — search controller wiring, scroll-to-match, highlight decorations (marker/decoration precedent in `addons/osc777.ts`); `addons/lazyScrollback.ts` — reuse page-fetch path for jump-to-unloaded-match.
- Keybinds: Ctrl+F claimed in the terminal surface (currently unbound globally; DockShell's global handler owns Ctrl+B/J/0-9).
- Depends on the in-flight `add-on-demand-terminal-history` change: search results are generation-tagged like history pages.
