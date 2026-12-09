// A monaco-runtime stand-in for jsdom component/theme/LSP tests. Implements
// only the runtime surface the kit's editor components and its LSP client
// touch, with vi.fn spies so tests can assert the spec scenarios without any
// monaco code executing.
import { vi } from "vitest";
import type { MonacoRuntime } from "../src/monaco/loader";

let nextModelId = 1;

export interface StubContentChange {
  isFlush?: boolean;
  changes?: readonly {
    range: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    };
    rangeOffset?: number;
    rangeLength?: number;
    text: string;
  }[];
}

export interface StubMarkerData {
  severity: number;
  message: string;
  source?: string;
  code?: string;
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export function createStubModel(value: string, language?: string) {
  const listeners = new Set<() => void>();
  const contentListeners = new Set<(event: unknown) => void>();
  const modelId = nextModelId;
  nextModelId += 1;
  let current = value;
  let currentLanguage = language;
  let versionId = 1;
  const uri = {
    scheme: "file",
    path: `/stub/model-${modelId}`,
    toString: () => `file:///stub/model-${modelId}`,
  };
  const emitChange = (event: StubContentChange) => {
    versionId += 1;
    const full = {
      isFlush: false,
      changes: [],
      eol: "\n",
      isUndoing: false,
      isRedoing: false,
      isEolChange: false,
      detailedReasonsChangeLengths: [],
      ...event,
      versionId,
    };
    contentListeners.forEach((listener) => {
      listener(full);
    });
  };
  const model = {
    uri,
    getValue: () => current,
    setValue: (next: string) => {
      current = next;
      versionId += 1;
      listeners.forEach((listener) => {
        listener();
      });
      contentListeners.forEach((listener) => {
        listener({
          isFlush: true,
          changes: [],
          eol: "\n",
          versionId,
        });
      });
    },
    getLanguage: () => currentLanguage,
    getLanguageId: () => currentLanguage ?? "plaintext",
    setLanguage: (next?: string) => {
      currentLanguage = next;
    },
    getVersionId: () => versionId,
    getWordUntilPosition: (position: {
      lineNumber: number;
      column: number;
    }) => {
      const line = current.split("\n")[position.lineNumber - 1] ?? "";
      const before = line.slice(0, Math.max(position.column - 1, 0));
      const word = /[A-Za-z0-9_$]+$/.exec(before)?.[0] ?? "";
      return {
        word,
        startColumn: position.column - word.length,
        endColumn: position.column,
      };
    },
    dispose: vi.fn(),
    onContent: (callback: () => void) => {
      listeners.add(callback);
      return { dispose: () => listeners.delete(callback) };
    },
    onDidChangeContent: (callback: (event: unknown) => void) => {
      contentListeners.add(callback);
      return { dispose: () => contentListeners.delete(callback) };
    },
    /** Test seam: simulate an incremental edit event. */
    emitChange,
  };
  return model;
}

export type StubModel = ReturnType<typeof createStubModel>;
export const modelRegistry = new WeakMap<StubModel, true>();

export function createStubEditor(model: StubModel) {
  const contentListeners = new Set<() => void>();
  const cursorListeners = new Set<(event: unknown) => void>();
  const commandHandlers = new Map<number, () => void>();
  let currentValue = model.getValue();
  let position = { lineNumber: 1, column: 1 };
  model.onContent(() => {
    currentValue = model.getValue();
  });
  const moveCursor = (lineNumber: number, column: number) => {
    position = { lineNumber, column };
    cursorListeners.forEach((listener) => {
      listener({ position });
    });
  };
  const editor = {
    dispose: vi.fn(),
    getValue: () => currentValue,
    setValue: (next: string) => {
      model.setValue(next);
    },
    getModel: () => model,
    updateOptions: vi.fn(),
    addCommand: (keybinding: number, handler: () => void) => {
      commandHandlers.set(keybinding, handler);
    },
    onDidChangeModelContent: (callback: () => void) => {
      contentListeners.add(callback);
      return { dispose: () => contentListeners.delete(callback) };
    },
    getPosition: () => ({ ...position }),
    setPosition: vi.fn((next: { lineNumber: number; column: number }) => {
      moveCursor(next.lineNumber, next.column);
    }),
    setSelection: vi.fn(),
    revealPositionInCenter: vi.fn(),
    revealRangeInCenter: vi.fn(),
    focus: vi.fn(),
    onDidChangeCursorPosition: (callback: (event: unknown) => void) => {
      cursorListeners.add(callback);
      return { dispose: () => cursorListeners.delete(callback) };
    },
    typeText: (text: string) => {
      model.setValue(currentValue + text);
      currentValue = model.getValue();
      contentListeners.forEach((listener) => {
        listener();
      });
    },
    pressCommand: (keybinding: number) => {
      commandHandlers.get(keybinding)?.();
    },
    /** Test seam: move the cursor and notify cursor-position listeners. */
    moveCursor,
  };
  return editor;
}

export function createStubDiffEditor() {
  const stub = {
    dispose: vi.fn(),
    setModel: vi.fn((models: { original: StubModel; modified: StubModel }) => {
      stub.models = models;
    }),
    updateOptions: vi.fn(),
    models: null as { original: StubModel; modified: StubModel } | null,
  };
  return stub;
}

export class StubRange {
  constructor(
    readonly startLineNumber: number,
    readonly startColumn: number,
    readonly endLineNumber: number,
    readonly endColumn: number,
  ) {}
}

export class StubPosition {
  constructor(
    readonly lineNumber: number,
    readonly column: number,
  ) {}
}

export class StubUri {
  readonly scheme: string;
  readonly path: string;

  constructor(
    private readonly value: string,
    scheme = "file",
    path = value,
  ) {
    this.scheme = scheme;
    this.path = path;
  }

  static parse(value: string): StubUri {
    const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/.exec(value);
    if (!match) return new StubUri(value);
    return new StubUri(value, match[1], match[2]);
  }

  static file(path: string): StubUri {
    return new StubUri(`file://${path}`, "file", path);
  }

  toString(): string {
    return this.value;
  }
}

export const STUB_MARKER_SEVERITY = {
  Hint: 1,
  Info: 2,
  Warning: 4,
  Error: 8,
} as const;

function createDisposable() {
  return { dispose: vi.fn() };
}

function createDiagnosticsDefaults(initial: Record<string, unknown>) {
  let current = { ...initial };
  return {
    getDiagnosticsOptions: vi.fn(() => ({ ...current })),
    setDiagnosticsOptions: vi.fn((next: Record<string, unknown>) => {
      current = { ...next };
    }),
    get diagnosticsOptions() {
      return { ...current };
    },
  };
}

function createOptionsDefaults(initial: Record<string, unknown>) {
  let current = { ...initial };
  return {
    get options() {
      return { ...current };
    },
    setOptions: vi.fn((next: Record<string, unknown>) => {
      current = { ...next };
    }),
  };
}

function createModeDefaults(initial: Record<string, unknown>) {
  let current = { ...initial };
  return {
    get modeConfiguration() {
      return { ...current };
    },
    setModeConfiguration: vi.fn((next: Record<string, unknown>) => {
      current = { ...next };
    }),
  };
}

function createLanguages() {
  return {
    registerCompletionItemProvider: vi.fn(() => createDisposable()),
    registerHoverProvider: vi.fn(() => createDisposable()),
    registerSignatureHelpProvider: vi.fn(() => createDisposable()),
    registerDefinitionProvider: vi.fn(() => createDisposable()),
    registerReferenceProvider: vi.fn(() => createDisposable()),
    registerDocumentFormattingEditProvider: vi.fn(() => createDisposable()),
    registerDocumentSymbolProvider: vi.fn(() => createDisposable()),
    registerLinkProvider: vi.fn(() => createDisposable()),
  };
}

export function createStubRuntime() {
  const modelsByValue = new Map<string, StubModel>();
  const markersByModel = new Map<string, StubMarkerData[]>();
  const editor = {
    createModel: vi.fn((value: string, language?: string) => {
      const model = createStubModel(value, language);
      modelsByValue.set(value, model);
      modelRegistry.set(model, true);
      return model;
    }),
    create: vi.fn((host: HTMLElement, options: { model?: StubModel } = {}) => {
      host.dataset.stubEditor = "mounted";
      if (!options.model) throw new Error("stub editor requires a model");
      return createStubEditor(options.model);
    }),
    createDiffEditor: vi.fn((host: HTMLElement) => {
      host.dataset.stubDiffEditor = "mounted";
      return createStubDiffEditor();
    }),
    setModelLanguage: vi.fn((model: StubModel, language: string) =>
      model.setLanguage(language),
    ),
    registerEditorOpener: vi.fn(() => createDisposable()),
    registerLinkOpener: vi.fn(() => createDisposable()),
    defineTheme: vi.fn(),
    setTheme: vi.fn(),
    setModelMarkers: vi.fn(
      (model: StubModel, owner: string, markers: StubMarkerData[]) => {
        markersByModel.set(`${String(model.uri)}::${owner}`, markers);
      },
    ),
    getModelMarkers: vi.fn(
      (filter: {
        owner?: string;
        resource?: { toString(): string };
        take?: number;
      }) => {
        if (!filter.resource) {
          const all: StubMarkerData[] = [];
          for (const [key, markers] of markersByModel) {
            if (!filter.owner || key.endsWith(`::${filter.owner}`)) {
              all.push(...markers);
            }
          }
          return all;
        }
        const key = `${String(filter.resource)}::${filter.owner ?? ""}`;
        return markersByModel.get(key) ?? [];
      },
    ),
  };
  const runtime = {
    editor,
    languages: createLanguages(),
    Uri: StubUri,
    Range: StubRange,
    Position: StubPosition,
    MarkerSeverity: STUB_MARKER_SEVERITY,
    typescript: {
      typescriptDefaults: createDiagnosticsDefaults({
        noSemanticValidation: false,
      }),
      javascriptDefaults: createDiagnosticsDefaults({
        noSemanticValidation: false,
      }),
    },
    json: {
      jsonDefaults: createDiagnosticsDefaults({ validate: true }),
    },
    css: {
      cssDefaults: createOptionsDefaults({ validate: true }),
    },
    html: {
      htmlDefaults: createModeDefaults({ diagnostics: true }),
    },
    KeyMod: { CtrlCmd: 2048 },
    KeyCode: { KeyS: 49 },
  };
  return runtime as unknown as StubRuntime;
}

type Mock = ReturnType<typeof vi.fn>;

export type StubRuntime = MonacoRuntime & {
  editor: {
    createModel: Mock;
    create: Mock;
    createDiffEditor: Mock;
    setModelLanguage: Mock;
    registerEditorOpener: Mock;
    registerLinkOpener: Mock;
    defineTheme: Mock;
    setTheme: Mock;
    setModelMarkers: Mock;
    getModelMarkers: Mock;
  };
  languages: {
    registerCompletionItemProvider: Mock;
    registerHoverProvider: Mock;
    registerSignatureHelpProvider: Mock;
    registerDefinitionProvider: Mock;
    registerReferenceProvider: Mock;
    registerDocumentFormattingEditProvider: Mock;
    registerDocumentSymbolProvider: Mock;
    registerLinkProvider: Mock;
  };
  typescript: {
    typescriptDefaults: {
      getDiagnosticsOptions: Mock;
      setDiagnosticsOptions: Mock;
    };
    javascriptDefaults: {
      getDiagnosticsOptions: Mock;
      setDiagnosticsOptions: Mock;
    };
  };
  json: {
    jsonDefaults: {
      getDiagnosticsOptions: Mock;
      setDiagnosticsOptions: Mock;
      diagnosticsOptions: Record<string, unknown>;
    };
  };
  css: {
    cssDefaults: {
      options: Record<string, unknown>;
      setOptions: Mock;
    };
  };
  html: {
    htmlDefaults: {
      modeConfiguration: Record<string, unknown>;
      setModeConfiguration: Mock;
    };
  };
};
