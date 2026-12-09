// Import-path link source (spec "Import-path links"): detects module
// specifiers in the bound model's text and resolves each through the
// document's definition request. Monaco's links contribution renders the
// hover underline and routes activation through openerService; the kit's
// link opener (code-editor.tsx) claims only the URLs registered here.
//
// Detection is text-based (design D2): comments and string contents are
// masked before scanning for import/export statement shapes, so specifiers
// quoted inside comments or other strings never match. Resolve runs inside
// provideLinks, which monaco's LinkDetector debounces and recomputes on
// content changes — not per hover.

import type { MonacoRuntime } from "../loader";
import type { ITextModel } from "../monaco-runtime";
import {
  type LspProviderContext,
  toLspPosition,
  toMonacoLocations,
} from "./providers";
import type { LspDisposable } from "./types";

export interface ModuleSpecifier {
  /** Offset of the opening quote in the source text. */
  start: number;
  /** Offset just past the closing quote. */
  end: number;
  /** The specifier text between the quotes. */
  text: string;
}

/** A resolved import link: the clean target URI and its 1-based start. */
export interface ImportLinkTarget {
  uri: string;
  selection: { lineNumber: number; column: number };
}

const targetsByModel = new WeakMap<
  ITextModel,
  ReadonlyMap<string, ImportLinkTarget>
>();

/** The target a link provider registered for this model's URL, or null. */
export function importLinkTarget(
  model: ITextModel,
  url: string,
): ImportLinkTarget | null {
  return targetsByModel.get(model)?.get(url) ?? null;
}

/** Blanks comment and string contents (quotes and newlines survive) so
 * statement-shape regexes only see real code. Offsets are preserved. */
function maskCommentsAndStrings(source: string): string {
  const out = source.split("");
  const n = source.length;
  let i = 0;
  const blank = (index: number) => {
    if (source[index] !== "\n") out[index] = " ";
  };
  while (i < n) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") {
        out[i] = " ";
        i += 1;
      }
    } else if (c === "/" && source[i + 1] === "*") {
      blank(i);
      blank(i + 1);
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        blank(i);
        i += 1;
      }
      if (i < n) {
        blank(i);
        blank(i + 1);
        i += 2;
      }
    } else if (c === '"' || c === "'" || c === "`") {
      i += 1;
      while (i < n && source[i] !== c) {
        if (source[i] === "\\") {
          blank(i);
          i += 1;
          if (i < n) blank(i);
          i += 1;
          continue;
        }
        blank(i);
        i += 1;
      }
      if (i < n) i += 1;
    } else {
      i += 1;
    }
  }
  return out.join("");
}

// Statement shapes over the masked text. The clause class excludes quotes so
// a scan can never cross into a string literal, and `;` so it stays inside
// one statement. Specifier contents are read from the original text.
const SIDE_EFFECT_IMPORT = /(?:^|;)\s*import\s*(["'`])/gm;
const IMPORT_FROM = /(?:^|;)\s*import\b[^;'"`]*?\bfrom\s*(["'`])/gm;
const EXPORT_FROM = /(?:^|;)\s*export\b[^;'"`]*?\bfrom\s*(["'`])/gm;

/** Finds static `import … from`, side-effect `import`, and `export … from`
 * module specifiers. Dynamic `import(…)` and `require(…)` are out of scope. */
export function detectModuleSpecifiers(source: string): ModuleSpecifier[] {
  const masked = maskCommentsAndStrings(source);
  const byStart = new Map<number, ModuleSpecifier>();
  for (const pattern of [SIDE_EFFECT_IMPORT, IMPORT_FROM, EXPORT_FROM]) {
    pattern.lastIndex = 0;
    for (
      let match = pattern.exec(masked);
      match;
      match = pattern.exec(masked)
    ) {
      const quote = match.index + match[0].length - 1;
      if (byStart.has(quote)) continue;
      const quoteChar = masked[quote];
      let end = quote + 1;
      while (end < source.length && source[end] !== quoteChar) {
        if (source[end] === "\n") break;
        end += source[end] === "\\" ? 2 : 1;
      }
      if (end >= source.length || source[end] !== quoteChar) continue;
      const text = source.slice(quote + 1, end);
      if (text.length === 0) continue;
      byStart.set(quote, { start: quote, end: end + 1, text });
    }
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

/** 1-based monaco position for a text offset. */
function positionAt(
  offset: number,
  starts: readonly number[],
): { lineNumber: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return { lineNumber: low + 1, column: offset - starts[low] + 1 };
}

function importLinkProvider(
  context: LspProviderContext,
  runtime: MonacoRuntime,
): monaco.languages.LinkProvider {
  return {
    provideLinks: async (model, token) => {
      if (model !== context.model || !context.isActive()) return null;
      const text = model.getValue();
      const specifiers = detectModuleSpecifiers(text);
      if (specifiers.length === 0) {
        targetsByModel.set(model, new Map());
        return { links: [] };
      }
      const starts = lineStarts(text);
      const resolved = await Promise.all(
        specifiers.map(async (specifier) => {
          // A position inside the specifier contents, past the opening quote.
          const position = positionAt(specifier.start + 1, starts);
          let result: unknown = null;
          try {
            result = await context.request("textDocument/definition", {
              textDocument: { uri: context.documentUri },
              position: toLspPosition(position),
            });
          } catch {
            // Transport errors resolve to no link, like an empty answer.
          }
          const locations = toMonacoLocations(runtime, result);
          return locations && locations.length > 0
            ? { specifier, location: locations[0] }
            : null;
        }),
      );
      if (token.isCancellationRequested || !context.isActive()) return null;
      const links: monaco.languages.ILink[] = [];
      const targets = new Map<string, ImportLinkTarget>();
      for (const entry of resolved) {
        if (!entry) continue;
        const { specifier, location } = entry;
        const start = positionAt(specifier.start, starts);
        const end = positionAt(specifier.end, starts);
        const uri = location.uri.toString();
        const selection = {
          lineNumber: location.range.startLineNumber,
          column: location.range.startColumn,
        };
        const url = `${uri}#L${selection.lineNumber},${selection.column}`;
        targets.set(runtime.Uri.parse(url).toString(), { uri, selection });
        links.push({
          range: new runtime.Range(
            start.lineNumber,
            start.column,
            end.lineNumber,
            end.column,
          ),
          url,
        });
      }
      targetsByModel.set(model, targets);
      return { links };
    },
  };
}

/** Registers the import-path link source for one bound document. The caller
 * owns the disposable; disposing it also clears the model's link targets so
 * stale URLs stop navigating. */
export function registerImportLinkProvider(
  context: LspProviderContext,
): LspDisposable {
  const registration = context.runtime.languages.registerLinkProvider(
    context.model.getLanguageId() || "plaintext",
    importLinkProvider(context, context.runtime),
  );
  return {
    dispose: () => {
      registration.dispose();
      targetsByModel.delete(context.model);
    },
  };
}
