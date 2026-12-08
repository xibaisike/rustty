# Design

## Context

Motivation and evidence: see `proposal.md` — Why. Requirement-level behavior lives in the `ui-kit` delta.

Current state that shapes the approach:

- **Symbol links can't cover a specifier.** Monaco's Ctrl+hover underline is `goToDefinitionAtPosition`, which first calls `getWordAtPosition` (`.../model/tokens/tokenizationTextModelPart.js`) using the language's identifier word pattern. Inside `"./desktop"` the `.` and `/` are word separators, so no word spans the specifier and the decoration is removed. Changing the word pattern would distort selection, double-click, and every other word-based feature — not an option.
- **The server resolves import-path definitions but has no document links.** Verified live: `textDocument/definition` at the specifier returns a `LocationLink` to the target; the initialize capability list has `definitionProvider` but **no** `documentLinkProvider`. So the link source must be client-side and definition-backed.
- **Monaco's links contribution is present; the kit has no link provider.** `src/features/register.all.ts` imports `./links/register`; `languages.registerLinkProvider` is available. The links contribution renders hover-underlined links and opens them via `openerService.open(uri, { allowContributedOpeners: true, … })` (`.../contrib/links/browser/links.js:219`) — **not** via `openCodeEditor`, so link clicks do not automatically ride the editor opener added by `fix-lsp-definition-navigation`.
- **The navigation seam already exists.** `CodeEditor`'s editor opener handles same-file reveal and delegates foreign resources to `onOpenResource` (`code-editor.tsx:230-260`); the app implements that callback. Import-link clicks must reach this same seam, not a second navigation path.

## Goals / Non-Goals

**Goals:**

- Module specifiers render as hover-underlined, clickable links spanning the whole string, and activating one navigates exactly like a definition jump.
- The kit stays generic: detection + definition resolve + a click hook; no file/dock/workspace knowledge enters ui-kit.
- Active only while a binding is attached; unbound editors and non-import text unchanged.

**Non-Goals:**

- `require(…)`, dynamic `import(…)`, and non-relative/alias specifier resolution beyond what the server's definition answers (v1 covers static `import … from`, side-effect `import`, and `export … from`).
- Server `documentLink` support or any protocol/registry change; a general URL/link detector; peek-preview of foreign files.

## Decisions

### D1 — A definition-backed monaco link provider, not a word-pattern or server change

Register `runtime.languages.registerLinkProvider(languageId, …)` on bind (disposed on unbind), returning link ranges for module specifiers. Alternatives rejected: editing the language word pattern (breaks word-based features globally); waiting for server `documentLink` (the preset binaries don't advertise it); a parallel custom underline decoration (re-implements monaco's links contribution and its click/tooltip/accessibility handling).

### D2 — Detect specifiers in the model text, resolve each via definition

`provideLinks` scans the model for static import/export-from and side-effect-import specifiers and returns their ranges; each link's target is resolved by the existing `textDocument/definition` request at a position inside the specifier (the same request the providers already use). A specifier that resolves to no location yields no link. Detection is text-based in v1 (no AST dependency); resolve is lazy/debounced so hovering doesn't fire a request per keystroke. Alternative: LSP `documentSymbol`/semantic-token-driven detection — rejected for v1 as heavier and server-dependent.

### D3 — Route link clicks into the existing navigation seam (spike-first)

The spec pins the *behavior* (a link click navigates like a definition jump); the monaco mechanism is pinned by a short spike because the links contribution opens via `openerService.open`, not `openCodeEditor`. Candidates, in preference order:
1. Register a monaco opener for the target scheme that delegates to the same same-file/`onOpenResource` logic the editor opener uses, so `openerService.open` lands in the existing seam.
2. Have the link provider emit links whose activation invokes a kit-level handler bound to the editor, calling the identical same-file/`onOpenResource` code path.
Whichever the spike confirms, the click path MUST reuse the existing seam (no second navigation implementation) and honor the same source-editor scoping and disposal. The spike is task 1.1 and gates the provider wiring.

## Risks / Trade-offs

- [Text-based specifier detection misses or over-matches (comments, strings, multiline imports)] → v1 regex scoped to import/export statement shapes; unit tests pin the covered forms; false positives only add a link that resolves-or-not, never corrupt text.
- [Link click routing differs from the editor opener] → spike-first (D3); the requirement is mechanism-agnostic and the click path reuses the existing seam.
- [Resolve latency on hover] → lazy/debounced resolve; an unresolved specifier simply shows no link until resolved.
- [Stacked archive ordering] → delta carries MUST-archive-after `add-lsp-editor-integration` and `fix-lsp-definition-navigation`.

## Migration Plan

Purely additive client change; no server/config/data migration. Deploy is a frontend rebuild. Rollback: dispose/skip the link provider registration (editors return to today's no-import-link behavior); no persisted state.

## Open Questions

- Exact monaco click-routing mechanism (opener registration vs kit-level link handler) — resolved by the spike in task 1.1 before provider wiring; does not change the spec or the task breakdown.