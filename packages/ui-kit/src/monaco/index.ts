// Public surface of the kit's monaco-based editor capability. Exported as
// the subpath `@ttyx/ui-kit/monaco` so importing the main barrel never pulls
// editor code (design.md decision 2).

export type { ClipboardCopyResult } from "../lib/clipboard";
export type {
  MonacoBreadcrumbIcon,
  MonacoBreadcrumbSibling,
  MonacoBreadcrumbSiblings,
  MonacoBreadcrumbSiblingsResolver,
  MonacoBreadcrumbSymbol,
  MonacoBreadcrumbsProps,
} from "./breadcrumbs";
// The header's path bar, also usable on its own around a caller-owned message
// (a binary diff, a failed fetch).
export { MonacoBreadcrumbs } from "./breadcrumbs";
export type { CodeEditorHandle, CodeEditorProps } from "./code-editor";
export { CodeEditor } from "./code-editor";
export type { DiffEditorProps } from "./diff-editor";
export { DiffEditor } from "./diff-editor";
export type {
  EditorAction,
  EditorActionIcon,
  EditorHeaderProps,
} from "./editor-header";
// The row both surfaces wear. Exported because a caller that shows a document
// without an editor mounted (a binary diff, a failed fetch) still wants the
// same anatomy around its own message.
export { EditorHeader } from "./editor-header";
export type { AmdRequire, MonacoLoader, MonacoRuntime } from "./loader";
export {
  __resetMonacoLoadSeam,
  defaultMonacoBase,
  loadMonaco,
} from "./loader";
export type {
  LspDisposable,
  LspDocumentBinding,
  LspDocumentOptions,
  LspDocumentSymbol,
  LspInitializeOptions,
  LspPosition,
  LspRange,
  LspServerMessage,
  LspTransport,
} from "./lsp";
// Transport-agnostic LSP client: the app implements `LspTransport` over its
// socket, creates one `LspClient`, and hands document bindings to CodeEditor's
// `lsp` prop. The kit never fetches, spawns, or persists anything.
export { LspClient } from "./lsp";
export type {
  IEditorAction,
  IEditorDecorationsCollection,
  IEditorOptions,
  IMarkdownString,
  IModelContentChangeEvent,
  IModelDecorationOptions,
  IModelDeltaDecoration,
  IRange,
  ISelection,
  IStandaloneCodeEditor,
  ITextModel,
  ITextModelUpdateOptions,
  Uri,
} from "./monaco-runtime";
export type { EditorThemeData } from "./themes";
export {
  __resetKitThemeWatchers,
  currentKitThemeName,
  defineKitThemes,
  ensureKitThemeRuntime,
  KIT_THEME_DARK,
  KIT_THEME_LIGHT,
  registerEditorTheme,
  setActiveEditorTheme,
} from "./themes";
