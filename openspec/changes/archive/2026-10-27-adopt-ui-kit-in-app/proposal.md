# Proposal

## Why

The app (`packages/app`) and the design system (`packages/ui-kit`) have diverged: the kit now ships tokens, accessible primitives, an icon sprite, and composed file/git surfaces developed and verified in Storybook, while the app still runs React 18 with ~1,793 lines of hand-rolled SCSS, its own hex token set, its own theme attribute mechanism, and hand-rolled panels that duplicate what the kit already provides. The kit's README names this as the plan-of-record follow-up: consuming the kit in `packages/app` (React 19 + Tailwind 4 migration, the IA re-skin). Every new panel built off the kit widens the divergence; adopting it now ends dual maintenance of two token worlds and two component stacks.

## What Changes

- **Foundations (price of admission):**
  - Upgrade `packages/app` from React/ react-dom 18 to 19 and add `@ttyx/ui-kit` as a `file:` dependency, mirroring the kit's `tests/consumer-fixture` wiring exactly (single-sheet `@import`, `@source` scan, `@tailwindcss/vite`).
  - Replace the app's hand-written hex `--color-*` tokens with a bridge that aliases each to its kit semantic token, so every not-yet-ported panel restyles to the kit palette in one commit.
  - Switch the theme mechanism from the `data-theme` attribute to the kit's root theme class (`.dark`) with `oc-theme-switching` transition suppression, driven by the existing `theme.ts` store (which remains the source of truth, including system-preference selection).
  - Keep the xterm terminal palettes in `theme.ts` as concrete hex (xterm requires RGB values, not CSS variables); they are terminal runtime data, not chrome chrome.
- **Panel re-skin (full depth):**
  - Modal → kit `Dialog` + `useConfirmDialog`; `icons.tsx` and the four direct `lucide-react` importing files migrate to the kit `Icon` sprite (27 lucide names → Remixicon equivalents, `icons:generate`); `lucide-react` is removed.
  - Session and Info panels re-composed from kit primitives plus `PanelChrome`, `Toolbar`, `HoverActionRow`, `EmptyState`, `Skeleton`.
  - FileExplorerPanel → kit `FileView`/`FileTree` surfaces (app stores `TreeStore`/`WatchHub` remain the data source, feeding controlled props).
  - GitPanel → kit `GitView` (`GitChangesPanel`, `GitCommitBox`, state components), with `GitDiffViewer` injected as the diff pane child (the kit ships no diff renderer).
  - FileSearchPanel and the welcome screen restyle onto kit primitives and tokens.
  - Each ported panel's SCSS sheet is deleted in the same commit as its port — a panel is never styled by both worlds at once.
- **Residual SCSS, token-driven:** only chrome with no kit equivalent keeps SCSS — Lumino dock/tab chrome, the ActivityBar, and the xterm surface — reading kit tokens rather than hex.
- **E2E selector sweep:** convert class-based Playwright locators (`.session-item`, `.info-panel`, `.lucide-*`, …) to role/accessible-name locators as their panels port, so all 17 specs stay green across the re-skin.
- **Sequencing assumptions:** `support-light-dark-theme` lands its two remaining tasks (e2e + build checks against today's mechanism) before this change starts; `add-resource-monitor-panel` (0/13) is re-scoped separately to be born on the kit rather than born legacy. Neither is part of this change.

No user-facing feature is added or removed; externally observable behavior (panel registration, tree navigation, search, git actions, theming) is preserved, verified by the existing e2e suite.

## Capabilities

### New Capabilities
- `app-design-system`: The frontend app is built on the ttyx design system — kit dependency and pipeline wiring, kit-token-driven theming with the root theme-class mechanism, kit-composed panels and icon sprite, the SCSS retirement boundary, and the residual token-driven SCSS contract for kit-less chrome.

### Modified Capabilities
<!-- None: file-explorer, process-port-panel, and the in-flight application-theme
     requirements describe observable behavior this change preserves, not alters.
     The theme *mechanism* requirements live in app-design-system; which theme is
     selected stays with application-theme (support-light-dark-theme). -->

## Impact

- `packages/app/src/**` — every component directory (filesystem, git, info, modal, session, terminal chrome, welcome, activitybar), `style/index.scss`, `theme.ts`, `components/icons.tsx`.
- `packages/app/package.json` — React 19, `@ttyx/ui-kit` (`file:../ui-kit`), Tailwind 4 + `@tailwindcss/vite` added; `lucide-react` removed; `sass` retained for residual SCSS.
- `packages/app/vite.config.ts` — Tailwind plugin; consumer wiring mirrors `packages/ui-kit/tests/consumer-fixture`.
- `packages/app/e2e/**` — selector sweep across all 17 specs; no scenario behavior changes.
- Not affected: `packages/ui-kit` sources (consumed as-is; any kit gap found during porting — e.g. per-directory "load more" or per-node retry affordances — is composed app-side from kit parts, or raised as a separate kit change), the Rust backend, workspace file API.
- Existing OpenSpec specs (`file-explorer`, `process-port-panel`, `terminal-local-echo`, `workspace-file-api`, `ui-kit`) are implementation-agnostic and untouched; their e2e-observable scenarios are the acceptance bar for the ports.
