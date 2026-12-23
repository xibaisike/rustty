# Spike: import-link click routing (task 1.1, design D3)

## Chosen mechanism — candidate 1: `monaco.editor.registerLinkOpener`

Exact runtime API (present in the kit's ambient typings, `src/monaco/monaco.d.ts:1428-1438`,
and in the built artifact's standalone API):

```ts
runtime.editor.registerLinkOpener({
  open(resource: monaco.Uri): boolean | Promise<boolean>,
}): monaco.IDisposable
```

## Verified click chain (vendored monaco sources)

1. `LinkDetector.onEditorMouseUp` → `openLinkOccurrence` resolves the link's `url`
   and calls `openerService.open(uri, { allowContributedOpeners: true, … })`
   (`deps/monaco-editor/out/monaco-editor/esm/vs/editor/contrib/links/browser/links.js:183-219`).
2. `registerLinkOpener` wraps the handler and calls `openerService.registerOpener`,
   which **unshifts** it onto the opener list — registered openers are consulted first
   (`.../standalone/browser/standaloneEditor.js:364-373`,
   `.../browser/services/openerService.js:148-151`).
3. `openerService.open` iterates `_openers` for any non-external scheme; `file:` is not
   external (`shouldOpenExternal` only matches mailto/http/https/vsls), so a registered
   link opener sees every import-link click before the built-in `EditorOpener`
   (`.../browser/services/openerService.js:102-104,152-182`).
4. The kit opener delegates to the **same** same-file/`onOpenResource` function the
   editor opener uses (extracted in `code-editor.tsx`), so there is no second
   navigation implementation.

Candidate 2 (per-link activation handler) is not available: `ILink` carries only
`range`/`url`/`tooltip`; activation always goes through `openerService`.

Note: even without a registered link opener, the built-in `EditorOpener` fallback would
route `file:` links into `openCodeEditor(getFocusedCodeEditor(), …)` and thus into the
kit's editor opener — but the source would be the *focused* editor, not necessarily the
clicked one. The explicit link opener makes scoping deterministic.

## Source-editor scoping and disposal

`ILinkOpener.open(resource)` receives no source editor, and registrations are global
(LIFO). Scoping: the link provider (`lsp/links.ts`) records every URL it emits in a
per-model registry (`WeakMap<ITextModel, Map<url, target>>`). Each bound CodeEditor's
link opener claims a click **only** when the URL is in its own model's registry, then
navigates with its own editor as the source; otherwise it returns `false` and the next
opener gets a chance. Two editors importing the same target produce the same URL; the
LIFO winner navigates to the identical target/location, so the outcome is unchanged.

Disposal: the link opener is registered in the same `code-editor.tsx` LSP effect as the
editor opener and disposed in the same cleanup (before `lsp.unbind()`); the provider
registration is disposed on unbind and clears its model's registry.

## Resolve timing

`LinkDetector` debounces `provideLinks` (1000ms `RunOnceScheduler` +
`languageFeatureDebounceService`, min 1000/max 4000) and recomputes on content/model/
provider changes — not per hover or keystroke (`links.js:49-96`). Definition resolve
therefore happens inside `provideLinks`, and only resolved specifiers are returned,
which satisfies "no location → no link" (a link without a URL would still be decorated).

## Verification

- Component-test click: `tests/monaco-code-editor-lsp.test.tsx` ("CodeEditor import-link
  routing") drives a real `LspClient` binding over the fake transport, resolves a link,
  and invokes the registered link opener — asserting same-file reveal and cross-file
  `onOpenResource` delegation through the shared seam.
- Browser click: `packages/app/e2e/lsp.spec.ts` (import-path test) Ctrl+hovers a
  specifier, asserts the `.detected-link-active` underline, clicks, and asserts the
  target file opens at the resolved location.