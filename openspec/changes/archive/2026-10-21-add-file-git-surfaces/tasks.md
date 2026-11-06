# Tasks

## 1. Prerequisite and scaffolding

- [x] 1.1 Run `openspec archive add-ui-kit` and verify `openspec/specs/ui-kit/spec.md` now exists and `openspec validate add-file-git-surfaces` no longer reports "target spec does not exist; only ADDED requirements are allowed"
- [x] 1.2 Create `packages/ui-kit/src/surfaces/file-view/` and `packages/ui-kit/src/surfaces/git-view/` with their `types.ts` models (`FileNode`, `FileStatusFlag`, `GitChange`, `CommitState`) and verify `npm run typecheck` passes with the new files present
- [x] 1.3 Add the `fileView` and `gitView` nested string groups to `UiKitStrings` / `DEFAULT_STRINGS` with English defaults and partial-override types, mirroring `errorBoundary`, and verify `tests/i18n.test.tsx` covers defaults and overrides for both groups

## 2. Ported pure logic

- [x] 2.1 Port `files/fileTreeRow.ts` (indent constants, `fileTreeRowPaddingLeft`, state class name) with provenance header and characterization tests, and verify the tests pass and the indent geometry matches upstream for depths 0–5
- [x] 2.2 Port `files/fileTreeStatus.ts` (directory-node equality, status index) against kit types with its upstream `fileTreeStatus.test.ts` cases, and verify the ported cases pass
- [x] 2.3 Port `files/directoryRequests.ts` with its upstream test cases, and verify the ported cases pass and the class performs no I/O
- [x] 2.4 Port `git/changeStatus.ts` (conflict detection, status letters, change descriptors) with `I18nKey` labels remapped to the `gitView` string group, plus characterization tests, and verify the tests pass for every status letter the surfaces render
- [x] 2.5 Port `git/changesTree.ts` (tree build, directory compaction, flatten) keeping its `F extends TreeFile` generic shape over kit types, plus characterization tests, and verify grouping/compaction tests pass including single-child collapse and depth ordering
- [x] 2.6 Port the `getDisambiguatingFolders` subset of `lib/path-utils.ts` with its upstream test cases, and verify the ported cases pass

## 3. File surface

- [x] 3.1 Build `FileTreeRow` on `HoverActionRow` (indent, expander, icon or status letter, name, trailing actions) and verify DOM-contract tests cover status rendering, `aria-level`/`aria-expanded`, and that keyboard focus reveals the actions exactly as hover does with no geometry change
- [x] 3.2 Build `FileTree` (`role="tree"`, controlled `expandedPaths`/`selectedPath`/`pendingPaths`, roving tabindex) and verify tests cover the keyboard contract (Up/Down move, Right/Left expand and collapse, Enter activates) and that callbacks fire without the tree changing its own props
- [x] 3.3 Add the row action menu (`file-tree-menu.tsx`, kit `ContextMenu` plus a dropdown trigger) and verify a test shows actions come from props, fire their callbacks, and that a row with no actions renders no affordance
- [x] 3.4 Add `path-header.tsx` rendering the located path from the ported disambiguation helper and verify tests cover a root path, a nested path, and a same-named directory in two parents
- [x] 3.5 Compose `FileView` (header, `Toolbar` region, tree region, injected content child) with empty, loading and error states through `EmptyState`, and verify tests cover: content child renders unchanged, tree and content scroll independently, and the surface issues no network call while mounted
- [x] 3.6 Wire `fileView` strings through the surface and verify a test renders `FileView` with overrides and finds the overridden labels

## 4. Git surface

- [x] 4.1 Build `GitChangeRow` (status letter from `changeStatus`, path with disambiguated directory, stage/unstage/discard hover actions) and verify tests cover each state's action set and that a busy row disables its actions without hiding them
- [x] 4.2 Build `GitChangesPanel` (staged / unstaged / untracked groups with counts, `Collapsible` group headers) from the ported tree logic and verify tests cover grouping, a path appearing once, empty groups, and group collapse reporting to the caller
- [x] 4.3 Build `GitCommitBox` (`Textarea` + commit `Button`, message and `CommitState` props) and verify tests cover: edits report through `onChange`, submit fires only when submittable, and busy/blocked renders a disabled button whose reason is in the accessible description
- [x] 4.4 Add `git-states.tsx` (no repository, clean working tree, repository discovery failure) on `EmptyState` and verify a test renders each state with its single recovery action and no change rows
- [x] 4.5 Compose `GitView` (`PanelChrome` host, header repository/branch props, action slot, changes panel, injected diff child) and verify tests cover the populated, clean, no-repository and error shapes, and that selecting a change reports to the caller while the change list keeps its own scroll region
- [x] 4.6 Wire `gitView` strings through the surface and verify a test renders `GitView` with overrides and finds the overridden group headings, action labels and disabled reasons

## 5. Public entry, icons and provenance

- [x] 5.1 Export both surfaces and their composable parts from `src/index.ts` and verify `tests/public-entry.test.tsx` (`EXPECTED_EXPORTS`) and `tests/public-entry.fixture.tsx` type-check against the new names
- [x] 5.2 Run `npm run icons:generate` for the glyphs the new surfaces use and verify `tests/icon-sprite.contract.test.ts` passes with only used glyphs in the sprite and no unresolvable warnings
- [x] 5.3 Give every new file a `derived from: openchamber/packages/ui/src/components/views/<path> @ 2b94db847` header (or a `KIT_AUTHORED` declaration naming the structure it mirrors) and verify `tests/provenance.contract.test.ts` passes

## 6. Workbench stories and documentation

- [x] 6.1 Write `stories/Surfaces/FileView.stories.tsx` and `FileTree.stories.tsx` covering populated, lazy-pending, empty, and error fixtures, plus one worked state-holder story that owns expansion and selection through callbacks, and verify the stories render in both themes with no network request
- [x] 6.2 Write `stories/Surfaces/GitView.stories.tsx`, `GitChangesPanel.stories.tsx`, and `GitCommitBox.stories.tsx` covering staged/unstaged/untracked, clean, no-repository, discovery-error, and blocked-commit fixtures, and verify the stories render in both themes
- [x] 6.3 Extend `packages/ui-kit/README.md` with the surface layer: the controlled props-and-callbacks rule, the injected editor/diff child contract, and the two string groups, and verify every command and import path in the new section runs or resolves as written
- [x] 6.4 Verify `npm run storybook:coverage` passes, i.e. every newly exported surface has a story

## 7. Integration checks

- [x] 7.1 Run `npm run typecheck` and the full `npm test` in `packages/ui-kit` and verify both are green with the new suites included
- [x] 7.2 Run `npm run build-storybook` and verify the build succeeds and includes the new `Surfaces` stories
- [x] 7.3 Import both surfaces from `tests/consumer-fixture` and verify `npm run test:consumer` builds, proving the surfaces' class set compiles in a real Tailwind 4 consumer build
- [x] 7.4 Confirm the kit's dependency set is unchanged (no `@codemirror/*`, no shiki, no `@pierre/diffs` in `package.json`) and that `packages/app` and `src/` are untouched, via `git status`

## Workflow follow-up

- Archive `add-file-git-surfaces` after project review, then verify the archived `openspec/specs/ui-kit/spec.md` carries the broadened surface requirement and the four new surface requirements.
- Adoption stays a separate change: `packages/app` React 19 + Tailwind 4, then replacing `FileExplorerPanel` and `GitPanel` chrome with these surfaces.
