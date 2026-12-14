"use strict";

// The relay mirrors documents into the extension host under its own authority,
// while the editor addresses them with the file URIs it built itself. Only the
// path is shared between the two, so that is what identifies a document.
function decodedPath(uri) {
  try {
    return decodeURIComponent(uri.path);
  } catch {
    return uri.path;
  }
}

function sameUri(left, right) {
  if (left.toString() === right.toString()) return true;
  return decodedPath(left) === decodedPath(right);
}

function createDocumentRegistry(vscode) {
  const open = new Set();

  function parse(uri) {
    try {
      return vscode.Uri.parse(uri);
    } catch {
      return null;
    }
  }

  function textDocument(uri) {
    if (!open.has(uri)) return undefined;
    const target = parse(uri);
    if (!target) return undefined;
    return (vscode.workspace.textDocuments ?? []).find((document) =>
      sameUri(document.uri, target),
    );
  }

  function clientUri(uri) {
    for (const key of open) {
      const candidate = parse(key);
      if (candidate && sameUri(candidate, uri)) return key;
    }
    return undefined;
  }

  return {
    open(uri) {
      open.add(uri);
    },
    close(uri) {
      open.delete(uri);
    },
    textDocument,
    clientUri,
  };
}

module.exports = { createDocumentRegistry };
