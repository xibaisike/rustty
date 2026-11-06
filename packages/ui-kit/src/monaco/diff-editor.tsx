// DiffEditor surface (spec: "Diff Editor Surface" requirement in
// openspec/changes/add-monaco-code-editor). Both documents arrive via props;
// the component updates them in place and never issues requests. Like
// CodeEditor it can wear a caller-supplied header: a path, icon actions, a
// notice row.

import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiKitStrings } from "../i18n";
import type { ClipboardCopyResult } from "../lib/clipboard";
import type {
  MonacoBreadcrumbIcon,
  MonacoBreadcrumbSiblingsResolver,
  MonacoBreadcrumbSymbol,
} from "./breadcrumbs";
import { EditorChrome, type EditorMountState } from "./chrome";
import { type EditorAction, EditorHeader } from "./editor-header";
import { loadMonaco, type MonacoLoader, type MonacoRuntime } from "./loader";
import type {
  IDiffEditor,
  IDiffEditorConstructionOptions,
  ITextModel,
} from "./monaco-runtime";
import { ensureKitThemeRuntime } from "./themes";

export interface DiffEditorProps {
  /** Original (left/base) document text. */
  original: string;
  /** Modified (right/target) document text. */
  modified: string;
  /** Monaco language id applied to both documents. */
  language?: string;
  /**
   * Single-pane inline layout (default true, matching the app's previous
   * unified diff view). Set false for side-by-side panes.
   */
  unified?: boolean;
  /** Both sides read-only (default true, the app's read-only diff viewer). */
  readOnly?: boolean;
  /** Asset base of `dist/monaco/vs`; defaults to `<document.baseURI>monaco/vs/`. */
  monacoBase?: string;
  /** Injectable runtime loader; tests and the workbench inject a stub. */
  loader?: MonacoLoader;
  /** Extra monaco diff construction options, merged over the kit defaults. */
  options?: IDiffEditorConstructionOptions;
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
  /** Opens a second editor pane; enables the header's split action. */
  onSplit?: () => void;
  /** Overrides the built-in split action's fields, or drops it with `false`. */
  splitAction?: Partial<EditorAction> | false;
  /** Overrides the built-in copy-path action's fields, or drops it with
   * `false`. It renders whenever `path` is set. */
  copyPathAction?: Partial<EditorAction> | false;
  /** Receives every built-in copy-path result, for a caller's toast. */
  onCopyPath?: (result: ClipboardCopyResult) => void;
  /** Icon actions for the header's end, rendered in order — the layout toggle
   * and any caller-owned verb. */
  actions?: readonly EditorAction[];
  /** Non-button content at the action strip's start: a select, a badge, a label. */
  headerExtra?: ReactNode;
  /** Caller-owned notice row under the header, e.g. a fetch error. */
  banner?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function DiffEditor({
  original,
  modified,
  language,
  unified = true,
  readOnly = true,
  monacoBase,
  loader = loadMonaco,
  options,
  path,
  rootLabel,
  pathCandidates,
  onPathNavigate,
  pathIcon,
  pathSiblings,
  symbols,
  activeSymbolIds,
  onSymbolNavigate,
  onSplit,
  splitAction,
  copyPathAction,
  onCopyPath,
  actions,
  headerExtra,
  banner,
  className,
  style,
}: DiffEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<MonacoRuntime | null>(null);
  const editorRef = useRef<IDiffEditor | null>(null);
  const modelsRef = useRef<{
    original: ITextModel;
    modified: ITextModel;
  } | null>(null);
  const [mountState, setMountState] = useState<EditorMountState>("loading");
  const [created, setCreated] = useState(false);
  const strings = useUiKitStrings();

  const latestRef = useRef({
    original,
    modified,
    language,
    unified,
    readOnly,
    options,
    loader,
  });
  latestRef.current = {
    original,
    modified,
    language,
    unified,
    readOnly,
    options,
    loader,
  };

  useEffect(() => {
    let disposed = false;
    let editor: IDiffEditor | null = null;
    let models: NonNullable<typeof modelsRef.current> | null = null;

    setMountState("loading");
    latestRef.current
      .loader(monacoBase)
      .then((runtime) => {
        if (disposed || !hostRef.current) return;
        runtimeRef.current = runtime;
        ensureKitThemeRuntime(runtime);
        models = {
          original: runtime.editor.createModel(
            latestRef.current.original,
            latestRef.current.language,
          ),
          modified: runtime.editor.createModel(
            latestRef.current.modified,
            latestRef.current.language,
          ),
        };
        editor = runtime.editor.createDiffEditor(hostRef.current, {
          readOnly: latestRef.current.readOnly,
          automaticLayout: true,
          renderSideBySide: !latestRef.current.unified,
          // The caller's layout choice is final: monaco's "space is limited"
          // heuristic would otherwise turn side-by-side back into an inline
          // diff in any pane narrower than its 900px breakpoint.
          renderSideBySideInlineBreakpoint: 0,
          useInlineViewWhenSpaceIsLimited: false,
          enableSplitViewResizing: false,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fixedOverflowWidgets: true,
          ...latestRef.current.options,
        });
        editor.setModel(models);
        editorRef.current = editor;
        modelsRef.current = models;
        setMountState("ready");
        setCreated(true);
      })
      .catch(() => {
        if (!disposed) setMountState("error");
      });

    return () => {
      disposed = true;
      editor?.dispose();
      models?.original.dispose();
      models?.modified.dispose();
      editorRef.current = null;
      modelsRef.current = null;
      runtimeRef.current = null;
    };
    // Base-only lifecycle (see code-editor.tsx for why loader rides the ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monacoBase]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    const models = modelsRef.current;
    if (!created || !runtime || !models) return;
    if (models.original.getValue() !== original)
      models.original.setValue(original);
    if (models.modified.getValue() !== modified)
      models.modified.setValue(modified);
    if (language !== undefined) {
      runtime.editor.setModelLanguage(models.original, language);
      runtime.editor.setModelLanguage(models.modified, language);
    }
  }, [created, original, modified, language]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      renderSideBySide: !unified,
      renderSideBySideInlineBreakpoint: 0,
      useInlineViewWhenSpaceIsLimited: false,
      readOnly,
    });
  }, [created, unified, readOnly]);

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
          onSplit={onSplit}
          splitAction={splitAction}
          copyPathAction={copyPathAction}
          onCopyPath={onCopyPath}
          headerExtra={headerExtra}
          banner={banner}
          actions={actions}
        />
      }
      loadingLabel={strings.editor.loading}
      errorTitle={strings.editor.errorTitle}
      errorDescription={strings.editor.errorDescription}
      className={className}
      style={style}
    >
      <div ref={hostRef} className="absolute inset-0" />
    </EditorChrome>
  );
}
