# ADR-002: Lucide as canonical icon library

**Status**: Accepted
**Date**: 2026-06-21
**Deciders**: Frontend team

## Context

The ttyd frontend initially used hand-drawn inline SVGs for its three UI icons:

| Location | Icon | SVG path excerpt |
|----------|------|-----------------|
| `session/index.tsx` (Activity Bar) | Sessions (3-bar list) | `M3 3h18v4H3V3z…` |
| `terminal/Navigator.tsx` | SessionStart (person silhouette) | `M12 12c2.21 0 4-1.79…` |
| `terminal/Navigator.tsx` | UserPromptSubmit (chat bubble) | `M20 2H4c-1.1 0-2 .9…` |

As more sidebar panels and UI features are added, maintaining hand-drawn SVGs becomes unsustainable:

- No consistent stroke width, sizing, or visual weight across icons.
- Each new icon requires manual SVG authoring or copy-pasting.
- Accessibility attributes (`aria-hidden`, `role`) must be hand-managed.
- No shared theming mechanism (stroke colour, sizing props).

## Decision

Adopt **[Lucide](https://lucide.dev/)** (via the `lucide-react` package) as the canonical icon library.

### Implementation

All UI icons are re-exported from a single module: `src/components/icons.tsx`.

```
lucide-react  →  src/components/icons.tsx  →  consumers
```

Consumers import named icon components (`SessionsIcon`, `SessionStartIcon`, `UserPromptIcon`) from `icons.tsx` — never from `lucide-react` directly. This keeps icon usage auditable, ensures consistent default sizes, and provides a single point of change if the library is ever replaced.

### Icon mapping

| Semantic name | Lucide component | Default size | Consumer |
|--------------|-----------------|-------------|----------|
| `SessionsIcon` | `List` | 24 px | Activity Bar sidebar panel |
| `SessionStartIcon` | `User` | 14 px | Navigator session-start marker |
| `UserPromptIcon` | `MessageSquare` | 14 px | Navigator user-prompt marker |

### Scope exclusion

Decorative illustrations (e.g. the `WelcomePage` terminal animation SVG) are **not** icons and remain as inline SVGs in their respective components.

## Alternatives Considered

### 1. Heroicons (Tailwind Labs)

Rejected because:
- Tightly associated with the Tailwind ecosystem; the project does not use Tailwind.
- Outline style is visually lighter than desired for a terminal-focused UI.
- Larger per-icon bundle footprint without the aggressive tree-shaking Lucide provides.

### 2. React Icons (multi-library aggregator)

Rejected because:
- Pulls in multiple icon set dependencies; heavy `node_modules` footprint.
- Inconsistent visual style across icon sets (stroke vs fill, varying viewBox sizes).
- No tree-shaking guarantee — full icon sets may be bundled.

### 3. Phosphor Icons

Rejected because:
- Smaller community and ecosystem than Lucide.
- Fewer available icons for future needs.

### 4. Continue with inline SVGs

Rejected because:
- Does not solve the consistency, maintenance, or accessibility problems listed above.
- Each new icon requires manual SVG authoring.

## Consequences

### Positive

- **Consistent visual style**: All icons share the same stroke width (2 px), corner style (round), and sizing mechanism.
- **Tree-shakeable**: Vite/Rollup eliminates unused icons at build time — only imported icons ship.
- **Accessible by default**: Lucide icons include `aria-hidden="true"` automatically.
- **Easy to extend**: Adding a new icon is a one-line import + re-export in `icons.tsx`.
- **Well-maintained**: Lucide has active development, 1500+ icons, and first-class React support.

### Negative

- **Additional dependency**: `lucide-react` adds a runtime dependency (~31 MB on disk, but tree-shaken to <5 KB in the production bundle for 3 icons).
- **Migration cost for existing icons**: The 3 original inline SVGs must be replaced (done in this change).

### Neutral

- Icons use stroke-based rendering (Lucide's style) rather than the fill-based style of the original inline SVGs. This is a visual change but aligns with modern UI conventions.

---

*Supersedes the "inline SVG or an icon library" assumption in the Activity Bar spec (Assumption 4).*
