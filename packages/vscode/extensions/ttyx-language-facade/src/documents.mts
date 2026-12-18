import type { TextDocument, Uri } from "vscode";

// The relay mirrors documents into the extension host under its own authority,
// while the editor addresses them with the file URIs it built itself. Only the
// path is shared between the two, so that is what identifies a document.
function decodedPath(uri: Uri): string {
  try {
    return decodeURIComponent(uri.path);
  } catch {
    return uri.path;
  }
}

function sameUri(left: Uri, right: Uri): boolean {
  if (left.toString() === right.toString()) return true;
  return decodedPath(left) === decodedPath(right);
}

export interface DocumentRegistry {
  open(uri: string): void;
  close(uri: string): void;
  textDocument(uri: string): TextDocument | undefined;
  clientUri(uri: Uri): string | undefined;
}

export function createDocumentRegistry(
  vscode: typeof import("vscode"),
): DocumentRegistry {
  const open = new Set<string>();

  function parse(uri: string): Uri | null {
    try {
      return vscode.Uri.parse(uri);
    } catch {
      return null;
    }
  }

  function textDocument(uri: string): TextDocument | undefined {
    if (!open.has(uri)) return undefined;
    const target = parse(uri);
    if (!target) return undefined;
    return (vscode.workspace.textDocuments ?? []).find((document) =>
      sameUri(document.uri, target),
    );
  }

  function clientUri(uri: Uri): string | undefined {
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
