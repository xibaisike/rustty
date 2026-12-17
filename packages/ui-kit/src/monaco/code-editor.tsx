// CodeEditor surface (spec: "Code Editor Surface" requirement in
// openspec/changes/add-monaco-code-editor). All document state arrives via
// props; edits and save intent are callbacks — the component never fetches,
// subscribes, or persists. The row above the canvas is caller-supplied anatomy
// too: a path, a list of icon actions, a notice — the kit renders them and
// still knows nothing about files or saving.

import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiKitStrings } from "../i18n";
import type { ClipboardCopyResult } from "../lib/clipboard";
import { cn } from "../lib/utils";
import type {
  MonacoBreadcrumbIcon,
  MonacoBreadcrumbSiblingsResolver,
  MonacoBreadcrumbSymbol,
} from "./breadcrumbs";
import { EditorChrome, type EditorMountState } from "./chrome";
import { type EditorAction, EditorHeader } from "./editor-header";
import { loadMonaco, type MonacoLoader, type MonacoRuntime } from "./loader";
import type { LspDocumentBinding } from "./lsp";
import { importLinkTarget } from "./lsp/links";
import type {
  IStandaloneCodeEditor,
  IStandaloneEditorConstructionOptions,
  ITextModel,
} from "./monaco-runtime";
import { ensureKitThemeRuntime } from "./themes";

/** Id the built-in save action carries; a caller's action with this id
 * replaces it, `saveAction: false` drops it. */
const SAVE_ACTION_ID = "save";

/** The live Monaco objects behind a mounted editor. */
export interface CodeEditorHandle {
  readonly runtime: MonacoRuntime;
  readonly editor: IStandaloneCodeEditor;
  readonly model: ITextModel;
}

export interface CodeEditorProps {
  /** Full document text. Changing it replaces the buffer in place. */
  value: string;
  /** Monaco language id (e.g. "typescript", "json", "shell", "markdown"). */
  language?: string;
  readOnly?: boolean;
  /** Asset base of `dist/monaco/vs`; defaults to `<document.baseURI>monaco/vs/`. */
  monacoBase?: string;
  /** Injectable runtime loader; tests and the workbench inject a stub. */
  loader?: MonacoLoader;
  /** Extra monaco construction options, merged over the kit defaults. */
  options?: IStandaloneEditorConstructionOptions;
  /** Fires with the new full text on every user edit. */
  onChange?: (next: string) => void;
  /** The platform save chord (Ctrl/Cmd+S) pressed inside the editor. Also the
   * handler of the header's built-in save action, unless `saveAction` changes
   * or drops it. */
  onSave?: () => void;
  /** Document path shown as crumbs at the header's start. */
  path?: string;
  /** Overrides the root crumb's label (default `strings.editor.root`). */
  rootLabel?: string;
  /** Other locations this file is told apart from (same-named open files). */
  pathCandidates?: readonly string[];
  /** Crumbs become buttons when the caller can navigate them. */
  onPathNavigate?: (path: string) => void;
  /** Glyph before the file name in the breadcrumbs. */
  pathIcon?: MonacoBreadcrumbIcon;
  /** Makes each path level a dropdown of its siblings; selecting navigates. */
  pathSiblings?: MonacoBreadcrumbSiblingsResolver;
  /** The document's symbol tree, for the breadcrumb symbol trail and menus. */
  symbols?: readonly MonacoBreadcrumbSymbol[];
  /** Ids from the symbol tree's root down to the symbol at the cursor. */
  activeSymbolIds?: readonly string[];
  /** Reveals a symbol the caller picks from a breadcrumb menu. */
  onSymbolNavigate?: (id: string) => void;
  /** Unsaved-changes marker by the file name; enables the built-in save action. */
  dirty?: boolean;
  /** Opens a second editor pane; enables the header's split action. */
  onSplit?: () => void;
  /** Overrides the built-in split action's fields, or drops it with `false`. */
  splitAction?: Partial<EditorAction> | false;
  /** Overrides the built-in copy-path action's fields, or drops it with
   * `false`. It renders whenever `path` is set. */
  copyPathAction?: Partial<EditorAction> | false;
  /** Receives every built-in copy-path result, for a caller's toast. */
  onCopyPath?: (result: ClipboardCopyResult) => void;
  /** Icon actions for the header's end, rendered in order. */
  actions?: readonly EditorAction[];
  /** Overrides the built-in save action's fields, or drops it with `false`. */
  saveAction?: Partial<EditorAction> | false;
  /** Non-button content at the action strip's start: a select, a badge, a label. */
  headerExtra?: ReactNode;
  /** Caller-owned notice row under the header, e.g. a save conflict. */
  banner?: ReactNode;
  /** Language-server binding for this document. The kit attaches it to the
   * mounted editor and model, releases it when the prop is removed or
   * replaced, and releases it on unmount. The caller owns the binding's
   * lifetime: the component never disposes it. */
  lsp?: LspDocumentBinding | null;
  /** Accepts a foreign LSP resource (a definition or reference location in
   * another document). Receives the target URI and the location's 1-based
   * start, or null when it carries no position. Return true when the
   * navigation was handled; without this prop foreign resources decline. */
  onOpenResource?: (
    uri: string,
    selection: { line: number; column: number } | null,
  ) => boolean | Promise<boolean>;
  /** Navigation intent: scroll the 1-based {line, column} into the center,
   * place the cursor there, and focus the editor. Applied when the editor is
   * ready; re-applied whenever the object's identity changes, so a caller
   * re-sends by passing a fresh object. Cleared with `undefined`/`null`. */
  reveal?: { line: number; column: number } | null;
  /** Hands the caller the mounted editor, model and runtime, and `null` once
   * the editor is disposed. The kit keeps owning their lifetime. */
  onEditorReady?: (handle: CodeEditorHandle | null) => void;
  className?: string;
  style?: CSSProperties;
}

/** The caller's actions, plus the kit's built-in save when nothing of theirs
 * claims its id. Not memoized: the save handler and labels are read from live
 * props on every render, exactly like the mount closures. */
function resolveActions({
  actions,
  saveAction,
  onSave,
  dirty,
  saveLabel,
}: {
  actions?: readonly EditorAction[];
  saveAction?: Partial<EditorAction> | false;
  onSave?: () => void;
  dirty?: boolean;
  saveLabel: string;
}): EditorAction[] {
  const items = [...(actions ?? [])];
  if (saveAction === false) return items;
  const run = saveAction?.onSelect ?? onSave;
  if (!run) return items;
  if (items.some((action) => action.id === SAVE_ACTION_ID)) return items;
  items.push({
    id: SAVE_ACTION_ID,
    icon: "save",
    label: saveLabel,
    primary: true,
    // A caller that does not track dirtiness gets an always-live save.
    disabled: dirty === false,
    onSelect: () => run(),
    ...saveAction,
  });
  return items;
}

export function CodeEditor({
  value,
  language,
  readOnly = false,
  monacoBase,
  loader = loadMonaco,
  options,
  onChange,
  onSave,
  path,
  rootLabel,
  pathCandidates,
  onPathNavigate,
  pathIcon,
  pathSiblings,
  symbols,
  activeSymbolIds,
  onSymbolNavigate,
  dirty,
  onSplit,
  splitAction,
  copyPathAction,
  onCopyPath,
  actions,
  saveAction,
  headerExtra,
  banner,
  lsp,
  onOpenResource,
  reveal,
  onEditorReady,
  className,
  style,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<MonacoRuntime | null>(null);
  const editorRef = useRef<IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<ITextModel | null>(null);
  const applyingExternalRef = useRef(false);
  const [mountState, setMountState] = useState<EditorMountState>("loading");
  const [created, setCreated] = useState(false);
  const strings = useUiKitStrings();

  // Always see the latest props inside one-time mount and subscriber closures.
  // `loader` deliberately rides along in the ref (not the mount effect deps):
  // callers commonly pass an inline arrow, and an editor runtime must never
  // restart just because the loader function's identity changed per render.
  const latestRef = useRef({
    value,
    language,
    readOnly,
    onChange,
    onSave,
    options,
    loader,
    onOpenResource,
    onEditorReady,
  });
  latestRef.current = {
    value,
    language,
    readOnly,
    onChange,
    onSave,
    options,
    loader,
    onOpenResource,
    onEditorReady,
  };

  // Editor-handle seam: the caller follows the mounted editor's lifetime
  // through this callback, so it can drive Monaco's own objects. Declared
  // before the mount effect so the caller is told the editor is gone while it
  // still exists.
  useEffect(() => {
    const runtime = runtimeRef.current;
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!created || !runtime || !editor || !model) return;
    latestRef.current.onEditorReady?.({ runtime, editor, model });
    return () => latestRef.current.onEditorReady?.(null);
  }, [created]);

  // LSP binding seam (spec: "CodeEditor LSP binding prop"). Declared before
  // the mount effect so its cleanup runs first on unmount: the binding must be
  // released while the editor and model still exist. The component attaches
  // and releases the caller's binding — it never constructs or disposes it.
  useEffect(() => {
    const runtime = runtimeRef.current;
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!created || !lsp || !runtime || !editor || !model) return;
    lsp.bind(runtime, editor, model);
    // LSP locations carry the document's file URI while the model is
    // URI-less, so even same-file jumps arrive here as foreign resources
    // (fix-lsp-definition-navigation, design D1/D2).
    const documentUri = runtime.Uri.parse(lsp.documentUri).toString();
    // The one location-navigation seam: same-file reveals in place, foreign
    // resources go to the caller's onOpenResource. Both the editor opener
    // (definition/reference jumps) and the import-link opener ride it.
    const navigate = async (
      resourceUri: string,
      selectionOrPosition: monaco.IRange | monaco.IPosition | undefined,
    ): Promise<boolean> => {
      if (resourceUri === documentUri) {
        if (selectionOrPosition) {
          if ("startLineNumber" in selectionOrPosition) {
            editor.setSelection(selectionOrPosition);
            editor.revealRangeInCenter(selectionOrPosition);
          } else {
            editor.setPosition(selectionOrPosition);
            editor.revealPositionInCenter(selectionOrPosition);
          }
        }
        editor.focus();
        return true;
      }
      const open = latestRef.current.onOpenResource;
      if (!open) return false;
      const selection = selectionOrPosition
        ? "startLineNumber" in selectionOrPosition
          ? {
              line: selectionOrPosition.startLineNumber,
              column: selectionOrPosition.startColumn,
            }
          : {
              line: selectionOrPosition.lineNumber,
              column: selectionOrPosition.column,
            }
        : null;
      return (await open(resourceUri, selection)) === true;
    };
    const opener = runtime.editor.registerEditorOpener({
      openCodeEditor: async (source, resource, selectionOrPosition) => {
        if (source !== editor) return false;
        return navigate(resource.toString(), selectionOrPosition);
      },
    });
    // Import-link clicks arrive via openerService, which carries no source
    // editor (add-lsp-import-path-links, design D3). Claim only URLs this
    // editor's link provider registered, then navigate with this editor as
    // the source through the same seam.
    const linkOpener = runtime.editor.registerLinkOpener({
      open: async (resource) => {
        const target = importLinkTarget(model, resource.toString());
        if (!target) return false;
        return navigate(target.uri, target.selection);
      },
    });
    return () => {
      linkOpener.dispose();
      opener.dispose();
      lsp.unbind();
    };
  }, [created, lsp]);

  useEffect(() => {
    let disposed = false;
    let editor: IStandaloneCodeEditor | null = null;
    let model: ITextModel | null = null;
    let subscription: { dispose(): void } | null = null;

    setMountState("loading");
    latestRef.current
      .loader(monacoBase)
      .then((runtime) => {
        if (disposed || !hostRef.current) return;
        runtimeRef.current = runtime;
        ensureKitThemeRuntime(runtime);
        model = runtime.editor.createModel(
          latestRef.current.value,
          latestRef.current.language,
        );
        editor = runtime.editor.create(hostRef.current, {
          model,
          readOnly: latestRef.current.readOnly,
          automaticLayout: true,
          fontSize: 13,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          renderWhitespace: "selection",
          fixedOverflowWidgets: true,
          ...latestRef.current.options,
        });
        editor.addCommand(runtime.KeyMod.CtrlCmd | runtime.KeyCode.KeyS, () =>
          latestRef.current.onSave?.(),
        );
        subscription = editor.onDidChangeModelContent(() => {
          if (applyingExternalRef.current) return;
          latestRef.current.onChange?.(editor!.getValue());
        });
        editorRef.current = editor;
        modelRef.current = model;
        setMountState("ready");
        setCreated(true);
      })
      .catch(() => {
        if (!disposed) setMountState("error");
      });

    return () => {
      disposed = true;
      subscription?.dispose();
      editor?.dispose();
      model?.dispose();
      editorRef.current = null;
      modelRef.current = null;
      runtimeRef.current = null;
    };
    // Editor lifecycle depends on the asset base only, not on content or on
    // function-identity of the latest loader prop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monacoBase]);

  // External content replacement (same file re-rendered with new text).
  useEffect(() => {
    const editor = editorRef.current;
    if (!created || !editor) return;
    if (editor.getValue() !== value) {
      applyingExternalRef.current = true;
      try {
        editor.getModel()!.setValue(value);
      } finally {
        applyingExternalRef.current = false;
      }
    }
  }, [created, value]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    const model = modelRef.current;
    if (!runtime || !model || language === undefined) return;
    runtime.editor.setModelLanguage(model, language);
  }, [created, language]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [created, readOnly]);

  // Navigation intent (reveal prop): runs once the editor exists and again on
  // every fresh object the caller passes, so a mount-time intent and repeat
  // navigations to the same position both apply.
  useEffect(() => {
    const editor = editorRef.current;
    if (!created || !editor || !reveal) return;
    const position = { lineNumber: reveal.line, column: reveal.column };
    editor.setPosition(position);
    editor.revealPositionInCenter(position);
    editor.focus();
  }, [created, reveal]);

  return (
    <EditorChrome
      state={mountState}
      header={
        <EditorHeader
          path={path}
          rootLabel={rootLabel}
          pathCandidates={pathCandidates}
          onPathNavigate={onPathNavigate}
          pathIcon={pathIcon}
          pathSiblings={pathSiblings}
          symbols={symbols}
          activeSymbolIds={activeSymbolIds}
          onSymbolNavigate={onSymbolNavigate}
          dirty={dirty}
          onSplit={onSplit}
          splitAction={splitAction}
          copyPathAction={copyPathAction}
          onCopyPath={onCopyPath}
          headerExtra={headerExtra}
          banner={banner}
          actions={resolveActions({
            actions,
            saveAction,
            onSave,
            dirty,
            saveLabel: strings.editor.saveAction,
          })}
        />
      }
      loadingLabel={strings.editor.loading}
      errorTitle={strings.editor.errorTitle}
      errorDescription={strings.editor.errorDescription}
      className={className}
      style={style}
    >
      <div ref={hostRef} className={cn("absolute inset-0")} />
    </EditorChrome>
  );
}
