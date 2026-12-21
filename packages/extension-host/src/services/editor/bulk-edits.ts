import { asObject } from "@ttyx/vscode-protocol";
import { type UriComponents, uriKey } from "../../uri.js";
import { argsOf, listOf, numberOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { EditorEdit, EditorPort } from "./port.js";

/** What the bulk-edit service needs from the editor services. */
export interface BulkEditServiceContext {
  readonly port: EditorPort;
  /** Reports the editor's state, so an editor the port opened is known. */
  report(): Promise<void>;
  /** Resolves once the pushes queued so far have reached the extension host. */
  settle(): Promise<void>;
}

/**
 * `MainThreadBulkEdits`: the workspace edits an extension applies through
 * `vscode.workspace.applyEdit`. Every edit of the call names a document and
 * the text edit to apply to it; the edit lands in the buffer ttyx shows.
 *
 * A file operation — creating, deleting or renaming a file — is not part of
 * what ttyx performs: the text edits of such a call are applied, and the call
 * answers with whether they were.
 */
export function createBulkEditHandlers({
  port,
  report,
  settle,
}: BulkEditServiceContext): Record<string, ServiceHandler> {
  return {
    $tryApplyWorkspaceEdit: async (_method, args) => {
      const [dto] = argsOf(args);
      // The runtime sends the edit as a serializable value, which carries the
      // workspace edit itself under `value`.
      const workspace = asObject(asObject(dto)?.value) ?? asObject(dto);
      // The runtime passes the undo stops the extension asked for as the
      // last two arguments of the call.
      const [, , , undoStopBefore, undoStopAfter] = argsOf(args);
      let applied = true;
      for (const entry of listOf(workspace?.edits)) {
        const record = asObject(entry);
        const textEdit = record ? asObject(record.textEdit) : undefined;
        // An entry without a text edit is a file operation, which ttyx does
        // not perform as part of a workspace edit.
        if (!record || !textEdit || record.resource === undefined) continue;
        const editor = await editorOf(port, uriOf(record.resource), report);
        if (editor === null) {
          applied = false;
          continue;
        }
        const edited = port.applyEdits(
          editor,
          // A version the call does not carry can match no document.
          numberOf(record.versionId, -1),
          [editOf(textEdit)],
          {
            setEndOfLine: endOfLineOf(textEdit.eol),
            undoStopBefore: undoStopBefore === true,
            undoStopAfter: undoStopAfter === true,
          },
        );
        if (!edited) applied = false;
      }
      // The port reports the edit as a content change, which the editor
      // services push; settling keeps that push ahead of this reply.
      await settle();
      return applied;
    },
  };
}

/**
 * The editor showing a document, opened when no editor shows it yet: an
 * extension may edit a document the user has not opened, and ttyx's editor
 * holds a document only while an editor shows it.
 */
async function editorOf(
  port: EditorPort,
  uri: UriComponents,
  report: () => Promise<void>,
): Promise<string | null> {
  const shown = editorShowing(port, uriKey(uri));
  if (shown !== null) return shown;
  const canonical = await port.openDocument(uri);
  await report();
  return editorShowing(port, uriKey(canonical));
}

/** The id of the editor showing the document the key names. */
function editorShowing(port: EditorPort, key: string): string | null {
  for (const editor of port.state().editors) {
    if (uriKey(editor.document) === key) return editor.id;
  }
  return null;
}

/** One text edit, as the editor's own shape. */
function editOf(textEdit: Record<string, unknown>): EditorEdit {
  const range = asObject(textEdit.range);
  return {
    range: {
      startLineNumber: numberOf(range?.startLineNumber, 1),
      startColumn: numberOf(range?.startColumn, 1),
      endLineNumber: numberOf(range?.endLineNumber, 1),
      endColumn: numberOf(range?.endColumn, 1),
    },
    text: typeof textEdit.text === "string" ? textEdit.text : "",
  };
}

/** The line ending an edit asks for, as the editor's own `EndOfLine`. */
function endOfLineOf(value: unknown): number | undefined {
  return value === 1 || value === 2 ? value : undefined;
}
