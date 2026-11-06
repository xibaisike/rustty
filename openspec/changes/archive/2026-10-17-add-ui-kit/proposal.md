# Proposal

## Why

ttyx's web UI (`packages/app`) is hand-rolled SCSS with per-component hex palettes: every new panel re-derives colors, elevation, motion, and type from scratch, so visual quality is re-invented (and re-litigated) on each change. OpenChamber (`/home/xibai/openchamber`) has a mature, proven design system — warm OKLCH tokens, a physical elevation/motion grammar, headless-based primitives — that we want as ttyx's material, but `@openchamber/ui` is a private *app* (workspace deps, React 19/Tailwind 4, `@/` aliases) that cannot be consumed as a package. The durable answer is a ttyx-owned design-system package extracted from OpenChamber's core, with Storybook as its development workbench and visual contract.

## What Changes

- Add `packages/ui-kit` (`@ttyx/ui-kit`, private, source-shipped): the design system foundation, extracted and adapted from OpenChamber's design core
- **Tokens**: OKLCH warm light/dark themes, surface/interactive/status semantic tokens, glass tokens, elevation system (`oc-raised`, `oc-glass`), motion utilities (150ms color-only transitions, theme-switch suppression), RTL-aware utilities, semantic typography scale — adapted from OpenChamber's `design-system.css` / `typography.css`
- **Primitives** (~20) mirroring OpenChamber's component APIs, built on `@base-ui/react` + `class-variance-authority`: button, card, checkbox, collapsible, command (cmdk), context-menu, dialog, confirm-dialog, dropdown-menu, input, number-input, radio, select, skeleton, slot, sonner/toast, switch, textarea, tooltip, ScrollShadow, ScrollableOverlay, ErrorBoundary
- **Icon system**: single injected SVG sprite rendered from Remixicon glyphs, type-safe `IconName`s, and the `generate-icon-sprite` script that scans kit sources and regenerates a lean sprite (not a verbatim copy of OpenChamber's ~282-symbol sprite)
- **Seams** replacing OpenChamber's app couplings: `UiKitProvider` (i18n strings with English defaults, RTL flag), device check inlined, shortcut-registry coupling dropped, store-coupled `OverlayScrollbar` excluded from v1
- **Surfaces v1** (kit-level exemplars, following OpenChamber's visual grammar): PanelChrome, Toolbar, HoverActionRow, EmptyState
- **Storybook** (`@storybook/react-vite`): Foundations (colors, typography, elevation, motion, glass, icons), Primitives, and Surfaces story groups, with a light/dark theme toggle driving the `.dark` class
- **Tests**: vitest port of OpenChamber's primitive tests (button, checkbox, number-input, etc.) for behavioral parity
- Provenance headers on ported files (source path + upstream commit) so future re-sync with OpenChamber stays auditable
- **Out of scope**: any change to `packages/app` or the Rust server in this change. Consuming the kit — React 19 + Tailwind 4 migration, IA adoption (header, sessions nav sidebar, right context rail, ⌘K palette), and the per-surface re-skin — is a separate follow-up change. The two explored targets (material re-skin and IA anatomy map) are recorded in design.md as its input.

## Capabilities

### New Capabilities

- `ui-kit`: the design system foundation available to ttyx frontends — warm OKLCH themes as computed tokens, elevation/motion/typography grammar, headless-based primitives with OpenChamber-compatible APIs, a type-safe SVG sprite icon system, kit-level surface exemplars, and the Storybook workbench that develops and verifies them in light and dark themes.

### Modified Capabilities

(none — existing app feature specs are untouched; no `packages/app` behavior changes in this change)

## Impact

- **New code**: `packages/ui-kit/` — package manifest (`@ttyx/ui-kit`, `private`, peer deps `react@19`, `react-dom@19`, `tailwindcss@4`), `src/` (styles, lib, i18n, icon, components, surfaces, index), `stories/`, `.storybook/`, `scripts/generate-icon-sprite.mjs`, vitest config and tests
- **Existing code**: no modifications to `packages/app`, `src/` (Rust server), or any existing spec
- **Build/deploy**: none — the kit is a build-time dependency of future frontend work; `ttyd` serving is unchanged
- **New dependencies** (dev/peer, npm): `@base-ui/react`, `clsx`, `tailwind-merge`, `class-variance-authority`, `tw-animate-css`, `cmdk`, `sonner`, `remixicon` (dev, sprite generation), `@storybook/react-vite` + Storybook addons, `vitest`, `tailwindcss@4`, `react@19` / `react-dom@19`
- **Consumers' forward requirements** (documented, not enforced here): React 19, Tailwind 4 build, `.dark` class theming on the root element
