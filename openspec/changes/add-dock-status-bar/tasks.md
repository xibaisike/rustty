# Tasks

## 1. Backend: session log stream

- [x] 1.1 Forward a registry child's stderr as bounded `log` control frames in `src/lsp/bridge.rs` and `src/lsp/ws.rs` — envelopes carrying `type: "log"` and no `jsonrpc` key, bounded chunks, a bounded channel that drops log chunks when the client is slow, and the pinned `exit` frame with its bounded tail unchanged; verify with an integration test over a real socket against a stub child that writes stderr while running (log frames arrive before the exit frame, a large burst stays chunk-bounded, interleaved stdout keeps its JSON-RPC frame order, and the exit frame still carries its tail) via `cargo test lsp::ws`.
- [x] 1.2 Keep extension-hosted sessions free of stderr log frames and their exit-reason behavior unchanged in `src/lsp/relay.rs`; verify with `cargo test lsp::relay` passing without modification.

## 2. ui-kit: status bar surface and shell slot

- [x] 2.1 Add the `DockStatusBar` surface under `packages/ui-kit/src/surfaces/dock/` with its styles in `styles/dock.css` and its strings in the kit i18n seam: leading and trailing keyed item groups, label plus optional icon, a status tone folded into the accessible name, an activation intent per item, an anchored menu that closes on Escape or outside click and returns focus, and a fixed height that truncates rather than grows; verify with kit component tests for each behavior and a Storybook story counted by `npm run storybook:coverage` in `packages/ui-kit`.
- [x] 2.2 Add the `statusBar` slot to `DockShell` — the bar composes beneath the workspace row, renders nothing when unset, renders beneath the horizontal rail on a narrow viewport with the center reserving both heights — and offset the floating pill bar by a `--ttyd-status-bar-height` token so it sits fully above the bar; verify with shell tests (slot beneath the row, unset renders nothing, narrow keeps rail and bar both visible, floating bar fully above the bar) and `npm run typecheck` in `packages/ui-kit`.

## 3. ui-kit: LSP client server-message seam

- [x] 3.1 Expose a subscription on `LspClient` to server→client notifications it does not otherwise handle, delivering the method name and params for `window/logMessage` and `window/showMessage` and stopping on subscription or client disposal, exported from the monaco subpath; verify with vitest against a mock transport (both notifications delivered, disposal stops delivery, double disposal raises nothing).

## 4. App: session observation and control

- [x] 4.1 Add session enumeration and a subscription to `packages/app/src/lsp/sessionManager.ts` — preset, root, phase, and attached handles for canonical sessions only, notified on every change — and handle `log` control frames in `lsp/transport.ts` into a bounded per-session log buffer that keeps its newest entries and survives the session's death; verify with unit tests over a mock socket (enumeration of several live sessions, state notifications across connect/ready/exit, log frames accumulate, the buffer drops its oldest entries past capacity, merged duplicates never publish).
- [x] 4.2 Implement `restart`, `stop`, and `start` for a session in `sessionManager.ts`: restart closes the socket and re-spawns from each handle's original request, rebinding every handle to the replacement; stop ends the session, detaches its editors, and records the session as stopped; start reattaches the still-open editors; verify with unit tests (restart rebinds every attached handle, restart revives a dead session, a failed replacement reports and leaves editors syntax-only, stop detaches, start reattaches).
- [x] 4.3 Make the attach path honor the stopped state in `packages/app/src/lsp/useLspDocument.ts` — the acquire effect re-runs when the stopped set changes, and the stopped state lives in memory only — and extend `lsp/kitTypes.ts` plus the compile-time `lsp/kitContract.ts` check with the new kit member; verify with hook tests (a stopped session does not attach a newly opened file of that root, start reattaches open editors, a fresh mount attaches normally) and `npm run typecheck` in `packages/app`.

## 5. App: status bar adapter and LSP item

- [x] 5.1 Add the status model and controller in `packages/app/src/models/` and `packages/app/src/controller/` joining the newest editor tab by `lastActive` across every pane host, the catalog lookup, the session view, and the stopped set; verify with model tests (a later terminal tab does not change the item, a tab behind a panel still counts, closing the followed tab falls back, no editor tab yields the empty state, and the state mapping covers not installed, disabled, connecting, ready, dead, and stopped).
- [x] 5.2 Add the status bar adapter and the LSP item — label, tone, accessible name, and a menu with restart, stop or start, the enable action for a disabled entry, the install hint for a missing server, and the session log — and pass the bar through `packages/app/src/dock/components/shell/DockShell.tsx`; verify with component tests per state and an updated shell test asserting the bar renders beneath the workspace row and that no app stylesheet styles its DOM.

## 6. Integration

- [x] 6.1 Exercise the whole path against a running server configured with `--lsp-config`: open a file, watch the item go connecting → ready, restart it, stop it, open another file of the same type and see no session start, start it again, and read the log menu; verify by hand in the app plus `cargo test`, the kit suite, and the app suite all green.

## Workflow follow-up

- Archive this change only after `add-lsp-editor-integration`, whose in-flight delta owns the `lsp-runtime` main spec this change stacks on.
- Verify the archived result.
