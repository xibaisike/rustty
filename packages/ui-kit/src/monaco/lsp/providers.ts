// Monaco language-intelligence bridge (spec "Monaco language-intelligence
// wiring"): registers the server-backed providers against the loaded runtime
// when a document binds, and converts LSP payloads into monaco shapes.
//
// Providers are registered per monaco language but must answer only for the
// one bound model: a client can serve several documents of the same language,
// each with its own provider registration.

import type { MonacoRuntime } from "../loader";
import type { ITextModel } from "../monaco-runtime";
import type {
  LspCompletionItem,
  LspDiagnostic,
  LspDisposable,
  LspDocumentSymbol,
  LspHover,
  LspLocation,
  LspLocationLink,
  LspRange,
  LspSignatureHelp,
} from "./types";

export interface LspProviderContext {
  runtime: MonacoRuntime;
  model: ITextModel;
  documentUri: string;
  /** False once the binding is unbound/disposed; providers stop answering. */
  isActive(): boolean;
  /** Sends a request once the handshake has completed; rejects on transport
   * errors. Providers swallow those and answer null. */
  request(method: string, params: unknown): Promise<unknown>;
  /** Called with every normalized `documentSymbol` answer so the binding can
   * keep its cursor trail cache warm. */
  onSymbols(symbols: LspDocumentSymbol[]): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPosition(value: unknown): value is Record<string, number> {
  return (
    isRecord(value) &&
    typeof value.line === "number" &&
    typeof value.character === "number"
  );
}

export function isLspRange(value: unknown): value is LspRange {
  return isRecord(value) && isPosition(value.start) && isPosition(value.end);
}

export function toLspPosition(position: {
  lineNumber: number;
  column: number;
}): { line: number; character: number } {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

export function toLspRange(range: {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}): LspRange {
  return {
    start: {
      line: range.startLineNumber - 1,
      character: range.startColumn - 1,
    },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
  };
}

export function toMonacoRange(
  runtime: MonacoRuntime,
  range: LspRange,
): monaco.IRange {
  return new runtime.Range(
    range.start.line + 1,
    range.start.character + 1,
    range.end.line + 1,
    range.end.character + 1,
  );
}

/** Monaco's CompletionItemKind order is not the LSP order (Text is 18 here,
 * not 1), so completion kinds need an explicit table. */
const COMPLETION_KINDS: readonly number[] = [
  // LSP 1..25 → monaco CompletionItemKind
  18, // Text
  0, // Method
  1, // Function
  2, // Constructor
  3, // Field
  4, // Variable
  5, // Class
  7, // Interface
  8, // Module
  9, // Property
  12, // Unit
  13, // Value
  15, // Enum
  17, // Keyword
  28, // Snippet
  19, // Color
  20, // File
  21, // Reference
  23, // Folder
  16, // EnumMember
  14, // Constant
  6, // Struct
  10, // Event
  11, // Operator
  24, // TypeParameter
];

function toMonacoCompletionKind(
  kind: unknown,
): monaco.languages.CompletionItemKind {
  const lspKind = typeof kind === "number" ? kind : 1;
  const monacoKind = COMPLETION_KINDS[lspKind - 1] ?? 18;
  return monacoKind as monaco.languages.CompletionItemKind;
}

/** LSP SymbolKind is monaco SymbolKind + 1. */
function toMonacoSymbolKind(kind: unknown): monaco.languages.SymbolKind {
  const lspKind = typeof kind === "number" ? kind : 1;
  const monacoKind = Math.min(Math.max(lspKind - 1, 0), 25);
  return monacoKind as monaco.languages.SymbolKind;
}

function toMonacoSeverity(
  runtime: MonacoRuntime,
  severity: unknown,
): monaco.MarkerSeverity {
  switch (severity) {
    case 1:
      return runtime.MarkerSeverity.Error;
    case 2:
      return runtime.MarkerSeverity.Warning;
    case 3:
      return runtime.MarkerSeverity.Info;
    case 4:
      return runtime.MarkerSeverity.Hint;
    default:
      return runtime.MarkerSeverity.Error;
  }
}

function markupString(value: unknown): monaco.IMarkdownString | undefined {
  if (typeof value === "string") return { value };
  if (!isRecord(value) || typeof value.value !== "string") return undefined;
  if (typeof value.language === "string") {
    return { value: `\`\`\`${value.language}\n${value.value}\n\`\`\`` };
  }
  return { value: value.value };
}

function toDocumentation(
  value: unknown,
): string | monaco.IMarkdownString | undefined {
  if (typeof value === "string") return value;
  if (!isRecord(value) || typeof value.value !== "string") return undefined;
  // MarkupContent { kind, value }. Plaintext is still rendered as markdown by
  // monaco; keeping the raw value is the least surprising conversion.
  return { value: value.value };
}

function toHoverContents(contents: unknown): monaco.IMarkdownString[] {
  const entries = Array.isArray(contents) ? contents : [contents];
  const out: monaco.IMarkdownString[] = [];
  for (const entry of entries) {
    const converted = markupString(entry);
    if (converted) out.push(converted);
  }
  return out;
}

function toMonacoTextEdits(
  runtime: MonacoRuntime,
  raw: unknown,
): monaco.editor.ISingleEditOperation[] {
  if (!Array.isArray(raw)) return [];
  const edits: monaco.editor.ISingleEditOperation[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (!isLspRange(entry.range) || typeof entry.newText !== "string") continue;
    edits.push({
      range: toMonacoRange(runtime, entry.range),
      text: entry.newText,
    });
  }
  return edits;
}

export function toMonacoLocations(
  runtime: MonacoRuntime,
  raw: unknown,
): monaco.languages.Location[] | null {
  if (raw === null || raw === undefined) return null;
  const entries = Array.isArray(raw) ? raw : [raw];
  const locations: monaco.languages.Location[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const link = entry as unknown as LspLocationLink;
    if (typeof link.targetUri === "string" && isLspRange(link.targetRange)) {
      const range = isLspRange(link.targetSelectionRange)
        ? link.targetSelectionRange
        : link.targetRange;
      locations.push({
        uri: runtime.Uri.parse(link.targetUri),
        range: toMonacoRange(runtime, range),
      });
      continue;
    }
    const location = entry as unknown as LspLocation;
    if (typeof location.uri === "string" && isLspRange(location.range)) {
      locations.push({
        uri: runtime.Uri.parse(location.uri),
        range: toMonacoRange(runtime, location.range),
      });
    }
  }
  return locations.length > 0 ? locations : null;
}

function normalizeSymbol(value: unknown): LspDocumentSymbol | null {
  if (!isRecord(value) || typeof value.name !== "string") return null;
  const location = isRecord(value.location) ? value.location : null;
  const fallbackRange =
    location && isLspRange(location.range) ? location.range : null;
  const range = isLspRange(value.range) ? value.range : fallbackRange;
  if (!range) return null;
  const selectionRange = isLspRange(value.selectionRange)
    ? value.selectionRange
    : range;
  const children = Array.isArray(value.children)
    ? value.children
        .map((child) => normalizeSymbol(child))
        .filter((child): child is LspDocumentSymbol => child !== null)
    : [];
  const detail = typeof value.detail === "string" ? value.detail : undefined;
  const symbol: LspDocumentSymbol = {
    name: value.name,
    kind: typeof value.kind === "number" ? value.kind : 1,
    range,
    selectionRange,
  };
  if (detail !== undefined) symbol.detail = detail;
  if (children.length > 0) symbol.children = children;
  return symbol;
}

/** Normalizes the two legal `documentSymbol` answers (hierarchical
 * `DocumentSymbol[]` and flat `SymbolInformation[]`) into one tree shape. */
export function normalizeDocumentSymbols(raw: unknown): LspDocumentSymbol[] {
  if (!Array.isArray(raw)) return [];
  const symbols: LspDocumentSymbol[] = [];
  for (const entry of raw) {
    const symbol = normalizeSymbol(entry);
    if (symbol) symbols.push(symbol);
  }
  return symbols;
}

function toMonacoDocumentSymbol(
  runtime: MonacoRuntime,
  symbol: LspDocumentSymbol,
): monaco.languages.DocumentSymbol {
  const converted: monaco.languages.DocumentSymbol = {
    name: symbol.name,
    detail: symbol.detail ?? "",
    kind: toMonacoSymbolKind(symbol.kind),
    tags: [],
    range: toMonacoRange(runtime, symbol.range),
    selectionRange: toMonacoRange(runtime, symbol.selectionRange),
  };
  if (symbol.children && symbol.children.length > 0) {
    converted.children = symbol.children.map((child) =>
      toMonacoDocumentSymbol(runtime, child),
    );
  }
  return converted;
}

/** Diagnostics → monaco markers (severity, range, message, source). */
export function toMonacoMarkers(
  runtime: MonacoRuntime,
  diagnostics: readonly LspDiagnostic[],
): monaco.editor.IMarkerData[] {
  const markers: monaco.editor.IMarkerData[] = [];
  for (const diagnostic of diagnostics) {
    if (!isRecord(diagnostic) || !isLspRange(diagnostic.range)) continue;
    const message =
      typeof diagnostic.message === "string" ? diagnostic.message : "";
    const marker: monaco.editor.IMarkerData = {
      severity: toMonacoSeverity(runtime, diagnostic.severity),
      message,
      startLineNumber: diagnostic.range.start.line + 1,
      startColumn: diagnostic.range.start.character + 1,
      endLineNumber: diagnostic.range.end.line + 1,
      endColumn: diagnostic.range.end.character + 1,
    };
    if (typeof diagnostic.source === "string")
      marker.source = diagnostic.source;
    const code = diagnostic.code;
    if (typeof code === "string" || typeof code === "number") {
      marker.code = String(code);
    }
    markers.push(marker);
  }
  return markers;
}

async function ask(
  context: LspProviderContext,
  method: string,
  params: unknown,
): Promise<unknown | null> {
  if (!context.isActive()) return null;
  try {
    return await context.request(method, params);
  } catch {
    return null;
  }
}

function documentIdentifier(context: LspProviderContext) {
  return { uri: context.documentUri };
}

function wordRange(
  runtime: MonacoRuntime,
  model: ITextModel,
  position: monaco.Position,
): monaco.IRange {
  const word = model.getWordUntilPosition(position);
  return new runtime.Range(
    position.lineNumber,
    word.startColumn,
    position.lineNumber,
    position.column,
  );
}

/** Completion items carry their raw LSP payload so `completionItem/resolve`
 * can send it back verbatim (`data`, tags, textEdit, ...). */
const lspCompletionItems = new WeakMap<object, LspCompletionItem>();

function toCompletionRange(
  runtime: MonacoRuntime,
  model: ITextModel,
  position: monaco.Position,
  raw: LspCompletionItem,
): {
  range: monaco.IRange | monaco.languages.CompletionItemRanges;
  insertText: string;
} | null {
  const textEdit = isRecord(raw.textEdit) ? raw.textEdit : null;
  if (
    textEdit &&
    typeof textEdit.newText === "string" &&
    isLspRange(textEdit.insert) &&
    isLspRange(textEdit.replace)
  ) {
    return {
      range: {
        insert: toMonacoRange(runtime, textEdit.insert),
        replace: toMonacoRange(runtime, textEdit.replace),
      },
      insertText: textEdit.newText,
    };
  }
  if (
    textEdit &&
    typeof textEdit.newText === "string" &&
    isLspRange(textEdit.range)
  ) {
    return {
      range: toMonacoRange(runtime, textEdit.range),
      insertText: textEdit.newText,
    };
  }
  const label =
    typeof raw.label === "string" ? raw.label : (raw.label?.label ?? "");
  const insertText =
    typeof raw.insertText === "string" ? raw.insertText : label;
  if (isLspRange(raw.range)) {
    return { range: toMonacoRange(runtime, raw.range), insertText };
  }
  return { range: wordRange(runtime, model, position), insertText };
}

function toCompletionItem(
  runtime: MonacoRuntime,
  model: ITextModel,
  position: monaco.Position,
  raw: unknown,
): monaco.languages.CompletionItem | null {
  if (!isRecord(raw)) return null;
  const item = raw as unknown as LspCompletionItem;
  const label = typeof item.label === "string" ? item.label : item.label?.label;
  if (typeof label !== "string") return null;
  const range = toCompletionRange(runtime, model, position, item);
  if (!range) return null;
  const converted: monaco.languages.CompletionItem = {
    label,
    kind: toMonacoCompletionKind(item.kind),
    insertText: range.insertText,
    range: range.range,
  };
  if (typeof item.detail === "string") converted.detail = item.detail;
  const documentation = toDocumentation(item.documentation);
  if (documentation !== undefined) converted.documentation = documentation;
  if (typeof item.sortText === "string") converted.sortText = item.sortText;
  if (typeof item.filterText === "string") {
    converted.filterText = item.filterText;
  }
  if (item.preselect === true) converted.preselect = true;
  if (Array.isArray(item.commitCharacters)) {
    converted.commitCharacters = item.commitCharacters.filter(
      (value): value is string => typeof value === "string",
    );
  }
  if (item.insertTextFormat === 2) {
    // CompletionItemInsertTextRule.InsertAsSnippet
    converted.insertTextRules =
      4 as unknown as monaco.languages.CompletionItemInsertTextRule;
  }
  const additionalTextEdits = toMonacoTextEdits(
    runtime,
    item.additionalTextEdits,
  );
  if (additionalTextEdits.length > 0) {
    converted.additionalTextEdits = additionalTextEdits;
  }
  if (item.deprecated === true || item.tags?.includes(1)) {
    converted.tags = [1 as unknown as monaco.languages.CompletionItemTag];
  }
  lspCompletionItems.set(converted, item);
  return converted;
}

function completionProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.CompletionItemProvider {
  return {
    provideCompletionItems: async (model, position, completionContext) => {
      if (model !== context.model) return null;
      const triggerKind = completionContext
        ? completionContext.triggerKind === 0
          ? 1
          : completionContext.triggerKind === 1
            ? 2
            : 3
        : 1;
      const result = await ask(context, "textDocument/completion", {
        textDocument: documentIdentifier(context),
        position: toLspPosition(position),
        context: {
          triggerKind,
          ...(completionContext?.triggerCharacter
            ? { triggerCharacter: completionContext.triggerCharacter }
            : {}),
        },
      });
      if (result === null || result === undefined) return null;
      const list = Array.isArray(result)
        ? result
        : isRecord(result) && Array.isArray(result.items)
          ? result.items
          : [];
      const suggestions: monaco.languages.CompletionItem[] = [];
      for (const entry of list) {
        const converted = toCompletionItem(runtime, model, position, entry);
        if (converted) suggestions.push(converted);
      }
      const incomplete =
        isRecord(result) && result.isIncomplete === true ? true : undefined;
      return incomplete ? { suggestions, incomplete } : { suggestions };
    },
    resolveCompletionItem: async (item) => {
      const original = lspCompletionItems.get(item as object);
      if (!original || !context.isActive()) return item;
      const resolved = await ask(context, "completionItem/resolve", original);
      if (!isRecord(resolved)) return item;
      if (typeof resolved.detail === "string") item.detail = resolved.detail;
      const documentation = toDocumentation(
        resolved.documentation ?? original.documentation,
      );
      if (documentation !== undefined) item.documentation = documentation;
      const additionalTextEdits = toMonacoTextEdits(
        runtime,
        resolved.additionalTextEdits,
      );
      if (additionalTextEdits.length > 0) {
        item.additionalTextEdits = additionalTextEdits;
      }
      return item;
    },
  };
}

function hoverProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.HoverProvider {
  return {
    provideHover: async (model, position) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/hover", {
        textDocument: documentIdentifier(context),
        position: toLspPosition(position),
      });
      if (!isRecord(result)) return null;
      const hover = result as unknown as LspHover;
      const contents = toHoverContents(hover.contents);
      if (contents.length === 0) return null;
      if (isLspRange(hover.range)) {
        return { contents, range: toMonacoRange(runtime, hover.range) };
      }
      return { contents };
    },
  };
}

function signatureHelpProvider(
  context: LspProviderContext,
): monaco.languages.SignatureHelpProvider {
  return {
    provideSignatureHelp: async (model, position, _token, signatureContext) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/signatureHelp", {
        textDocument: documentIdentifier(context),
        position: toLspPosition(position),
        context: {
          triggerKind: signatureContext.triggerKind,
          ...(signatureContext.triggerCharacter
            ? { triggerCharacter: signatureContext.triggerCharacter }
            : {}),
          isRetrigger: signatureContext.isRetrigger,
        },
      });
      if (!isRecord(result)) return null;
      const help = result as unknown as LspSignatureHelp;
      if (!Array.isArray(help.signatures)) return null;
      const signatures: monaco.languages.SignatureInformation[] =
        help.signatures.map((signature) => {
          const converted: monaco.languages.SignatureInformation = {
            label: typeof signature.label === "string" ? signature.label : "",
            parameters: Array.isArray(signature.parameters)
              ? signature.parameters.map((parameter) => {
                  const info: monaco.languages.ParameterInformation = {
                    label: parameter.label,
                  };
                  const documentation = toDocumentation(
                    parameter.documentation,
                  );
                  if (documentation !== undefined) {
                    info.documentation = documentation;
                  }
                  return info;
                })
              : [],
          };
          const documentation = toDocumentation(signature.documentation);
          if (documentation !== undefined) {
            converted.documentation = documentation;
          }
          if (typeof signature.activeParameter === "number") {
            converted.activeParameter = signature.activeParameter;
          }
          return converted;
        });
      const value: monaco.languages.SignatureHelp = {
        signatures,
        activeSignature:
          typeof help.activeSignature === "number" ? help.activeSignature : 0,
        activeParameter:
          typeof help.activeParameter === "number" ? help.activeParameter : 0,
      };
      return { value, dispose: () => {} };
    },
  };
}

function definitionProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.DefinitionProvider {
  return {
    provideDefinition: async (model, position) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/definition", {
        textDocument: documentIdentifier(context),
        position: toLspPosition(position),
      });
      return toMonacoLocations(runtime, result);
    },
  };
}

function referenceProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.ReferenceProvider {
  return {
    provideReferences: async (model, position, referenceContext) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/references", {
        textDocument: documentIdentifier(context),
        position: toLspPosition(position),
        context: {
          includeDeclaration: referenceContext.includeDeclaration,
        },
      });
      return toMonacoLocations(runtime, result);
    },
  };
}

function toFormattingEdits(
  runtime: MonacoRuntime,
  raw: unknown,
): monaco.languages.TextEdit[] {
  if (!Array.isArray(raw)) return [];
  const edits: monaco.languages.TextEdit[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (!isLspRange(entry.range) || typeof entry.newText !== "string") continue;
    edits.push({
      range: toMonacoRange(runtime, entry.range),
      text: entry.newText,
    });
  }
  return edits;
}

function formattingProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.DocumentFormattingEditProvider {
  return {
    provideDocumentFormattingEdits: async (model, options) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/formatting", {
        textDocument: documentIdentifier(context),
        options: {
          tabSize: options.tabSize,
          insertSpaces: options.insertSpaces,
        },
      });
      const edits = toFormattingEdits(runtime, result);
      return edits.length > 0 ? edits : null;
    },
  };
}

function documentSymbolProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.DocumentSymbolProvider {
  return {
    provideDocumentSymbols: async (model) => {
      if (model !== context.model) return null;
      const result = await ask(context, "textDocument/documentSymbol", {
        textDocument: documentIdentifier(context),
      });
      const symbols = normalizeDocumentSymbols(result);
      context.onSymbols(symbols);
      return symbols.map((symbol) => toMonacoDocumentSymbol(runtime, symbol));
    },
  };
}

/** Registers every server-backed provider for one bound document. The caller
 * owns the returned disposables and must dispose them on unbind. */
export function registerLspProviders(
  context: LspProviderContext,
): LspDisposable[] {
  const runtime = context.runtime;
  const languageId = context.model.getLanguageId() || "plaintext";
  const disposables: LspDisposable[] = [
    runtime.languages.registerCompletionItemProvider(
      languageId,
      completionProvider(context, runtime),
    ),
    runtime.languages.registerHoverProvider(
      languageId,
      hoverProvider(context, runtime),
    ),
    runtime.languages.registerSignatureHelpProvider(
      languageId,
      signatureHelpProvider(context),
    ),
    runtime.languages.registerDefinitionProvider(
      languageId,
      definitionProvider(context, runtime),
    ),
    runtime.languages.registerReferenceProvider(
      languageId,
      referenceProvider(context, runtime),
    ),
    runtime.languages.registerDocumentFormattingEditProvider(
      languageId,
      formattingProvider(context, runtime),
    ),
    runtime.languages.registerDocumentSymbolProvider(
      languageId,
      documentSymbolProvider(context, runtime),
    ),
  ];
  return disposables;
}
