# Proposal

## Why

The app's code-editing surfaces (file editor, git diff viewer) are built on CodeMirror inside `packages/app`, so they cannot be reused by other ttyx frontends and carry only hand-picked, purely syntactic language modes. The repo already vendors the full monaco-editor source in `deps/monaco-editor`. Adopting monaco as a ui-kit surface gives every frontend one themed editor/diff component set, gains real language services (TS/JSON/CSS/HTML intelligence) for free, and — by serving monaco as lazy static assets instead of bundling it through the consumer's pipeline — keeps the editor's weight out of the terminal's startup payload entirely.

## What Changes

- ui-kit gains a code-editor surface under a new `@ttyx/ui-kit/monaco` subpath export (not re-exported from the main barrel): a `loadMonaco()` lazy AMD-loading seam plus two React components, `CodeEditor` and `DiffEditor`, that receive all state through props and report intent through callbacks like the kit's other surfaces.
- ui-kit gains two monaco themes defined from kit design tokens (light and dark) that re-apply automatically when the consumer flips the `.dark` class on the root.
- ui-kit gains `npm run build:monaco`: triggers the vendored repo's own build in `deps/monaco-editor`, then copies the **full** `out/monaco-editor/min/vs` artifact to `packages/ui-kit/dist/monaco/vs` (gitignored, built locally like `deps/.../out`), and generates `monaco.d.ts` types into `src/monaco/` following the kit's existing generate-into-src pattern (`tokens:generate`, `icons:generate`).
- **BREAKING (consumer contract)**: The Consumer Integration Contract is amended. The kit remains source-shipped for components, but now also ships a prebuilt static-asset contract: consumers must serve `dist/monaco` and point the loader at it. The app does this with one small local Vite plugin (dev middleware + `closeBundle` copy into `packages/app/dist/monaco`), so the ttyd static server (`-D`) and Tauri `frontendDist` pick the assets up with no server changes.
- `packages/app` re-hosts `FileEditor` on kit `CodeEditor` and `GitDiffViewer` on kit `DiffEditor` (unified view, read-only), and **removes CodeMirror**: `codemirror` and all `@codemirror/*` dependencies drop from the app's `package.json`; the extension→language mapping becomes an extension→monaco-language-id mapping.
- Storybook workbench stories for both components run against the mockable load seam (monaco cannot execute in jsdom or without served assets); real-editor coverage lands in the app's Playwright suite.
- Sequencing: the unarchived `add-file-git-surfaces` change's "Runtime-Free Surface Data Seam" scenario "No editor or diff implementation enters the kit" is deliberately reversed by this change; its delta amends that scenario. This change's spec sync must therefore be applied after `add-file-git-surfaces` is archived.

## Capabilities

### New Capabilities

None — the editor surface joins the existing `ui-kit` capability, which already owns the kit's primitives, surfaces, workbench, and consumer contract.

### Modified Capabilities

- `ui-kit`: ADDED "Code Editor Surface" requirement (lazy AMD load seam, `CodeEditor`/`DiffEditor` prop-and-callback API, token-derived light/dark themes, full-copy build artifact, no monaco code in the consumer's JS bundle); MODIFIED "Consumer Integration Contract" (kit also provides prebuilt `dist/monaco` assets the consumer must serve; documented base-URL resolution); REMOVED "Runtime-Free Surface Data Seam" and ADDED "Surface Data Seam" with the same guarantees minus the editor exclusion (delta tooling cannot retire a single scenario in place — editor/diff renderers are now permitted in the kit via the load seam while language *content* still arrives from the caller).

## Impact

- `packages/ui-kit`: new `src/monaco/` surface (components, loader seam, themes, generated `monaco.d.ts`), new `scripts/build-monaco.mjs`, `package.json` (`exports` subpath, `build:monaco` script, `build` stub retired), README consumer contract section, contract/unit tests, stories.
- `deps/monaco-editor`: invoked as a build source (`npm run build-monaco-editor` in-tree; its `node_modules` and `out/` already exist and are untracked/ignored).
- `packages/app`: `vite.config.ts` (local monaco static plugin), `components/filesystem/FileEditor.tsx`, `components/git/GitDiffViewer.tsx`, `components/filesystem/languages.ts`, `package.json` (CodeMirror removal), affected vitest tests (`FileEditor.test.tsx`, `GitDiffViewer.test.tsx`, `EditorSurfaceRouting.test.tsx`), new Playwright coverage.
- OpenSpec: sync-order dependency on `add-file-git-surfaces` archive.
- Known risk (spike in design): monaco's 0.57 worker bootstrap creates Blob workers that `importScripts` asset URLs resolved against `document.baseURI`; behavior under Tauri's custom `tauri://` protocol and CSP must be verified on the Tauri target early.
