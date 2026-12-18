import {
  type EditorChange,
  type EditorPort,
  type EditorState,
  pathForWorkspaceUri,
  type UriComponents,
  type WorkspaceFolder,
} from "@ttyx/extension-host";

/** Whether a URI names a path inside one of the folders a host serves. */
function inside(
  folders: readonly WorkspaceFolder[],
  uri: UriComponents,
): boolean {
  return folders.some(
    (folder) => pathForWorkspaceUri(folder.uri, uri) !== null,
  );
}

/**
 * The editor as a host sees it: a document that names no path inside a folder
 * the host was initialized with has no workspace URI, so it is never announced
 * and its changes are never reported. Every operation is the port's own.
 */
export function confineEditorPort(
  port: EditorPort,
  folders: readonly WorkspaceFolder[],
): EditorPort {
  return {
    state(): EditorState {
      const state = port.state();
      const documents = state.documents.filter((document) =>
        inside(folders, document.uri),
      );
      const editors = state.editors.filter((editor) =>
        inside(folders, editor.document),
      );
      return {
        documents,
        editors,
        activeEditorId: editors.some(
          (editor) => editor.id === state.activeEditorId,
        )
          ? state.activeEditorId
          : null,
      };
    },
    openDocument: (uri, options) => port.openDocument(uri, options),
    saveDocument: (uri) => port.saveDocument(uri),
    showTextDocument: (uri, options) => port.showTextDocument(uri, options),
    showEditor: (id, viewColumn) => port.showEditor(id, viewColumn),
    hideEditor: (id) => port.hideEditor(id),
    applyEdits: (id, versionId, edits, options) =>
      port.applyEdits(id, versionId, edits, options),
    setSelections: (id, selections) => port.setSelections(id, selections),
    revealRange: (id, range, revealType) =>
      port.revealRange(id, range, revealType),
    setOptions: (id, options) => port.setOptions(id, options),
    setDecorations: (id, key, ranges, options) =>
      port.setDecorations(id, key, ranges, options),
    registerDecorationType: (key, options) =>
      port.registerDecorationType(key, options),
    removeDecorationType: (key) => port.removeDecorationType(key),
    diffInformation: (id) => port.diffInformation(id),
    onDidChange(listener: (change: EditorChange) => void): () => void {
      return port.onDidChange((change) => {
        if (change.kind !== "state" && !inside(folders, change.uri)) return;
        listener(change);
      });
    },
  };
}
