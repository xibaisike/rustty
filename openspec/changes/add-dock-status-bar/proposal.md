# Proposal

## Why

The dock shell has no status surface, so language-server sessions are invisible: nothing says which server serves the file the user is looking at, whether it is connecting, ready, dead, or stopped by the user, and the only failure signal today is a toast that disappears. With extension-hosted sessions now serving files through the `vscode` catalog entry, a persistent VS Code-like status bar is needed to see the session for the focused file and to restart or stop it and read its logs. The bar itself is general chrome, so other items can join it later.

## What Changes

- **Kit status bar + shell slot**: a `DockStatusBar` surface in `@ttyx/ui-kit` with typed items (left and right groups) rendered in flow beneath the workspace row through a new `statusBar` slot on `DockShell`; the floating pill bar sits above it, and the narrow layout gets an explicit rule for the horizontal rail. The bar is chrome: it is not a surface, never moves between zones, and does not participate in zone fit arbitration.
- **App adapter**: `DockShell.tsx` passes the slot; a status bar adapter composes items from app-owned models through the kit's controlled props. The LSP item is the first one.
- **"Current file" rule**: the file an item follows is the most recently activated editor tab across every pane host (`HostTab.lastActive`), so activating a terminal or diff tab afterwards does not change it.
- **Session observation and control**: the app's session manager exposes its live sessions (state, preset, root, attached editors) to observers, and gains restart, stop, and start for a session. Stop is a user-visible state that suppresses attachment until the user starts the session again; restart re-establishes every editor attached to that session.
- **Logs**: `/ws/lsp` gains an additive `log` control frame streaming the child's stderr in bounded chunks (the pinned exit frame and its bounded tail are unchanged); the app keeps a bounded ring buffer per session. The kit's LSP client additionally exposes server→client `window/logMessage` and `window/showMessage` notifications, so extension-hosted sessions — which have no child stderr — still produce log entries.
- **Status item and popover**: the item shows the server for the focused file with its state (not installed, disabled in settings, connecting, ready, dead, stopped), and its popover offers Restart, Stop/Start, and the session log.

No breaking changes: the new control frame is additive and older clients ignore unknown control types; every existing surface keeps today's behavior when no session exists.

## Capabilities

### New Capabilities

- `dock-status-bar`: the shell's status bar chrome — where the bar sits relative to the workspace row and the zone system, how it coexists with the floating pill bar and the narrow rail, and the focused-tab rule for items that follow the active editor.
- `lsp-session-status`: app-side observation and control of language-server sessions — resolving the server for the focused file, exposing session state, restart and stop/start across the editors sharing a session, the bounded session log buffer, and the status item's states and actions.

### Modified Capabilities

- `lsp-runtime`: adds the session log stream — child stderr forwarded to the client as bounded `log` control frames while the exit frame and its bounded tail stay as they are. (The capability's main spec is still in flight in `add-lsp-editor-integration` — this delta stacks on that capability path and MUST archive after it.)
- `ui-kit`: adds the status bar surface and its controlled item contract, the `DockShell` status bar slot, and the server-message subscription on the LSP client.
- `app-design-system`: the dock-chrome requirement gains the status bar as part of the kit's dock layout surface.

## Impact

- **`packages/ui-kit/src/surfaces/dock/`**: new `dock-status-bar.tsx` plus its styles in `styles/dock.css`; `dock-shell.tsx` gains the `statusBar` slot and the row/column composition it needs; i18n strings; Storybook coverage.
- **`packages/ui-kit/src/monaco/lsp/client.ts`**: exposes a server-notification subscription; `index.ts` exports it.
- **`packages/app/src/dock/`**: `DockShell.tsx` passes the new slot; a status bar adapter and its item components; the focused-tab selector over the zone store.
- **`packages/app/src/lsp/`**: `sessionManager.ts` gains session enumeration and subscription, restart, stop/start and the log ring buffer; `transport.ts` handles `log` frames; `useLspDocument.ts` honors a user-stopped session; `kitTypes.ts`/`kitContract.ts` mirror the new kit seam.
- **`packages/app/src/models/`**: a status model/controller that joins the focused tab, the catalog lookup, and the session view.
- **`src/lsp/`**: `bridge.rs` and `ws.rs` forward child stderr as bounded `log` frames; `relay.rs` keeps its exit-reason behavior.
- **No** new dependencies, no CLI flags, no breaking wire or API change.
