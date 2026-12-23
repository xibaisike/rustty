// Test seam for `@ttyx/ui-kit/monaco` in app tests: the real surfaces need a
// served monaco artifact and a browser DOM jsdom can't provide, so these
// stand-ins capture the props the app hands the kit surfaces (letting tests
// drive edits via onChange/onSave and assert payload/document wiring)
// without loading anything.
//
// The header row is part of the contract the app relies on, so the seam
// renders it too: crumbs for the path, the caller's icon actions, the unsaved
// marker, the caller's notice under the row. It mirrors the kit's rule for the
// built-in save action (appended for a save callback the caller has not
// restated) and the kit's `data-slot` names, so a header regression shows up
// as a failing app test instead of a silently blank row.

import type {
  CodeEditorHandle,
  LspDocumentBinding,
  MonacoBreadcrumbSymbol,
} from "@ttyx/ui-kit/monaco";
import { Fragment, type ReactNode, useEffect, useRef } from "react";

/** Mirrors the kit's `EditorAction`, minus the icon node the DOM stub skips. */
export interface SeamAction {
  id: string;
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  toggled?: boolean;
  primary?: boolean;
}

/** One entry in a breadcrumb level's dropdown, as the kit consumes it. */
export interface SeamSibling {
  path: string;
  name: string;
  folder?: boolean;
  current?: boolean;
}

/** Header props, under the names the kit surfaces use. */
interface SeamHeaderProps {
  path?: string;
  rootLabel?: string;
  pathCandidates?: readonly string[];
  onPathNavigate?: (path: string) => void;
  pathSiblings?: (
    path: string,
  ) => readonly SeamSibling[] | Promise<readonly SeamSibling[]>;
  dirty?: boolean;
  actions?: readonly SeamAction[];
  headerExtra?: ReactNode;
  banner?: ReactNode;
}

export interface CapturedCodeEditorProps extends SeamHeaderProps {
  value: string;
  language?: string;
  readOnly?: boolean;
  onChange?: (next: string) => void;
  onSave?: () => void;
  options?: unknown;
  /** `Partial<EditorAction> | false` in the kit. */
  saveAction?: Partial<SeamAction> | false;
  /** The LSP document binding the app attached, if any (kit: `lsp`). */
  lsp?: LspDocumentBinding | null;
  /** Breadcrumb symbol trail props, when an attached session supplies them. */
  symbols?: readonly MonacoBreadcrumbSymbol[];
  activeSymbolIds?: readonly string[];
  onSymbolNavigate?: (id: string) => void;
  /** Cross-file LSP navigation delegate (kit: `onOpenResource`). */
  onOpenResource?: (
    uri: string,
    selection: { line: number; column: number } | null,
  ) => boolean | Promise<boolean>;
  /** Navigation reveal intent (kit: `reveal`). */
  reveal?: { line: number; column: number } | null;
  /** The editor-handle seam (kit: `onEditorReady`). */
  onEditorReady?: (handle: CodeEditorHandle | null) => void;
}

export interface CapturedDiffEditorProps extends SeamHeaderProps {
  original: string;
  modified: string;
  language?: string;
  unified?: boolean;
  readOnly?: boolean;
  options?: unknown;
}

const registry = {
  codeEditor: [] as CapturedCodeEditorProps[],
  diffEditor: [] as CapturedDiffEditorProps[],
};

/** The option ids the app's port reads, standing in for Monaco's enum. */
const EditorOption = { readOnly: 1, cursorStyle: 2, lineNumbers: 3 };

/** The Monaco runtime the app's port reads its enums from. */
const runtime = {
  editor: {
    EditorOption,
    EndOfLineSequence: { LF: 0, CRLF: 1 },
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
  },
};

interface SeamRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/** A Monaco model that holds the buffer, as the app's editor port writes it. */
export class SeamModel {
  versionId = 1;
  eol = "\n";
  languageId = "plaintext";
  options = { tabSize: 4, indentSize: 4, insertSpaces: true };
  #text: string;
  #listeners: ((event: unknown) => void)[] = [];

  constructor(text: string) {
    this.#text = text;
  }

  getVersionId(): number {
    return this.versionId;
  }

  getLinesContent(): string[] {
    return this.#text.split("\n");
  }

  getValue(): string {
    return this.#text;
  }

  getEOL(): string {
    return this.eol;
  }

  getLanguageId(): string {
    return this.languageId;
  }

  getOptions() {
    return this.options;
  }

  updateOptions(next: Record<string, unknown>): void {
    Object.assign(this.options, next);
  }

  onDidChangeContent(listener: (event: unknown) => void) {
    this.#listeners.push(listener);
    return {
      dispose: () => {
        this.#listeners = this.#listeners.filter((entry) => entry !== listener);
      },
    };
  }

  pushStackElement(): void {}

  pushEOL(eol: number): void {
    this.eol = eol === 1 ? "\r\n" : "\n";
  }

  /** Applies the operations the way Monaco does: the last range first. */
  pushEditOperations(
    _before: unknown,
    operations: readonly { range: SeamRange; text: string }[],
    _cursor: unknown,
  ): null {
    const ordered = [...operations].sort(
      (left, right) =>
        this.#offsetAt(right.range.startLineNumber, right.range.startColumn) -
        this.#offsetAt(left.range.startLineNumber, left.range.startColumn),
    );
    const changes: {
      range: SeamRange;
      rangeOffset: number;
      rangeLength: number;
      text: string;
    }[] = [];
    for (const operation of ordered) {
      const start = this.#offsetAt(
        operation.range.startLineNumber,
        operation.range.startColumn,
      );
      const end = this.#offsetAt(
        operation.range.endLineNumber,
        operation.range.endColumn,
      );
      this.#text =
        this.#text.slice(0, start) + operation.text + this.#text.slice(end);
      changes.push({
        range: operation.range,
        rangeOffset: start,
        rangeLength: end - start,
        text: operation.text,
      });
    }
    this.versionId += 1;
    const event = {
      changes: changes.reverse(),
      eol: this.eol,
      versionId: this.versionId,
      isUndoing: false,
      isRedoing: false,
    };
    for (const listener of [...this.#listeners]) listener(event);
    return null;
  }

  /** Replaces the whole buffer, as Monaco's `setValue` does. */
  setValue(text: string): void {
    const range = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: this.getLinesContent().length,
      endColumn: this.#lastColumn(),
    };
    this.#text = text;
    this.versionId += 1;
    const event = {
      changes: [
        {
          range,
          rangeOffset: 0,
          rangeLength: 0,
          text,
        },
      ],
      eol: this.eol,
      versionId: this.versionId,
      isUndoing: false,
      isRedoing: false,
    };
    for (const listener of [...this.#listeners]) listener(event);
  }

  #lastColumn(): number {
    const lines = this.getLinesContent();
    return (lines[lines.length - 1]?.length ?? 0) + 1;
  }

  #offsetAt(line: number, column: number): number {
    const lines = this.#text.split("\n");
    let offset = 0;
    for (let index = 1; index < line; index += 1) {
      offset += (lines[index - 1]?.length ?? 0) + 1;
    }
    return offset + column - 1;
  }
}

/** A Monaco editor that holds the cursor and the viewport. */
class SeamEditor {
  selections: Record<string, number>[] = [];
  visibleRanges: SeamRange[] = [];
  cursorStyle = 1;
  lineNumbers = 1;
  readOnly = false;
  focused = 0;

  getSelections() {
    return this.selections;
  }

  getVisibleRanges() {
    return this.visibleRanges;
  }

  getOption(id: number): unknown {
    if (id === EditorOption.readOnly) return this.readOnly;
    if (id === EditorOption.cursorStyle) return this.cursorStyle;
    return { renderType: this.lineNumbers, renderFn: null };
  }

  setSelection(): void {}

  setSelections(selections: readonly Record<string, number>[]): void {
    this.selections = [...selections];
  }

  revealRange(): void {}

  revealRangeInCenter(): void {}

  revealRangeInCenterIfOutsideViewport(): void {}

  revealRangeAtTop(): void {}

  focus(): void {
    this.focused += 1;
  }

  /** The app's keyboard router reads these; the seam has no DOM to attach. */
  getDomNode(): null {
    return null;
  }

  hasTextFocus(): boolean {
    return false;
  }

  updateOptions(): void {}

  createDecorationsCollection() {
    return { set: () => {} };
  }

  onDidChangeCursorSelection() {
    return { dispose: () => {} };
  }

  onDidScrollChange() {
    return { dispose: () => {} };
  }

  onDidFocusEditorText() {
    return { dispose: () => {} };
  }
}

/** The fake Monaco a mounted seam editor hands the app. */
export interface MountedEditor {
  readonly handle: CodeEditorHandle;
  readonly model: SeamModel;
}

let fakeMonaco = false;
let mounted: MountedEditor | null = null;

/**
 * Test seam: mount a fake Monaco editor, so a test can drive the app's own
 * editor port. The fake model holds the buffer the port writes into, and its
 * content changes reach the app's change callback the way the real kit's
 * editor reports them.
 */
export function mountFakeMonaco(): void {
  fakeMonaco = true;
}

/** Test seam: the fake Monaco the last mounted seam editor handed the app. */
export function latestMountedEditor(): MountedEditor | null {
  return mounted;
}

/**
 * Test seam: a Monaco handle over a model holding `text`, for a test that
 * registers an editor with the app's registry without mounting a React editor.
 */
export function fakeEditorHandle(
  text: string,
  languageId = "plaintext",
): MountedEditor {
  const model = new SeamModel(text);
  model.languageId = languageId;
  const handle = {
    runtime,
    editor: new SeamEditor(),
    model,
  } as unknown as CodeEditorHandle;
  return { handle, model };
}

export function resetKitMonacoCapture(): void {
  registry.codeEditor.length = 0;
  registry.diffEditor.length = 0;
  mounted = null;
}

export function latestCodeEditorProps(): CapturedCodeEditorProps | undefined {
  return registry.codeEditor[registry.codeEditor.length - 1];
}

export function latestDiffEditorProps(): CapturedDiffEditorProps | undefined {
  return registry.diffEditor[registry.diffEditor.length - 1];
}

/** The caller's actions plus the kit's built-in save, resolved the same way. */
function resolveActions(props: CapturedCodeEditorProps): SeamAction[] {
  const items = [...(props.actions ?? [])];
  if (props.saveAction === false) return items;
  const run = props.saveAction?.onSelect ?? props.onSave;
  if (!run) return items;
  if (items.some((action) => action.id === "save")) return items;
  items.push({
    id: "save",
    label: "Save",
    disabled: props.dirty === false,
    onSelect: () => run(),
    ...props.saveAction,
  });
  return items;
}

export function EditorHeader({
  path,
  rootLabel = "workspace",
  onPathNavigate,
  dirty,
  actions = [],
  headerExtra,
  banner,
}: SeamHeaderProps) {
  const segments = path ? path.split("/").filter(Boolean) : [];
  const hasActions = actions.length > 0 || Boolean(headerExtra);
  if (!path && !hasActions && !banner) return null;

  const crumb = (name: string, target: string) =>
    onPathNavigate ? (
      <button
        type="button"
        data-slot="file-path-header-crumb"
        onClick={() => onPathNavigate(target)}
      >
        {name}
      </button>
    ) : (
      <span data-slot="file-path-header-crumb">{name}</span>
    );

  return (
    <>
      <header data-slot="editor-header">
        <div className="min-w-0 flex-1">
          {path ? (
            <nav data-slot="editor-path" aria-label="File path">
              {crumb(rootLabel, "")}
              {segments.map((name, index) => (
                <Fragment key={`${name}-${index}`}>
                  <span data-slot="file-path-header-separator">/</span>
                  {crumb(name, segments.slice(0, index + 1).join("/"))}
                </Fragment>
              ))}
            </nav>
          ) : null}
          {dirty ? (
            <span
              data-slot="editor-header-dirty"
              role="img"
              aria-label="Unsaved changes"
            >
              ●
            </span>
          ) : null}
        </div>
        {hasActions ? (
          <div
            data-slot="editor-header-actions"
            role="toolbar"
            aria-label="Editor actions"
          >
            {headerExtra}
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                data-slot="editor-header-action"
                aria-label={action.label}
                aria-pressed={action.toggled}
                disabled={action.disabled}
                onClick={() => action.onSelect?.()}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {banner ? <div data-slot="editor-header-banner">{banner}</div> : null}
    </>
  );
}

export function CodeEditor(props: CapturedCodeEditorProps) {
  registry.codeEditor.push(props);
  const latestRef = useRef(props);
  latestRef.current = props;
  const modelRef = useRef<SeamModel | null>(null);
  const applyingExternalRef = useRef(false);
  if (modelRef.current === null) modelRef.current = new SeamModel(props.value);

  // The fake Monaco: the app's editor port writes into the model, and the
  // model's content changes reach the app's change callback.
  useEffect(() => {
    if (!fakeMonaco) return;
    const model = modelRef.current;
    if (!model) return;
    const editor = new SeamEditor();
    const handle = { runtime, editor, model } as unknown as CodeEditorHandle;
    const subscription = model.onDidChangeContent(() => {
      if (applyingExternalRef.current) return;
      latestRef.current.onChange?.(model.getValue());
    });
    mounted = { handle, model };
    latestRef.current.onEditorReady?.(handle);
    return () => {
      subscription.dispose();
      latestRef.current.onEditorReady?.(null);
      if (mounted?.handle === handle) mounted = null;
    };
  }, []);

  // External content replacement, as the kit does when the file is reloaded.
  useEffect(() => {
    const model = modelRef.current;
    if (!model) return;
    if (model.getValue() === props.value) return;
    applyingExternalRef.current = true;
    try {
      model.setValue(props.value);
    } finally {
      applyingExternalRef.current = false;
    }
  }, [props.value]);

  return (
    <div data-testid="kit-monaco-stub" data-language={props.language ?? ""}>
      <EditorHeader
        path={props.path}
        rootLabel={props.rootLabel}
        pathCandidates={props.pathCandidates}
        onPathNavigate={props.onPathNavigate}
        dirty={props.dirty}
        headerExtra={props.headerExtra}
        banner={props.banner}
        actions={resolveActions(props)}
      />
    </div>
  );
}

export function DiffEditor(props: CapturedDiffEditorProps) {
  registry.diffEditor.push(props);
  return (
    <div
      data-testid="kit-monaco-diff-stub"
      data-language={props.language ?? ""}
      data-unified={String(props.unified)}
    >
      <EditorHeader
        path={props.path}
        rootLabel={props.rootLabel}
        pathCandidates={props.pathCandidates}
        onPathNavigate={props.onPathNavigate}
        headerExtra={props.headerExtra}
        banner={props.banner}
        actions={props.actions}
      />
      <span data-testid="kit-monaco-diff-original">{props.original}</span>
      <span data-testid="kit-monaco-diff-modified">{props.modified}</span>
    </div>
  );
}

export function loadMonaco(): Promise<never> {
  // Components in this module never invoke it; keep the export for shape.
  return Promise.resolve({} as never);
}
