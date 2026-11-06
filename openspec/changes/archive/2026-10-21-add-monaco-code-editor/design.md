# Design

## Context

Motivation and scope are in proposal.md. Constraints this design works within, verified in-repo:

- `deps/monaco-editor` is the full vendored monaco repo (v0.57.0, `private: true`, its own `node_modules`). A built tree already exists at `out/monaco-editor/` with `min/vs` (~25 MB AMD: `loader.js`, `editor/editor.main.js` bootstrap, hashed per-language chunks, `language/` smart services, `assets/` workers) and `esm/`. `deps/` and `packages/ui-kit/dist/` are untracked/gitignored.
- The 0.57 AMD bootstrap (`editor.main.js`) self-wires: it injects `editor.main.css`, sets `globalThis.monaco`, and installs `MonacoEnvironment.getWorker` via Blob workers whose URLs are resolved with `new URL(require.toUrl("../assets/…"), document.baseURI)`.
- ui-kit is source-shipped; `npm run build` is a stub; only `dist/styles.css` is generated today. The kit already commits generated-into-src outputs (`tokens.generated.css`, `icon/sprite.ts`) produced by scripts.
- The app runs with Vite `base: './'` and is hosted two ways: the Rust ttyd serves `packages/app/dist` via `-D` with `index.html` from `-I` (arbitrary subpaths), and Tauri bundles `frontendDist: ../packages/app/dist`. Neither host needs changes if assets land inside `app/dist`.
- The app's CodeMirror footprint is exactly `FileEditor.tsx` (basicSetup + `languages.ts` ext mapping + etag/conflict/save logic) and `GitDiffViewer.tsx` (`@codemirror/merge` unified `MergeView`, read-only, six `cm-merge-*` color mappings to kit tokens), routed through `dock/surface/paneContent.tsx`.
- File-explorer spec requirements (open, highlight, save, conflict) are host-agnostic; replacing the editor engine does not touch them.

## Goals / Non-Goals

**Goals:**

- One kit-owned editor surface (CodeEditor + DiffEditor) usable by the app and future ttyx frontends, loading Monaco lazily from `ui-kit/dist/monaco`.
- A clean swap of the app's two CodeMirror surfaces with dependency removal, preserving current observable behavior (load/save/etag/conflict bar, unified read-only diff).
- An early, explicit verdict on the Tauri worker story, because it is the one risk that could reshape the loading approach.

**Non-Goals:**

- Pruning languages/workers from the artifact (full copy this round; a `editedLanguages`-based trim is a follow-on change only if bundle weight measurably hurts).
- LSP-backed features beyond monaco's built-in language services (`deps` ships `monaco-lsp-client`, but wiring a live language server is out of scope).
- Localizing Monaco's own built-in strings (context menus, find widget) through the kit i18n provider — see Open Questions.
- Changing file-explorer/workspace-file-api behavior: etag, conflict, and saving semantics stay app-side and untouched.

## Decisions

### D1. AMD artifact + runtime loader, not ESM through Vite

Ship `min/vs` and load it at runtime by injecting `loader.js`, `require.config({ paths: { vs: base } })`, then `require(["vs/editor/editor.main"])`.

- Why: satisfies all four constraints at once — `dist/monaco` is a real build artifact, chunk/worker/language lazy loading is native to the 0.57 AMD build, and Monaco stays entirely out of the consumer's module graph. The app's Vite build of a 25 MB multi-chunk vendor with worker files would be fought at every turn (worker plugin config, `?url` rewriting breaking `document.baseURI` resolution, per-chunk hashing).
- Alternative considered: dynamic `import()` of `esm/` through the app bundler with vite worker handling. Rejected: contradicts "build artifact into dist/monaco", bloats/couples the app bundle, and still needs manual worker wiring for ttyd subpath serving.

### D2. Component seam lives in ui-kit behind a subpath export

New `packages/ui-kit/src/monaco/`: `loader.ts` (`loadMonaco(base?)` memoized promise), `code-editor.tsx`, `diff-editor.tsx`, `themes.ts`, generated `monaco.d.ts` typings. Exposed via `package.json` `exports["./monaco"]`, deliberately **not** re-exported from `src/index.ts`, so the main barrel and public-entry contract tests stay Monaco-free.

- Why: consumers opt into editor code by path; tree-shaking is not relied upon for the load guarantee (the spec scenario "bundles skip Monaco" holds because nothing in the barrel references the subpath).
- Alternative: kit main entry exports. Rejected: violates the lazy-load guarantee the moment anyone imports the barrel, and churns the public-entry fixture.

### D3. Asset base defaults to `document.baseURI`, overridable

`loadMonaco()` resolves `<base>/monaco/vs/` against `document.baseURI`, matching the app's `base: './'` under ttyd subpaths; a `monacoBase` prop (plus a kit-level provider default) overrides. `dist/monaco/vs` is served from the app origin, same-origin with workers and `importScripts`.

### D4. App serves the artifact with one local Vite plugin

`packages/app/vite.config.ts` grows a small inline plugin (monaco plugin lives in `packages/app`, kit only documents the contract): dev middleware mounting `GET /monaco/*` onto `../ui-kit/dist/monaco/*`, and a `closeBundle` recursive copy into `dist/monaco`. Missing `ui-kit/dist/monaco` → plugin aborts build with "run npm run build:monaco in packages/ui-kit".

- Why: dev and prod share one mechanism; both hosting paths (ttyd `-D`, Tauri `frontendDist`) pick up `dist/monaco` with zero server changes; hashed-asset concerns don't apply since the artifact self-hashes.
- Alternatives: `publicDir` symlink (breaks on Windows/Tauri bundling); app `postbuild` script (covers prod only, dev still needs middleware); `vite-plugin-static-copy` dependency (avoided a new dev dep for ~20 lines).

### D5. `build:monaco` builds vendored repo, then copies

`packages/ui-kit/scripts/build-monaco.mjs`: run `npm run build-monaco-editor` in `deps/monaco-editor` (skippable with `--skip-build` when `out/monaco-editor/min/vs` is fresh), copy `out/monaco-editor/min/vs` → `packages/ui-kit/dist/monaco/vs`, copy `out/monaco-editor/monaco.d.ts` → `src/monaco/monaco.d.ts` (generated-into-src, committed, like `tokens.generated.css`; committed so `typecheck` passes on clean clones without the 518 MB deps tree). Full copy, no pruning. `npm run build` invokes it (the stub retires to "styles + monaco").

### D6. Types via the generated ambient declaration, not `@types` or npm Monaco

Editor sources type against the copied `monaco.d.ts` (namespace + `window.monaco` shape after AMD load); a thin `monaco-runtime.ts` re-exports the used namespace members for imports. No `monaco-editor` package exists in any `node_modules` — enforcing spec scenario "editor runtimes enter the kit only through the load seam" by construction.

### D7. Themes: token-mapped `defineTheme` pair + root-class observer

`themes.ts` reads kit tokens (CSS custom properties resolved once per theme) into one `monaco.editor.defineTheme` map for light and dark (editor chrome, gutter, selection, line highlight, find match, diff insert/delete/changed, minimap). A `MutationObserver` on `documentElement.class` (`.dark` toggling is the app-owned contract) calls `setTheme` on all mounted editors — no remount. Storybook's theme toggle exercises the same path.

### D8. App adoption keeps all logic app-side

- `FileEditor.tsx`: swap CodeMirror state/view for kit `CodeEditor`; keep `fetchFileText`/etag/conflict/save logic and the conflict bar exactly as-is. `languages.ts` becomes a pure ext → Monaco language-id map (js/jsx/ts/tsx, json, md, py, rs, sh → full Monaco set). Content edits flow through the existing `contentRef`/`dirty` state.
- `GitDiffViewer.tsx`: swap `MergeView`/`unifiedMergeView` for kit `DiffEditor` with `unified: true`, `readOnly: true`; the six `cm-merge-*` token-color mappings are replaced by the kit's token-derived diff theme (D7), so the component's styling block shrinks.
- `EditorSurfaceRouting` and the two vitest test files re-mock the kit seam (Monaco can't run in jsdom); new app Playwright specs cover real-editor type→save→etag-conflict and diff render.

### D9. Tests and workbench against a mockable seam

Kit unit tests inject a stub `loadMonaco` (component mount/update/dispose, theme re-apply, callback wiring are all testable against a fake `monaco` object); stories run on the same stub so Storybook needs no served assets, while a `monaco/live` story loads the real artifact when Storybook's static dir serves the copy. The provenance contract gets a rule exempting generated `monaco.d.ts` and allowing the subpath in the public-entry fixture.

## Risks / Trade-offs

- [Tauri custom protocol vs Blob workers] The 0.57 worker bootstrap `importScripts` an asset URL resolved against `document.baseURI`; under `tauri://localhost` this plus CSP may block worker creation → **spike task before the app-swap tasks**: open `CodeEditor` in the Tauri target first; fallbacks, in order: register the worker URLs via `MonacoEnvironment.getWorkerUrl` with Tauri-allowed `asset:`/data URL, or a same-origin copy served by the Tauri asset protocol. Worst case: Tauri ships `getWorker` overriding to an app-provided worker; the seam already accepts it.
- [ttyd subpath installs change `document.baseURI`] → covered by the `monacoBase` override (D3) and a Playwright run under a simulated subpath.
- [25 MB artifact grows Tauri bundle and disk installs even when unused] → accepted this round (full copy, network cost is lazy); pruning path documented as follow-on with `editedLanguages` build config.
- [AMD loader is deprecated upstream] → 0.57 still ships and wires it; the vendored repo pins the version, so the seam's API hides it. Re-evaluate when upgrading vendored monaco.
- [Generated `monaco.d.ts` committed but artifact built locally] → drift between typings and copied build is impossible (same source commit); typecheck never needs the deps tree, and the missing-artifact pointer (spec scenario) catches stale checkouts.
- [Two unarchived changes both touch the `ui-kit` spec] → sync order matters: archive `add-file-git-surfaces` first so the "Runtime-Free Surface Data Seam" requirement exists in main before this change's MODIFIED applies (noted in proposal.md).

## Migration Plan

1. Land kit-side first (build script, seam, components, themes, tests, stories) — additive, app untouched.
2. Tauri worker spike (D-risk) in parallel with 1; its outcome can only change `getWorker` wiring inside `loader.ts`, not the component APIs.
3. Swap app components + delete CodeMirror deps + copy plugin + Playwright coverage in one app-side commit; reverting the swap commit restores CodeMirror fully (kit additions are inert).

## Open Questions

- Monaco built-in string localization via the 0.57 nls message files (`nls.messages-*.js`) wired to the kit i18n provider — defer until a consumer needs non-English editor chrome.
- Whether `CodeEditor` should expose an imperative handle (reveal line, focus, insert) before a real caller needs it beyond save/etag — ship props-only, add handle on demand.
- Diff gutters/unchanged-region collapsing configuration defaults for the app's GitDiffViewer parity — tune during the swap when the two surfaces are side by side.
