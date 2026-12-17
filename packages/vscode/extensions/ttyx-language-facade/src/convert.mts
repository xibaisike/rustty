import type * as vscode from "vscode";

interface Position {
  line: number;
  character: number;
}

interface Range {
  start: Position;
  end: Position;
}

interface TextEdit {
  range: Range;
  newText: string;
}

interface Location {
  uri: string;
  range: Range;
}

interface LocationLink {
  targetUri: string;
  targetRange: Range;
  targetSelectionRange?: Range;
  originSelectionRange?: Range;
}

interface Documentation {
  kind: "markdown";
  value: string;
}

interface InsertReplaceEdit {
  newText: string;
  insert: Range;
  replace: Range;
}

interface CompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string | Documentation;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  commitCharacters?: string[];
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: TextEdit | InsertReplaceEdit;
  range?: Range;
  additionalTextEdits?: TextEdit[];
  tags?: number[];
  command?: { title: string; command: string; arguments?: unknown[] };
}

interface ParameterInformation {
  label: string | [number, number] | undefined;
  documentation?: string | Documentation;
}

interface SignatureInformation {
  label: string;
  parameters: ParameterInformation[];
  documentation?: string | Documentation;
  activeParameter?: number;
}

interface SignatureHelp {
  signatures: SignatureInformation[];
  activeSignature?: number;
  activeParameter?: number;
}

interface DocumentSymbol {
  name: string;
  kind: number;
  range: Range;
  detail?: string;
  selectionRange: Range;
  children?: DocumentSymbol[];
}

interface Diagnostic {
  range: Range;
  message: string;
  severity?: number;
  source?: string;
  code?: string | number;
  tags?: number[];
  relatedInformation?: { location: Location; message: string }[];
}

// Providers report either kind of symbol, and neither shape is guaranteed.
type SymbolLike = {
  name?: unknown;
  kind?: unknown;
  detail?: unknown;
  range?: vscode.Range;
  selectionRange?: vscode.Range;
  children?: SymbolLike[];
  location?: { range?: vscode.Range };
};

function isPosition(value: unknown): value is Position {
  return (
    !!value &&
    typeof (value as Position).line === "number" &&
    typeof (value as Position).character === "number"
  );
}

function isRange(value: unknown): value is vscode.Range {
  const range = value as vscode.Range | undefined;
  return isPosition(range?.start) && isPosition(range?.end);
}

function toLspRange(range: vscode.Range | undefined): Range | undefined {
  if (!isRange(range)) return undefined;
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

function toDocumentation(
  value: string | vscode.MarkdownString | undefined,
): string | Documentation | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value.value === "string") {
    return { kind: "markdown", value: value.value };
  }
  return undefined;
}

function toTextEdit(edit: vscode.TextEdit | undefined): TextEdit | undefined {
  const range = toLspRange(edit?.range);
  if (!edit || range === undefined) return undefined;
  return {
    range,
    newText: typeof edit.newText === "string" ? edit.newText : "",
  };
}

function toLocation(entry: vscode.Location | undefined): Location | undefined {
  const range = toLspRange(entry?.range);
  if (!entry?.uri || range === undefined) return undefined;
  return { uri: entry.uri.toString(), range };
}

function toLocationLink(
  entry: vscode.LocationLink | undefined,
): LocationLink | undefined {
  const targetRange = toLspRange(entry?.targetRange);
  if (!entry?.targetUri || targetRange === undefined) return undefined;
  const link: LocationLink = {
    targetUri: entry.targetUri.toString(),
    targetRange,
  };
  const targetSelectionRange = toLspRange(entry.targetSelectionRange);
  if (targetSelectionRange !== undefined) {
    link.targetSelectionRange = targetSelectionRange;
  }
  const originSelectionRange = toLspRange(entry.originSelectionRange);
  if (originSelectionRange !== undefined) {
    link.originSelectionRange = originSelectionRange;
  }
  return link;
}

export function convertHover(
  hovers: readonly vscode.Hover[] | undefined,
): { contents: Documentation; range?: Range } | null {
  const values: string[] = [];
  let range: Range | undefined;
  for (const hover of Array.isArray(hovers) ? hovers : []) {
    if (!hover) continue;
    if (range === undefined) range = toLspRange(hover.range);
    for (const content of hover.contents ?? []) {
      const value = typeof content === "string" ? content : content?.value;
      if (typeof value === "string" && value !== "") values.push(value);
    }
  }
  if (values.length === 0) return null;
  const result: { contents: Documentation; range?: Range } = {
    contents: { kind: "markdown", value: values.join("\n\n") },
  };
  if (range !== undefined) result.range = range;
  return result;
}

function insertText(
  value: string | vscode.SnippetString | undefined,
): { text: string; snippet: boolean } | undefined {
  if (typeof value === "string") return { text: value, snippet: false };
  if (value && typeof value.value === "string") {
    return { text: value.value, snippet: true };
  }
  return undefined;
}

function insertReplaceEdit(
  range: vscode.CompletionItem["range"],
  newText: string,
): InsertReplaceEdit | undefined {
  const inserting = range as
    | { inserting?: vscode.Range; replacing?: vscode.Range }
    | undefined;
  const insert = toLspRange(inserting?.inserting);
  const replace = toLspRange(inserting?.replacing);
  if (insert === undefined || replace === undefined) return undefined;
  return { newText, insert, replace };
}

function convertCompletionItem(item: vscode.CompletionItem): CompletionItem {
  const result: CompletionItem = {
    label: typeof item.label === "string" ? item.label : "",
  };
  if (typeof item.kind === "number") result.kind = item.kind + 1;
  if (typeof item.detail === "string") result.detail = item.detail;
  const documentation = toDocumentation(item.documentation);
  if (documentation !== undefined) result.documentation = documentation;
  if (typeof item.sortText === "string") result.sortText = item.sortText;
  if (typeof item.filterText === "string") result.filterText = item.filterText;
  if (item.preselect === true) result.preselect = true;
  const commitCharacters = Array.isArray(item.commitCharacters)
    ? item.commitCharacters.filter((value) => typeof value === "string")
    : [];
  if (commitCharacters.length > 0) result.commitCharacters = commitCharacters;
  const insert = insertText(item.insertText);
  if (insert !== undefined) {
    result.insertText = insert.text;
    if (insert.snippet) result.insertTextFormat = 2;
  }
  const textEdit =
    toTextEdit(item.textEdit as vscode.TextEdit | undefined) ??
    insertReplaceEdit(item.range, insert?.text ?? result.label);
  if (textEdit !== undefined) {
    result.textEdit = textEdit;
  } else {
    const range = toLspRange(item.range as vscode.Range | undefined);
    if (range !== undefined) result.range = range;
  }
  const additionalTextEdits = Array.isArray(item.additionalTextEdits)
    ? item.additionalTextEdits
        .map(toTextEdit)
        .filter((edit) => edit !== undefined)
    : [];
  if (additionalTextEdits.length > 0) {
    result.additionalTextEdits = additionalTextEdits;
  }
  if (Array.isArray(item.tags) && item.tags.length > 0) {
    result.tags = [...item.tags];
  }
  if (item.command && typeof item.command.command === "string") {
    result.command = {
      title:
        typeof item.command.title === "string"
          ? item.command.title
          : item.command.command,
      command: item.command.command,
    };
    if (Array.isArray(item.command.arguments)) {
      result.command.arguments = item.command.arguments;
    }
  }
  return result;
}

export function convertCompletion(result: vscode.CompletionList | undefined): {
  isIncomplete: boolean;
  items: CompletionItem[];
} {
  return {
    isIncomplete: result?.isIncomplete === true,
    items: Array.isArray(result?.items)
      ? result.items.map(convertCompletionItem)
      : [],
  };
}

export function convertSignatureHelp(
  help: vscode.SignatureHelp | undefined,
): SignatureHelp | null {
  if (!help || !Array.isArray(help.signatures)) return null;
  const signatures = help.signatures.map((signature) => {
    const converted: SignatureInformation = {
      label: typeof signature.label === "string" ? signature.label : "",
      parameters: [],
    };
    const documentation = toDocumentation(signature.documentation);
    if (documentation !== undefined) converted.documentation = documentation;
    if (Array.isArray(signature.parameters)) {
      converted.parameters = signature.parameters.map((parameter) => {
        const entry: ParameterInformation = { label: parameter?.label };
        const parameterDocumentation = toDocumentation(
          parameter?.documentation,
        );
        if (parameterDocumentation !== undefined) {
          entry.documentation = parameterDocumentation;
        }
        return entry;
      });
    }
    if (typeof signature.activeParameter === "number") {
      converted.activeParameter = signature.activeParameter;
    }
    return converted;
  });
  const result: SignatureHelp = { signatures };
  if (typeof help.activeSignature === "number") {
    result.activeSignature = help.activeSignature;
  }
  if (typeof help.activeParameter === "number") {
    result.activeParameter = help.activeParameter;
  }
  return result;
}

export function convertDefinition(
  result: readonly (vscode.Location | vscode.LocationLink)[] | undefined,
): (Location | LocationLink)[] {
  if (!Array.isArray(result)) return [];
  return result
    .map((entry) => {
      const link = entry as vscode.LocationLink | undefined;
      return link?.targetUri
        ? toLocationLink(link)
        : toLocation(entry as vscode.Location | undefined);
    })
    .filter((entry) => entry !== undefined);
}

export function convertReferences(
  result: readonly vscode.Location[] | undefined,
): Location[] {
  if (!Array.isArray(result)) return [];
  return result.map(toLocation).filter((entry) => entry !== undefined);
}

function convertDocumentSymbol(
  symbol: SymbolLike | undefined,
): DocumentSymbol | undefined {
  if (!symbol) return undefined;
  const range = toLspRange(symbol.range ?? symbol.location?.range);
  if (range === undefined) return undefined;
  const result: DocumentSymbol = {
    name: typeof symbol.name === "string" ? symbol.name : "",
    kind: typeof symbol.kind === "number" ? symbol.kind + 1 : 1,
    range,
    selectionRange: toLspRange(symbol.selectionRange) ?? range,
  };
  if (typeof symbol.detail === "string" && symbol.detail !== "") {
    result.detail = symbol.detail;
  }
  const children = Array.isArray(symbol.children)
    ? symbol.children
        .map(convertDocumentSymbol)
        .filter((child) => child !== undefined)
    : [];
  if (children.length > 0) result.children = children;
  return result;
}

export function convertDocumentSymbols(
  result:
    | readonly (vscode.DocumentSymbol | vscode.SymbolInformation)[]
    | undefined,
): DocumentSymbol[] {
  if (!Array.isArray(result)) return [];
  return result
    .map(convertDocumentSymbol)
    .filter((symbol) => symbol !== undefined);
}

export function convertFormatting(
  result: readonly vscode.TextEdit[] | undefined,
): TextEdit[] {
  if (!Array.isArray(result)) return [];
  return result.map(toTextEdit).filter((edit) => edit !== undefined);
}

function diagnosticCode(
  code: vscode.Diagnostic["code"],
): string | number | undefined {
  if (typeof code === "string" || typeof code === "number") return code;
  if (
    code &&
    (typeof code.value === "string" || typeof code.value === "number")
  ) {
    return code.value;
  }
  return undefined;
}

function convertRelatedInformation(
  entries: readonly vscode.DiagnosticRelatedInformation[] | undefined,
): { location: Location; message: string }[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => {
      const location = toLocation(entry?.location);
      if (location === undefined) return undefined;
      return {
        location,
        message: typeof entry.message === "string" ? entry.message : "",
      };
    })
    .filter((entry) => entry !== undefined);
}

export function convertDiagnostic(
  diagnostic: vscode.Diagnostic | undefined,
): Diagnostic | undefined {
  if (!diagnostic) return undefined;
  const range = toLspRange(diagnostic.range);
  if (range === undefined) return undefined;
  const result: Diagnostic = {
    range,
    message: typeof diagnostic.message === "string" ? diagnostic.message : "",
  };
  if (typeof diagnostic.severity === "number") {
    result.severity = diagnostic.severity + 1;
  }
  if (typeof diagnostic.source === "string") result.source = diagnostic.source;
  const code = diagnosticCode(diagnostic.code);
  if (code !== undefined) result.code = code;
  if (Array.isArray(diagnostic.tags) && diagnostic.tags.length > 0) {
    result.tags = [...diagnostic.tags];
  }
  const relatedInformation = convertRelatedInformation(
    diagnostic.relatedInformation,
  );
  if (relatedInformation.length > 0) {
    result.relatedInformation = relatedInformation;
  }
  return result;
}
