import { NID, type Rpc } from "@ttyx/vscode-protocol";
import type { ServiceHandler } from "../registry.js";
import { createBulkEditHandlers } from "./bulk-edits.js";
import { createDocumentHandlers } from "./documents.js";
import { EditorMirror } from "./mirror.js";
import type {
  EditorChange,
  EditorDocument,
  EditorPort,
  EditorView,
} from "./port.js";
import { createTextEditorHandlers } from "./text-editors.js";

export interface EditorServicesOptions {
  /** ttyx's editor, as the services read and drive it. */
  readonly port: EditorPort;
  /** The host side of the call protocol, for the pushes the services make. */
  readonly rpc: Rpc;
}

export interface EditorServices {
  /** The handlers to implement the editor's main-thread services with. */
  readonly handlers: {
    readonly MainThreadBulkEdits: Record<string, ServiceHandler>;
    readonly MainThreadDocuments: Record<string, ServiceHandler>;
    readonly MainThreadTextEditors: Record<string, ServiceHandler>;
  };
  /** Reports everything the editor holds that the extension host was not told. */
  sync(): Promise<void>;
  /** Stops following the editor. */
  dispose(): void;
}

/** An added document, as `$acceptDocumentsAndEditorsDelta` carries it. */
function documentData(document: EditorDocument): unknown {
  return {
    uri: document.uri,
    lines: [...document.lines],
    EOL: document.eol,
    versionId: document.versionId,
    languageId: document.languageId,
    isDirty: document.isDirty,
    // Every document ttyx's editor holds is text it decoded as UTF-8.
    encoding: "utf8",
    isReadonly: document.isReadonly,
  };
}

/** An added editor, as `$acceptDocumentsAndEditorsDelta` carries it. */
function editorData(editor: EditorView): unknown {
  return {
    id: editor.id,
    documentUri: editor.document,
    selections: [...editor.selections],
    options: editor.options,
    visibleRanges: [...editor.visibleRanges],
    editorPosition: editor.viewColumn,
  };
}

/**
 * The document and text-editor services over one editor port. The services own
 * what the extension host has been told: a document or editor is reported once
 * — the runtime refuses a second one — and everything after that travels as a
 * change, in the order the editor made it.
 */
export function createEditorServices({
  port,
  rpc,
}: EditorServicesOptions): EditorServices {
  const mirror = new EditorMirror();

  // Every push goes through one queue, so the extension host observes the
  // editor's changes in the order the editor made them. A push the extension
  // host refuses is dropped: it must not take the editor's own work down.
  let tail: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = tail.then(task).then(
      () => undefined,
      () => undefined,
    );
    tail = next;
    return next;
  };
  const push = (nid: number, method: string, args: unknown): Promise<void> =>
    rpc.call(nid, method, args).then(
      () => undefined,
      () => undefined,
    );

  /**
   * Asks the extension host to activate the extensions that declare
   * `onLanguage:<id>` for a language a document resolves to. The host answers
   * an event it has already activated at once, so one call per language is
   * enough; the call is made before the document is announced, so an extension
   * that subscribes to open documents while it activates sees the document
   * open.
   */
  const activated = new Set<string>();
  const activateLanguage = async (languageId: string): Promise<void> => {
    if (languageId === "" || activated.has(languageId)) return;
    activated.add(languageId);
    await push(NID.ExtHostExtensionService, "$activateByEvent", [
      `onLanguage:${languageId}`,
    ]);
  };

  /** Reports the editor's state; only ever runs inside the push queue. */
  const syncNow = async (): Promise<void> => {
    const diff = mirror.apply(port.state());
    const delta: Record<string, unknown> = {};
    if (diff.removedDocuments.length > 0) {
      delta.removedDocuments = diff.removedDocuments;
    }
    if (diff.addedDocuments.length > 0) {
      delta.addedDocuments = diff.addedDocuments.map(documentData);
    }
    if (diff.removedEditors.length > 0) {
      delta.removedEditors = diff.removedEditors;
    }
    if (diff.addedEditors.length > 0) {
      delta.addedEditors = diff.addedEditors.map(editorData);
    }
    if (diff.activeEditor !== null) {
      delta.newActiveEditor = diff.activeEditor.id;
    }
    if (Object.keys(delta).length > 0) {
      for (const document of diff.addedDocuments) {
        await activateLanguage(document.languageId);
      }
      await push(
        NID.ExtHostDocumentsAndEditors,
        "$acceptDocumentsAndEditorsDelta",
        [delta],
      );
    }
    for (const change of diff.changedDocuments) {
      if (change.languageChanged) {
        await activateLanguage(change.document.languageId);
        await push(NID.ExtHostDocuments, "$acceptModelLanguageChanged", [
          change.document.uri,
          change.document.languageId,
        ]);
      }
      if (change.dirtyChanged) {
        await push(NID.ExtHostDocuments, "$acceptDirtyStateChanged", [
          change.document.uri,
          change.document.isDirty,
        ]);
      }
    }
    for (const change of diff.changedEditors) {
      const data: Record<string, unknown> = {};
      if (change.optionsChanged) data.options = change.editor.options;
      if (change.selectionsChanged) {
        data.selections = {
          selections: change.editor.selections,
          source: null,
        };
      }
      if (change.visibleRangesChanged) {
        data.visibleRanges = change.editor.visibleRanges;
      }
      await push(NID.ExtHostEditors, "$acceptEditorPropertiesChanged", [
        change.editor.id,
        data,
      ]);
    }
  };

  const onChange = (change: EditorChange): void => {
    if (change.kind === "state") {
      void enqueue(syncNow);
      return;
    }
    if (change.kind === "saved") {
      void enqueue(async () => {
        if (!mirror.hasDocument(change.uri)) {
          await syncNow();
          return;
        }
        mirror.noteSaved(change.uri);
        await push(NID.ExtHostDocuments, "$acceptModelSaved", [change.uri]);
      });
      return;
    }
    void enqueue(async () => {
      if (!mirror.hasDocument(change.uri)) {
        await syncNow();
        const known = mirror.document(change.uri);
        // The snapshot the report carried already holds this edit when its
        // version is at least the event's; pushing the event as well would
        // apply the same edit twice.
        if (!known || known.versionId >= change.event.versionId) return;
      }
      mirror.noteContent(
        change.uri,
        change.event.versionId,
        change.event.eol,
        change.isDirty,
      );
      await push(NID.ExtHostDocuments, "$acceptModelChanged", [
        change.uri,
        change.event,
        change.isDirty,
      ]);
    });
  };
  const unsubscribe = port.onDidChange(onChange);

  const report = (): Promise<void> => enqueue(syncNow);

  return {
    handlers: {
      MainThreadBulkEdits: createBulkEditHandlers({
        port,
        report,
        settle: () => tail,
      }),
      MainThreadDocuments: createDocumentHandlers({
        port,
        report,
        settle: () => tail,
      }),
      MainThreadTextEditors: createTextEditorHandlers({
        port,
        report,
        settle: () => tail,
      }),
    },
    sync: report,
    dispose: () => unsubscribe(),
  };
}
