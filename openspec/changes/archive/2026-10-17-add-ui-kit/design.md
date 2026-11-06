# Design

## Context

ttyx's frontend (`packages/app`, standalone npm project — the repo has no root package.json) is React 18 + Vite 6 + hand-rolled SCSS (~20 hardcoded hex tokens in `src/style/index.scss`), xterm.js + Lumino dock, no component library. Motivation and target: see proposal.md — "Why".

The design source, OpenChamber (`/home/xibai/openchamber/packages/ui`), cannot be consumed directly: it is a private app (`"main": "src/main.tsx"`), depends on `@openchamber/sdk: workspace:*` (unresolvable by npm outside its bun monorepo), carries ~90 app-level dependencies, and imports through its own `@/` alias. Verified extraction analysis: its `components/ui/` primitives depend on a shallow, portable cone — React, `@base-ui/react`, `cn` (`clsx` + `tailwind-merge`), `class-variance-authority`, a self-contained SVG sprite icon system, and two token stylesheets — with a handful of app-level widgets (CommandPalette, ProviderLogo, OpenCodeStatusDialog, sortable-tabs-strip, etc.) squatting in the same directory that must be excluded.

Exploration produced two visual contracts, recorded here as targets:
- **Material contract** (this change): ttyx's current chrome re-materialed in kit tokens — warm OKLCH themes, raised/tinted pills, hover-revealed row actions, semantic type scale, quiet chrome. Storybook stories implement this contract.
- **IA anatomy map** (follow-up change, input only): A header (new: home / new-tab / ⌘K / connection status), B sessions nav sidebar (resizable, peek-on-hover), C terminal center (Lumino dock kept, re-skinned), D right context rail (registries upgraded with `availability` / `defaultWidth` / dnd sort), E bottom dock (skipped), F ⌘K palette, G slim status bar (kept, ttyx-specific).

## Goals / Non-Goals

**Goals:**
- A standalone, consumable `@ttyx/ui-kit` package under `packages/ui-kit` that any ttyx frontend can depend on via `file:../ui-kit`
- High-fidelity port of OpenChamber's design material: tokens, elevation/motion grammar, primitive behavior and APIs, icon workflow
- Storybook as the development harness and living visual contract (light + dark), independent of `packages/app`
- Zero modification of existing code (`packages/app`, Rust server, existing specs)
- Auditable provenance for future re-sync with OpenChamber

**Non-Goals:**
- Consuming the kit in `packages/app` (React 19 / Tailwind 4 migration, IA re-skin) — follow-up change, guided by the IA anatomy map above
- Publishing the package to a registry (local `file:` consumption is sufficient; revisit if a third consumer appears)
- Porting OpenChamber's runtime-coupled surfaces (their Files/Git/Terminal views), the ghostty WASM terminal stack, or the store-coupled `OverlayScrollbar`
- A built `dist/` artifact (source-shipped instead — see Decisions)
- The zone/MovablePane split model; Lumino stays the split engine for the foreseeable future

## Decisions

### 1. Kit lives in ttyx: `packages/ui-kit`, name `@ttyx/ui-kit`, private
Extraction target chosen by direction: the kit is ttyx-owned, OpenChamber remains the design north star only. Alternatives considered: (a) extract `packages/ui-kit` inside the openchamber monorepo with openchamber dogfooding it — best drift control, but restructures another product for ttyx's benefit; rejected by user direction. (b) Vendored subtree without a package boundary — drift and import chaos; rejected. (c) registry publish — ceremony without a second external consumer; deferred.

### 2. Source-shipped package, no build step
`package.json` `exports` point at `src/` (TypeScript/TSX + a `styles.css` entry); the consumer's Vite + Tailwind 4 compiles it. `react`, `react-dom`, `tailwindcss` are peer dependencies; under an npm `file:` symlink the kit resolves them from the consumer — no React duplication, instant DX, and the kit's classes are picked up by the consumer's Tailwind scan (documented `@source` requirement). Alternative — a vite library build to `dist/` — adds a build/watch pipeline to every edit and buys nothing until publishing exists; deferred behind a `build` script stub.

### 3. Extraction boundary: verified clean primitives only, with four named seams
Port list (behavior + API mirror of OpenChamber): button, card, checkbox, collapsible, command (cmdk), context-menu, dialog, confirm-dialog, dropdown-menu, input, number-input, radio, select, skeleton, slot, sonner/toast, switch, textarea, tooltip, ScrollShadow, ScrollableOverlay, ErrorBoundary. Seams where the originals touch app code:
- `@/lib/i18n` (dialog, textarea, number-input) → `UiKitProvider` with English defaults, optional string overrides, and an RTL flag
- `@/lib/device` (`useDeviceInfo` in number-input) → inlined UA check
- `@/lib/shortcuts` registry (select **and dropdown-menu**) → optional render prop, no registry
- `useUIStore` (OverlayScrollbar) → component excluded from v1; `ScrollableOverlay` therefore ports the `useScrollShadow` branch with native overflow, and the overlay-scrollbar branch becomes a follow-up task when a consumer needs forced-visible scrollbars
- `@/lib/clipboard` (ErrorBoundary copy button) → inlined `copyTextToClipboard` helper in `src/lib/clipboard.ts`
- `@/lib/ime` (dropdown-navigation's composition guard) → inlined IME check

Internal shared modules the port cone needs, folded into the tasks that consume them: `glass-redraw-guard` (tooltip/dropdown-menu/context-menu/select), `dropdown-navigation` + `dropdown-menu.styles` (dropdown-menu/context-menu/select), `dropdown-trigger` variants (select), `useScrollShadow` (ScrollShadow/ScrollableOverlay/textarea). `text` is excluded from v1: its animated variants import `motion/react`, a runtime dependency the proposal never scoped, and nothing else in the port list needs it.

Every ported file carries a provenance header (`derived from: openchamber/packages/ui/<path> @ <commit>`) so re-sync stays auditable. Alternative — copying all of `components/ui/` and fixing imports reactively — was rejected: the impostor widgets drag in stores, the opencode client, and the SDK, exactly the couplings that make direct consumption impossible.

### 4. Tokens as computed CSS, `.dark`-class theming, Tailwind 4 utilities
Port and adapt `design-system.css` + `typography.css`: OKLCH warm light/dark themes; semantic layers (`surface-*`, `interactive-*`, `status-*`, `primary-base`/`primary-text`); glass tokens tiered by surface kind; `oc-raised` hairline+shadow elevation; 150ms color-only motion with `oc-theme-switching` suppression; RTL-aware utilities (`oc-ui-start`, `oc-actions-mask`); semantic type scale with pixel-rounded line-heights. Theme = `@custom-variant dark (&:is(.dark *))` — the kit toggles nothing itself; the consuming app owns the class (aligns with the in-flight `support-light-dark-theme` change without touching it). Tint derivation stays as `color-mix()` arithmetic over base tokens — retuning means editing inputs, never hunting hexes.

### 5. Icon system: port the generator, not the sprite
`scripts/generate-icon-sprite.mjs` (adapted to plain Node ESM — OpenChamber runs it under bun) scans kit sources for `IconName` usages and regenerates a lean `sprite.ts` from `remixicon` glyphs (dev dependency) plus explicitly registered custom glyphs (shared 24×24 viewBox, `currentColor`). Keeps OpenChamber's "write `<Icon name="…">`, run script, get type-safety" workflow without inheriting its ~282-symbol bulk.

### 6. Surfaces v1 are exemplars built *from* kit primitives
PanelChrome (header label + hover actions slot + scroll area), Toolbar, HoverActionRow (`oc-actions-mask` fade + reveal), EmptyState — small compositions that prove tokens+primitives compose, and become the reference implementations for the follow-up app re-skin. They deliberately do **not** copy OpenChamber's runtime-coupled surfaces (Files/Git/Terminal views); the IA anatomy map defines which app surfaces get rebuilt later, using these exemplars plus OpenChamber's sidebar/tabs/files/git components as visual references.

### 7. Storybook is the workbench: Foundations → Primitives → Surfaces
`@storybook/react-vite` with Tailwind 4 wired in; a toolbar theme toggle flips `.dark` on the preview root. Story groups: Foundations (Colors, Typography, Elevation, Motion, Glass, Icons), Primitives (one story file per component, all variants/sizes/states), Surfaces. Nothing in Storybook imports `packages/app`, so kit development never blocks on the app's React 18 baseline.

### 8. Tests: behavioral parity by porting OpenChamber's primitive tests
vitest + @testing-library; port the upstream primitive tests that exist (button, checkbox, number-input, sonner, etc.) alongside their components, adapted for the seams. This is the parity guarantee behind "components follow openchamber" — APIs and interaction behavior stay honest over time, not just at extraction.

### 9. No root npm workspace introduced
`packages/app` is standalone; the kit matches that pattern (own lockfile, own scripts). `packages/app` will consume it via `file:../ui-kit` in the follow-up change. Alternative — adding a root `package.json` with npm workspaces — centralizes installs but restructures every existing package's install story for no current benefit; rejected for now.

## Risks / Trade-offs

- Upstream drift: OpenChamber's design evolves while the kit is a snapshot → provenance headers per file make diffs auditable; periodic manual re-sync is an accepted cost of keeping the kit ttyx-owned (decision maker: user direction over dogfooding).
- Consumer without Tailwind 4 gets silently unstyled primitives (`@utility` classes never generate) → README contract (`tailwindcss@4` + `@source` covering the kit), Storybook smoke-verifies the full class set, and the follow-up app change adds Tailwind 4 before importing anything.
- `file:` + peer-dep resolution subtleties (npm symlink caching, duplicate `tailwindcss` if versions diverge) → pin matching majors across kit devDeps and the future consumer; keep the kit peer range permissive (`>=19`, `^4`).
- Over-copying app-coupled widgets by habit during extraction → the port list and seam table in Decision 3 are the review checklist; any additional import from `@/stores`, `@/contexts`, `@openchamber/sdk`, or `@opencode/client` fails review.
- `cmdk` / `sonner` add two runtime deps the app never had → both are small, standard, and enable the future ⌘K palette from the IA map; accepted.
- Sprite script drift (kit script vs upstream script) → it is small and self-contained; divergence is tolerable, provenance header notes the origin.
- A11y regressions relative to `@base-ui/react` defaults if restyling overrides behavior props → primitives keep headless behavior untouched (class-only wrappers, as upstream); ported tests include keyboard/focus behavior.

## Migration Plan

No existing code is modified, so there is nothing to migrate and nothing to roll back beyond deleting `packages/ui-kit/`. Adoption sequence (owned by the follow-up change, recorded for continuity):

1. `packages/app`: React 18 → 19, add Tailwind 4, add `file:../ui-kit` dependency, toggle `.dark` from its existing theme module (completing `support-light-dark-theme` on kit tokens)
2. Re-skin shell chrome in the IA map's order: header → sessions nav sidebar → context rail (registry descriptor upgrade) → dock tabs/chrome → dialogs/toasts/palette
3. Per-surface rebuilds (files, git, info) follow, using kit surfaces as exemplars and OpenChamber's corresponding views as visual references

Rollback of the kit itself: remove `packages/ui-kit/` and the `file:` dependency; no other footprint exists.

## Open Questions

- Exact v1 surface exemplar set beyond the four named (e.g., a `StatusBar` exemplar vs leaving status chrome to the app) — safe to decide per-story during implementation
- Storybook addon set (`a11y`, `interactions`/vitest plugin) — additive, decided while wiring `.storybook/`
- Kit versioning scheme if a registry publish ever happens — deferred until a second external consumer exists
