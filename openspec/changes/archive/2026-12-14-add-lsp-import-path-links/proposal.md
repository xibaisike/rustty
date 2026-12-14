# Proposal

## Why

Import paths are not clickable in the Monaco editor: hovering `"./desktop"` in `import { … } from "./desktop"` shows no underline affordance, so there is no way to jump to the imported file. Verified live: the language server resolves a definition at the specifier to the target file, and the symbol go-to-definition fix (`fix-lsp-definition-navigation`, implemented) makes Ctrl+click work on identifiers — but monaco's symbol-link underline is driven by `getWordAtPosition`, whose identifier word pattern does not span a quoted module specifier (`.` and `/` are word separators), so the affordance never covers an import path. `typescript-language-server` advertises no `documentLinkProvider`, so this cannot come from the server; it must be a client-side link source.

## What Changes

- **Kit import-path link provider**: for an LSP-bound document, register a monaco link provider that detects module specifiers (static `import … from "…"`, side-effect `import "…"`, and `export … from "…"`) and resolves each target through the existing `textDocument/definition` request. Monaco's links contribution (already registered in the kit build) renders the specifier as a hover-underlined, clickable link spanning the whole string.
- **Click routing through the existing navigation seam**: activating a link navigates exactly like a definition jump — same-file reveals in place, cross-file opens through the caller's `onOpenResource` callback. Monaco's links contribution opens via `openerService.open` rather than the editor opener, so the design pins how a link click is routed into the same seam (spike-first).
- **No server or protocol changes**: uses the definition request the server already answers; no `documentLink` capability is required.

No breaking changes: one additive kit link source active only while a binding is attached; unbound editors and non-import text are unchanged.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `ui-kit`: adds the import-path link requirement — module specifiers in an LSP-bound document render as clickable links that resolve via definition and navigate through the editor's existing location-navigation seam. (Stacks on `add-lsp-editor-integration` and `fix-lsp-definition-navigation`, both pre-archive; MUST archive after them so the LSP binding and navigation requirements exist in the main spec first.)

## Impact

- **`packages/ui-kit/src/monaco/lsp/`**: a link provider (specifier detection + definition-based resolve) registered on bind and disposed on unbind, alongside the existing providers.
- **`packages/ui-kit/src/monaco/code-editor.tsx`**: link-click routing into the same same-file/`onOpenResource` seam the editor opener uses (mechanism pinned by design spike).
- **Tests**: kit unit tests for specifier detection and resolve; a component/e2e assertion that an import path underlines on hover and navigates on activation.
- **No changes** to `src/lsp/` (server), the preset catalog, the app session layer, or npm dependencies.