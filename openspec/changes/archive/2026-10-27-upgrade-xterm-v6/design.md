# Design

## Context

See `proposal.md - Why` for motivation. Current state, verified against the `deps/xterm.js` checkout at master `991857a1b` (the "6.1-beta line", 1,249 commits past the `6.0.0` tag):

- `packages/app` pins npm `@xterm/xterm` 5.5.0 plus fit 0.10, webgl 0.18, clipboard 0.1, image 0.8, unicode11 0.8, web-links 0.11, canvas 0.7.
- The app's custom addons (`lazyScrollback`, `screenFrame`, `statusBar`, `commandHistory`, `shellIntegration`, `osc777`, `localEcho`, `searchController`) mix public API (`terminal.parser`, `scrollToLine`, `onScroll`) with internal reach-ins through `(terminal as unknown as {_core})`: `_bufferService`, `coreService`, `coreMouseService`, `_inputHandler`, `buffer.lines` CircularList ops, `BufferLine.loadCell/setCell/combinedData`.
- Verified at master: CircularList `get/set/splice/push/length/maxLength`, `Buffer.lines`, `loadCell/setCell/combinedData`, `onScroll`, public `Terminal._core`, `_bufferService` (protected but runtime-accessible) all still exist with the same names. Two members moved: the internal viewport is `_viewport` (was `viewport`) and its `syncScrollArea()` is gone (replaced by `queueSync(ydisp?)`); `BufferLine.isWrapped` is getter-only with writes moved to a new public `Buffer.setWrapped(row, value)`. The canvas renderer and the `.xterm-scroll-area` DOM element no longer exist.
- The repo already vendors upstream code as submodules (`deps/monaco-editor`), with a Vite-plugin existence guard (`vite.config.ts` fails with a "run X first" message when the prebuilt monaco artifact is missing) — a pattern this change mirrors for xterm.
- `deps/xterm.js` core `package.json` declares `main: lib/xterm.js`, `module: lib/xterm.mjs`, `types: typings/xterm.d.ts`, no `exports` field; it is an npm-workspaces root whose `addons/*` build against the local core.

## Goals / Non-Goals

**Goals:**
- App compiles, runs, and passes its existing vitest/Playwright suites against a master-built engine pinned by submodule SHA.
- Custom-addon reach-ins either proven present on master or ported to the surviving/new API.
- Engine artifacts reproducible from a clean checkout with one documented build step.

**Non-Goals:**
- Adopting official `@xterm/addon-search` (user decision: keep the custom `searchController`).
- Adopting `addon-unicode-graphemes` (stay on unicode11 from the same build; graphemes switch is a follow-up).
- New v6 feature surfaces (`vtExtensions`/kitty keyboard, `registerApcHandler`, scrollbar theming, `onDimensionsChange`) beyond what the port requires.
- Any backend change (`vendor/vt100` is the PTY-side parser and untouched); no ui-kit change.

## Decisions

**D1: Build from `deps/xterm.js` master, not npm.** User decision. Alternatives: npm `6.0.0` (stable but lacks `Buffer.setWrapped`-era APIs screenFrame needs to move to, and freezes us out of patching) and npm `@6.1.0-beta` (same moving tree without patchability or the submodule we already have). Reproducibility comes from the submodule gitlink pin (`991857a1b`), not from a version range.

**D2: `file:` dependencies to prebuilt artifacts, not Vite aliases to `src/`.** `packages/app` depends on `file:../../deps/xterm.js` and `file:../../deps/xterm.js/addons/addon-*`; the submodule is built once (`npm ci && npm run build` at the root, which also builds workspace addons) and its `lib/` output plus `css/` and `typings/` are consumed as-is. Alternative considered: aliasing `@xterm/xterm` straight to `src/browser/public/Terminal.ts` and compiling inside Vite — faster edit-loop but forces xterm's baseUrl path style (`browser/…`, `common/…`) into both Vite and `tsc` path maps, and breaks type-check parity with what ships. The built-package route keeps every existing import specifier (`@xterm/xterm`, `@xterm/xterm/css/xterm.css`, addons) working unchanged.

**D3: Single engine instance by realpath convergence, guarded by dedupe.** Addons built inside the submodule import `@xterm/xterm`, which resolves through the workspace symlink to the same directory the app's `file:` core dependency links to, so bundlers see one copy. `resolve.dedupe: ["@xterm/xterm", "@xterm/addon-*"]` (Vite and vitest configs) guards against a second copy sneaking in via lockfile hoisting.

**D4: Fail-loud artifact guard mirroring monaco.** A `build:xterm` helper (npm script in `packages/app`) runs the submodule install/build; `vite.config.ts` gains a check next to the existing monaco guard that errors when `deps/xterm.js/lib/xterm.mjs` is missing, naming the script. Chosen over silently auto-building on `vite dev` (surprising 10-minute first run) and over committing built artifacts into the submodule checkout.

**D5: Renderer chain webgl → dom.** Delete the `CanvasAddon` import, the `canvas` member of `RendererType` (index.ts ~1371–1431), and the webgl-fallback-to-canvas branch; webgl init failure and `onContextLoss` both route to the DOM renderer. The app's only persisted renderer value is the `"webgl"` default (App.tsx:30), and no store contains `"canvas"`, so no user-state migration. Alternative: keep `"canvas"` in the union as a deprecated alias mapping to `"dom"` — rejected as dead code with zero real inputs.

**D6: Viewport port targets the new scrollable, verified empirically.** `getViewport()` (index.ts ~296) resolves `_core._viewport`; `lazyScrollback`'s `syncScrollArea(true)` (lazyScrollback.ts ~287) is retargeted to `queueSync()`-era behavior; the `.xterm-scroll-area` ResizeObserver (index.ts ~604) is retargeted to a stable v6 element (`.xterm-viewport` still exists in v6 css) or replaced by the existing onScroll/fit path if the observer turns out redundant after `fix-zone-resize-terminal-fit`. Exact call/element mapping is validated by running the lazyScrollback zone tests early, before the rest of the port lands; the API names above are the verified master surface.

**D7: `screenFrame` wrapped-state via `buffer.setWrapped(row, value)`.** The two writes at screenFrame.ts:255 and :352 move from `line.isWrapped = x` to the engine's row-level setter. Under ESM strict mode the old writes hit a getter-only property and throw at runtime even though the app's local `internals.ts` typing would compile, so this is mandatory, not elective.

**D8: custom `searchController` retained** (user decision). Verified surface it uses — `loadCell`, `getLine`, `scrollToLine`, `buffer.active.viewportY/baseY` — all exist on master. Cost accepted: our search must be re-verified on every future submodule bump while upstream's refactored search (with its new line cache) goes unused.

## Risks / Trade-offs

- [Master ≠ 6.0.0: more internals drift hides between the tag and HEAD (Terminal2-era renames, buffer recycling)] → Mitigation: every reach-in in `internals.ts` and the addons was name-checked against the checkout this change pins; the vitest addon suites run against the real built engine as the first acceptance gate, so drift surfaces in tests, not in users' sessions.
- [`queueSync()` has different timing semantics than `syncScrollArea()`, risking scroll jumps when history splices] → Mitigation: D6 sequences viewport work behind test verification; manual check of vim/htop alt-buffer and jump-to-bottom after lazy paging.
- [jsdom/vitest may not tolerate the new scrollable DOM (custom scrollbar elements)] → Mitigation: run suites immediately after the dependency swap; add minimal DOM shims per test rather than loosening assertions.
- [Two copies of the engine sneak in (workspace symlink vs `file:` link realpath mismatch)] → Mitigation: D3 dedupe entries in Vite and vitest; duplicate-class symptoms (addons failing `instanceof`, double `Terminal`) caught by the smoke run of every terminal feature.
- [DEC 2026 synchronized output changes visible refresh behavior for vim/htop] → Accepted as an improvement; called out in the QA checklist so reviewers don't file it as a regression.
- [Every clean build pays a one-time submodule npm ci + tsc] → Cache `deps/xterm.js/lib` keyed by submodule SHA in CI; guard message (D4) makes cold-start cost obvious.
- [Tracking master means future bumps are behavior changes, not just version bumps] → Submodule stays pinned; upgrades become deliberate submodule-bump changes validated by this change's test net.

## Migration Plan

1. Land dependency wiring + `build:xterm` + guard; typecheck fails on the known break points (canvas import, `isWrapped` writes, `syncScrollArea`) — expected, they are the task list.
2. Port code per D5–D7; run vitest suites; run Playwright zone-resize/fit + alt-buffer checks.
3. Rollback: revert the `packages/app` manifest hunk (npm pins for 5.5.0-era addons remain in history) and the code hunks; the submodule pointer itself stays at `991857a1b` for reuse by a retry.

## Open Questions

- Whether the `onScroll`-driven `scrollToBottom` debounce path (index.ts ~669) still needs the ResizeObserver at all after retargeting — resolve during D6 verification; either outcome is a one-line difference.
- Whether `.xterm-drop-overlay`/zmodem DOM assumptions collide with the new screen/viewport nesting — check in the same Playwright pass.
