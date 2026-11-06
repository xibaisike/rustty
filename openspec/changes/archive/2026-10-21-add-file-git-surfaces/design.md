# Design

## Context

See `proposal.md — Why` for motivation. The state this design works against:

**The kit today** (`packages/ui-kit`, `@ttyx/ui-kit`, source-shipped). `src/surfaces/` holds four exemplars — `PanelChrome`, `Toolbar`, `HoverActionRow`, `EmptyState` — exported from `src/index.ts` and exercised by `stories/Surfaces/`. Three contract checks make the surface rules enforceable rather than conventional: `tests/provenance.contract.test.ts` (every file under `src/`/`scripts/` either names an upstream `derived from: openchamber/<path> @ <sha>` or is declared in `KIT_AUTHORED`), `scripts/check-story-coverage.mjs` (every value exported from the entry appears in a story), and `tests/public-entry.test.tsx` (`EXPECTED_EXPORTS` by name). The whole kit is pinned to `openchamber @ 2b94db847`, which is still upstream `HEAD`, so this port lands on the same pin its primitives carry.

**The source today.** `components/views/FilesView.tsx` is 5,553 lines over 100 imports; `GitView.tsx` is 2,843 over 69, with `views/files/` and `views/git/` holding roughly 80 more files. The coupling is not incidental: `@/stores/*`, `@/sync/session-ui-store`, `@/hooks/useRuntimeAPIs`, `runtimeFetch`, `@openchamber/sdk`, `@/lib/runtime-*`, worktree and git-identity hooks, `@pierre/diffs` plus a diff worker pool, CodeMirror with shiki and vim mode, diagram and guest editors. Only the leaves are portable, and they are portable precisely because they are already written as pure modules:

| Upstream module | Lines | Imports | Upstream tests |
| --- | --- | --- | --- |
| `files/fileTreeRow.ts` (indent geometry, state class) | 17 | none | none |
| `files/fileTreeStatus.ts` (directory-node equality, status index) | 46 | `GitStatus` type | `fileTreeStatus.test.ts` |
| `files/directoryRequests.ts` (in-flight dedupe bookkeeping) | 23 | none | `directoryRequests.test.ts` |
| `git/changesTree.ts` (grouping, directory compaction, flattening) | 137 | `GitStatus` type, generic over `F extends TreeFile` | none |
| `git/changeStatus.ts` (conflict detection, status letters, descriptions) | 60 | `GitStatus`, `I18nKey` | none |
| `lib/path-utils.ts` — `getDisambiguatingFolders` | subset | none | `lib/path-utils.test.ts` |

**The ordering constraint.** `add-ui-kit` is fully implemented but unarchived, so `openspec/specs/ui-kit/spec.md` does not exist. `openspec validate add-file-git-surfaces` passes and reports, at INFO level: *"Archive would refuse this delta: ui-kit: target spec does not exist; only ADDED requirements are allowed for new specs."* This change's `MODIFIED` block therefore requires `add-ui-kit` to be archived first — recorded as the first task, not discovered at sync time.

**Consumer reality.** `packages/app` is React 18 + hand-rolled SCSS and cannot import the kit yet (peer `react@19`, `tailwindcss@4`). These surfaces are therefore verified in Storybook, and the adoption change is their first consumer.

## Goals / Non-Goals

**Goals:**
- The file and repository surfaces exist in the kit as the reference implementations the app re-skin will adopt, wearing the same material as the primitives
- Both are renderable, interactive and testable from in-memory fixtures with no network, no store, and no consuming app
- Ported logic keeps upstream behavior and stays a text-diffable re-sync against `openchamber @ 2b94db847`
- The kit's dependency set, peer contract and export discipline are unchanged

**Non-Goals:**
- Working file editing, previewing, or diff rendering in the kit — those panes are injected
- Parity with the upstream views' feature set, or the claim that the kit "has FilesView"
- Upstream's performance machinery: row virtualizer, scroll-anchor, content pollers, hunk caching, diff worker pool
- `packages/app` integration, React 19 / Tailwind 4 migration, any Rust or API change
- New primitives: the surfaces compose what shipped, and status markers stay inside the surfaces rather than graduating into a `Badge`

## Decisions

### 1. Port the anatomy, not the code
`FileView` reproduces what `FilesView` looks like and what regions it has; it does not reproduce what `FilesView` does. The three portable layers are (a) the pure modules above, ported with their algorithms unchanged, (b) row and section markup ported onto kit primitives, and (c) the region order, spacing and quiet-chrome behaviour read off the upstream render.

Alternatives: a verbatim port (rejected — ~90 imports resolve into OpenChamber's runtime; it is the exact coupling `add-ui-kit` Decision 3 was written to avoid) and keeping only the four exemplars (rejected — the adoption change would be re-deriving the heaviest two surfaces from screenshots).

### 2. One seam: controlled props in, callbacks out
Every surface is controlled. State arrives as data (`nodes`, `expandedPaths`, `selectedPath`, `pendingPaths`, `changes`, `commit`), intent leaves as a callback (`onToggle`, `onActivate`, `onSelectChange`, `onStage`, `onCommit`). The only state a surface may own is transient UI state that cannot be reconstructed by a caller — hover, focus-within, and which row's action menu is open.

Alternatives: an injected adapter interface (`FileSurfaceAdapter`) — rejected: that is a store by another name, the app already has two stores with different shapes (`TreeStore`, `GitQueryStore`), and props let both adopt independently; uncontrolled with sensible defaults — rejected: expansion and selection must survive remounts inside the Lumino dock, which is where these surfaces land.

### 3. Editor, previews and diff arrive as children
`FileView` takes its content region and `GitView` takes its diff region as opaque children. The kit gains no `@codemirror/*`, no shiki, no `@pierre/diffs`, no `File` renderer, and the surfaces stay honest about their own responsibility: header, list, actions, states.

Alternative — port an editor surface with kit-theme CodeMirror (rejected for now: a second editor implementation to maintain, duplicating `packages/app/src/components/filesystem/FileEditor.tsx`; revisit only if a second consumer needs kit-owned editing). The spec freezes this as "No editor or diff implementation enters the kit".

### 4. Surfaces are composable at two sizes
`FileTree` and `FileTreeRow` export separately from `FileView`, and `GitChangesPanel`/`GitChangeRow`/`GitCommitBox` separately from `GitView`. `FileView` itself lays out a tree region beside a content region with visibility and ratio driven by props, so the same parts serve the app's sidebar-shaped `FileExplorerPanel` and a docked full-width file view without either shape being baked in.

Alternative — one monolithic surface per upstream view (rejected: the app's current panels are sidebar-sized, and a monolith forces a wrapper that hides the exemplar value).

### 5. Ported algorithms keep their generic shape
`git/changesTree.ts` is already generic over `F extends TreeFile`; the port substitutes kit-local types (`GitChange`, `FileNode`) for `GitStatus['files']` and keeps the bodies byte-stable where possible. `git/changeStatus.ts`'s `I18nKey` labels become keys into the new `gitView` string group. `fileTreeStatus.ts`'s `DirectoryNode` becomes the kit's `FileNode`.

Rationale: keeping bodies unchanged is what makes a future re-sync against upstream a small text diff instead of a merge. Alternative — rewrite the algorithms in a kit idiom (rejected: buys nothing, costs auditability).

### 6. Request dedupe stays out of the surface; the helper comes along anyway
`DirectoryRequests` is pure bookkeeping (no I/O), so it ports as a kit utility the *caller* can use to dedupe lazy loads, while the surface itself just renders `pendingPaths`. A surface that deduped requests would be deciding cache policy, which is the caller's business.

### 7. Naming follows ttyx, provenance names upstream
The exported names are `FileView` and `GitView` (upstream: `FilesView`). Every file that carries ported code or ported markup gets a `derived from: openchamber/packages/ui/src/components/views/<path> @ 2b94db847` header naming the specific upstream file, so the name difference never obscures the lineage; pure compositions of kit primitives that only mirror upstream structure are declared in `KIT_AUTHORED` with that structure named.

### 8. Copy through the provider, markers as text
Two nested string groups join `UiKitStrings` — `fileView`, `gitView` — with English defaults and partial overrides, the same shape `errorBoundary` already uses. Git status stays a **letter** (`M`, `A`, `D`, `U`) rendered from `changeStatus`, as upstream does, rather than an icon, so the sprite grows only for the toolbar and action glyphs the generator can prove are used (`npm run icons:generate`, enforced by `tests/icon-sprite.contract.test.ts`).

### 9. Keyboard and a11y contract, defined once
The tree is `role="tree"` with `aria-expanded`, `aria-selected`, `aria-level`, and a roving-tabindex row list: Up/Down move the active row, Right/Left expand and collapse directories, Enter activates. The changes list mirrors it. Hover-revealed actions must be reachable by keyboard, and focus reveals them exactly as hover does (the `oc-actions-mask` rule the `HoverActionRow` contract already asserts). This is asserted in component tests rather than left to a manual pass.

### 10. Files, stories, tests
```
packages/ui-kit/src/surfaces/file-view/  file-view.tsx  file-tree.tsx  file-tree-row.tsx  file-tree-menu.tsx  path-header.tsx  types.ts
packages/ui-kit/src/surfaces/git-view/   git-view.tsx  git-changes-panel.tsx  git-change-row.tsx  git-commit-box.tsx  git-states.tsx  types.ts
packages/ui-kit/stories/Surfaces/{FileView,FileTree,GitView,GitChangesPanel,GitCommitBox}.stories.tsx
packages/ui-kit/tests/{file-view,git-view}.test.tsx  +  tests/{file-tree-logic,git-change-logic}.test.ts (ported upstream cases)
```
Populated, empty, loading and error fixtures live in the stories; the coverage script needs a story per exported name, so the story files are part of shipping the surface, not documentation afterwards. `tests/consumer-fixture` imports both surfaces so a real Tailwind 4 build proves the class set compiles outside Storybook.

### 11. Revise `add-ui-kit` Decision 6 rather than work around it
`add-ui-kit` named porting OpenChamber's Files/Git views a non-goal and described v1 surfaces as exemplars only. This change supersedes that line: the non-goal was about inheriting the *runtime*, and this port deliberately does not. The design decision, the seam table, and the spec's "Surface Exemplars" wording all record the supersession so the two changes read as a sequence, not a contradiction.

## Risks / Trade-offs

- [Upstream keeps moving; the port is a snapshot of a 5,553-line view] → Pin `openchamber @ 2b94db847` in headers, port at leaf granularity, and treat re-sync as an anatomy diff on named files. No claim of parity is made, so drift costs fidelity at the margin, not breakage.
- [Anatomy port can silently diverge from upstream's visual grammar] → Stories are the visual contract; each surface story documents which upstream region it mirrors, and the adoption change reviews against OpenChamber itself.
- [Controlled surfaces push plumbing onto consumers] → The app already runs `TreeStore`/`GitQueryStore`, which are exactly that plumbing; one story is written as a worked "state holder" example so the pattern is copyable.
- [No virtualization: a 10k-row tree will be slow] → Surfaces render what the caller supplies; lazy expansion is the intended answer, and `useFileViewVirtualizer` is named in Non-Goals so a slow tree reads as a caller bug, not a kit bug.
- [Storybook is the only runtime today] → Verified but not yet used; rollback is deleting two directories and reverting `index.ts`, `i18n.tsx`, `sprite.ts` and the contract tests, and the consumer fixture keeps the Tailwind-build claim honest.
- [Archive order is enforced by tooling, not by us] → Task 0 is `openspec archive add-ui-kit`; until then this change's `MODIFIED` delta cannot sync, which the validator already reports.
- [A second surface family invites premature abstraction] → Nothing is shared between `file-view/` and `git-view/` beyond the primitives both already use; a shared row/list layer is deferred until a third surface needs it.

## Migration Plan

Additive only: no existing kit file changes behavior, `packages/app` is untouched, and nothing consumes these surfaces yet.

1. `openspec archive add-ui-kit` — lands `openspec/specs/ui-kit/spec.md`, making this delta applicable
2. Port pure logic with tests → build `file-view/` → build `git-view/` → wire exports, strings, icons → stories → contract updates
3. Gates: `npm run typecheck`, `npm test`, `npm run storybook:coverage`, `npm run build-storybook`, `npm run test:consumer`, `openspec validate add-file-git-surfaces`
4. Rollback: delete `src/surfaces/{file-view,git-view}`, revert `src/index.ts`, `src/i18n.tsx`, `src/icon/sprite.ts`, `tests/`, `stories/Surfaces/`

Adoption (React 19 + Tailwind 4 in `packages/app`, replacing `FileExplorerPanel` and `GitPanel` chrome with these surfaces) stays in the follow-up change the IA anatomy map already defines.

## Open Questions

- Whether `FileView` should default to tree-beside-content or tree-hidden-with-content-full — the prop supports both, so this is a story-review call, not a structural one
- Whether a status marker should graduate into a `Badge` primitive once a third surface needs one — deferred until it does
- Whether `GitView`'s header should own a branch-switcher trigger in a later slice (upstream `BranchSelector`) — the header's action slot is reserved either way

## Implementation notes (apply)

Four details landed differently than drafted above. None changes a spec scenario; each is recorded so the next reader finds the reasoning instead of rediscovering it.

1. **`GitView` frames itself instead of hosting `PanelChrome`.** `PanelChrome`'s body is a single scroll region, which cannot hold both a scrolling changes list and a commit box that stays put, nor a second column for the injected diff. `GitView` and `FileView` therefore compose the same recipe directly (`oc-surface-elevated`, a fixed `h-9` header, a `min-h-0 flex-1` body) and use `Toolbar` for the strip — Decision 4's two-sizes rule, Decision 6's material. `PanelChrome` still hosts the sidebar-sized parts when a consumer wants them.
2. **`expandedDirectories` defaults to open.** An omitted prop opens every chain (a changes list is read by path, not drilled into); an explicit empty array collapses all. Upstream keeps that state in a store; the kit reads it from the caller.
3. **`DirectoryRequests` stays internal.** Design called it a utility the caller can use, but the entry's contract is that every PascalCase export is demonstrated by a story (`scripts/check-story-coverage.mjs`), and a class is not a component. It ships ported and tested at `src/surfaces/file-view/directory-requests.ts`; exporting it belongs with a consumer that actually dedupes reads.
4. **File names carry the upstream split.** The ported geometry stays `file-tree-row.ts` (mirroring `files/fileTreeRow.ts`) and the component is `file-tree-row-parts.tsx` (mirroring `files/FileTreeRowParts.tsx`) rather than one file owning both names; the path helper lands at `src/lib/path-utils.ts` beside its upstream counterpart so a re-sync is a file-level diff.

Also new beyond the draft: `GitChangeRow` takes `pendingAction` so a row can show *which* mutation is in flight (the row-level `busy` flag alone would have to guess), and `describeChange` returns `null` when a caller supplies no porcelain columns rather than defaulting to `M` — an honest "no letter" beats a wrong one.
