# Design

## Context

Motivation and symptom evidence: see `proposal.md` — Why. Requirement-level behavior lives in the two spec deltas (`ui-kit`, `file-explorer`).

Current state that shapes the approach:

- **Models are URI-less.** `CodeEditor` mounts with `runtime.editor.createModel(value, language)` (`packages/ui-kit/src/monaco/code-editor.tsx:233`), so monaco assigns `inmemory://model/N`. The LSP binding's `documentUri` is a `file://` URI built from the session's reported file root (`packages/app/src/lsp/sessionManager.ts:539`).
- **Monaco's jump path is `openCodeEditor`.** Definition/reference activation hands the location URI to the standalone editor service: it applies the selection directly only when the URI equals the current model's, otherwise looks up a model by URI, otherwise consults openers registered via `monaco.editor.registerEditorOpener` (`monaco.d.ts:1452-1463` in the vendored runtime). With URI-less models, *every* LSP location — same-file included — falls through to the opener slot, which is empty today: the silent no-op the user sees.
- **The app already owns file opening with position intent.** `openFile(path, { reveal })` (`packages/app/src/dock/fileActions.ts:35`) routes by the dock's file rules and stores a `requestReveal` intent (`packages/app/src/files/revealIntent.ts`) that a mounted or loading `FileEditor` consumes. The search panel uses exactly this seam.
- **The session layer knows the mapping inputs.** Each session holds the server-reported `fileRoot` and builds document URIs as `toFileUri(joinAbsolutePath(fileRoot, path))` (`sessionManager.ts:532-539`); the inverse conversion belongs beside it.
- **The binding seam is props-in/callbacks-out.** `CodeEditor` attaches the caller's `LspDocumentBinding` via `bind(runtime, editor, model)` and never constructs or disposes it; the kit knows nothing about files, sockets, or the dock.

## Goals / Non-Goals

**Goals:**

- Same-file and cross-file go-to-definition work in every LSP-bound editor with zero per-file setup.
- The kit stays generic: navigation is a monaco-level seam plus an optional caller callback — no file, dock, or workspace knowledge enters ui-kit.
- Unbound editors and consumers without the callback are byte-identical to today.

**Non-Goals:**

- Peek-references *preview* of foreign files (the peek widget resolves external models through monaco's text-model service, a different seam); opening a reference from the list rides the same opener and is in scope.
- Rename, code actions, inlay hints, workspace symbols — still deferred as in `add-lsp-editor-integration`.
- Any server, bridge, registry, or session-protocol change; multi-root sessions; GitDiffViewer (no LSP binding there).

## Decisions

### D1 — Editor opener registered by `CodeEditor`, not file-URI models

The fix registers `runtime.editor.registerEditorOpener` while a binding is attached, keyed on the same effect as the bind (`[created, lsp]`). Alternative considered: create the model with the document's `file://` URI so monaco's native same-model jump applies. Rejected: the model is created at mount before the catalog/enablement settle the binding (late attach would force model recreation and cursor/undo loss), two editors showing one file (split) would collide on the URI — `createModel` throws on duplicates — and the app's `inmemory` model lifecycle stays untouched. The opener is monaco's intended extension point for exactly this "resource lives elsewhere" case and covers same-file and cross-file uniformly. Alternative considered: register the opener inside the kit's LSP client at `bind` — rejected: navigation is editor chrome, not protocol; keeping it in the component leaves the client transport-agnostic and the bind signature unchanged.

### D2 — Same-file recognition via `binding.documentUri`, scoped by source editor

`LspDocumentBinding` gains a readonly `documentUri` (additive; the impl already holds it in `options`). The opener compares `resource.toString()` against it: equal → apply `selectionOrPosition` in the bound editor (`setPosition`/`revealRangeInCenter`) and return `true`. `registerEditorOpener` is global, so the opener first checks `source === bound editor` and returns `false` otherwise — split panes and other surfaces register their own and never answer for each other. Disposal rides the bind effect's cleanup, before the editor disposes (the existing cleanup-order guarantee).

### D3 — Foreign resources delegate to one optional prop; the app converts and routes

New optional `CodeEditorProps.onOpenResource?: (uri: string, selection: { line: number; column: number } | null) => boolean | Promise<boolean>` (1-based, monaco-native units; the kit converts the LSP-free `IRange | IPosition` it receives). No prop or a `false` answer → the opener declines. `FileEditor` implements it: ask the session layer for the workspace-relative path of the URI (new resolver beside the existing URI builder in `sessionManager.ts`, using the session's `fileRoot`; outside-root or unknown-session → null), then `openFile(path, { reveal })` and return `true`. This reuses file routing (a `.ipynb` target opens as a notebook, per the dock rules) and the reveal-intent seam instead of inventing a second navigation path. Alternative: the kit callback receives a workspace path directly — rejected: the kit must not know file roots; URI in, decision out keeps the boundary clean.

### D4 — Selection semantics

Same-file: an `IRange` selects and reveals the range; an `IPosition` places the cursor. Cross-file: the reveal intent carries the range/position start (the existing `RevealPosition` shape is a point, matching the search panel's usage); no range selection across files in v1.

## Risks / Trade-offs

- [Global opener registry leaks across editors] → source-editor identity check plus disposal in the bind cleanup; a stale opener can only decline.
- [URI string comparison misses equivalent forms (trailing slash, encoding)] → both sides originate from the same `toFileUri` builder; compare parsed `Uri.toString()` on both sides, and the app resolver normalizes before the containment check.
- [Peek references still cannot preview foreign files] → accepted non-goal; opening from the peek list works through the opener, and the preview seam can be a follow-up.
- [Target opens in a non-monaco surface (vim/notebook routing)] → `openFile` already drops the reveal for non-monaco editors; the jump still opens the right surface, position intent is best-effort.
- [E2E stub never exercised navigation, which is how this shipped] → the stub gains a scripted definition answer and the e2e asserts the cursor actually moves (same-file) and a second tab opens (cross-file).

## Migration Plan

Purely additive client change; no server, config, or data migrations. Deploy is a frontend rebuild. Rollback: drop the `onOpenResource` wiring (editors return to today's no-op navigation) or revert the kit effect; no persisted state is involved.