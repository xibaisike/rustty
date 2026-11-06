# Proposal

## Why

The kit's four v1 exemplars (`PanelChrome`, `Toolbar`, `HoverActionRow`, `EmptyState`) prove tokens and primitives compose, but they are too small to be the reference implementations the `packages/app` re-skin needs: the two surfaces the app actually has to rebuild — the file browser and the Git panel — are exactly the ones `add-ui-kit` deferred. Porting their anatomy into the kit now, before the app migrates to React 19 / Tailwind 4, gives the adoption change something finished to adopt and keeps the port auditable while OpenChamber's views are fresh (the kit's existing files are pinned to `openchamber @ 2b94db847`, which is still upstream `HEAD`).

## What Changes

- Add two composed surfaces to `@ttyx/ui-kit` under `src/surfaces/`:
  - **`FileView`** — the file surface anatomy: path header, quiet toolbar, lazily expandable tree with per-row status and hover-revealed actions, and a content region that hosts whatever the consumer injects.
  - **`GitView`** — the repository surface anatomy: repository/branch header, staged / unstaged / untracked change groups with per-row stage, unstage and discard actions, a commit box with an explicit disabled reason, and a diff region that hosts an injected pane.
- Port OpenChamber's pure file/git view logic into the kit with its upstream tests: tree row geometry and status (`files/fileTreeRow.ts`, `files/fileTreeStatus.ts`), directory request bookkeeping (`files/directoryRequests.ts`), change grouping and status letters (`git/changesTree.ts`, `git/changeStatus.ts`), and path disambiguation (`lib/path-utils`).
- Add a **data seam rule** to the kit: surfaces take state as props and emit callbacks, never fetch, never hold a store reference, and receive opaque children for the panes whose runtimes the kit does not own (editor, previews, diff).
- Extend `UiKitStrings` with `fileView` / `gitView` string groups (English defaults, partial overrides — same shape as `errorBoundary`), regenerate the icon sprite for the new glyphs, and add `stories/Surfaces/` stories plus contract tests so the existing coverage, provenance, public-entry and sprite sweeps stay green.
- Revise the `ui-kit` capability's surface requirement: the kit's surfaces are no longer limited to small exemplars.
- **Out of scope**: file search and markdown/HTML/JSON/image preview modes; Git history graph and branch switcher; stash and conflict/dirty-switch dialogs; the CodeMirror editor and any diff renderer (no new runtime dependencies); any change to `packages/app`, the Rust server, or OpenChamber.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `ui-kit`: the kit's surface requirement broadens from four small exemplars to "composed surfaces", and new requirements cover the file surface, the git surface, the runtime-free data seam, and surface coverage/provenance.
  - **Prerequisite**: archive `add-ui-kit` first. Its tasks are all complete, and `openspec/specs/ui-kit/spec.md` does not exist until it is archived, so this delta has no main spec to modify. If `add-ui-kit` is not archived before this change's specs are synced, the `ui-kit` requirement edits below apply to that change's delta text instead.

## Impact

- **New code**: `packages/ui-kit/src/surfaces/file-view/` (surface, tree, row, row menu, path header, types), `packages/ui-kit/src/surfaces/git-view/` (surface, changes panel, change row, commit box, states), their `stories/Surfaces/*.stories.tsx` fixtures, and their vitest contracts.
- **Modified kit files**: `src/index.ts` (exports), `src/i18n.tsx` (two string groups), `src/icon/sprite.ts` (regenerated), `tests/public-entry.test.tsx` (export list), `tests/provenance.contract.test.ts` (ported headers / kit-authored declarations), `tests/surfaces.test.tsx` or new surface test files.
- **Dependencies**: none added — CodeMirror, shiki and `@pierre/diffs` stay out of the kit by way of the injected-pane rule. Peer contract is unchanged (`react@19`, `react-dom@19`, `tailwindcss@4`).
- **Unaffected**: `packages/app` (still React 18 + SCSS, cannot consume the kit yet — the surfaces are Storybook-verified until the adoption change), `src/` (Rust server), `ttyd`, existing app specs.
- **Upstream**: read-only reference to `/home/xibai/openchamber/packages/ui/src/components/views`; no OpenChamber file changes.
- **Gates**: `npm run typecheck`, `npm test`, `npm run storybook:coverage`, `npm run build-storybook`, `openspec validate add-file-git-surfaces`.
