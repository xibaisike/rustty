// Type-only hub over the generated ambient declaration (design.md decision
// 6): editor code reads ordinary imported names, yet nothing at runtime
// depends on a `monaco-editor` npm package — none is installed anywhere in
// the repo. The artifact supplies the runtime; this file supplies the types.

/// <reference path="./monaco.d.ts" />

export type IStandaloneCodeEditor = monaco.editor.IStandaloneCodeEditor;
export type ITextModel = monaco.editor.ITextModel;
export type IDiffEditor = monaco.editor.IDiffEditor;
export type IStandaloneEditorConstructionOptions =
  monaco.editor.IStandaloneEditorConstructionOptions;
export type IDiffEditorConstructionOptions =
  monaco.editor.IDiffEditorConstructionOptions;
export type IStandaloneThemeData = monaco.editor.IStandaloneThemeData;
export type IModelContentChangeEvent =
  monaco.editor.IModelContentChangedEvent;
export type IModelDecorationOptions = monaco.editor.IModelDecorationOptions;
export type IModelDeltaDecoration = monaco.editor.IModelDeltaDecoration;
export type IEditorDecorationsCollection =
  monaco.editor.IEditorDecorationsCollection;
export type IEditorAction = monaco.editor.IEditorAction;
export type IEditorOptions = monaco.editor.IEditorOptions;
export type ITextModelUpdateOptions = monaco.editor.ITextModelUpdateOptions;
export type IMarkdownString = monaco.IMarkdownString;
export type IRange = monaco.IRange;
export type ISelection = monaco.ISelection;
export type Uri = monaco.Uri;
