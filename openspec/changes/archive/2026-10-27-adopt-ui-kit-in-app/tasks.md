# Tasks

## 1. React 19 foundations

- [x] 1.1 Bump `react`, `react-dom`, `@types/react`, `@types/react-dom` to 19 in `packages/app/package.json` and run `npm install`; verify `npm run typecheck` passes and `npm ls react` resolves a single 19.x copy
- [x] 1.2 Run the existing suite under React 19; verify `npm test` (vitest), `npm run build`, and `npm run test:ui -- e2e/shell.spec.ts` all pass before any kit work begins

## 2. Kit consumer wiring

- [x] 2.1 Add `"@ttyx/ui-kit": "file:../ui-kit"` to `packages/app/package.json`, add `@tailwindcss/vite` to `vite.config.ts`, and in the app's root stylesheet `@import "@ttyx/ui-kit/styles.css"` plus `@source "../node_modules/@ttyx/ui-kit/src"`, mirroring `packages/ui-kit/tests/consumer-fixture` exactly; verify `npm run build` succeeds and the emitted CSS in `dist/` contains kit token definitions and kit utility classes
- [x] 2.2 Document the dependency and scan requirement briefly in `packages/app/README.md` (kit as `file:` dep, the `@source` line, the theme-class ownership); verify the documented install and build steps run as written
- [x] 2.3 Visual smoke gate: temporarily render a kit `Button` (dev-only probe) and confirm it renders with kit styling in both light and dark, then remove the probe; this guards the kit's silent-unstyled failure mode before any port starts

## 3. Theme mechanism and token bridge

- [x] 3.1 Add a root-class driver subscribing to the `theme.ts` store that toggles the kit's dark class on the root element and applies `oc-theme-switching` for one frame during swaps; add a unit test for the driver and verify `npm test` passes with theme switching intact (system-preference selection unchanged)
- [x] 3.2 Replace the hand-written `--color-*` hex block with aliases to kit tokens per the design's D4 mapping, delete the `[data-theme="light"]` block and `data-theme` attribute usage, and update any unit/e2e references to `data-theme`; verify `npm run test:ui -- e2e/activity-bar.spec.ts e2e/shell.spec.ts` pass and residual SCSS panels render legibly from the bridged tokens
- [x] 3.3 Audit chrome colors: verify a repo grep over `packages/app/src` finds no hardcoded chrome color values outside `theme.ts`'s terminal palettes

## 4. First port: Modal → Dialog

- [x] 4.1 Replace the hand-rolled `Modal` with kit `Dialog` and `useConfirmDialog` at all call sites, delete `modal.scss` and the `components/modal` module, and update its unit tests; verify `npm test` and `npm run typecheck` pass and any e2e specs touching modals stay green

## 5. Icon system

- [x] 5.1 Route the four direct `lucide-react` imports (`FileExplorerPanel`, `FileSearchPanel`, `GitPanel`, `GitDiffViewer`) through the canonical `icons.tsx` module; verify `npm run typecheck` and `npm test` pass with no behavior change
- [x] 5.2 Swap `icons.tsx` internals to the kit `Icon` sprite (mapping the 27 lucide names to Remixicon equivalents, side-by-side check in dev for the ambiguous ones), run the kit's `npm run icons:generate`, remove `lucide-react` from `package.json`, and update e2e locators that targeted lucide classes (e.g. `.lucide-folder` in `e2e/file-explorer.spec.ts`); verify `npm run test:ui -- e2e/file-explorer.spec.ts e2e/git-manager.spec.ts` pass

## 6. Sessions panel port

- [x] 6.1 Re-compose `SessionListPanel`/`SessionList` from `PanelChrome`, `Toolbar`, and kit primitives, delete `session.scss`, and convert `e2e/session.spec.ts` locators (`.session-item`, `.session-sidebar`) to roles/accessible names; verify `npm test`, and `npm run test:ui -- e2e/session.spec.ts` pass (split into list/detail sub-steps if the 465-line sheet demands it)

## 7. Info panel port

- [x] 7.1 Re-compose `InfoPanel` and its sections (processes, ports, snapshots) from `PanelChrome`, `Toolbar`, `HoverActionRow`, `EmptyState`, and `Skeleton`, delete `info.scss`, and convert `e2e/process-port-panel.spec.ts` locators (`.info-panel`) to roles; verify the section unit tests and `npm run test:ui -- e2e/process-port-panel.spec.ts` pass

## 8. Git surface swap

- [x] 8.1 Write a pure adapter from `GitQueryStore` status data to the kit's `GitChange[]`/repository-state shapes with unit tests; verify `npm test` covers staged/unstaged/conflicted/untracked mappings
- [x] 8.2 Compose the git panel's Changes tab from `GitChangesPanel` with the `Git*State` frames (per design D9: dock diff and tabs stay, no commit box), restyle the tab strip/branches/stashes and `GitDiffViewer` on kit primitives and utilities, delete `git.scss`, and update `e2e/git-manager.spec.ts`/`e2e/git-responsive.spec.ts` to the grouped-tree semantics; verify those specs and the git unit tests pass

## 9. File explorer surface swap

- [x] 9.1 Implement sentinel-row composition per design D6 — a `load-more` row for cursor-paginated directories and an inline error row with retry for failed loads, expressed as `other`-typed nodes intercepted in the app's activate/action callbacks — with unit tests for sentinel creation and interception; verify `npm test` passes (escalation path if strained: separate kit change, not this one)
- [x] 9.2 Compose the explorer from `FileView`/`FileTree` with `TreeStore`/`WatchHub` feeding controlled props (`nodes`, `expandedPaths`, `pendingPaths`, `onRequestChildren`, `rowActions`), delete `filesystem.scss`, and update `e2e/file-explorer.spec.ts`; verify every file-explorer scenario passes, including load-more with a continuation cursor, inline error + retry without discarding loaded directories, and collapse-preserves-cache

## 10. Remaining panels and selector audit

- [x] 10.1 Restyle `FileSearchPanel` onto kit primitives and tokens with behavior unchanged; verify the search scenarios in `e2e/file-explorer.spec.ts` pass (debounce, scope, filters, pagination, open-in-editor)
- [x] 10.2 Restyle the welcome screen onto kit tokens/primitives (decorative illustration decision per design open question); verify `npm run build` and a visual check in both themes
- [x] 10.3 E2E audit: sweep every remaining class-based locator that targets ported DOM (`.lm-*`/`.xterm-*` on unported DOM stay); verify a repo grep finds none left and the full `npm run test:ui` suite passes across all 17 specs

## 11. Integration gates

- [x] 11.1 Final gates: run `npm run typecheck`, `npm test`, `npm run build`, and the full `npm run test:ui`; verify all pass plus a manual light/dark toggle and narrow-viewport pass on the dev server with no unstyled chrome, no mid-swap cross-fade, and no leftover legacy sheet for any ported panel

## Workflow follow-up

- Precondition: `support-light-dark-theme`'s two remaining tasks (4.2 e2e extension, 4.3 typecheck/build) complete and archive before track A starts, per the proposal's sequencing assumption.
- Follow-up change: re-scope `add-resource-monitor-panel` (0/13) to build on the kit rather than legacy SCSS.
- Archive this change after the review requirements are satisfied; verify the archived `app-design-system` spec.
