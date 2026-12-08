# Tasks

## 1. Kit: import-path link provider

- [ ] 1.1 Spike the link-click routing: with a throwaway `registerLinkProvider` on a bound editor, confirm whether registering a monaco opener for the target scheme (candidate 1) or a kit-level link-activation handler (candidate 2) lands a link click in the existing same-file/`onOpenResource` seam; record the chosen mechanism and the exact runtime API in a short note in this change dir; verify by a manual/browser or component-test click that navigates (gates 1.3)
- [ ] 1.2 Implement specifier detection + definition-backed resolve as a monaco link provider under `packages/ui-kit/src/monaco/lsp/` (static `import … from`, side-effect `import`, `export … from`; lazy/debounced resolve via the existing definition request; no location → no link), registered on bind and disposed on unbind; verify with unit tests (covered specifier forms, comment/string false-positive guards, unresolved → no link, bind/unbind registration lifecycle) and `npm run typecheck` in `packages/ui-kit`
- [ ] 1.3 Wire link activation through the mechanism pinned in 1.1 into the existing same-file/`onOpenResource` seam with source-editor scoping and disposal; verify with component tests covering every ui-kit delta scenario (hover underline, cross-file activation delegates, unresolved no link, unbound no links, unbind disposal)
- [ ] 1.4 Add/extend the LSP-bound CodeEditor story with a scripted import-path link (hover underline + activation log) following the kit's surface conventions; verify `npm run storybook:coverage` passes in `packages/ui-kit`

## 2. E2E import-path coverage

- [ ] 2.1 Extend `packages/app/e2e/fixtures/lsp-stub.mjs` to resolve a definition at a module-specifier position and extend `e2e/lsp.spec.ts` to assert the import path shows the link underline on hover and navigates to the target file on activation; verify `npx playwright test lsp` passes locally (headless Chromium system libs may need `playwright install-deps` first)

## 3. Integration verification

- [ ] 3.1 Run the full gate — `npm test` (workspace vitest), `biome check .` on changed files, `npm run typecheck` in ui-kit and app, kit `storybook:coverage`, and `openspec validate add-lsp-import-path-links --strict` — and confirm every suite and the validation pass with the change's deltas included

## Workflow follow-up

- Archive `add-lsp-editor-integration` and `fix-lsp-definition-navigation` before this change; the ui-kit delta carries the MUST-archive-after note.
- Archive this change after the project's review requirements are satisfied, then verify the merged main spec (`openspec list --specs`, import-path link requirement present under `ui-kit`).