import { asObject } from "@ttyx/vscode-protocol";
import { argsOf, listOf, numberOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import { editorIdOf, selectionOf } from "./args.js";
import type {
  EditorApplyEditsOptions,
  EditorEdit,
  EditorPort,
  EditorRange,
  EditorShowOptions,
} from "./port.js";

/** What the text-editor service needs from the editor services. */
export interface TextEditorServiceContext {
  readonly port: EditorPort;
  /** Reports the editor's state, so an editor the port showed is known. */
  report(): Promise<void>;
  /** Resolves once the pushes queued so far have reached the extension host. */
  settle(): Promise<void>;
}

/**
 * `MainThreadTextEditors`: what an extension does to the editors ttyx shows —
 * applying edits, moving the selection, revealing a range, decorating, and
 * showing or hiding an editor. Inserting a snippet is left unimplemented, so
 * the unsupported policy rejects `$tryInsertSnippet` by name.
 */
export function createTextEditorHandlers({
  port,
  report,
  settle,
}: TextEditorServiceContext): Record<string, ServiceHandler> {
  /** The decoration types the extension host registered, by key. */
  const decorationTypes = new Map<string, unknown>();

  return {
    // The runtime resolves the editor it was handed out of its own mirror as
    // soon as this answers, so the editor is reported before the reply.
    $tryShowTextDocument: async (_method, args) => {
      const [uri, options] = argsOf(args);
      const id = await port.showTextDocument(
        uriOf(uri),
        showOptionsOf(options),
      );
      await report();
      return id;
    },
    $tryShowEditor: async (_method, args) => {
      const [id, viewColumn] = argsOf(args);
      port.showEditor(
        editorIdOf(id),
        typeof viewColumn === "number" ? viewColumn : undefined,
      );
      await report();
      return undefined;
    },
    $tryHideEditor: async (_method, args) => {
      const [id] = argsOf(args);
      port.hideEditor(editorIdOf(id));
      await report();
      return undefined;
    },
    $tryApplyEdits: async (_method, args) => {
      const [id, versionId, edits, options] = argsOf(args);
      const applied = port.applyEdits(
        editorIdOf(id),
        // A version the call does not carry can match no document.
        numberOf(versionId, -1),
        listOf(edits) as readonly EditorEdit[],
        applyOptionsOf(options),
      );
      // The port reports the edit as a content change, which the editor
      // services push; settling keeps that push ahead of this reply.
      await settle();
      return applied;
    },
    $trySetSelections: async (_method, args) => {
      const [id, selections] = argsOf(args);
      port.setSelections(editorIdOf(id), listOf(selections).map(selectionOf));
      await settle();
      return undefined;
    },
    $tryRevealRange: async (_method, args) => {
      const [id, range, revealType] = argsOf(args);
      port.revealRange(
        editorIdOf(id),
        range as EditorRange,
        numberOf(revealType, 0),
      );
      await settle();
      return undefined;
    },
    $trySetOptions: async (_method, args) => {
      const [id, options] = argsOf(args);
      port.setOptions(editorIdOf(id), asObject(options) ?? {});
      await settle();
      return undefined;
    },
    $trySetDecorations: (_method, args) => {
      const [id, key, ranges] = argsOf(args);
      const type = decorationKeyOf(key);
      port.setDecorations(
        editorIdOf(id),
        type,
        listOf(ranges),
        decorationTypes.get(type),
      );
      return undefined;
    },
    $trySetDecorationsFast: (_method, args) => {
      const [id, key, flat] = argsOf(args);
      const type = decorationKeyOf(key);
      port.setDecorations(
        editorIdOf(id),
        type,
        fastRangesOf(flat).map((range) => ({ range })),
        decorationTypes.get(type),
      );
      return undefined;
    },
    $getDiffInformation: (_method, args) => {
      const [id] = argsOf(args);
      return port.diffInformation(editorIdOf(id));
    },
    $registerTextEditorDecorationType: (_method, args) => {
      const [, key, options] = argsOf(args);
      const type = decorationKeyOf(key);
      decorationTypes.set(type, options);
      port.registerDecorationType(type, options);
      return undefined;
    },
    $removeTextEditorDecorationType: (_method, args) => {
      const [key] = argsOf(args);
      const type = decorationKeyOf(key);
      decorationTypes.delete(type);
      port.removeDecorationType(type);
      return undefined;
    },
  };
}

function decorationKeyOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no decoration type");
  }
  return value;
}

/** The ranges of a flat `[startLine, startColumn, endLine, endColumn, …]` list. */
function fastRangesOf(value: unknown): EditorRange[] {
  const numbers = listOf(value);
  const ranges: EditorRange[] = [];
  for (let index = 0; index + 3 < numbers.length; index += 4) {
    ranges.push({
      startLineNumber: numberOf(numbers[index], 1),
      startColumn: numberOf(numbers[index + 1], 1),
      endLineNumber: numberOf(numbers[index + 2], 1),
      endColumn: numberOf(numbers[index + 3], 1),
    });
  }
  return ranges;
}

function showOptionsOf(value: unknown): EditorShowOptions {
  const record = asObject(value) ?? {};
  return {
    position: typeof record.position === "number" ? record.position : undefined,
    preserveFocus: record.preserveFocus === true,
    selection: record.selection ? (record.selection as EditorRange) : undefined,
    pinned: typeof record.pinned === "boolean" ? record.pinned : undefined,
  };
}

function applyOptionsOf(value: unknown): EditorApplyEditsOptions {
  const record = asObject(value) ?? {};
  return {
    setEndOfLine:
      typeof record.setEndOfLine === "number" ? record.setEndOfLine : undefined,
    undoStopBefore: record.undoStopBefore === true,
    undoStopAfter: record.undoStopAfter === true,
  };
}
