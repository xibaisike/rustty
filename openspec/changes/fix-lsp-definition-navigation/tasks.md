# Tasks

## 1. Kit: navigation seam

- [x] 1.1 Expose readonly `documentUri` on `LspDocumentBinding` (types + `LspDocumentBindingImpl` getter from `options.documentUri`) and export it through the monaco subpath; verify with a client unit test asserting the binding reports the URI it was constructed with, and `npm run typecheck` in `packages/ui-kit`
- [x] 1.2 Add the optional `onOpenResource` prop to `CodeEditor` and register `runtime.editor.registerEditorOpener` in the bind effect (`[created, lsp]`): source-editor identity check, same-URI → apply `selectionOrPosition` in place and return true, foreign → delegate to the prop (converting `IRange | IPosition` to the 1-based `{line, column}` start) and honor its boolean/Promise answer, no prop → false; dispose the opener in the effect cleanup; extend the kit's monaco test stub with `registerEditorOpener` capture; verify with component tests covering every ui-kit delta scenario (same-file reveal, foreign delegation, no-callback decline, unbound no registration, unbind/unmount disposal, other-source decline)
- [x] 1.3 Add/extend the LSP-bound CodeEditor story with a scripted definition jump (same-file reveal and a foreign-resource log) following the kit's surface conventions; verify `npm run storybook:coverage` passes in `packages/ui-kit`

## 2. App: resource opening

- [x] 2.1 Add the URI→workspace-path resolver beside the existing document-URI builder in `packages/app/src/lsp/sessionManager.ts` (session lookup by handle/preset, `fileRoot` containment check, normalized paths; outside-root, unknown session, or unreported file root → null) and expose it on `lspSessionManager`; verify with unit tests (round-trip of the builder, outside-root decline, missing-fileRoot decline, encoded/space paths)
- [x] 2.2 Wire `FileEditor`'s `onOpenResource`: resolve the URI via 2.1, `openFile(path, { reveal })` with the 1-based target when present, return true only when a path resolved; verify with FileEditor tests over a stubbed session manager and file actions (cross-file opens with reveal, already-open target reveals via the intent seam, foreign URI declines, no-fileRoot declines)

## 3. E2E navigation coverage

- [x] 3.1 Extend `packages/app/e2e/fixtures/lsp-stub.mjs` to answer `textDocument/definition` with scripted same-file and cross-file locations (a second marked file in the throwaway file root), and extend `e2e/lsp.spec.ts` to assert go-to-definition moves the cursor for the same-file case and opens the second file's editor at the target position for the cross-file case; verify `npx playwright test lsp` passes locally (headless Chromium system libs may need `playwright install-deps` first)

## 4. Integration verification

- [x] 4.1 Run the full gate — `npm test` (workspace vitest), `biome check .`, `npm run typecheck` in ui-kit and app, kit `storybook:coverage`, and `openspec validate fix-lsp-definition-navigation --strict` — and confirm every suite and the validation pass with the change's deltas included. Results: app 1390 tests, ui-kit 809 tests, root scripts suites, and both e2e LSP specs pass; typechecks clean; `storybook:coverage` passes (the earlier `DockFloatingZoneFrame` gap was closed by the user's in-progress Dock story work); validation passes. Known pre-existing issues (user-accepted): repo-wide `biome check .` fails only in files this change never touched (xterm-kit test lint, yaml/json and loader/monaco-runtime formatting) — every changed file is biome-clean; the committed `build-in/catalog/themes.json` was stale, regenerated via `npm run catalog:generate` (kept in the working tree, to be committed separately from this change)

## Workflow follow-up

- Archive `add-lsp-editor-integration` (and its predecessor `add-settings-dialog-sections`) before this change; the ui-kit and file-explorer deltas carry the MUST-archive-after note.
- Archive this change after the project's review requirements are satisfied, then verify the merged main specs (`openspec list --specs`, LSP navigation requirements present under `ui-kit` and `file-explorer`).