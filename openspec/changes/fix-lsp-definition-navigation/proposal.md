# Proposal

## Why

Go-to-definition (and opening a reference) silently does nothing in the Monaco editor even when an LSP session is live: the server answers `textDocument/definition` correctly, but the editor never navigates. Verified against the running dev server — the `/ws/lsp` bridge, initialize handshake, and catalog detection all work; the gap is purely client-side. The kit creates every editor model without a URI (`inmemory://model/N`, `code-editor.tsx` mount), while LSP locations carry `file://` URIs, so monaco treats even a same-file definition as a foreign resource and hands it to `openCodeEditor` — where no model exists and no editor opener is registered, so the jump is a silent no-op. The original LSP change's e2e asserted diagnostics markers only, which is why this shipped unnoticed.

## What Changes

- **Kit navigation seam**: while an LSP binding is attached, `CodeEditor` registers a monaco editor opener (`editor.registerEditorOpener`, present in the vendored runtime) scoped to its editor. A location targeting the bound document's URI reveals the selection in place; any other resource is delegated to a new optional `onOpenResource` prop and otherwise declined. The opener is disposed on unbind/unmount. The binding exposes its `documentUri` so the component can recognize same-file targets.
- **App navigation wiring**: `FileEditor` supplies `onOpenResource`, converting the target `file://` URI to a workspace-relative path through the session's reported file root and opening it via the existing `openFile(path, { reveal })` action — cross-file jumps land in a new editor tab at the definition line/column, reusing the search panel's reveal-intent seam.
- **No protocol or server changes**: the bridge, registry, session manager, and provider registrations are untouched; providers already return correct locations.

No breaking changes: one new optional kit prop, one additive binding property, one new app callback; unbound editors and consumers that pass no callback behave exactly as today.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `ui-kit`: adds the definition/references navigation requirement for the LSP-bound editor — same-document locations reveal in place, foreign resources delegate to the caller's opener, and nothing navigates without a binding. (The capability's LSP requirements are still in flight in `add-lsp-editor-integration` — fully implemented, pre-archive; this change's delta stacks on that capability path and MUST archive after it.)
- `file-explorer`: adds the app-side resource-open requirement — an LSP location outside the current document opens through the dock's file-routing with a reveal intent at the target position, and URIs outside the file root are declined.

## Impact

- **`packages/ui-kit/src/monaco/code-editor.tsx`**: opener registration effect keyed on the binding; new optional `onOpenResource` prop; no mount/lifecycle changes.
- **`packages/ui-kit/src/monaco/lsp/`**: `LspDocumentBinding` gains a readonly `documentUri`; no client/provider protocol changes.
- **`packages/app/src/components/filesystem/FileEditor.tsx`**: `onOpenResource` callback (URI → workspace path → `openFile` with reveal).
- **`packages/app/src/lsp/`**: the session layer exposes the file-root-based URI→path conversion it already owns (`sessionManager.ts` keeps `fileRoot` per session).
- **Tests**: kit component tests for the opener (same-file reveal, foreign delegation, dispose), app wiring tests, and the `lsp.spec.ts` e2e gains a go-to-definition assertion against the stub server.
- **No changes** to `src/lsp/` (server), the preset catalog, or npm dependencies.