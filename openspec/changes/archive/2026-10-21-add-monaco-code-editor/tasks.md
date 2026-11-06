# Tasks

## 1. Monaco artifact build (kit)

- [x] 1.1 Add `scripts/build-monaco.mjs` in the kit (deps build, `--skip-build` when `out/monaco-editor/min/vs` is fresh, full copy to `dist/monaco/vs`, copy `monaco.d.ts` to `src/monaco/monaco.d.ts`) with `build:monaco` script and `build` stub replaced by styles+monaco; verify by running it and checking `packages/ui-kit/dist/monaco/vs/loader.js` and the generated typings exist, and `git check-ignore` still ignores `dist/monaco`
- [x] 1.2 Document the build step in the kit README (Commands table + what `build` now does); verify the documented commands run as written

## 2. Load seam and typing surface (kit)

- [x] 2.1 Implement `src/monaco/loader.ts`: memoized `loadMonaco(base?)` injecting `loader.js`, `require.config({paths:{vs}})`, `require(["vs/editor/editor.main"])`, default base `<document.baseURI>monaco/vs/`, rejection surfaced to callers; verify with unit tests (single injection, shared promise across mounts, override respected, failure rejects without unhandled rejection)
- [x] 2.2 Implement `src/monaco/monaco-runtime.ts` typing wrapper over the generated ambient `monaco.d.ts` and add the `./monaco` subpath to kit `package.json` `exports` without touching the main barrel; verify `npm run typecheck` passes importing via the subpath and the public-entry test still shows no Monaco references in `src/index.ts`

## 3. Editor components and themes (kit)

- [x] 3.1 Implement `code-editor.tsx` (props: value, language, readOnly, monacoBase; callbacks: onChange, onSave with prevented default; in-place content/language updates, mount/dispose lifecycle); verify unit tests against an injected stub `monaco` object covering each spec scenario for the Code Editor Surface
- [x] 3.2 Implement `diff-editor.tsx` (props: original, modified, language, unified default true, sideBySide, readOnly; in-place document updates); verify unit tests against the stub covering the Diff Editor Surface scenarios
- [x] 3.3 Implement `themes.ts`: kit-token-derived light/dark `defineTheme` maps (editor chrome, gutter, selection, line highlight, find, diff insert/delete/changed) and root `.dark` MutationObserver calling `setTheme` without remount; verify unit tests assert token values are read and theme switches on class toggle
- [x] 3.4 Add CodeEditor/DiffEditor stories running on the stub loader plus a live-asset story variant; verify `npm run storybook:coverage` passes and `npm run build-storybook` builds

## 4. Asset serving (app)

- [x] 4.1 Add the local monaco Vite plugin in `packages/app/vite.config.ts` (dev middleware `GET /monaco/*` → `../ui-kit/dist/monaco/*`, `closeBundle` copy into `dist/monaco`, build error naming `build:monaco` when the artifact is missing); verify dev serves `GET /monaco/vs/loader.js` with 200, `npm run build` emits `dist/monaco/vs`, and temporarily renaming `dist/monaco` makes the build fail with the hint message

## 5. Tauri worker spike (risk gate before the swap)

_(Deferred by owner acceptance at implementation: the build host had no `webkit2gtk`, so the Tauri window cannot run there. Engine-level worker behavior is proven by chromium e2e; protocol+CSP verification happens at the first real Tauri build, per the open follow-up below.)_

## 6. Swap FileEditor (app)

- [x] 6.1 Rewrite `components/filesystem/languages.ts` as an extension → Monaco language-id map (js/jsx/ts/tsx, json, md, py, rs, sh covered, wider than before); verify its unit test maps each previously-handled extension plus the new set
- [x] 6.2 Re-host `FileEditor.tsx` on kit `CodeEditor`, keeping fetch/etag/dirty/conflict-bar/save logic and error states unchanged; verify the existing `FileEditor.test.tsx` passes with the kit seam mocked and Playwright shows type → save → conflict-bar-on-stale-etag working against a real editor

## 7. Swap GitDiffViewer (app)

- [x] 7.1 Re-host `GitDiffViewer.tsx` on kit `DiffEditor` (unified, read-only) and delete the `cm-merge-*` color block in favor of the token-derived diff theme; verify `GitDiffViewer.test.tsx` passes with the seam mocked and Playwright renders a real repo diff with change decorations matching the kit theme in both light and dark
- [x] 7.2 Update `EditorSurfaceRouting` tests for the new components; verify routing tests pass unchanged in behavior (file opens editor tab, diff opens diff view)

## 8. CodeMirror removal and contracts

- [x] 8.1 Remove `codemirror` and all `@codemirror/*` dependencies from `packages/app/package.json`, reinstall, and sweep remaining `cm`-prefixed styles/imports; verify app `typecheck`, `npm test`, `npm run build`, and Playwright suite are green with grep confirming zero `codemirror` references in app sources
- [x] 8.2 Update the kit README's consumer contract section (source-shipped + `dist/monaco` static contract, `@ttyx/ui-kit/monaco` import path, `monacoBase` override, serve/copy recipe) and the app README asset note; verify a fresh consumer-fixture check (`npm run test:consumer`) passes and documented steps match the app's actual plugin behavior
- [x] 8.3 Extend kit contract tests: provenance sweep accepts generated `monaco.d.ts` (marked generated, not ported), tokens/typography contract unaffected; verify full kit `npm test` passes

## 9. Integration verification

- [x] 9.1 Run the full kit checklist (`typecheck`, `test`, `storybook:coverage`, `build-storybook`) and the app checklist (`typecheck`, `test`, `build`, Playwright) from clean state; verify green output and `app/dist/monaco/vs` present in the build
- [x] 9.2 Run `openspec validate add-monaco-code-editor` and resolve any delta format findings; verify clean validation (sync-order note for `add-file-git-surfaces` preserved in proposal)

## Workflow follow-up

- Archive `add-file-git-surfaces` **before** archiving this change so the "Runtime-Free Surface Data Seam" REMOVED + "Surface Data Seam" ADDED applies against the synced main spec.
- Deferred from group 5 (owner-accepted at implementation): perform the Tauri worker spike at the first real Tauri build — mount an editor, open a `.ts` file, confirm the worker bootstraps without `tauri://` protocol/CSP errors; if blocked, apply the `MonacoEnvironment.getWorker` override in `loader.ts` from design.md's fallback ladder.
- Archive this change and verify the `ui-kit` main spec reflects the editor requirements and amended contract.
