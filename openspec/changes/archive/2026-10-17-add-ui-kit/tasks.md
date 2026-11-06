# Tasks

## 1. Package scaffolding

- [x] 1.1 Create `packages/ui-kit/` skeleton: `package.json` (name `@ttyx/ui-kit`, `private`, `type: module`, `exports` exposing the `./src` entry + `./styles.css`, peerDeps `react@19`, `react-dom@19`, `tailwindcss@4`), `tsconfig.json`, `src/index.ts` stub — verify `npm install` succeeds inside `packages/ui-kit`
- [x] 1.2 Add dev dependencies for the local harness (react 19, react-dom 19, tailwindcss 4, tw-animate-css, vite, typescript, vitest, @testing-library/react, @testing-library/jest-dom, jsdom, @base-ui/react, clsx, tailwind-merge, class-variance-authority, cmdk, sonner, remixicon) — verify `npm run typecheck` (tsc) passes on the stub
- [x] 1.3 Add vitest config and `test` script with a smoke test — verify `npm test` passes

## 2. Foundations: tokens, typography, seams

- [x] 2.1 Port `design-system.css` into `src/styles/tokens.css` (OKLCH light/dark token sets, surface/interactive/status/primary layers, glass tiers, `oc-raised`/`oc-raised-button` elevation, scrollbar + selection tokens, body scroll-lock base) with provenance header — verify token contract test passes: required tokens defined in `:root` and `.dark`, no hardcoded hex outside token blocks
- [x] 2.2 Port `typography.css` into `src/styles/typography.css` (semantic roles with `round()`ed line-heights) — verify contract test: each role class references its size token and a pixel-rounded line-height
- [x] 2.3 Add `src/lib/utils.ts` (`cn` = clsx + tailwind-merge) and `src/i18n.tsx` (`UiKitProvider` with English defaults, override map, RTL flag) — verify unit tests for class-merge conflict resolution, default strings, overrides, and RTL propagation
- [x] 2.4 Add motion + RTL utilities to the style entry (`oc-ui-start`, `oc-actions-mask`, `oc-ref-tint`, `oc-theme-switching` suppression, button user-select rule) and compose `src/styles.css` importing tokens/typography/utilities — verify contract test: utilities defined; import order valid for Tailwind 4

## 3. Icon system

- [x] 3.1 Port `scripts/generate-icon-sprite.mjs` as plain Node ESM (scans kit sources for icon names, resolves Remixicon glyphs, keeps the custom-glyph registry, warns on unresolvable names) — verify `node scripts/generate-icon-sprite.mjs` regenerates `src/icon/sprite.ts`
- [x] 3.2 Port `src/icon/Icon.tsx` + `src/icon/icons.ts` (inject-once sprite, late-symbol injection, type-safe `IconName`) with provenance header — verify unit test: sprite injected exactly once on first mount; type fixture proves unknown names fail `tsc`
- [x] 3.3 Enumerate the icons the kit's primitives need, run the generator, commit the lean sprite — verify generator exits warning-free and sprite contains only used glyphs (test)

## 4. Primitives (port each with provenance header + tests)

- [x] 4.1 `slot`, `skeleton`, `card` — verify vitest render/class-merge tests pass (`text` dropped from v1: its animated variants pull in `motion/react`, which is not a kit dependency — see design.md Decision 3)
- [x] 4.2 `button` (variants incl. tinted TINT_* derivations, sizes, `asChild`) — verify ported button tests pass (variants, disabled, keyboard activation)
- [x] 4.3 `input`, `textarea` (strings via `UiKitProvider`), `checkbox`, `radio`, `switch` — verify tests incl. keyboard/focus behavior (needs `ScrollableOverlay`/`ScrollShadow`/`useScrollShadow` + `lib/layout-animation.ts`, ported here because textarea consumes them)
- [x] 4.4 `number-input` (device check inlined per design seam) — verify ported number-input tests pass
- [x] 4.5 `dialog` + `confirm-dialog` (close/cancel strings via provider) — verify tests incl. focus trap and Escape dismissal
- [x] 4.6 `tooltip` (glass redraw guard), `dropdown-menu`, `context-menu` — verify tests incl. keyboard navigation inheritance. Shared modules `glass-redraw-guard.tsx`, `dropdown-navigation.ts` (IME check inlined) and `dropdown-menu.styles.ts` land here as internal kit files; `dropdown-menu`'s `shortcutRegistry` use takes the same optional-prop seam as `select`
- [x] 4.7 `select` (shortcut-registry seam as optional render prop) + `ScrollableOverlay` — verify select tests pass. `dropdown-trigger.ts` (`dropdownTriggerVariants`) lands here; `ScrollableOverlay` ports the `useScrollShadow` branch with native overflow — store-coupled `OverlayScrollbar` stays excluded (design.md Decision 3) and was ported with 4.3 because textarea consumes it
- [x] 4.8 `command` (cmdk wrapper) — verify render/filter behavior tests pass
- [x] 4.9 `sonner`/`toast` wrappers — verify toast unit test passes (direction seam reads `useUiKitDirection()`; harness shims ResizeObserver/scrollIntoView for cmdk + jsdom)
- [x] 4.10 `collapsible`, `ScrollShadow` (+`useScrollShadow`), `ErrorBoundary` — verify tests pass
- [x] 4.11 Complete `src/index.ts` public entry (primitives, provider, icon, cn) — verify a consumer-side `tsc` fixture importing the entry type-checks

## 5. Surface exemplars
- [x] 5.1 `HoverActionRow` using `oc-actions-mask` (actions fade over trailing content, zero layout shift) — verify DOM contract test: mask utility applied, geometry classes stable on hover state
- [x] 5.2 `PanelChrome` (fixed header label + actions slot + internally scrolling region) and `Toolbar` — verify tests: header does not scroll, content region scrolls
- [x] 5.3 `EmptyState` (icon + title + description + optional action) — verify render test passes

## 6. Storybook workbench

- [x] 6.1 Initialize `@storybook/react-vite` in the kit with Tailwind 4 and the kit style entry wired into preview — verify `npm run storybook` boots and `npm run build-storybook` succeeds
- [x] 6.2 Add the light/dark toolbar toggle flipping `.dark` on the preview root — verify toggle restyles stories without reload (manual check documented in README; config covered by build success)
- [x] 6.3 Foundations stories: Colors, Typography, Elevation, Motion, Glass, Icons — verify build-storybook includes them
- [x] 6.4 Primitive stories: one story file per shipped primitive covering documented variants/sizes — verify the coverage check script (index exports ↔ story files) passes (`npm run storybook:coverage`)
- [x] 6.5 Surface exemplar stories — verify build-storybook includes them

## 7. Documentation and integration checks

- [x] 7.1 Write `packages/ui-kit/README.md`: consumer contract (`file:` usage, Tailwind 4 `@source` requirement, `.dark` theming, `UiKitProvider`, icon regeneration workflow) — verify every documented command runs as written
- [x] 7.2 Add `tests/consumer-fixture/`: a minimal Vite + Tailwind 4 app depending on the kit via `file:` that imports a primitive and the style entry — verify its build emits CSS containing kit tokens, `oc-raised`, and primitive classes (spec: Consumer Integration Contract) — `npm run test:consumer` runs the build assertion and the peer-mismatch assertion
- [x] 7.3 Add a provenance sweep (script or test asserting every ported file carries a `derived from:` header with source path) — verify sweep passes
- [x] 7.4 Final gate: `npm run typecheck`, full `npm test`, `build-storybook`, and `openspec validate add-ui-kit` all pass
