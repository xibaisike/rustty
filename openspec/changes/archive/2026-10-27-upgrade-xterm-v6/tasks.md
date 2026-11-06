# Tasks

## 1. Engine build pipeline and dependency wiring

- [x] 1.1 In `deps/xterm.js` at the pinned commit, run `npm ci` and `npm run build` (core + workspace addons) and verify `lib/xterm.mjs`, `lib/xterm.js`, `css/xterm.css`, `typings/xterm.d.ts` and `lib/` outputs for addons fit, webgl, clipboard, image, unicode11, web-links exist
- [x] 1.2 Add a `build:xterm` script to `packages/app/package.json` that performs 1.1 against the submodule (install-if-missing + build), and document it wherever the monaco `build:monaco` step is documented; verify by deleting `deps/xterm.js/lib` and re-running the script
- [x] 1.3 Replace the seven registry `@xterm/*` dependencies in `packages/app/package.json` with `file:` links to `../../deps/xterm.js` and `../../deps/xterm.js/addons/*`, dropping `@xterm/addon-canvas`; run `npm install` and verify `node -e "require.resolve('@xterm/xterm')"` from `packages/app` lands inside `deps/xterm.js`
- [x] 1.4 Extend `packages/app/vite.config.ts` with a monaco-style existence guard that fails dev/build when the xterm artifacts are missing (naming `build:xterm`), and add `@xterm/*` entries to `resolve.dedupe` in `vite.config.ts` and `vitest.config.ts`; verify by temporarily removing `lib/` and seeing the guard error, then restoring it

## 2. Renderer port (canvas removal)

- [x] 2.1 In `components/terminal/xterm/index.ts`, delete the `CanvasAddon` import, `canvasAddon` field, and the enable/dispose-canvas closures; narrow `RendererType` to `"dom" | "webgl"`; route both WebGL init failure and `onContextLoss` to the DOM renderer; verify with `tsc --noEmit` clean and a dev smoke where default sessions load WebGL and forcing WebGL failure renders an interactive DOM terminal
- [x] 2.2 Update the remaining `RendererType`/renderer-argument call sites (shellIntegration, localEcho, screenFrame, and any switch arms) to the narrowed union; verify `tsc --noEmit` reports no `canvas` references anywhere in `packages/app/src`

## 3. Viewport/scrollable port

- [x] 3.1 Retarget `getViewport()` (index.ts ~296) to `_core._viewport` and update the `XtermCore` viewport shape in `xterm/internals.ts` to master's Viewport surface (`queueSync`, `scrollToLine`, `scrollLines`); verify `tsc --noEmit` clean on both files
- [x] 3.2 Port `lazyScrollback`'s `viewport.syncScrollArea(true)` call to the `queueSync`-era API and re-check its splice-then-scroll sequence against the new viewport; verify by running `vitest run` on the lazyScrollback suite green against the built engine
- [x] 3.3 Resolve the `.xterm-scroll-area` ResizeObserver (index.ts ~604): retarget it to a stable v6 element or delete it if `onScroll`/zone-resize coverage makes it redundant (design Open Question 1 — decide with evidence from the zone-resize Playwright test); verify the terminal still re-fits correctly when a zone is resized
- [x] 3.4 Remove the dead `.xterm-scroll-area` app CSS selector and audit app overrides against the new scrollable DOM (`.xterm-scrollable-element`, custom scrollbar) including the zmodem drop-overlay nesting (design Open Question 2); verify visual scrollbars/overlays look correct in a dev session

## 4. Buffer line-state port (screenFrame)

- [x] 4.1 Replace `line.isWrapped = …` writes (screenFrame.ts ~255, ~352) with the engine's row-level `buffer.setWrapped(row, value)` path and update the `XtermBufferLine` mirror in `internals.ts` to getter-only `isWrapped`; verify with the screenFrame vitest suite green and a runtime check that frame apply no longer throws under strict mode

## 5. Full test-surface verification against master-built engine

- [x] 5.1 Run the complete `packages/app` vitest suite against the built engine and fix fallout (jsdom gaps for the new scrollable DOM, theme tests, localEcho, statusBar, searchController tests) until green; verify with `npm run test` exit 0
- [x] 5.2 Run the Playwright pass: zone-resize/fit scenarios (the `fix-zone-resize-terminal-fit` cases), search jump into lazily paged history, alt-buffer app (vim/htop) enter/exit scroll behavior, and note the DEC 2026 synchronized-output refresh change in the pass record so reviewers don't misread it as a regression; verify with the Playwright suite green

## 6. Reproducibility and hand-off docs

- [x] 6.1 Record the engine pin and build contract: note in the same place as the monaco build docs (or the repo's contributor doc) that `deps/xterm.js` is built via `build:xterm`, that submodule bumps are deliberate changes requiring the 5.x verification net, and confirm CI (or a documented one-command local path) runs `build:xterm` before `vite build`; verify by a clean-cache run of the documented sequence succeeding end-to-end
