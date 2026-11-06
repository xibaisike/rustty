# Proposal

## Why

The app pins `@xterm/xterm` 5.5.0 from npm while the upstream 6.x line (6.0.0 released, 6.1-beta in development) delivers a rewritten viewport/scrollbar, DEC 2026 synchronized output, WebGL renderer fixes, and buffer APIs (`Buffer.setWrapped`) that our custom terminal addons need going forward. The project already vendors upstream sources as `deps/` git submodules (monaco-editor, xterm.js), and the xterm.js submodule is checked out at master (`991857a1b`, 6.0.0 + 1,249 commits). Building the terminal engine from that pinned submodule instead of a stale npm pin gives us patchability and current upstream behavior while the submodule SHA keeps builds reproducible.

## What Changes

- Replace npm `@xterm/xterm` 5.5.0 and the six npm addons with packages built from `deps/xterm.js` (master @ 991857a1b), wired into `packages/app` via `file:` dependencies to the core and to `deps/xterm.js/addons/*` (fit, webgl, clipboard, image, unicode11, web-links). Add a build script for the submodule and a Vite-config guard that fails loudly when artifacts are missing, mirroring the existing monaco static-artifact guard.
- **BREAKING** Remove the canvas renderer: the addon no longer exists upstream. `RendererType` narrows to `"dom" | "webgl"` and the fallback chain becomes webgl → dom. Nothing persists `"canvas"`, so no user-state migration is required.
- Port the viewport integration to the rewritten scrollable: `getViewport()` now resolves `_core._viewport` (field renamed and made private), and `lazyScrollback`'s `viewport.syncScrollArea()` call (method removed) moves to the `queueSync()`-era API. The ResizeObserver on `.xterm-scroll-area` (element removed from the v6 DOM) is retargeted so terminal fit/resize keeps firing.
- Port `screenFrame`'s two `line.isWrapped = …` writes to `buffer.setWrapped(row, value)`: on master `IBufferLine.isWrapped` is a getter only, so the old writes throw under ESM strict mode.
- Keep the custom `searchController` (decision): the official `addon-search` refactor is out of scope; search continues to ride on `loadCell`/`getLine`/`scrollToLine`, all present on master.
- Stay on the `addon-unicode11` unicode provider (assumption to keep the delta minimal); `addon-unicode-graphemes` adoption is a possible follow-up, not part of this change.

## Capabilities

### New Capabilities
- `terminal-runtime`: the app's embedded terminal emulator contract — engine provenance (built from the pinned `deps/xterm.js` submodule), renderer selection and fallback, viewport/scrollback integration, and line-state mutation APIs that the app's custom addons rely on.

### Modified Capabilities
- None. `terminal-workspace`, `surface-zones`, `terminal-history-search`, and `terminal-local-echo` describe user-visible behaviors that this change must preserve unchanged; the upgrade alters mechanisms, not their requirements.

## Impact

- `packages/app/package.json`: `@xterm/*` dependencies switch from npm versions to `file:` links to `deps/xterm.js`; `@xterm/addon-canvas` is dropped.
- `packages/app/vite.config.ts` / `vitest.config.ts`: monaco-style artifact guard for xterm, `resolve.dedupe` for `@xterm/*` to guarantee a single core instance.
- Build tooling: new script to run `npm ci && npm run build` in `deps/xterm.js` (core + addons); CI/developer onboarding must run it.
- Terminal code: `components/terminal/xterm/index.ts` (renderer switch ~lines 1371-1431, `getViewport` ~296, scroll-area observer ~604), `internals.ts` (viewport/cell shapes), `addons/lazyScrollback.ts` (~287), `addons/screenFrame.ts` (~255, ~352).
- Test surface: existing vitest suites (lazyScrollback, screenFrame, statusBar, localEcho, theme) run against the built v6 core; Playwright pass on zone-resize/fit and alt-buffer scroll.
- Untouched: backend `vendor/vt100` (Rust PTY-side parser), `packages/ui-kit`, `deps/monaco-editor`.
